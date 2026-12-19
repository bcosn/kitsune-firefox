//! Native messaging ⇄ local, same-executable Windows named pipe. No network listener.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle},
    },
    ptr,
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::*,
    Storage::FileSystem::*,
    System::{Pipes::*, Threading::*},
};
const PIPE: &str = r"\\.\pipe\bcosn.firefox_control.v3";
const TEST_ID: &str = "BCOSN_FIREFOX_TEST_ID";
// A native host remembers its parent. The MCP client remembers the last browser
// identified by firefox_status and refuses to silently switch to a different PID.
static FIREFOX_PID: OnceLock<Option<u32>> = OnceLock::new();
static CLIENT_PID: AtomicU32 = AtomicU32::new(0);
const MAX_INPUT: usize = 16 * 1024 * 1024;
const MAX_COMMAND: usize = 900 * 1024;
fn bad(msg: &str) -> io::Error {
    io::Error::other(msg.to_owned())
}
fn frame_in(mut r: impl Read, max: usize) -> io::Result<Value> {
    let mut size = [0; 4];
    r.read_exact(&mut size)?;
    let len = u32::from_le_bytes(size) as usize;
    if len == 0 || len > max {
        return Err(bad("frame too large or empty"));
    }
    let mut bytes = vec![0u8; len];
    r.read_exact(&mut bytes)?;
    Ok(serde_json::from_slice(&bytes)?)
}
fn frame_out(mut w: impl Write, v: &Value, max: usize) -> io::Result<()> {
    let buf = serde_json::to_vec(v)?;
    if buf.len() > max {
        return Err(bad("message too large"));
    }
    w.write_all(&(buf.len() as u32).to_le_bytes())?;
    w.write_all(&buf)?;
    w.flush()
}
fn firefox(v: &Value) -> io::Result<()> {
    frame_out(io::stdout().lock(), v, MAX_COMMAND)
}

pub fn channel() -> &'static str {
    if env::var_os(TEST_ID).is_some() {
        "isolated_test"
    } else {
        "desktop"
    }
}
fn pipe_for(test: Option<&str>) -> io::Result<String> {
    match test {
        None => Ok(PIPE.to_owned()),
        Some(id) if id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()) => {
            Ok(format!("{PIPE}.test.{id}"))
        }
        _ => Err(bad("Invalid isolated Firefox test ID")),
    }
}
fn pipe_name() -> io::Result<String> {
    let id = env::var_os(TEST_ID);
    pipe_for(id.as_ref().map(|value| value.to_str().unwrap_or("")))
}
fn listen(first: bool) -> io::Result<File> {
    let name: Vec<u16> = pipe_name()?.encode_utf16().chain([0]).collect();
    let flags = PIPE_ACCESS_DUPLEX
        | if first {
            FILE_FLAG_FIRST_PIPE_INSTANCE
        } else {
            0
        };
    // Default DACL of the browser user's access token. Both endpoints also verify
    // the peer process image, and remote connections are rejected by the OS.
    let h = unsafe {
        CreateNamedPipeW(
            name.as_ptr(),
            flags,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            32,
            65536,
            65536,
            500,
            ptr::null(),
        )
    };
    if h == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_handle(h) })
}
fn check_peer(pipe: &File, client: bool) -> io::Result<()> {
    let mut pid = 0;
    let ok = unsafe {
        if client {
            GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut pid)
        } else {
            GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid)
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut buf = vec![0u16; 32768];
    let mut len = buf.len() as u32;
    let result = unsafe { QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) };
    unsafe { CloseHandle(h) };
    if result == 0 {
        return Err(io::Error::last_os_error());
    }
    let peer_path = String::from_utf16_lossy(&buf[..len as usize]);
    let peer = std::fs::canonicalize(&peer_path)?;
    let own = std::fs::canonicalize(env::current_exe()?)?;
    if !peer
        .to_string_lossy()
        .eq_ignore_ascii_case(&own.to_string_lossy())
    {
        #[cfg(debug_assertions)]
        eprintln!("peer {:?} own {:?}", peer, own);
        return Err(bad(
            "Firefox host and MCP must be the same installed executable",
        ));
    }
    Ok(())
}
pub fn request(v: &Value) -> io::Result<Value> {
    let path = pipe_name()?;
    let mut attempt = 0;
    let mut pipe = loop {
        let result = OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(&path);
        match result {
            Ok(file) => break file,
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && attempt < 12 => {
                attempt += 1;
                thread::sleep(Duration::from_millis(45))
            }
            Err(e) => return Err(e),
        }
    };
    check_peer(&pipe, false)?;
    let status = v["action"] == "localStatus";
    let expected = CLIENT_PID.load(Ordering::Relaxed);
    if !status {
        let mut cmd = v.clone();
        if expected != 0 {
            cmd["expectedFirefoxPid"] = json!(expected);
        }
        cmd["clientVersion"] = json!(env!("CARGO_PKG_VERSION"));
        frame_out(&mut pipe, &cmd, MAX_COMMAND)?;
    } else {
        frame_out(&mut pipe, v, MAX_COMMAND)?;
    }
    let result = frame_in(&mut pipe, MAX_INPUT)?;
    if status {
        if let Some(pid) = result["firefoxPid"]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
        {
            CLIENT_PID.store(pid, Ordering::Relaxed);
        }
    }
    Ok(result)
}

static EXTENSION: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
static PAUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn local_status() -> Value {
    let ext = EXTENSION.get().unwrap_or(&Value::Null);
    let version = env!("CARGO_PKG_VERSION");
    json!({
        "connected": ext.is_object(), "transport": "Firefox Native Messaging",
        "firefoxPid":FIREFOX_PID.get().copied().flatten(), "channel":channel(),
        "version": version, "hostVersion": version, "extensionVersion":ext["version"],
        "versionsMatch": ext["version"].as_str().map(|v| v==version),
        "installType":ext["installType"], "paused":PAUSED.load(Ordering::Relaxed)
    })
}

type Pending = Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>;
fn matches_browser(request: &Value, actual: Option<u32>) -> bool {
    request
        .get("expectedFirefoxPid")
        .is_none_or(|expected| actual.is_some_and(|pid| expected.as_u64() == Some(u64::from(pid))))
}
static SEQ: AtomicU64 = AtomicU64::new(1);
static CALLS: AtomicU64 = AtomicU64::new(0);
fn serve_one(p: &mut File, pending: &Pending) -> io::Result<()> {
    check_peer(p, true)?;
    let mut cmd = frame_in(&mut *p, MAX_COMMAND)?;
    if cmd["action"] == "localStatus" {
        return frame_out(p, &local_status(), MAX_INPUT);
    }
    if cmd["clientVersion"] != env!("CARGO_PKG_VERSION")
        || !EXTENSION
            .get()
            .is_some_and(|ext| ext["version"] == env!("CARGO_PKG_VERSION"))
    {
        return frame_out(
            p,
            &json!({
                "error":"Update the Firefox add-on, host and MCP client together.",
                "code":"version_mismatch","retryable":false
            }),
            MAX_INPUT,
        );
    }
    if !matches_browser(&cmd, FIREFOX_PID.get().copied().flatten()) {
        return frame_out(
            p,
            &json!({
                "error":"The connected Firefox process changed. Check firefox_status and confirm the intended browser before proceeding.",
                "code":"firefox_process_changed","retryable":false
            }),
            MAX_INPUT,
        );
    }
    let fields = cmd.as_object_mut().ok_or_else(|| bad("Invalid command"))?;
    fields.remove("expectedFirefoxPid");
    fields.remove("clientVersion");
    let id = SEQ.fetch_add(1, Ordering::Relaxed);
    cmd["id"] = json!(id);
    let (tx, rx) = mpsc::channel();
    pending.lock().unwrap().insert(id, tx);
    if cmd["action"] != "endHandoffSession" {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let _ = firefox(
            &json!({"type":"usage","calls":CALLS.fetch_add(1,Ordering::Relaxed)+1,"lastActivity":now}),
        );
    }
    if let Err(e) = firefox(&cmd) {
        pending.lock().unwrap().remove(&id);
        return Err(e);
    }
    let answer=rx.recv_timeout(Duration::from_secs(115)).unwrap_or_else(|_|json!({"error":"Firefox did not respond in time. Check the popup before retrying.","code":"timeout"}));
    pending.lock().unwrap().remove(&id);
    frame_out(p, &answer, MAX_INPUT)
}
pub fn host() -> io::Result<()> {
    let _ = FIREFOX_PID.set(crate::start::firefox_parent());
    let mut pipe = match listen(true) {
        Ok(p) => p,
        Err(e) => {
            if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) {
                firefox(&json!({"type":"unavailable","reason":"profile_busy"}))?;
            }
            return Err(e);
        }
    };
    // Announce the pipe to MCP clients only after Firefox has identified this build.
    let mut input = io::stdin().lock();
    firefox(&json!({
        "type":"ready","version":env!("CARGO_PKG_VERSION"),
        "channel":channel(),"firefoxPid":FIREFOX_PID.get().copied().flatten()
    }))?;
    let hello = frame_in(&mut input, 4096)?;
    if hello["type"] != "extensionVersion"
        || !hello["version"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 64)
    {
        return Err(bad("Firefox extension version missing"));
    }
    PAUSED.store(hello["paused"] == true, Ordering::Relaxed);
    let _ = EXTENSION.set(hello);
    firefox(&json!({"type":"connected"}))?;
    let pending: Pending = Arc::default();
    let pending_reader = pending.clone();
    thread::spawn(move || loop {
        let result = unsafe { ConnectNamedPipe(pipe.as_raw_handle(), ptr::null_mut()) };
        if result == 0
            && io::Error::last_os_error().raw_os_error() != Some(ERROR_PIPE_CONNECTED as i32)
        {
            std::process::exit(1)
        }
        let next = match listen(false) {
            Ok(next) => next,
            Err(_) => {
                drop(pipe);
                thread::sleep(Duration::from_millis(50));
                pipe = match listen(false) {
                    Ok(p) => p,
                    Err(_) => std::process::exit(1),
                };
                continue;
            }
        };
        let mut p = pipe;
        let shared = pending.clone();
        thread::spawn(move || {
            if serve_one(&mut p, &shared).is_ok() {
                unsafe {
                    FlushFileBuffers(p.as_raw_handle());
                }
            }
        });
        pipe = next;
    });
    loop {
        let v = match frame_in(&mut input, MAX_INPUT) {
            Ok(v) => v,
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(()),
            Err(e) => return Err(e),
        };
        if v["type"] == "paused" {
            PAUSED.store(v["paused"] == true, Ordering::Relaxed);
            continue;
        }
        if let Some(id) = v["id"].as_u64() {
            if let Some(tx) = pending_reader.lock().unwrap().remove(&id) {
                let _ = tx.send(v["result"].clone());
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_test_never_falls_back_to_desktop() {
        let a = pipe_for(Some("11112222333344445555666677778888")).unwrap();
        let b = pipe_for(Some("11112222333344445555666677778889")).unwrap();
        assert_eq!(pipe_for(None).unwrap(), PIPE);
        assert_ne!(a, b);
        assert_ne!(a, PIPE);
        for invalid in ["", "abc", r"..\desktop", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"] {
            assert!(pipe_for(Some(invalid)).is_err());
        }
    }
    #[test]
    fn reject_changed_or_unidentified_browser() {
        let pinned = json!({"expectedFirefoxPid":123});
        assert!(matches_browser(&pinned, Some(123)));
        assert!(!matches_browser(&pinned, Some(124)));
        assert!(!matches_browser(&pinned, None));
        assert!(!matches_browser(&json!({"expectedFirefoxPid":null}), None));
        assert!(matches_browser(&json!({}), Some(123)));
    }
    #[test]
    fn framing() {
        let mut v = Vec::new();
        frame_out(&mut v, &json!({"a":"测试"}), 128).unwrap();
        assert_eq!(frame_in(v.as_slice(), 128).unwrap()["a"], "测试");
        assert!(frame_in(v.as_slice(), 2).is_err());
        assert!(frame_in(&v[..5], 128).is_err());
    }
}

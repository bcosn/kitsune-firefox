use serde_json::{json, Value};
use std::{
    env, io,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use windows_sys::Win32::{Foundation::*, System::Diagnostics::ToolHelp::*};
// Only process names and IDs are needed. Do not read command lines, window titles
// or any profile files to identify the browser that launched the native host.
fn browser_processes() -> io::Result<(Vec<u32>, Option<u32>)> {
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if h == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let mut rec: PROCESSENTRY32W = std::mem::zeroed();
        rec.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(h, &mut rec);
        let mut browsers = Vec::new();
        let mut parent = None;
        while ok != 0 {
            if rec.th32ProcessID == std::process::id() {
                parent = Some(rec.th32ParentProcessID);
            }
            let n = rec
                .szExeFile
                .iter()
                .position(|c| *c == 0)
                .unwrap_or(rec.szExeFile.len());
            if String::from_utf16_lossy(&rec.szExeFile[..n]).eq_ignore_ascii_case("firefox.exe") {
                browsers.push(rec.th32ProcessID);
            }
            ok = Process32NextW(h, &mut rec);
        }
        CloseHandle(h);
        Ok((browsers, parent))
    }
}
fn running() -> io::Result<bool> {
    Ok(!browser_processes()?.0.is_empty())
}
pub fn firefox_parent() -> Option<u32> {
    let (browsers, parent) = browser_processes().ok()?;
    parent.filter(|pid| browsers.contains(pid))
}
pub fn start() -> io::Result<Value> {
    let reused = running()?;
    if !reused && crate::native::channel() == "isolated_test" {
        return Err(io::Error::other(
            "The isolated test harness must start its own browser.",
        ));
    }
    if !reused {
        let link = PathBuf::from(
            env::var_os("ProgramData").ok_or_else(|| io::Error::other("ProgramData not found"))?,
        )
        .join("Microsoft/Windows/Start Menu/Programs/Firefox.lnk");
        if !link.is_file() {
            return Err(io::Error::other("Firefox Start menu shortcut is missing"));
        }
        let shell = PathBuf::from(
            env::var_os("WINDIR").ok_or_else(|| io::Error::other("Windows not found"))?,
        )
        .join("explorer.exe");
        shell_arg(&shell, &link)?;
    }
    let mut status = crate::tools::connection_status();
    for _ in 0..if reused { 4 } else { 40 } {
        if status["connected"] == true {
            break;
        }
        thread::sleep(Duration::from_millis(250));
        status = crate::tools::connection_status();
    }
    status["reused"] = json!(reused);
    status["firefox_process"] = json!(running()?);
    status["extension_connected"] = status["connected"].clone();
    Ok(status)
}
fn shell_arg(exe: &std::path::Path, link: &std::path::Path) -> io::Result<()> {
    let _child = Command::new(exe)
        .arg(link)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(())
}

use serde_json::{json, Value};
use std::{
    env, io,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use windows_sys::Win32::{Foundation::*, System::Diagnostics::ToolHelp::*};
fn running() -> io::Result<bool> {
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if h == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let mut rec: PROCESSENTRY32W = std::mem::zeroed();
        rec.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(h, &mut rec);
        let mut found = false;
        while ok != 0 {
            let n = rec
                .szExeFile
                .iter()
                .position(|c| *c == 0)
                .unwrap_or(rec.szExeFile.len());
            if String::from_utf16_lossy(&rec.szExeFile[..n]).eq_ignore_ascii_case("firefox.exe") {
                found = true;
                break;
            }
            ok = Process32NextW(h, &mut rec);
        }
        CloseHandle(h);
        Ok(found)
    }
}
pub fn start() -> io::Result<Value> {
    let reused = running()?;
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
        for _ in 0..32 {
            thread::sleep(Duration::from_millis(250));
            if running()? {
                break;
            }
        }
    }
    Ok(
        json!({"reused":reused,"firefox_process":running()?,"extension_connected":crate::native::request(&json!({"action":"localStatus"})).is_ok()}),
    )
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

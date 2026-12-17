//! Windows: remove Squidgit 1.x (Electron) after it has updated itself to this version.
//!
//! 1.x updates by running the 2.0 installer, which installs next to it (1.x lived in
//! `%LOCALAPPDATA%\Programs\squidgit`). On first start we run the old uninstaller silently;
//! it keeps the settings folder, which 2.0 shares. It also deletes the Start menu shortcut,
//! which has the same name as ours, so we put that back when it's done.

#[cfg(windows)]
pub fn remove_electron_install() {
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    const NO_WINDOW: u32 = 0x0800_0000;

    let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else { return };
    let old = local.join("Programs").join("squidgit");
    let uninstaller = old.join("Uninstall Squidgit.exe");
    let Ok(me) = std::env::current_exe() else { return };
    // never remove ourselves (someone could install 2.0 into the old folder)
    if !uninstaller.exists() || me.starts_with(&old) {
        return;
    }
    std::thread::spawn(move || {
        let shortcuts: Vec<PathBuf> = [std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(r"Microsoft\Windows\Start Menu\Programs\Squidgit.lnk"))]
            .into_iter()
            .flatten()
            .filter(|p| p.exists())
            .collect();
        if std::process::Command::new(&uninstaller).args(["/S", "/currentuser"]).creation_flags(NO_WINDOW).spawn().is_err() {
            return;
        }
        // the uninstaller re-launches itself from a temp copy, so wait for the files to go
        for _ in 0..120 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if !old.join("Squidgit.exe").exists() {
                break;
            }
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
        for lnk in shortcuts.iter().filter(|p| !p.exists()) {
            let ps = format!(
                "$s = (New-Object -ComObject WScript.Shell).CreateShortcut('{}'); $s.TargetPath = '{}'; $s.WorkingDirectory = '{}'; $s.Save()",
                lnk.display().to_string().replace('\'', "''"),
                me.display().to_string().replace('\'', "''"),
                me.parent().map(|p| p.display().to_string()).unwrap_or_default().replace('\'', "''"),
            );
            let _ = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
                .creation_flags(NO_WINDOW)
                .status();
        }
    });
}

#[cfg(not(windows))]
pub fn remove_electron_install() {}

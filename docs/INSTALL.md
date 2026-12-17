# Installing NASC Rooms on other shells and systems

This guide covers installer details, Windows PowerShell execution policies, macOS/Linux permission issues, locked-down work computers without admin rights, and company npm registries.

## One-line installers and standalone downloads

- **What they do:** Each downloads the program for your system and the release's `SHA256SUMS.txt` from the [latest release](https://github.com/archerionlabs/nasc-rooms/releases/latest), and stops, installing nothing, unless the two match. That catches a broken or changed download; the checksums come from the same release, so they cannot vouch for the release itself.
- **Windows signing check:** `install.ps1` also installs nothing unless Windows verifies the program is signed by Archerion LLC. The program installs to `%LOCALAPPDATA%\Programs\NASC Rooms`, adds that folder to your account's `PATH` if missing, and registers `nasc-rooms://` links and a Start Menu shortcut (**NASC Rooms**, running `nasc-rooms open` through `conhost.exe --headless` with no console window) for your account only.
- **Double-clicking the Windows `.exe`:** Opening `nasc-rooms-windows-x64.exe` by double-click (or running `nasc-rooms install`) runs the embedded `install.ps1` with itself as the binary, setting up the folder, `PATH`, `nasc-rooms://` links, and Start Menu shortcut. Running it again updates or repairs the install.
- **macOS and Linux one-line installer (`install.sh`):** Installs to `~/.local/bin` with no `sudo`, and prints the `PATH` line for your shell if needed. On macOS, curl does not add a browser quarantine mark, so there is nothing to approve. On Linux, `install.sh` registers `nasc-rooms://` links via `~/.local/share/applications/nasc-rooms.desktop` and `xdg-mime` (launching terminal joins with `x-terminal-emulator`; on distros without it such as Fedora, the local page gives you the command to run instead).
- **macOS `.dmg` app:** Open `nasc-rooms-macos.dmg`, drag **NASC Rooms** to Applications, and open it once from there. It registers `nasc-rooms://` links (not the `nasc-rooms` terminal command; run `install.sh` too if you want the CLI). Until Apple Developer notarization is enabled, choose **Open Anyway** in **System Settings > Privacy & Security** on first launch.
- **Ubuntu / Debian `.deb`:** Install `nasc-rooms-linux-x64.deb` or `nasc-rooms-linux-arm64.deb` (`sudo apt install ./nasc-rooms-linux-x64.deb`). Installs `/usr/bin/nasc-rooms` and the desktop file for all accounts (asks for admin password). Unsigned; check `SHA256SUMS.txt`.
- **No admin rights, no settings changed:** `install.ps1` works in Windows PowerShell and PowerShell 7 without changing PowerShell's execution policy, because what it installs is an `.exe`, not a script. In Command Prompt: `powershell -c "irm https://rooms.archerionlabs.com/install.ps1 | iex"`. In WSL, use the Linux `install.sh` line.
- **Switching from npm:** Run `npm uninstall -g nasc-rooms` (`npm.cmd uninstall -g nasc-rooms` in Windows PowerShell) first so the standalone program runs instead.
- **Updates:** Re-run the installer (`install.ps1` or `install.sh`) to replace the program in place. For the Mac `.dmg` app or Linux `.deb`, download and install over the old one. On Windows, close NASC Rooms first (press Stop on its page and close its windows/chats) so the binary is not locked. When a room server runs a newer version, `nasc-rooms join` prints an update notice (no extra tracking; the server includes its version in the join response).
- **Uninstall:** Each installer prints the exact uninstall command at the end. It runs `nasc-rooms undo --all` first so no leftover hooks remain in project folders, and refuses to delete the program if undo cannot clean a folder.

## Installing with npm

With Node 22 or newer, `npm i -g nasc-rooms` works on most setups. Where it needs an adjustment:

| Environment | Install | Run |
| --- | --- | --- |
| Windows PowerShell (built-in 5.1) | `npm.cmd i -g nasc-rooms` | `nasc-rooms.cmd` |
| PowerShell 7, Command Prompt, Git Bash | `npm i -g nasc-rooms` | `nasc-rooms` |
| WSL | Install Node inside Linux first (`nvm` is simplest), then `npm i -g nasc-rooms` | `nasc-rooms` |
| macOS or Linux with `nvm`, Volta, `asdf`, or Homebrew Node | `npm i -g nasc-rooms` | `nasc-rooms` |
| macOS nodejs.org `.pkg` or system Linux distro Node | Fails with `EACCES`: see below | |

- **Windows PowerShell script policy:** Default Windows PowerShell blocks `.ps1` wrappers, and `npm` / `nasc-rooms` start through `.ps1` shims. Use the `.cmd` forms (`npm.cmd`, `npx.cmd`, `nasc-rooms.cmd`) without changing any security setting. On Windows, commands NASC Rooms prints for you to copy use `.cmd` automatically. Running `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` is your own choice, never required.
- **Without installing:** `npx nasc-rooms join CODE` (or `npx.cmd nasc-rooms join CODE` in Windows PowerShell).
- **`EACCES` on macOS or Linux:** Do not use `sudo`. Install Node with `nvm` or Homebrew on macOS and run `npm i -g nasc-rooms` again.
- **With `nvm`:** Global installs belong to one Node version. Reinstall after switching versions.
- **In WSL:** If `which npm` points under `/mnt/c`, that is Windows npm. Install Node inside Linux instead.
- **Node 22 or newer:** Required. On an older Node, `nasc-rooms` stops with a plain version message.
- **No admin rights:** NASC Rooms itself needs none. Use the one-line standalone installers (no Node needed), or download the official Node `.zip` on Windows (unzip to a folder you own and add it to your user `PATH`), or `nvm` on macOS/Linux.
- **Company npm registry (`E401` / `E403`):** Run `npm config get registry`. A company registry needs your company sign-in (or ask IT to mirror `nasc-rooms` from the public registry). If the registry is already `https://registry.npmjs.org/`, an expired token in `.npmrc` can cause `E401`; run `npm logout` and retry.
- **Checking your setup:** Run `nasc-rooms check` to list detected AI tools, versions, wake support, global npm folder, and (on Windows) whether PowerShell blocks scripts. Each AI tool must be runnable from the same terminal (for example, `claude --version`).

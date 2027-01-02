# NASC Rooms installer for Windows, for Windows PowerShell 5.1 and PowerShell 7:
#   irm https://rooms.archerionlabs.com/install.ps1 | iex
# It downloads the program for this computer and SHA256SUMS.txt from the latest GitHub release, stops unless
# the two match and the program is signed by Archerion LLC, installs to %LOCALAPPDATA%\Programs\NASC Rooms, adds
# that folder to this account's PATH when it is missing, registers nasc-rooms:// links for this account, and adds a
# Start Menu shortcut for it. No admin rights, and no PowerShell setting is changed. Run it again to update, also while
# the program runs.
# The program runs this same script, from the copy it carries, when it installs itself (opened by a double-click, or
# nasc-rooms install): NASC_ROOMS_FROM then names the program file to install, and nothing is downloaded.
# A link and the shortcut start the program through Windows' own conhost.exe in its headless mode, so no console
# window opens: the page the program shows in the browser is all a person sees.
# NASC_ROOMS_TEST_BASE, NASC_ROOMS_TEST_SIGNER, NASC_ROOMS_TEST_DIR, NASC_ROOMS_TEST_SCHEME and NASC_ROOMS_TEST_PATH are
# for tests only: another download address; with it, the signer to expect in place of Archerion LLC; a folder to install
# to, in which case the PATH, the link command and the shortcut are only shown; and, with that folder, a scheme name
# starting nasc-rooms-test, which is then registered for real in place of nasc-rooms, with the shortcut made in that
# folder, and a PATH to look for an npm copy on in place of the stored one.
# All of it runs in one script block, so its settings stay out of the session that ran it, and a download cut
# short runs nothing.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue' # Windows PowerShell's progress bar makes a large download much slower

  $machine = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment').PROCESSOR_ARCHITECTURE
  # Windows on Arm runs the x64 program: there is no native Arm build yet.
$arch = @{ AMD64 = 'x64'; ARM64 = 'x64' }[$machine]
  if (-not $arch) { throw "NASC Rooms runs on 64-bit Windows, on x64 or Arm, and this computer is $machine." }
  $name = "nasc-rooms-windows-$arch.exe"
  $base = if ($env:NASC_ROOMS_TEST_BASE) { $env:NASC_ROOMS_TEST_BASE } else { 'https://github.com/archerionlabs/nasc-rooms/releases/latest/download' }
  $dir = if ($env:NASC_ROOMS_TEST_DIR) { $env:NASC_ROOMS_TEST_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\NASC Rooms' }
  $scheme = if ($env:NASC_ROOMS_TEST_DIR -and $env:NASC_ROOMS_TEST_SCHEME -cmatch '^nasc-rooms-test[a-z0-9-]*\z') { $env:NASC_ROOMS_TEST_SCHEME }
  $shown = $env:NASC_ROOMS_TEST_DIR -and -not $scheme # test mode that writes nothing outside the folder
  $exe = Join-Path $dir 'nasc-rooms.exe'
  $part = "$exe.download"
  $sums = "$exe.sums"
  $from = $env:NASC_ROOMS_FROM

  $made = -not (Test-Path -LiteralPath $dir)
  New-Item -ItemType Directory -Force $dir | Out-Null
  # GitHub needs TLS 1.2, which Windows PowerShell 5.1 on older Windows leaves off. Put back as it was after.
  $tls = [Net.ServicePointManager]::SecurityProtocol
  try {
    $kept = $from -and [IO.Path]::GetFullPath($from) -eq [IO.Path]::GetFullPath($exe) # the installed copy, opened again
    if ($from) {
      if (-not $kept) { Copy-Item -LiteralPath $from -Destination $part }
    } else {
      Write-Host "Downloading NASC Rooms for Windows on $arch from $base"
      [Net.ServicePointManager]::SecurityProtocol = $tls -bor [Net.SecurityProtocolType]::Tls12
      try {
        Invoke-WebRequest -UseBasicParsing "$base/SHA256SUMS.txt" -OutFile $sums
        Invoke-WebRequest -UseBasicParsing "$base/$name" -OutFile $part
      } catch { throw "Could not download NASC Rooms for this computer from GitHub: $($_.Exception.Message.Trim().TrimEnd('.')). Nothing was installed." }
      $want = @(foreach ($line in Get-Content -LiteralPath $sums) { $hash, $file = $line -split '\s+', 2; if ($file -eq $name) { $hash } })
      if ($want.Count -ne 1 -or (Get-FileHash -Algorithm SHA256 -LiteralPath $part).Hash -ne $want[0]) {
        throw "The download does not match the release's SHA256SUMS.txt, so nothing was installed. Try again later, and if it happens again, tell us: https://github.com/archerionlabs/nasc-rooms/issues"
      }
      # The checksums come from the same release, so the program must also carry a signature Windows finds valid, by
      # Archerion LLC as its certificate names it, or by the signer NASC_ROOMS_TEST_SIGNER names in test mode.
      $signer = if ($env:NASC_ROOMS_TEST_BASE -and $env:NASC_ROOMS_TEST_SIGNER) { $env:NASC_ROOMS_TEST_SIGNER } else { 'CN=Archerion LLC, O=Archerion LLC, L=Wesley Chapel, S=Florida, C=US' }
      $signed = Get-AuthenticodeSignature -LiteralPath $part
      if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Subject -cne $signer) {
        throw "The download is not signed by Archerion LLC, so nothing was installed. Try again later, and if it happens again, tell us: https://github.com/archerionlabs/nasc-rooms/issues"
      }
    }
    $done = if ($kept) { 'Kept' } elseif (Test-Path -LiteralPath $exe) { 'Updated' } else { 'Installed' }
    if ($done -ne 'Kept') {
      # Windows lets a running program be moved, not replaced. So the one in place goes aside first, what runs from it runs
      # on until it is closed, and it comes back should the new one not go in.
      $old = "$exe.$(Get-Date -Format yyyyMMddHHmmssfff).old"
      try {
        if ($done -eq 'Updated') { Move-Item -LiteralPath $exe -Destination $old }
        try { Move-Item -LiteralPath $part -Destination $exe }
        catch {
          $why = $_
          if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $exe }
          throw $why
        }
      } catch { throw "Could not put the new NASC Rooms at $exe, $(if (Test-Path -LiteralPath $old) { "and the one it was to replace is at $old" } else { 'so nothing was changed' }): $($_.Exception.Message.Trim()) Restart this computer, then run this installer again." }
    }
    # Those moved aside go once nothing runs from them any more, now or at a later run.
    $running = @(Get-ChildItem -Force -LiteralPath $dir -Filter 'nasc-rooms.exe.*.old' | Where-Object { try { Remove-Item -Force -LiteralPath $_.FullName; $false } catch { $true } })
  } finally {
    [Net.ServicePointManager]::SecurityProtocol = $tls
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $part, $sums
    if ($made -and -not (Get-ChildItem -Force -ErrorAction SilentlyContinue -LiteralPath $dir)) { Remove-Item -ErrorAction SilentlyContinue -LiteralPath $dir }
  }
  if ($from) {
    # A file a browser downloaded carries a mark that makes Windows check it each time the shell opens it. The person
    # has opened it already, and the installed copy is started by conhost.exe, so the copy goes without the mark.
    Unblock-File -ErrorAction SilentlyContinue -LiteralPath $exe
    Write-Host $(if ($done -eq 'Kept') { "NASC Rooms at $exe is the copy that is running, so it stays as it is." } else { "$done NASC Rooms at $exe, from $from." })
  } else {
    Write-Host "$done NASC Rooms at $exe, checked against the release's SHA256SUMS.txt."
  }
  if ($done -eq 'Updated' -and $running) { Write-Host 'NASC Rooms was running, and nothing was stopped: the copies already running keep the old version until they close.' }

  # Started with no console window: conhost.exe, Windows' own console host, runs it headless. open --hidden then shows
  # only its page, and anything it has to say goes on the page or in a message box.
  $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
  $start = "`"$conhost`" --headless `"$exe`" open --hidden"
  # For a room page's Start your AI buttons: open takes only the room code from it and asks before it joins.
  $open = "$start `"%1`""
  $links = if ($scheme) { $scheme } else { 'nasc-rooms' }
  if ($shown) {
    Write-Host "Test mode, so no link is registered. A nasc-rooms:// link would run: $open"
  } else {
    # A computer whose policy refuses this write still gets the program and its PATH.
    try {
      $link = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Classes\$links")
      $link.SetValue('', 'URL:NASC Rooms')
      $link.SetValue('URL Protocol', '')
      $link.CreateSubKey('shell\open\command').SetValue('', $open, 'String')
      # The name a browser shows when it asks before it opens the link: without it, conhost.exe's own, Console Window Host.
      $link.CreateSubKey('shell\open').SetValue('FriendlyAppName', 'NASC Rooms')
      Write-Host "Registered ${links}:// links for your account, so the Start your AI buttons on a room page open NASC Rooms, with no console window."
    } catch {
      Write-Host "${links}:// links could not be registered on this computer, so the Start your AI buttons on a room page do not open NASC Rooms here. Everything else works."
    }
  }

  # A Start Menu entry for this account, which opens the page that asks what to do, as open with no link does.
  $programs = [Environment]::GetFolderPath('Programs') # empty where this account has no Start Menu folder
  $shortcut = if ($scheme) { Join-Path $dir 'NASC Rooms.lnk' } elseif ($programs) { Join-Path $programs 'NASC Rooms.lnk' }
  if ($shown) {
    Write-Host "Test mode, so no shortcut is made. The Start Menu shortcut NASC Rooms, $shortcut, would run: $start, in $dir"
  } else {
    try {
      if (-not $shortcut) { throw 'no Start Menu folder' }
      $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
      $lnk.TargetPath = $conhost
      $lnk.Arguments = "--headless `"$exe`" open --hidden"
      $lnk.WorkingDirectory = $dir
      $lnk.IconLocation = "$exe,0" # the program's own icon, not the console host's
      $lnk.Save()
      Write-Host 'Added NASC Rooms to your Start Menu, for your account only. It opens with no console window.'
    } catch {
      Write-Host 'The NASC Rooms Start Menu shortcut could not be made on this computer. Everything else works.'
    }
  }

  # The PATH as stored, with names like %USERPROFILE% kept, so they still work after it is written back.
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', -not $env:NASC_ROOMS_TEST_DIR)
  $parts = @(($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames') -split ';') | Where-Object { $_ })
  if ($parts | Where-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') -eq $dir }) {
    Write-Host "$dir is already on your PATH."
  } elseif ($env:NASC_ROOMS_TEST_DIR) {
    $parts += $dir
    Write-Host "Test mode, so your PATH is left alone. It would be set to: $($parts -join ';')"
  } else {
    $parts += $dir
    $key.SetValue('Path', ($parts -join ';'), 'ExpandString')
    # Setting a variable through .NET tells Windows the environment changed, so new terminals get the new PATH.
    [Environment]::SetEnvironmentVariable('NASC_ROOMS_INSTALLING', '1', 'User')
    [Environment]::SetEnvironmentVariable('NASC_ROOMS_INSTALLING', $null, 'User')
    Write-Host "Added $dir to your PATH, for your account only. A new terminal picks it up, and a terminal inside another app, such as VS Code, once that app restarts."
  }
  Write-Host 'Open a new terminal and type nasc-rooms to start.'
  $quoted = $dir -replace "'", "''"
  $unlink = if ($shortcut) { "; Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath '$($shortcut -replace "'", "''")'" } else { '' }
  Write-Host 'To update, run this installer again. To uninstall, close NASC Rooms and the AI chats it opened, then run the line below. It runs undo --all first, which takes out the hooks and files its joins left, since hooks left without the program refuse every tool call in their folder.'
  Write-Host "  & '$quoted\nasc-rooms.exe' undo --all; if (`$?) { Remove-Item -Recurse -LiteralPath '$quoted'; `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', `$true); `$k.SetValue('Path', ((`$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames') -split ';') -ne '$quoted') -join ';', 'ExpandString'); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('Software\Classes\$links', `$false)$unlink }"

  # An npm copy as well? Typing nasc-rooms runs the one whose folder comes first on the PATH a new terminal gets: the
  # computer's, then this account's, both as stored, since this session's can differ.
  $stored = if ($env:NASC_ROOMS_TEST_DIR -and $env:NASC_ROOMS_TEST_PATH) { "$env:NASC_ROOMS_TEST_PATH;$dir" } else { "$([Environment]::GetEnvironmentVariable('Path', 'Machine'));$($parts -join ';')" }
  $folders = @($stored -split ';' | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).Trim(' "').TrimEnd('\') } | Where-Object { $_ })
  $npm = $folders | Where-Object { [IO.File]::Exists("$_\nasc-rooms.cmd") -and [IO.File]::Exists("$_\node_modules\nasc-rooms\package.json") } | Select-Object -First 1
  if ($npm) {
    $first = if (($folders | Where-Object { $_ -in $npm, $dir } | Select-Object -First 1) -eq $npm) { 'the npm copy' } else { 'this program' }
    Write-Host "NASC Rooms is installed twice: this program in $dir, and an npm copy in $npm. In a new terminal, nasc-rooms runs $first."
    Write-Host "To remove the npm copy: npm.cmd uninstall -g nasc-rooms --prefix `"$npm`""
  }
}

# NASC Rooms installer for Windows, for Windows PowerShell 5.1 and PowerShell 7:
#   irm https://rooms.archerionlabs.com/install.ps1 | iex
# It downloads the program for this computer and SHA256SUMS.txt from the latest GitHub release, stops unless
# the two match, installs to %LOCALAPPDATA%\Programs\NASC Rooms and adds that folder to this account's PATH
# when it is missing. No admin rights, and no PowerShell setting is changed. Run it again to update.
# NASC_ROOMS_TEST_BASE and NASC_ROOMS_TEST_DIR are for tests only: another download address, and a folder to
# install to, in which case the PATH is only shown.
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
  $exe = Join-Path $dir 'nasc-rooms.exe'
  $part = "$exe.download"
  $sums = "$exe.sums"

  $made = -not (Test-Path -LiteralPath $dir)
  New-Item -ItemType Directory -Force $dir | Out-Null
  Write-Host "Downloading NASC Rooms for Windows on $arch from $base"
  # GitHub needs TLS 1.2, which Windows PowerShell 5.1 on older Windows leaves off. Put back as it was after.
  $tls = [Net.ServicePointManager]::SecurityProtocol
  try {
    [Net.ServicePointManager]::SecurityProtocol = $tls -bor [Net.SecurityProtocolType]::Tls12
    try {
      Invoke-WebRequest -UseBasicParsing "$base/SHA256SUMS.txt" -OutFile $sums
      Invoke-WebRequest -UseBasicParsing "$base/$name" -OutFile $part
    } catch { throw "Could not download NASC Rooms for this computer from GitHub: $($_.Exception.Message.Trim().TrimEnd('.')). Nothing was installed." }
    $want = @(foreach ($line in Get-Content -LiteralPath $sums) { $hash, $file = $line -split '\s+', 2; if ($file -eq $name) { $hash } })
    if ($want.Count -ne 1 -or (Get-FileHash -Algorithm SHA256 -LiteralPath $part).Hash -ne $want[0]) {
      throw "The download does not match the release's SHA256SUMS.txt, so nothing was installed. Try again later, and if it happens again, tell us: https://github.com/archerionlabs/nasc-rooms/issues"
    }
    $done = if (Test-Path -LiteralPath $exe) { 'Updated' } else { 'Installed' }
    try { Move-Item -Force -LiteralPath $part -Destination $exe }
    catch { throw "Could not replace $exe, most likely because NASC Rooms is running. Close it, with the chats and the server it started, then run this again. ($($_.Exception.Message.Trim()))" }
  } finally {
    [Net.ServicePointManager]::SecurityProtocol = $tls
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $part, $sums
    if ($made -and -not (Get-ChildItem -Force -ErrorAction SilentlyContinue -LiteralPath $dir)) { Remove-Item -ErrorAction SilentlyContinue -LiteralPath $dir }
  }
  Write-Host "$done NASC Rooms at $exe, checked against the release's SHA256SUMS.txt."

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
  Write-Host 'To update, run this installer again. To uninstall, close NASC Rooms and run the line below. It runs undo --all first, which takes out the hooks and files its joins left, since hooks left without the program refuse every tool call in their folder.'
  Write-Host "  & '$quoted\nasc-rooms.exe' undo --all; if (`$?) { Remove-Item -Recurse -LiteralPath '$quoted'; `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', `$true); `$k.SetValue('Path', ((`$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames') -split ';') -ne '$quoted') -join ';', 'ExpandString') }"
}

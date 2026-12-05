# Brings back the PC status push and the self-hosted GitHub Actions runners when they die (4 Dec 2026 autonomy plan,
# step 0). On 30 Nov both died on the Main PC within two minutes of each other and nothing restarted them: the status
# push starts only at logon and the runners only from the Startup folder. The PC job runner has its own watchdog
# (watchdog.ps1); this one covers the other two.
#
# One pass per run, so a scheduled task can run it every few minutes (it is not a loop that would need a watchdog of
# its own). Each pass:
#   1. Status push: when no node process runs status-push.mjs, it starts the status push the same way its scheduled
#      task does: the task's own action, read from the task "WoDX pcq status push" (else the default starter below),
#      started through WMI so it does not belong to this script's process tree.
#   2. GitHub runners: for every runner the Startup entry WoDX-gh-runner.cmd starts (a line
#      start "<title>" /belownormal /min "<dir>\run.cmd"), when no Runner.Listener.exe runs from <dir>, it runs that
#      same start line again through cmd.exe, started through WMI.
#   3. Asks waiting on Ben: runs tools/pcq/asks.mjs check, which sends one alert (a pc-alert issue) for each ask open
#      longer than an hour and, once a day from 08:00 America/New_York, a summary of every open ask.
#   4. Phone: runs tools/pcq/phone-alert.mjs forward, which drops each new pc-alert issue into D:WoDXpcqalerts-out
#      for the approval watcher to send by Telegram.
# Nothing else is started, stopped or changed. Off switches in the pcq folder: service-watchdog-off (whole script),
# status-push-off, gh-runner-off, asks-alert-off, phone-alert-off. Every start, and every pass that finds something down, is logged to
# <pcq>\logs\service-watchdog.log.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\pcq\service-watchdog.ps1 [-DryRun]
#   -DryRun          only report what it would start (exit 0)
#   -ProcessJson     tests: a JSON list of {Name, CommandLine, ExecutablePath} used instead of the running processes
#   -StartupFile, -Base, -StatusStarter   tests: other paths
# Exit 0 when everything is up or was started, 1 when a start failed.
param(
  [switch]$DryRun,
  [string]$ProcessJson = '',
  [string]$StartupFile = '',
  [string]$Base = '',
  [string]$StatusStarter = '',
  [string]$StatusTask = 'WoDX pcq status push'
)
$ErrorActionPreference = 'Continue'
if (-not $Base) { $Base = if (Test-Path 'D:\WoDX\pcq') { 'D:\WoDX\pcq' } elseif ($env:WODX_PCQ_HOME) { $env:WODX_PCQ_HOME } else { 'C:\WoDX\pcq' } }
if (-not $StartupFile) { $StartupFile = Join-Path ([Environment]::GetFolderPath('Startup')) 'WoDX-gh-runner.cmd' }
if (-not $StatusStarter) { $StatusStarter = Join-Path $Base 'gpu-tools\start-status-push-main.ps1' }
$logs = Join-Path $Base 'logs'
$log = Join-Path $logs 'service-watchdog.log'
function Write-Log([string]$m) {
  $line = "$((Get-Date).ToUniversalTime().ToString('o')) $m"
  [Console]::Out.WriteLine($line)  # not Write-Output: Start-Detached's return value must stay a single bool
  if (-not $DryRun -and -not $ProcessJson) { try { New-Item -ItemType Directory -Force $logs | Out-Null; Add-Content -Path $log -Value $line } catch {} }
}
if (Test-Path (Join-Path $Base 'service-watchdog-off')) { Write-Log 'service-watchdog-off found; nothing checked'; exit 0 }

# The processes to look at: the real ones, or the test list
# (Windows PowerShell 5 passes a JSON list on as one object: ForEach-Object unrolls it)
if ($ProcessJson) { $procs = @((Get-Content -Raw $ProcessJson | ConvertFrom-Json) | ForEach-Object { $_ }) }
else { $procs = @(Get-CimInstance Win32_Process | Select-Object Name, CommandLine, ExecutablePath) }

# Starts a command line apart from this script (WMI), as start-runner.ps1 does for the PC job runner
function Start-Detached([string]$cmd, [string]$dir) {
  if ($DryRun -or $ProcessJson) { Write-Log "would start: $cmd"; return $true }
  $r = Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{CommandLine = $cmd; CurrentDirectory = $dir}
  if ($r.ReturnValue -eq 0) { Write-Log "started (process $($r.ProcessId)): $cmd"; return $true }
  Write-Log "could not start (WMI $($r.ReturnValue)): $cmd"; return $false
}
$failed = 0

# 1. The status push
if (Test-Path (Join-Path $Base 'status-push-off')) { Write-Log 'status-push-off found; status push not checked' }
else {
  $push = $procs | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'status-push\.mjs' }
  if (-not $push) {
    Write-Log 'status push: no node process runs status-push.mjs'
    $cmd = $null; $dir = $Base
    if (-not $ProcessJson) {
      try {
        $a = (Get-ScheduledTask -TaskName $StatusTask -ErrorAction Stop).Actions | Select-Object -First 1
        if ($a.Execute) {
          # as Task Scheduler runs it: %VAR% expanded, a program path with spaces quoted
          $exe = [Environment]::ExpandEnvironmentVariables($a.Execute.Trim('"'))
          if ($exe -match '\s') { $exe = "`"$exe`"" }
          $cmd = "$exe $([Environment]::ExpandEnvironmentVariables([string]$a.Arguments))".Trim()
          if ($a.WorkingDirectory) { $dir = [Environment]::ExpandEnvironmentVariables($a.WorkingDirectory) }
        }
      } catch {}
    }
    if (-not $cmd) {
      if (Test-Path $StatusStarter) { $cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$StatusStarter`"" }
      else { Write-Log "status push: no task action and no starter at $StatusStarter; not started"; $failed++ }
    }
    if ($cmd -and -not (Start-Detached $cmd $dir)) { $failed++ }
  }
}

# 2. The GitHub Actions runners the Startup entry starts
if (Test-Path (Join-Path $Base 'gh-runner-off')) { Write-Log 'gh-runner-off found; runners not checked' }
elseif (-not (Test-Path $StartupFile)) { Write-Log "no runner Startup entry at $StartupFile; runners not checked" }
else {
  foreach ($line in Get-Content $StartupFile) {
    if ($line -notmatch '^\s*start\s+"[^"]*".*"(?<run>[^"]+\\run\.cmd)"\s*$') { continue }
    $dirR = Split-Path -Parent $Matches.run
    $listener = $procs | Where-Object { $_.Name -eq 'Runner.Listener.exe' -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith("$dirR\", [StringComparison]::OrdinalIgnoreCase) }
    # a listener whose path this account cannot read (elevated, or another account's) may be this one: never start
    # a second runner beside it
    if (-not $listener) {
      $hidden = $procs | Where-Object { $_.Name -eq 'Runner.Listener.exe' -and -not $_.ExecutablePath }
      if ($hidden) { Write-Log "GitHub runner in ${dirR}: a Runner.Listener.exe with an unreadable path runs; counted as this runner, not started"; continue }
    }
    if ($listener) { continue }
    Write-Log "GitHub runner in ${dirR}: no Runner.Listener.exe runs from it"
    if (-not (Test-Path $Matches.run)) { Write-Log "GitHub runner: $($Matches.run) is missing; not started"; $failed++; continue }
    if (-not (Start-Detached "cmd.exe /c $($line.Trim())" $dirR)) { $failed++ }
  }
}

# 3. Asks waiting on Ben (tools/pcq/asks.mjs check, 5 Dec 2026): one alert for each ask open longer than an hour, and
# the 08:00 America/New_York summary of every open ask. It sends; it starts and stops nothing.
if (Test-Path (Join-Path $Base 'asks-alert-off')) { Write-Log 'asks-alert-off found; asks not checked' }
elseif (-not $ProcessJson) {
  $asks = Join-Path $PSScriptRoot 'asks.mjs'
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not (Test-Path $asks)) { Write-Log "asks: $asks is missing; not checked" }
  elseif (-not $node) { Write-Log 'asks: node.exe not found; not checked'; $failed++ }
  else {
    $askArgs = @($asks, 'check'); if ($DryRun) { $askArgs += '--dry-run' }
    $out = & $node @askArgs 2>&1
    $rc = $LASTEXITCODE
    foreach ($l in @($out)) { if ("$l".Trim()) { Write-Log "asks: $l" } }
    if ($rc -ne 0) { Write-Log "asks: check exited $rc"; $failed++ }
  }
}

# 4. Alerts to Ben's phone (tools/pcq/phone-alert.mjs forward, 5 Dec 2026): each new open pc-alert issue, from any
# PC, becomes one small file in D:\WoDX\pcq\alerts-out, which the approval watcher (rev 6) sends on by Telegram. It
# writes only into that folder; when the folder is missing (watcher not on rev 6) it does nothing.
if (Test-Path (Join-Path $Base 'phone-alert-off')) { Write-Log 'phone-alert-off found; alerts not forwarded' }
elseif (-not $ProcessJson) {
  $fwd = Join-Path $PSScriptRoot 'phone-alert.mjs'
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  if (-not (Test-Path $fwd)) { Write-Log "phone: $fwd is missing; not forwarded" }
  elseif (-not $node) { Write-Log 'phone: node.exe not found; not forwarded'; $failed++ }
  else {
    $fwdArgs = @($fwd, 'forward'); if ($DryRun) { $fwdArgs += '--dry-run' }
    $out = & $node @fwdArgs 2>&1
    $rc = $LASTEXITCODE
    foreach ($l in @($out)) { if ("$l".Trim()) { Write-Log "phone: $l" } }
    if ($rc -ne 0) { Write-Log "phone: forward exited $rc"; $failed++ }
  }
}
exit ([int]($failed -gt 0))

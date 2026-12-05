# Installs the reader watchdog (tools/pcq/reader-watchdog.mjs) on this PC, 5 Dec 2026.
# 1. Copies reader-watchdog.mjs, readers.json and jobs.mjs from this folder into <pcq>\reader-watchdog\, so the task runs
#    a fixed copy that no checkout or reset of a repo clone changes under it. Run this again to update the copy.
# 2. Registers the task "WoDX reader watchdog": every 5 minutes, as the signed-in user (Interactive, like the other
#    WoDX tasks on these PCs, so it can use the user's GitHub sign-in for pc-alert issues), hidden window.
#    It stops while nobody is signed in; the readers themselves run on in session 0.
#    RunLevel Highest: the readers are started elevated (from an admin SSH window), and a limited token cannot read
#    their command lines, so a limited pass saw them all as gone and would have started second copies.
# 3. Runs one dry pass and prints it.
# Run as the PC's own user. Registering may need an admin window (an SSH session to these PCs is one).
#   powershell -NoProfile -ExecutionPolicy Bypass -File install-reader-watchdog.ps1 [-Uninstall]
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$Task = 'WoDX reader watchdog'
$base = if (Test-Path 'D:\WoDX\pcq') { 'D:\WoDX\pcq' } elseif ($env:WODX_PCQ_HOME) { $env:WODX_PCQ_HOME } else { 'C:\WoDX\pcq' }
$dest = Join-Path $base 'reader-watchdog'
if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $Task -Confirm:$false; "removed task $Task" } else { "no task $Task" }
  exit 0
}
$node = @('D:\WoDX\tools\node\node.exe', 'C:\Program Files\nodejs\node.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $node) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { "FAILED: node.exe not found"; exit 1 }
New-Item -ItemType Directory -Force $dest | Out-Null
foreach ($f in 'reader-watchdog.mjs', 'readers.json', 'jobs.mjs') {
  $src = Join-Path $PSScriptRoot $f
  if (-not (Test-Path $src)) { "FAILED: $src not found"; exit 1 }
  Copy-Item $src (Join-Path $dest $f) -Force
}
"copied to ${dest}: reader-watchdog.mjs, readers.json, jobs.mjs (node: $node)"
$script = Join-Path $dest 'reader-watchdog.mjs'
$arg = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"& '$node' '$script' --base '$base'`""
# The token's own name: an SSH session can leave USERDOMAIN and USERNAME empty
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
try {
  $t = Register-ScheduledTask -TaskName $Task -Force `
    -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $dest) `
    -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)) `
    -Settings (New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4) -StartWhenAvailable) `
    -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest)
} catch { "FAILED: $($_.Exception.Message)"; exit 1 }
$state = (Get-ScheduledTask -TaskName $Task).State
"$env:COMPUTERNAME registered: $Task state=$state user=$user"
"--- one dry pass"
& $node $script --base $base --dry-run
exit 0

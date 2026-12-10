param(
    [Parameter(Mandatory = $true)]
    [int]$RootPid
)

# process-tree.ps1 reports memory only; the live-growth benchmark also needs
# CPU seconds to tell incremental reindexing from idle waiting.
$ErrorActionPreference = 'Stop'

$processes = Get-CimInstance Win32_Process
$ids = [System.Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($RootPid)
$changed = $true
while ($changed) {
    $changed = $false
    foreach ($process in $processes) {
        if ($ids.Contains([int]$process.ParentProcessId) -and -not $ids.Contains([int]$process.ProcessId)) {
            [void]$ids.Add([int]$process.ProcessId)
            $changed = $true
        }
    }
}

$live = Get-Process -Id @($ids) -ErrorAction SilentlyContinue
$rows = @()
foreach ($p in $live) {
    $rows += [pscustomobject]@{
        name = $p.ProcessName
        pid = $p.Id
        wsMb = [math]::Round($p.WorkingSet64 / 1MB, 1)
        privateMb = [math]::Round($p.PrivateMemorySize64 / 1MB, 1)
        cpuSec = [math]::Round($p.TotalProcessorTime.TotalSeconds, 2)
    }
}
$rows | ConvertTo-Json -Compress

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::InvariantCulture
try {
    $monitorOs = Get-CimInstance Win32_OperatingSystem
    $monitorSystem = Get-CimInstance Win32_ComputerSystem
    $monitor = @{
        cores = [uint32]$monitorSystem.NumberOfLogicalProcessors
        memoryTotal = [uint64]$monitorOs.TotalVisibleMemorySize * 1024
        memoryAvailable = [uint64]$monitorOs.FreePhysicalMemory * 1024
        uptime = [uint64][Math]::Max(0, ($monitorOs.LocalDateTime - $monitorOs.LastBootUpTime).TotalSeconds)
        details = @{}; disks = @(); networks = @()
    }
    # Every optional provider is isolated; one missing driver must not discard memory/CPU.
    try {
        $monitorProcessors = @(Get-CimInstance Win32_Processor)
        $monitor.details.cpuModel = ($monitorProcessors | Select-Object -First 1).Name
        $monitor.details.cores = [uint64](($monitorProcessors | Measure-Object NumberOfCores -Sum).Sum)
        $monitor.details.sockets = [uint64]$monitorProcessors.Count
        $monitor.details.cpuMhz = ($monitorProcessors | Measure-Object CurrentClockSpeed -Average).Average
        $monitor.details.maxMhz = ($monitorProcessors | Measure-Object MaxClockSpeed -Maximum).Maximum
    } catch {}
    try {
        $monitorCpu = @(Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor)
        $monitorTotal = $monitorCpu | Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1
        if ($null -ne $monitorTotal.PercentProcessorTime) { $monitor.cpu = [Math]::Min(100, [double]$monitorTotal.PercentProcessorTime) }
        $monitor.details.logicalCpus = @($monitorCpu | Where-Object { $_.Name -ne '_Total' } | Select-Object -First 4096 | ForEach-Object {
            @{name = $_.Name; percent = $(if ($null -ne $_.PercentProcessorTime) { [Math]::Min(100, [double]$_.PercentProcessorTime) } else { $null })}
        })
    } catch {}
    try {
        $monitorMemory = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory
        $monitor.details.memoryCached = $monitorMemory.CacheBytes
        $monitor.details.memoryCommitted = $monitorMemory.CommittedBytes
        $monitor.details.memoryCommitLimit = $monitorMemory.CommitLimit
    } catch {}
    try {
        $monitorPages = @(Get-CimInstance Win32_PageFileUsage)
        $monitor.swapTotal = [uint64](($monitorPages | Measure-Object AllocatedBaseSize -Sum).Sum) * 1048576
        $monitor.swapUsed = [uint64](($monitorPages | Measure-Object CurrentUsage -Sum).Sum) * 1048576
    } catch {}
    try {
        if ($env:SystemDrive -match '^[A-Za-z]:$') {
            $monitorVolume = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($env:SystemDrive)'"
            if ($null -ne $monitorVolume.Size -and $null -ne $monitorVolume.FreeSpace) {
                $monitor.diskTotal = [uint64]$monitorVolume.Size
                $monitor.diskUsed = [uint64]$monitorVolume.Size - [uint64]$monitorVolume.FreeSpace
            }
        }
    } catch {}
    try {
        $monitorDrives = @(Get-CimInstance Win32_DiskDrive)
        $monitor.disks = @(Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk | Where-Object { $_.Name -ne '_Total' } | Select-Object -First 32 | ForEach-Object {
            $monitorDisk = $_
            $monitorDrive = $monitorDrives | Where-Object { [string]$_.Index -eq ($monitorDisk.Name -split ' ')[0] } | Select-Object -First 1
            @{
                name = $monitorDisk.Name; model = [string]$monitorDrive.Model; capacity = $monitorDrive.Size
                readRate = $monitorDisk.DiskReadBytesPersec; writeRate = $monitorDisk.DiskWriteBytesPersec
                activePercent = $(if ($null -ne $monitorDisk.PercentDiskTime) { [Math]::Min(100, [double]$monitorDisk.PercentDiskTime) } else { $null })
            }
        })
    } catch {}
    try {
        $monitor.networks = @(Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface | Select-Object -First 64 | ForEach-Object {
            @{ name = $_.Name; rx = $_.BytesReceivedPersec; tx = $_.BytesSentPersec
               speedMbps = $(if ($_.CurrentBandwidth -gt 0) { [uint64]($_.CurrentBandwidth / 1000000) } else { $null }) }
        })
    } catch {}
    try {
        $monitor.details.gpus = @(Get-CimInstance Win32_VideoController | Select-Object -First 16 | ForEach-Object {
            @{ name = $_.Name; driver = [string]$_.DriverVersion }
        })
    } catch {}
    [Console]::WriteLine('#monitor-native')
    [Console]::WriteLine((ConvertTo-Json -InputObject $monitor -Depth 8 -Compress))
} catch {
    [Console]::WriteLine('monitor.sampleUnavailable')
    exit 1
}

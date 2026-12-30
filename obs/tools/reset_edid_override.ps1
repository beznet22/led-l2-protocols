#Requires -Version 5.1
<#
.SYNOPSIS
  Removes the LED EDID override installed by apply_edid_timings.ps1 (restores the
  monitor's factory EDID) and restarts the display driver. Run elevated (self-elevates).
#>
param(
    [string]$MonitorMatch = "NOVE45E",
    [string]$Restart64 = "",
    [switch]$NoPause
)
$ErrorActionPreference = "Stop"

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "Requesting elevation (UAC)..."
    $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-MonitorMatch", $MonitorMatch)
    if ($Restart64) { $argList += @("-Restart64", "`"$Restart64`"") }
    if ($NoPause) { $argList += "-NoPause" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList -Wait
    return
}

function Restart-DisplayDriver {
    if ($Restart64 -and (Test-Path $Restart64)) {
        Write-Host "Restarting display driver via restart64 (screen will flicker)..."
        & $Restart64
        Start-Sleep -Seconds 3
        return
    }
    $disp = Get-PnpDevice -Class Display -PresentOnly -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($disp) {
        Write-Host "Restarting display driver via pnputil (screen will flicker)..."
        & pnputil.exe /restart-device $disp.InstanceId
        Start-Sleep -Seconds 3
    } else {
        Write-Host "No display adapter found to restart; reboot to activate the removal."
    }
}

$monitorKey = Get-ChildItem "HKLM:\SYSTEM\CurrentControlSet\Enum\DISPLAY" |
    Where-Object { $_.PSChildName -like "*$MonitorMatch*" } | Select-Object -First 1
if (-not $monitorKey) { throw "No Enum DISPLAY key matching '$MonitorMatch'" }
$instanceKey = Get-ChildItem $monitorKey.PSPath | Select-Object -First 1
$overridePath = $instanceKey.Name + "\Device Parameters\EDID_OVERRIDE"
$hklmPath = $overridePath -replace '^HKEY_LOCAL_MACHINE', 'HKLM'
& reg.exe delete $hklmPath /f
Write-Host "EDID_OVERRIDE removed."

if (-not $Restart64) { $Restart64 = Join-Path $env:TEMP "opencode\cru\restart64.exe" }
Restart-DisplayDriver
Write-Host "Done."
if (-not $NoPause) { Read-Host "Press Enter to close" }

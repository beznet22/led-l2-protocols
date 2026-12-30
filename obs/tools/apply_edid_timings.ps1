#Requires -Version 5.1
<#
.SYNOPSIS
  One-time setup (run elevated): installs EDID override timings for the LED HDMI
  display so Windows offers 1152x256@60 (9x1 playground) and 2304x512@60 (18x2 wall).
  Runtime layout switching afterwards needs no admin and no driver restart.
.DESCRIPTION
  Reads the monitor's original EDID from the registry, generates EDID_OVERRIDE
  blocks with obs/tools/edid_override.ts (verified byte-for-byte against CRU for
  the timing descriptors), writes them under
  HKLM\SYSTEM\CurrentControlSet\Enum\DISPLAY\<instance>\Device Parameters\EDID_OVERRIDE,
  then restarts the display driver via CRU's restart64.exe.
  Remove the override any time with obs/tools/reset_edid_override.ps1 (or CRU reset-all).
.PARAMETER MonitorMatch
  Substring matching the Enum DISPLAY key, e.g. NOVE45E (NovaStar HDMI EDID).
.PARAMETER Timings
  Comma list w:h:Hz, default 1152:256:60,2304:512:60.
.PARAMETER Restart64
  Path to CRU restart64.exe. Default search: %TEMP%\opencode\cru\restart64.exe.
#>
param(
    [string]$MonitorMatch = "NOVE45E",
    [string]$Timings = "1152:256:60,2304:512:60",
    [string]$Restart64 = "",
    [switch]$NoPause
)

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
        Write-Host "No display adapter found to restart; reboot to activate the override."
    }
}

$ErrorActionPreference = "Stop"

# Self-elevate (HKLM registry writes require admin).
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "Requesting elevation (UAC)..."
    $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"",
        "-MonitorMatch", $MonitorMatch, "-Timings", $Timings)
    if ($Restart64) { $argList += @("-Restart64", "`"$Restart64`"") }
    if ($NoPause) { $argList += "-NoPause" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList -Wait
    return
}

function Find-Bun {
    $candidates = @(
        (Join-Path $env:USERPROFILE ".bun\bin\bun.exe"),
        (Join-Path $PSScriptRoot "..\..\tools\bun.exe"),
        (Join-Path $env:LOCALAPPDATA "LEDWall\tools\bun.exe")
    )
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) { return $candidate }
    }
    $cmd = Get-Command bun -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    throw "bun not found (expected ~/.bun/bin/bun.exe, repo tools/bun.exe, or on PATH)"
}

Write-Host "== LED EDID timing setup =="
$monitorKey = Get-ChildItem "HKLM:\SYSTEM\CurrentControlSet\Enum\DISPLAY" |
    Where-Object { $_.PSChildName -like "*$MonitorMatch*" } | Select-Object -First 1
if (-not $monitorKey) { throw "No Enum DISPLAY key matching '$MonitorMatch'" }
$instanceKey = Get-ChildItem $monitorKey.PSPath | Select-Object -First 1
$deviceParams = Join-Path $instanceKey.PSPath "Device Parameters"
$props = Get-ItemProperty -Path $deviceParams
$edid = $props.EDID
if (-not $edid -or $edid.Length -lt 128) { throw "Original EDID not found under $deviceParams" }
Write-Host "Monitor: $($instanceKey.PSChildName)  EDID: $($edid.Length) bytes"

$tmpBin = Join-Path $env:TEMP "led_edid_orig.bin"
[IO.File]::WriteAllBytes($tmpBin, [byte[]]$edid)

$generator = Join-Path $PSScriptRoot "edid_override.ts"
$compiled = @(
    (Join-Path $PSScriptRoot "..\..\tools\edid-override.exe"),
    (Join-Path $env:LOCALAPPDATA "LEDWall\tools\edid-override.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1
$overrideRegPath = $instanceKey.Name + "\Device Parameters\EDID_OVERRIDE"   # HKEY_LOCAL_MACHINE\...
$tmpReg = Join-Path $env:TEMP "led_edid_override.reg"
if ($compiled) {
    Write-Host "Using compiled EDID generator: $compiled"
    & $compiled emit-reg $tmpBin $overrideRegPath $Timings | Set-Content -Path $tmpReg -Encoding ASCII
} else {
    if (-not (Test-Path $generator)) { throw "Generator not found: $generator (and no compiled edid-override.exe)" }
    & (Find-Bun) run $generator emit-reg $tmpBin $overrideRegPath $Timings | Set-Content -Path $tmpReg -Encoding ASCII
}
if ($LASTEXITCODE -ne 0) { throw "Generator failed" }
Write-Host "Generated override -> $tmpReg"

$hklmPath = $overrideRegPath -replace '^HKEY_LOCAL_MACHINE', 'HKLM'
& reg.exe delete $hklmPath /f 2>$null | Out-Null
& reg.exe import $tmpReg
if ($LASTEXITCODE -ne 0) { throw "reg import failed" }
Write-Host "EDID_OVERRIDE written."

if (-not $Restart64) {
    $Restart64 = Join-Path $env:TEMP "opencode\cru\restart64.exe"
}
Restart-DisplayDriver
Write-Host "Done. HDMI display should now offer: $Timings"
if (-not $NoPause) { Read-Host "Press Enter to close" }

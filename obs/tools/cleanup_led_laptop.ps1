#Requires -Version 5.1
<#
.SYNOPSIS
  One-time cleanup (run with OBS closed): undoes setup_led_laptop.ps1 on this laptop.
  Removes the LED OBS profile + scene collection, resets OBS defaults in user.ini
  to the first remaining profile/collection, and (unless -KeepEdid) removes the
  HDMI EDID override installed by apply_edid_timings.ps1 (elevated, driver restart).
  Repo files (manifest, test media, tools) are NOT deleted.
.PARAMETER KeepEdid
  Keep the EDID timings (1152x256 / 2304x512) installed; skip registry removal.
.PARAMETER DryRun
  Print what would be removed, change nothing.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File obs\tools\cleanup_led_laptop.ps1 -DryRun
  powershell -ExecutionPolicy Bypass -File obs\tools\cleanup_led_laptop.ps1
#>
param(
    [switch]$KeepEdid,
    [switch]$DryRun,
    [string]$Restart64 = ""
)
$ErrorActionPreference = "Stop"

if (Get-Process obs64 -ErrorAction SilentlyContinue) {
    throw "OBS is running. Close OBS first (File > Exit), then run this again."
}

$obsBasic = Join-Path $env:APPDATA "obs-studio\basic"
$profileDir = Join-Path $obsBasic "profiles\LED_Wall_2304x512"
$collectionFile = Join-Path $obsBasic "scenes\LED_18x2_2304x512_RGB_v3_Master.json"
$userIni = Join-Path $env:APPDATA "obs-studio\user.ini"

Write-Host "== LED laptop cleanup =="
if ($DryRun) { Write-Host "(DryRun: nothing will be changed)" }

# 1) Remove profile + collection files.
foreach ($target in @($profileDir, $collectionFile, "$collectionFile.bak")) {
    if (Test-Path $target) {
        Write-Host "Remove: $target"
        if (-not $DryRun) { Remove-Item $target -Recurse -Force }
    } else {
        Write-Host "Absent (skip): $target"
    }
}

# 2) Reset OBS defaults in user.ini if they point at the LED profile/collection.
if (Test-Path $userIni) {
    $remainingProfiles = @()
    if (-not $DryRun) {
        $remainingProfiles = Get-ChildItem (Join-Path $obsBasic "profiles") -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.PSChildName }
    } else {
        $remainingProfiles = Get-ChildItem (Join-Path $obsBasic "profiles") -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.PSChildName -ne "LED_Wall_2304x512" } | ForEach-Object { $_.PSChildName }
    }
    $remainingScenes = @()
    if (-not $DryRun) {
        $remainingScenes = Get-ChildItem (Join-Path $obsBasic "scenes") -Filter *.json -ErrorAction SilentlyContinue |
            Where-Object { $_.BaseName -ne "LED_18x2_2304x512_RGB_v3_Master" } | ForEach-Object { $_.BaseName }
    } else {
        $remainingScenes = Get-ChildItem (Join-Path $obsBasic "scenes") -Filter *.json -ErrorAction SilentlyContinue |
            Where-Object { $_.BaseName -ne "LED_18x2_2304x512_RGB_v3_Master" } | ForEach-Object { $_.BaseName }
    }
    $fallbackProfile = if ($remainingProfiles) { $remainingProfiles[0] } else { "Untitled" }
    $fallbackScene = if ($remainingScenes) { $remainingScenes[0] } else { "Untitled" }

    $ini = [IO.File]::ReadAllText($userIni)
    $newIni = $ini
    $newIni = $newIni -replace '(?m)^Profile=LED_Wall_2304x512$', "Profile=$fallbackProfile"
    $newIni = $newIni -replace '(?m)^ProfileDir=LED_Wall_2304x512$', "ProfileDir=$fallbackProfile"
    $newIni = $newIni -replace '(?m)^SceneCollection=LED_18x2_2304x512_RGB_v3_Master$', "SceneCollection=$fallbackScene"
    $newIni = $newIni -replace '(?m)^SceneCollectionFile=LED_18x2_2304x512_RGB_v3_Master\.json$', "SceneCollectionFile=$fallbackScene.json"
    if ($newIni -ne $ini) {
        Write-Host "user.ini defaults -> Profile=$fallbackProfile SceneCollection=$fallbackScene"
        if (-not $DryRun) { [IO.File]::WriteAllText($userIni, $newIni, [Text.UTF8Encoding]::new($false)) }
    } else {
        Write-Host "user.ini defaults unchanged (not pointing at LED profile/collection)."
    }
}

# 3) EDID override removal (elevated helper; includes driver restart).
if ($KeepEdid) {
    Write-Host "Keeping EDID timings (-KeepEdid)."
} elseif ($DryRun) {
    Write-Host "Would run reset_edid_override.ps1 (elevated): remove EDID_OVERRIDE + restart driver."
} else {
    $resetScript = Join-Path $PSScriptRoot "reset_edid_override.ps1"
    $resetArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$resetScript`"", "-NoPause")
    if ($Restart64) { $resetArgs += @("-Restart64", "`"$Restart64`"") }
    Write-Host "Removing EDID override (approve UAC; screen will flicker)..."
    Start-Process powershell.exe -Verb RunAs -ArgumentList $resetArgs -Wait
}

Write-Host "Cleanup done. OBS defaults restored; repo files untouched."

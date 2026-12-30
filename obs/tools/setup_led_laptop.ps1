#Requires -Version 5.1
<#
.SYNOPSIS
  One-time setup for a new laptop: installs the LED profile + scene collection
  from this repo so OBS works like the blueprint (operator names, hotkeys F1-F12
  and Ctrl+1-6, border styles, test media paths rewritten to this machine).
.DESCRIPTION
  OBS must be CLOSED while this runs. Steps:
   1. Copies obs/profile_LED_Wall_2304x512_basic.ini to the OBS profiles folder
      (seeded from your existing default profile when one exists).
   2. Copies obs/LED_18x2_2304x512_RGB_v3_fixed.json into the OBS scenes folder,
      rewriting test-media absolute paths to this repo's location.
   3. With -WithEdid: also applies the 1152x256 + 2304x512 HDMI timings
      (calls apply_edid_timings.ps1; needs admin + CRU restart64.exe, script self-elevates).
  Afterwards, in OBS: select profile LED_Wall_2304x512 and scene collection
  LED_18x2_2304x512_RGB_v3_Master, bind Camera (choose your webcam/ATEM device in
  Source Properties) and Scripture (choose the EasyWorship NDI source name),
  then open the Small Wall Test projector on the HDMI screen. Done.
.PARAMETER WithEdid
  Also install the HDMI EDID timings (one-time, needs admin).
.PARAMETER Restart64
  Path to CRU restart64.exe (only with -WithEdid).
#>
param(
    [switch]$WithEdid,
    [string]$Restart64 = ""
)
$ErrorActionPreference = "Stop"

if (Get-Process obs64 -ErrorAction SilentlyContinue) {
    throw "OBS is running. Close OBS first (File > Exit), then run this again."
}

$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$obsBasic = Join-Path $env:APPDATA "obs-studio\basic"
$profileDir = Join-Path $obsBasic "profiles\LED_Wall_2304x512"
$scenesDir = Join-Path $obsBasic "scenes"
New-Item -ItemType Directory -Force -Path $profileDir, $scenesDir | Out-Null

# 1) Profile: seed from an existing profile if present, then template basic.ini.
$existingProfile = Get-ChildItem (Join-Path $obsBasic "profiles") -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
if ($existingProfile -and $existingProfile.FullName -ne $profileDir) {
    Get-ChildItem $existingProfile.FullName -File | Where-Object { $_.Name -notlike "*.bak" } | ForEach-Object {
        Copy-Item $_.FullName (Join-Path $profileDir $_.Name) -Force
    }
    Write-Host "Seeded profile files from $($existingProfile.Name)"
}
$template = Join-Path $repoRoot "obs\profile_LED_Wall_2304x512_basic.ini"
Copy-Item $template (Join-Path $profileDir "basic.ini") -Force
Write-Host "Profile installed: $profileDir"

# 2) Scene collection with local test-media paths.
$srcManifest = Join-Path $repoRoot "obs\LED_18x2_2304x512_RGB_v3_fixed.json"
$localMedia = (Join-Path $repoRoot "obs\test_media") + "\"
$json = [IO.File]::ReadAllText($srcManifest)
$json = $json.Replace("C:\Users\Public\led-l2-protocols\obs\test_media\", $localMedia)
$dstManifest = Join-Path $scenesDir "LED_18x2_2304x512_RGB_v3_Master.json"
[IO.File]::WriteAllText($dstManifest, $json, [Text.UTF8Encoding]::new($false))
Write-Host "Scene collection installed: $dstManifest"

# 3) Optional EDID timings (elevated helper does its own elevation).
if ($WithEdid) {
    $edidScript = Join-Path $PSScriptRoot "apply_edid_timings.ps1"
    $edidArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$edidScript`"")
    if ($Restart64) { $edidArgs += @("-Restart64", "`"$Restart64`"") }
    Write-Host "Applying HDMI EDID timings (approve the UAC prompt; screen will flicker)..."
    Start-Process powershell.exe -Verb RunAs -ArgumentList $edidArgs -Wait
}

Write-Host ""
Write-Host "Setup complete. Now:"
Write-Host " 1. Open OBS -> Profile: LED_Wall_2304x512"
Write-Host " 2. Scene Collection: LED_18x2_2304x512_RGB_v3_Master"
Write-Host " 3. Camera source -> Properties -> pick your webcam/ATEM device"
Write-Host " 4. Scripture source -> Properties -> pick the EasyWorship NDI name"
Write-Host " 5. Projector: Small Wall Test scene -> Fullscreen Projector -> HDMI screen"

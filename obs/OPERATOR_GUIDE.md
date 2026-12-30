# Operator Guide — LED Wall (OBS)

Simple guide for everyday service use. No engineering knowledge needed.

## What you see on the wall

The wall has **3 zones** (left, center, right):

| Zone | What can show |
|---|---|
| Left | Camera, Scripture, or Moving backdrop |
| Center | Camera, Scripture, or Church branding loop |
| Right | Camera, Scripture, or Moving backdrop |

A glowing **border frame** goes around the whole wall. You can change its style.

## Before the service (checklist)

1. Turn on the NovaStar LED processor.
2. Set **SCALE** on the processor:
   - Small test wall (9 cabinets in one row): **SCALE ON**
   - Full wall (18 × 2 cabinets): **SCALE OFF**
3. Open **OBS Studio** on Desktop 2.
   - Profile: `LED_Wall_2304x512`
   - Scene Collection: `LED_18x2_2304x512_RGB_v3_Master`
4. The LED projector should already be open on the HDMI screen.
   It shows the **Small Wall Test** scene, which mirrors **Main Service**
   (same picture, made for the small 9×1 test wall).
   If the wall is black, see *Troubleshooting* below.
5. Click the OBS window once so hotkeys work (keys only work when OBS is the active window).

## Everyday keys

### Zones (what shows in each zone)

| Key | Left zone | Key | Center zone | Key | Right zone |
|---|---|---|---|---|---|
| F1 | Camera | F4 | Camera | F7 | Camera |
| F2 | Scripture | F5 | Scripture | F8 | Scripture |
| F3 | Backdrop only | F6 | Branding only | F9 | Backdrop only |

One keypress sets that zone. It hides the other two in the same zone automatically.

### Put any source in any zone (manual)

Every zone also contains **all** sources (Camera, Scripture, Backdrop Video,
Branding Video, Center Video, Full Wall Loop), hidden until you show them:

1. In the OBS **Scenes** list, click the zone you want (**Left Zone**, **Center Zone**, or **Right Zone**).
2. In the **Sources** list below, click the **eye icon** next to any source to show or hide it in that zone.
3. Drag a shown source in the preview to move it; drag its corners to resize. (Careful: the F-keys only reset show/hide, not position or size.)
4. Click **Main Service** in the Scenes list when done.

The F-keys above still work for the standard choices and only change the
three standard sources in that zone. Sources you showed manually stay shown
until you hide them with the eye icon.

### Whole-wall scenes

| Key | Scene | What it is |
|---|---|---|
| F10 | Main Service | Normal 3-zone service |
| F11 | Wide Video | Big center video (announcements, sermon clips) |
| F12 | Full Wall Picture | One picture across the whole wall (countdown, walk-in) |

In OBS the scenes are named: **Main Service**, **Wide Video**, **Full Wall Picture**, **Left Zone**, **Center Zone**, **Right Zone**, **Border Frame**, **Small Wall Test**. Sources are named: **Camera**, **Scripture**, **Backdrop Video**, **Branding Video**, **Center Video**, **Full Wall Loop**.

### Border styles

| Key | Border look | Good for |
|---|---|---|
| Ctrl+1 | Walking line, slow | Prayer, quiet moments |
| Ctrl+2 | Walking line, fast | Praise, celebration |
| Ctrl+3 | Breathing colors (default) | Normal service |
| Ctrl+4 | Royal gold breathing | Preaching |
| Ctrl+5 | Steady clean frame | Announcements |
| Ctrl+6 | Border OFF | Plain picture |

The border always sits on the wall edge. A small colored light travels along it in styles 1–2; the frame itself stays white.

## Service recipes (press in order)

### Praise (camera wings, lyrics center)

`F10` → `F1` → `F5` → `F7` → `Ctrl+2`

### Preaching (scripture wings, camera center)

`F10` → `F2` → `F4` → `F8` → `Ctrl+4`

### Prayer / ambient (backdrops + branding)

`F10` → `F3` → `F6` → `F9` → `Ctrl+1`

### Welcome / offering (branding center)

`F10` → `F3` → `F6` → `F9` → `Ctrl+5`

### Announcement video (wide center picture)

1. Press `F11` (Wide scene goes to Preview).
2. On the ATEM switcher or OBS, take Preview to Program.
   (For the LED screen: right-click the OBS preview → *Fullscreen Projector (Preview)* → HDMI screen.)

### Countdown / walk-in (full wall)

1. Press `F12`.
2. Take Preview to Program (same as above for the LED screen when needed).

## Camera selection

The ATEM Mini Pro buttons **1–4** choose the camera angle.
OBS shows whatever camera is live on the ATEM. No OBS change needed.

## Troubleshooting

| Problem | What to do |
|---|---|
| A zone is black | Press the correct F-key for that zone (table above). If still black, that source has no signal: camera = check ATEM; scripture = check FreeShow is running; backdrop/branding = check the media file is set. |
| Keys do nothing | Click the OBS window first, then press the key again. |
| Border looks wrong | Press `Ctrl+3` to reset to the default breathing border. |
| No picture on LED at all | Check: OBS projector open? HDMI cable in? NovaStar SCALE correct for the wall size (ON = 9×1 test wall, OFF = full 18×2)? Windows HDMI resolution must be **2304×512 @ 60 Hz**. |
| Picture is cut off (right/bottom missing) | SCALE is OFF but wall config is the small one — turn SCALE ON. Or picture only fills part of the wall — check the two rows above in reverse. |
| Scripture black but camera/backdrop fine | FreeShow is not running or its web output is off. Start FreeShow, wait a few seconds, check the Scripture source in OBS. |
| Backdrop/branding black after showing camera for a while | Press the backdrop/branding key again, or switch scene away (F11) and back (F10). Short clips can finish while hidden. |
| Camera black (capture card feed) | The feed comes from the other laptop: check its HDMI cable into the capture card, Windows display set to **Extend** at 1920×1080, and OBS **Fullscreen Projector** open on that HDMI screen. On this laptop the Camera source is “USB3.0 HD Video Capture”. |

## Going home (shutdown)

1. Optional: `Ctrl+6` to turn the border off.
2. Close OBS with **File → Exit** (always close properly — do not just power off).
3. Put the NovaStar processor to standby/off.

## Notes for the engineer (not needed daily)

### New laptop — one-time setup (about 5 minutes)

Easiest: download `install.cmd` from the GitHub release (or unzip the release
zip anywhere) and double-click it. It fetches/extracts everything else itself
(bundled bash included) and opens the setup menu. Close OBS first if asked.
The same menu lives on the desktop afterwards as three buttons:
**LED Wall Update** (download latest release, backup, reinstall) ·
**LED Wall Reset - Install** (scratch-fresh, asks you to type RESET) ·
**LED Wall Uninstall**. Manual equivalent if scripting is unavailable:

1. Install OBS Studio and Bun. Copy this repo folder to the laptop.
2. Close OBS. Run (PowerShell):
   `obs\tools\setup_led_laptop.ps1 -WithEdid`
   - This installs the OBS profile (2304×512) and the scene collection
     (`LED_18x2_2304x512_RGB_v3_Master.json`) with operator names Main Service /
     Wide Video / Full Wall Picture / Left, Center, Right Zone / Border Frame /
     Small Wall Test, hotkeys F1–F12 and Ctrl+1–6 already wired.
   - `-WithEdid` also installs the HDMI timings (1152×256 and 2304×512).
     Needs CRU's `restart64.exe` and one UAC approval; screen flickers once.
     (Or import the manifest manually: OBS → Scene Collection → Import →
     `obs/LED_18x2_2304x512_RGB_v3_fixed.json`, and set profile video to 2304×512 @ 60.)
3. Open OBS, choose profile **LED_Wall_2304x512** and the LED scene collection.
4. Bind the two hardware sources once (right-click → Properties):
   **Camera** → your ATEM Mini Pro USB / webcam device (1920×1080 works for ATEM);
   **Scripture** → already set to the FreeShow web output
   (`http://192.168.1.153:4747/output/...`). If FreeShow moves to another
   computer/address, update the web address in the Scripture source properties.
5. Open the **Small Wall Test** projector on the HDMI screen.
   Set NovaStar SCALE: ON for 9×1 test wall, OFF for full 18×2 wall.

After this, the laptop behaves exactly like this guide. Test videos bound in
OBS (`obs/test_media/`) are placeholders — replace with real church media:
right-click the source → Properties → Browse.
Details and rationale: `OBS_VERIFICATION.md`.

### Remove from a laptop (cleanup)

Double-click **LED Wall Uninstall** on the desktop (or `install.cmd` →
Uninstall). Manual equivalent: close OBS, then run
`obs\tools\cleanup_led_laptop.ps1` (add `-DryRun` to preview, `-KeepEdid`
to keep the HDMI timings). Either way it removes the LED profile + scene
collection and desktop buttons, restores OBS defaults, and can remove the
EDID override. Repo files are not deleted.

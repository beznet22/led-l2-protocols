# OBS Blueprint Verification & Fix Report (18×2 LED Wall)

Baseline: `LED_18x2_OBS_Workflow_Blueprint-v3.md` + `manifests/legacy/LED_18x2_2304x512_RGB_v3.json` (unchanged).
Corrected deliverable: **`LED_18x2_2304x512_RGB_v3_fixed.json`** (OBS 33-saved scene collection, hotkeys wired).
Verified live on OBS Studio **33.0.3** via agentic-obs MCP (see below), 2026-12-30.

## agentic-obs installation

- Release **v2.0.2** `agentic-obs_2.0.2_windows_x86_64.zip`, SHA-256 verified against `checksums.txt`
  (`c8c956e9…eae1a2`).
- Installed: `%LOCALAPPDATA%\Programs\agentic-obs\agentic-obs.exe` (added to user PATH).
- OBS WebSocket: `127.0.0.1:4455`, auth disabled on this machine → no keyring/password step needed;
  `agentic-obs doctor` reports `[OK] obs:default — OBS 33.0.3 / ws 5.7.6`.
- OpenCode MCP registration (global): `~/.config/opencode/opencode.jsonc` → `mcp.servers.agentic-obs`
  local command `agentic-obs.exe serve --web=false`. Run `/reload` in OpenCode (or restart the
  session) to connect it; verify with `/mcps` or `obs_status`.
- Pre-change backup of the whole OBS config: `%USERPROFILE%\led-obs-backups\obs-studio_20261230_091949`.

## Dedicated OBS profile / collection (existing Untitled untouched)

- Profile: **`LED_Wall_2304x512`** (`%APPDATA%\obs-studio\basic\profiles\LED_Wall_2304x512\basic.ini`,
  copied from Untitled with Video = 2304×512 base/output @ 60 fps).
- Scene collection: **`LED_18x2_2304x512_RGB_v3_Master`**
  (`%APPDATA%\obs-studio\basic\scenes\LED_18x2_2304x512_RGB_v3_Master.json`) — this is the live copy;
  the repo `*_fixed.json` is its snapshot.
- Launch (working directory matters, see Gotchas):
  `obs64.exe --profile LED_Wall_2304x512 --collection LED_18x2_2304x512_RGB_v3_Master`
  with cwd `C:\Program Files\obs-studio\bin\64bit`.
- Note: OBS wrote the LED profile/collection as the last-used defaults in `user.ini`.
  To return to the old default, set `Profile=Untitled`, `ProfileDir=Untitled`,
  `SceneCollection=Untitled`, `SceneCollectionFile=Untitled.json` in `user.ini` (OBS closed),
  or pick Untitled in the UI. The Untitled profile/collection files were never modified.
- `AlwaysOnTop` was set true per blueprint §4B, then set back to **false** at the operator's
  request (OBS kept covering other windows). Re-enable via Settings → General →
  "Make projectors always on top" when running the wall.

## Audit results (as-shipped v3 manifest)

| Check | Result |
|---|---|
| 7 scenes / 18 sources, scene order, CURRENT = MAIN_3_Zone_Mix | ✅ |
| Zone item geometry 768×512 @ 0/768/1536, ALT bounds 910×512 @697 | ✅ (read-back via GetSceneItemTransform) |
| Border controller nested + locked in all master scenes | ✅ (`sceneItemLocked=true`) |
| 5 browser border styles render (data: URI HTML) | ✅ screenshots: walk-slow chase, gold breath, off (blank) |
| Global hotkeys F1–F12, Ctrl+1–5 | ❌ **every `hotkeys` array empty in v3** — FIXED (below) |
| Nested zone geometry in MAIN | ❌ **broken as drawn** — FIXED (below) |
| "Scale to outer bounds" (`bounds_type 2`) | ⚠️ mislabelled — OBS enum 2 = `OBS_BOUNDS_SCALE_INNER`, 3 = OUTER. Inner is actually correct here (16:9 fits 768×432 inside the zone; EW bounds 768×432 @ y40) |
| Profile video 2304×512@60, projector-on-top | ⚠️ not in manifest (lives in profile/`user.ini`) — set in dedicated profile |
| ATEM / EasyWorship NDI / media sources bound | ❌ placeholders by design (empty device/name/files) — manual step remaining |
| Embedded border HTML: minified variant of §6, body classes `m1`–`m5`, 6 buttons, Ctrl listeners | ✅ renders; HTML-internal Ctrl keys only work while Interact window focused (expected) |

### Nested-geometry bug (proven with test images)

All scenes share the 2304×512 canvas. Giving the MAIN zone items 768×512 bounds
(`SCALE_INNER`) scales each whole subscene canvas into ⅓ width — screenshot test with
red/green/blue 768×512 images in the subscenes showed three ~256px blocks, not thirds.
**Fix:** MAIN zone items use native nesting (`bounds_type 0`, scale 1, top-left, x=0/768/1536);
each subscene's items occupy only its own 768 slice, so the thirds compose exactly.
Re-screenshot: perfect red|green|blue thirds. Test sources removed afterwards.

## Fixes applied (in `*_fixed.json`)

1. **Hotkeys wired** (`obs/tools/legacy/fix_manifest.ts` stage-1 geometry + `obs/tools/legacy/apply_hotkeys.ts` on the
   OBS-saved collection; a physical key fires every binding attached to it):
   - `OBSBasic.SelectScene`: F10 MAIN, F11 ALT_Wide, F12 ALT_Full.
   - Zone recipes: F1/F2/F3 Left (ATEM/EW/backdrop), F4/F5/F6 Center (ATEM/EW/branding),
     F7/F8/F9 Right (ATEM/EW/backdrop) — show one, hide the other two.
   - Border: Ctrl+1…5 show style, hide rest; **Ctrl+6 = Off** (hide all). Blueprint only
     promised Ctrl+1–5 globally; Ctrl+6 matches the HTML/Interact bar.
2. **MAIN nested items**: `bounds_type 0`, native scale (see above).
3. Explicit `bounds_type 2 / bounds_align 0` added to border-controller items and ALT nested
   border items (native size = bounds, harmless).
4. Plugin artifact removed from the repo snapshot: the vertical-canvas plugin auto-creates a
   hidden "Vertical Scene" + "Aitum Vertical" canvas in every collection OBS saves (not in
   `scene_order`; ignore or delete in GUI).

Hotkey proof (physical key events sent to OBS, state read back via websocket):
F2 → Left = EW only · F1 → Left = ATEM only · Ctrl+4 → Gold only ·
Ctrl+6 → border off · F11 → Preview = ALT_Wide (Program unchanged) · F10 → Preview = MAIN.
(An initial patcher bug dropped accumulated hide-bindings; caught by the F2 test — ATEM stayed
visible — and fixed by accumulating bindings per action.)

## Remaining manual steps (hardware-dependent, cannot be verified headless)

1. Bind `ATEM_Live_Camera` (Blackmagic USB webcam device), `EasyWorship_NDI` (NDI source name),
   and the four media files (`Zone_Motion_Backdrop`, `Center_Branding_Loop`, `Wide_Center_Video`,
   `Full_UltraWide_Loop`).
2. Windows display: Extend, NovaStar output at 2304×512 (or closest EDID), NovaStar `SCALE` OFF.
3. Fullscreen Projector (Preview) → NovaStar display for live output.
4. Optional: delete the plugin's "Vertical Scene" if it appears in the scene list.

## ATEM Mini Pro headless tests (2026-12-30, Flow A only)

Headless path **proven** — no ATEM Software Control GUI installed:
`guycochran/atem-mcp-server` (58 tools on the NRK `atem-connection` protocol)
built with Bun at `%LOCALAPPDATA%\Programs\atem-mcp-server`, registered in
OpenCode as MCP server `atem` (`ATEM_HOST=172.30.214.29`, the direct
laptop↔ATEM /30 Ethernet link, adapter "Ethernet 9"). Bun runtime works
(atem-connection UDP); Node not required.

Verified via MCP + OBS screenshot evidence (`obs/test_media/screenshots/atem_*`):
switching & rapid cuts ✓ · transitions Mix/Dip/Wipe/DVE/FTB with custom
rates ✓ · DSK lower-third and logo bug ✓ · media-player full-frame
background ✓. Media-pool uploads and player still selection are **not** in
the MCP server; done headlessly via `obs/tools/atem_media_stills.ts`
(direct `uploadStill` with a small built-in PNG→RGBA decoder; uploads of
atem_lower_third/bug/background stills verified visually).
Macros: none defined on the switcher (`atem_list_macros` empty) — recording
needs the GUI; scripted MCP/direct-API sequences are the headless template
mechanism. SuperSource/Fairlight tools in the MCP server don't apply to
the Mini Pro (Classic audio mixer only).

**Streaming tested 2026-12-30 (headless, after LAN discovery):** the ATEM's
rear Ethernet is on the Starlink LAN at **192.168.1.37** (found by subnet
sweep + atem-connection probe; the 172.30.214.29 address is its USB-C gadget
interface). Headless key entry works: `setStreamingService({key})` via
`obs/tools/atem_stream_test.ts` (key read from
`%LOCALAPPDATA%\atem\stream_key.txt`, never printed/logged; service preset
already in switcher: YouTube RTMPS, bitrates [6M, 9M] bps, audio 128k).
60 s live test on Camera 2 program: state streaming, error 0 throughout,
encoding bitrate stable ~5.8–6.2 Mbps (avg 6.03), **but cacheUsed climbed
3%→54% over the minute** — upstream (Starlink) bandwidth is at/below the
encoder rate; at that trend the buffer would fill in ~2 min. For real
services use Streaming Medium (4.5–7 Mb/s) or Low and watch cacheUsed.
Stream stopped cleanly. No GUI was needed at any point. LED path unchanged
throughout (laptop → NovaStar 2304×512). Preset then switched headlessly to
Streaming Medium [4500000, 7000000] bps (`atem_stream_test.ts preset`),
verified by readback; a 60 s retest at Medium is the remaining check.

## EDID timing automation prototype (2026-12-30) — CRU replication

Goal: plug-and-play layout switching without per-laptop GUI hacks. CRU's GUI can't be
automated reliably (elevated window blocks synthesized input), so we replicate what
CRU *writes*: EDID override blocks under
`HKLM\SYSTEM\CurrentControlSet\Enum\DISPLAY\<id>\Device Parameters\EDID_OVERRIDE`.

- `obs/tools/edid_override.ts` — pure generator. Timing descriptors use CRU's
  "Exact" porch values copied from the monitor's preferred (1920×1080) timing
  (88/44/148, 4/5/36, +/+ polarities) with clock = ceil(milliHz·HTotal·VTotal/10⁷)
  in 10 kHz units (CRU `DetailedResolutionClass.cpp`). Layout mirrors CRU:
  timing replaces the first non-timing/non-name base descriptor, original CTA
  blocks verbatim, one new minimal CTA block carrying all custom timings.
  **Verified against a manual CRU 1.5.3 edit: the custom CTA block is
  byte-identical; base block differs only in the established-timings byte
  (CRU regenerates it) and the CTA block only in image-size bytes of an
  unrelated stock timing — cosmetic fields Windows ignores for mode enumeration.**
- `obs/tools/apply_edid_timings.ps1` — one-time elevated setup: reads the
  monitor's factory EDID, generates overrides for `1152:256:60,2304:512:60`,
  writes the registry, restarts the driver via CRU `restart64.exe`.
  `obs/tools/reset_edid_override.ps1` removes the override (+ restart).
- Verified live: after applying our generated override + driver restart, Windows
  enumerates 1152×256@60 and 2304×512@60 on the HDMI output. **Driver restart
  renumbers displays** (DISPLAY2→DISPLAY6/7 here) — always re-resolve by screen
  bounds, never by index.
- **NovaStar acceptance (Nova ProHD, HDMI input):** 1152×256@60 (25.87 MHz) is
  **rejected** (no picture with SCALE off; OSD falls back to reading 1080p60).
  2304×512@60 (86.36 MHz) is accepted. Working playground combination:
  HDMI **2304×512@60** + NovaStar screen config **1152×256 (9×1)** + **SCALE ON**
  (fit) → border truly edge-to-edge on the physical wall (screenshot + visual
  confirmed). SCALE OFF at 2304×512 input = 1:1 crop (content cut right/bottom
  on the 9×1 wall) — correct for the full 18×2 wall with its 2304×512 config.
- Runtime layout switching therefore needs **no admin/driver restart**: set the
  HDMI mode (1152×256 not needed; keep 2304×512 for both layouts), switch the
  NovaStar screen config (9×1 ↔ 18×2) and SCALE (on ↔ off) per physical wall,
  switch OBS scene (`TEST_9x1_Playground` ↔ `MAIN_3_Zone_Mix`). The future
  layout-card UI (OBS plugin dock or companion dashboard) automates exactly
  these three switches; EDID generation stays a one-time setup step.

## Live 3-zone operation test with real content (2026-12-30)

Test media in `obs/test_media/` (downloaded/generated, bindings use absolute paths —
rebind on another laptop): `backdrop_bbb.mp4` + `branding_sintel.mp4` (10 s 720p
samples via test-videos.co.uk), `still_ledwall*.jpg` (picsum), `scripture_sim.png`
(generated lyrics-style image). Evidence screenshots: `obs/test_media/screenshots/`.

Bindings applied to the live collection: `Zone_Motion_Backdrop`→BBB (looping),
`Center_Branding_Loop`→Sintel (looping), `Wide_Center_Video`→BBB,
`Full_UltraWide_Loop`→Sintel, `ATEM_Live_Camera`→HP True Vision HD Camera
(dshow `video_device_id` copied from the Untitled collection; `res_type: 0`
device-default — explicit 1920×1080 failed format negotiation).
EasyWorship NDI remains unbound (no EasyWorship on this machine); scripture
recipe was simulated with a temporary `TEST_Scripture_Sim` image input synced
to the EW items' visibility, then removed (cleanup verified).

Rounds (all via real hotkeys + state read-back + screenshots):
ambient **F3/F6/F9 + Ctrl+2** ✓ · scripture **F2/F5/F8** (+sim) ✓ ·
camera **F1/F4/F7** with live webcam in all zones ✓ · ALT Wide/Full render
only once the scene is in Program (media inputs activate then) ✓.
Operator-requested design changes applied: border CSS `inset: 4px → 0`
(flush to canvas edge); **12 px content padding** inside the border
(zone items 744×488 @12,12; EW 744×408 @12,52; Wide 886×488 @709,12;
Full 2280×488 @12,12); ALT Wide/Full items switched to `OBS_BOUNDS_STRETCH`
(they letterboxed with SCALE_INNER); chase styles 1–2 now draw a **white
base frame with a short rotating comet segment** (was a full-spectrum
gradient ring that read as a static coloured frame; the momentary "thick
bottom" was the comet passing that edge). Deviation from blueprint §3
geometry — recorded here as operator-approved.

Automation caveat found: synthetic hotkey sends need OBS focused in this
session, and rapid multi-key sequences can drop keys — send singly with
focus asserted (physical operator presses are unaffected).

Hardware bindings live-tested (2026-12-30): **Camera** = Blackmagic ATEM Mini
Pro USB (`Blackmagic Design` dshow, MJPEG 1920×1080, `res_type: 1`) — shows
live ATEM feed in zone recipes F1/F4/F7. **Scripture** = FreeShow web output
converted in-place from NDI to `browser_source` (same UUID/items/hotkeys,
file edit while OBS closed): URL
`http://192.168.1.153:4747/output/index.html?local=1&key=...&church=local`
768×432. Requested live layout verified by screenshot: Camera wings +
Scripture over Branding in center (`round12_cam_scripture_backdrop.png`).
Note: no single F-key produces scripture+backdrop together — recipes are
exclusive per zone (F5 = scripture only); the combo was set directly.

Any-source-any-zone (2026-12-30): every zone scene now also carries the
non-standard sources as hidden items (Left +Branding/Center Video/Full Wall
Loop, Center +Backdrop/Center Video/Full Wall Loop, Right +Branding/Center
Video/Full Wall Loop) at padded zone bounds, so operators can toggle any
source in any zone from the Sources dock; F-key recipes still govern only
the standard trio per zone. Camera source re-bound from ATEM USB to a
USB3.0 capture card (VID_EBA4&PID_7588, 1920×1080@60 MJPEG) fed by the other
laptop's OBS HDMI projector — card negotiates cleanly but showed black
frames until that laptop outputs signal (verified by log: no decode errors,
black frames = no HDMI lock on the card input side).

Media-source gotcha: short looping clips that end while their item is hidden
by a recipe stay **ENDED** and show blank when re-shown (item visibility
toggle does not restart them). Mitigations applied: `restart_when_active:
true` on all media inputs (restarts on scene/program reactivation — verified
by switching Program away/back) and recovery by re-applying input settings
with a changed path string (forces reload). Prefer long loops for real
service content; if a zone goes blank, switch scene away and back.

Operator naming (2026-12-30): scenes/sources renamed to plain names so
`OPERATOR_GUIDE.md` matches OBS exactly — MAIN_3_Zone_Mix→Main Service,
ALT_Wide_16x9_Focus→Wide Video, ALT_Full_UltraWide→Full Wall Picture,
Sub_Left/Center/Right_Zone→Left/Center/Right Zone,
Sub_RGB_Border_Controller→Border Frame, TEST_9x1_Playground→Small Wall Test;
ATEM_Live_Camera→Camera, EasyWorship_NDI→Scripture,
Zone_Motion_Backdrop→Backdrop Video, Center_Branding_Loop→Branding Video,
Wide_Center_Video→Center Video, Full_UltraWide_Loop→Full Wall Loop,
RGB_Style_*→Border Walk Slow / Fast Chase / Breathing Colors / Gold Glow /
Steady Frame. References are by UUID, so renames break nothing (verified).

## Gotchas hit on this machine

- **Launch cwd**: starting `obs64.exe` with cwd = repo fails with
  “Failed to find locale/en-US.ini” (error dialog, no log). Always launch with
  cwd = `…\obs-studio\bin\64bit` (Start-menu launches already do this).
- **Crash dialog**: force-killing OBS makes the next launch show “OBS Studio did not properly
  shut down” → choose **Run in Normal Mode**. Prefer graceful `CloseMainWindow`.
- **Virtual Desktop 2**: `Win+Ctrl+Shift+Right` moves the focused OBS window to Desktop 2
  (then `Win+Ctrl+Left` returns your view). OBS hotkeys poll global key state, so they work
  while OBS is minimized on Desktop 2 and another desktop is in front.
- PowerShell 5.1 text cmdlets corrupt UTF-8 — JSON edits were done with Bun `fs`, not PS.

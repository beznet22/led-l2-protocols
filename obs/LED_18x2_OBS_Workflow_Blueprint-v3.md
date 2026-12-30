# 18×2 Ultra-Wide LED Wall (`2304 × 512`) & OBS Multi-Zone Control Blueprint (v3)

## 1. Executive Summary & Problem Statements

### Operational Context
This blueprint documents the end-to-end engineering, signal routing, and live operation workflow for an **18 columns × 2 rows** LED video wall built from **36 AOWE F500 cabinets** (`128 × 256` pixels per cabinet), delivering a master pixel canvas of **`2304 × 512` pixels** (physical dimensions approx. `9m × 2m`, `4.5:1` ultra-wide aspect ratio).

### Core Problem Statements Solved
1. **Multi-Zone vs. Ultra-Wide Canvas Flexibility:** A single `16:9` output stretches or crops unnaturally on a `4.5:1` ultra-wide banner. Operators need the ability to run the wall either as **one unified ultra-wide cinema/ambient canvas** or split cleanly into **three independent `6 × 2` (`768 × 512` px) production zones** (Left, Center, Right).
2. **Real-Time Source Swapping Without Live Resizing:** During live services and events, operators must route **ATEM Mini Pro** live camera feeds to the left and right wings while displaying **EasyWorship** scripture/lyrics in the center—and interchange placements (e.g., bringing preaching camera feeds to the center and scripture to the wings) instantaneously without dragging or scaling windows live.
3. **Eliminating Canvas Underfill & Aspect Distortion:** Legacy blueprints scaled to `1920 × 426` leave black bars on a native `2304 × 512` canvas unless hardware scaling is forced, and fixed pixel-crop math breaks when switching sources. Standardized `Scale to outer bounds` bounding boxes at `768 × 512` per zone guarantee edge-to-edge coverage with zero manual cropping math.
4. **Dynamic, Operator-Controlled Perimeter Framing:** Different moments of a service (high-energy praise, ambient prayer, sermon preaching, announcements) call for different visual energy. A persistent nested **`Sub_RGB_Border_Controller`** overlay locked on the top foreground layer gives operators both **global hotkeys (`Ctrl+1` to `Ctrl+5`)** and an **OBS Interact popup bar** to switch between a **Walking RGB Line Chase**, **Breathing Full-Frame RGB Glow**, **Royal Gold Sermon Glow**, and **Static/Off** modes without interrupting the LED wall.

---

## 2. System Architecture & Signal Flow Blueprint

### Hardware & Pixel Specifications
* **Cabinet Model:** AOWE F500 (`128 px W × 256 px H` per cabinet)
* **Total Array Topology:** `18 Columns × 2 Rows` (36 cabinets total; three logical `6 × 2` sections)
* **Master Resolution:** `2304 × 512` pixels (`1,179,648` total pixels)
* **Zone Resolution (Each `6 × 2` Section):** `768 × 512` pixels (`3:2` aspect ratio)
* **Centered `16:9` Cinema Window:** `910 × 512` pixels positioned at `X: 697, Y: 0`

### End-to-End Signal Path

```text
+-----------------------+       USB 3.0 (Webcam Out)       +-------------------------------------------+
|   ATEM Mini Pro       | -------------------------------> |                                           |
| (Cameras 1-4 Switcher)|                                  |            OBS Studio Master PC           |
+-----------------------+                                  |         Canvas: 2304 x 512 @ 60fps        |
                                                           |                                           |
+-----------------------+       NDI (Local Network /       |  +-------------------------------------+  |
|   EasyWorship PC      | -------- Virtual Loopback) ----> |  | Layer 4: Sub_RGB_Border_Controller  |  |
| (Scripture & Lyrics)  |                                  |  | Layer 3: Sub_Right_Zone (X:1536)    |  |
+-----------------------+                                  |  | Layer 2: Sub_Center_Zone (X:768)    |  |
                                                           |  | Layer 1: Sub_Left_Zone (X:0)        |  |
+-----------------------+       Local NVMe / SSD           |  +-------------------------------------+  |
| Motion Loops & Video | -------------------------------> |                     |                     |
+-----------------------+                                  +---------------------|---------------------+
                                                                                 |
                                                             HDMI Extended Display (1:1 Pixel Map,
                                                                     NovaStar SCALE = OFF)
                                                                                 |
                                                                                 v
                                                           +-------------------------------------------+
                                                           |         NovaStar LED Controller           |
                                                           |     (18x2 Cabinet Mapping Saved to HW)    |
                                                           +---------------------|---------------------+
                                                                                 |
                                                                       CAT5e / CAT6 Data Lines
                                                                                 |
                                                                                 v
                                                           +-------------+---------------+-------------+
                                                           |  Left Zone  |  Center Zone  |  Right Zone |
                                                           |   (6 x 2)   |    (6 x 2)    |   (6 x 2)   |
                                                           |   768x512   |    768x512    |   768x512   |
                                                           +-------------+---------------+-------------+
```

---

## 3. Coordinate & Layer Geometry Matrix

All scene items use **Top-Left Positional Alignment (`bounds_align: 0`)** and **Scale to Outer Bounds (`bounds_type: 2`)**:

| Scene / Layer Name | Zone Role | Position (`X, Y`) | Bounding Box (`W × H`) | Active Sources & Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **`Sub_Left_Zone`** | Left `6×2` Wing | `0, 0` | `768 × 512` | `ATEM_Live_Camera`, `EasyWorship_NDI`, `Zone_Motion_Backdrop` |
| **`Sub_Center_Zone`** | Center `6×2` Main | `768, 0` | `768 × 512` | `EasyWorship_NDI`, `ATEM_Live_Camera`, `Center_Branding_Loop` |
| **`Sub_Right_Zone`** | Right `6×2` Wing | `1536, 0` | `768 × 512` | `ATEM_Live_Camera`, `EasyWorship_NDI`, `Zone_Motion_Backdrop` |
| **`ALT_Wide_16x9_Focus`** | Center `16:9` Cinema | `697, 0` (Video)<br>`0, 0` (BG) | `910 × 512` (Video)<br>`2304 × 512` (BG) | `Wide_Center_Video` (`16:9`) over `Full_UltraWide_Loop` |
| **`ALT_Full_UltraWide`** | Full `18×2` Banner | `0, 0` | `2304 × 512` | `Full_UltraWide_Loop` spanning all 36 cabinets edge-to-edge |
| **`Sub_RGB_Border_Controller`** | Global Top Overlay | `0, 0` | `2304 × 512` | Nested scene containing 5 switchable perimeter border styles (`locked: true`) |

---

## 4. Installation & Commissioning Guide

### Phase A: NovaStar & Windows Display Verification
1. **Verify Hardware Mapping:** Ensure the `18 × 2` cabinet layout (`128 × 256` per card) is loaded and saved to hardware (`Save` in NovaLCT **Screen Connection**).
2. **Disable Hardware Scaling:** Turn **OFF** the `SCALE` button on the NovaStar front panel so the controller reads pixels `1:1` starting from `X: 0, Y: 0`.
3. **Configure Windows Display:**
   * Press `Win + P` and select **Extend**.
   * Open **Display Settings**, select the NovaStar output display, and set resolution to **`2304 × 512`** (or `2560 × 720` / `3840 × 1080` if required by GPU EDID—OBS will still anchor the `2304 × 512` projector at top-left `0, 0`).

### Phase B: OBS Master Canvas & Manifest Import
1. Open **OBS Studio** → **Settings → Video**:
   * **Base (Canvas) Resolution:** `2304x512`
   * **Output (Scaled) Resolution:** `2304x512`
   * **Common FPS Values:** `60` (or `30` to match ATEM output)
2. Go to **Settings → General** and check **Make projectors always on top**.
3. Import **`LED_18x2_2304x512_RGB_v3.json`** via **Scene Collection → Import** in OBS, then select **`LED_18x2_2304x512_RGB_v3_Master`**.

### Phase C: Bind Local Hardware & Media Assets
1. **`ATEM_Live_Camera`:** Double-click the source and select **Blackmagic Design** (ATEM Mini Pro USB Webcam Out) at `1920×1080`.
2. **`EasyWorship_NDI`:** Double-click the source and select your EasyWorship NDI output stream. *(Tip: Set EasyWorship's NDI output theme to a `3:2` or `16:9` safe-margin template so text sits cleanly inside `768 × 432`.)*
3. **Media Loops:** Open `Zone_Motion_Backdrop`, `Center_Branding_Loop`, `Wide_Center_Video`, and `Full_UltraWide_Loop` and browse to your local `.mp4` video files.
4. **Launch Live Output:** Right-click the OBS preview canvas → **Fullscreen Projector (Preview)** → select the **NovaStar LED Display**.

---

## 5. Live Operator Usage Documentation

### Studio Mode & Transition Workflow
1. Enable **Studio Mode** in OBS (left pane = **Preview**, right pane = **Program / Live LED Wall**).
2. Set the center transition to **Fade** (`300ms`–`500ms`).
3. Use the **ATEM Mini Pro** physical buttons (`1–4`) to cut between live camera angles; OBS automatically routes the active ATEM program feed into whichever zones have `ATEM_Live_Camera` visible.

### Switching RGB Border Animation Styles (2 Methods)
* **Method 1 — Global Keyboard Hotkeys (`Ctrl+1` to `Ctrl+5`):** Press `Ctrl+1` through `Ctrl+5` anywhere inside OBS to switch the active layer inside `Sub_RGB_Border_Controller` immediately across all scenes.
* **Method 2 — OBS Interact Popup Bar:** Right-click any active `RGB_Style_*` Browser Source → **Interact**, hover your mouse near the top center of the popup window to reveal the floating control bar, and click any of the **6 style buttons** (including **6. Border Off**). Because the LED wall displays the Fullscreen Projector, the popup menu is never visible to the audience.

### Complete Operator Hotkey Reference Chart

| Hotkey | Target Zone / Layer | Action Performed on LED Wall | Best Live Service Use Case |
| :--- | :--- | :--- | :--- |
| **`Ctrl + 1`** | **Perimeter Border** | **Walking RGB Line (Slow / Ambient)** — `7s` smooth perimeter comet | Pre-service walk-in, ambient worship & reflection |
| **`Ctrl + 2`** | **Perimeter Border** | **Walking RGB Line (Fast Worship Chase)** — `2.2s` high-energy perimeter comet | Upbeat praise, celebration & youth nights |
| **`Ctrl + 3`** | **Perimeter Border** | **Breathing Full-Frame RGB Glow** — `6s` full-perimeter color pulse (Default) | General service & multi-zone transitions |
| **`Ctrl + 4`** | **Perimeter Border** | **Royal Gold Sermon Glow** — `4.5s` warm gold breathing frame | Sermon preaching, communion & special speakers |
| **`Ctrl + 5`** | **Perimeter Border** | **Static Clean Frame** — Steady cyan-white neon frame *(use Interact for Off)* | Clean corporate / announcement framing |
| **`F1`** | **Left Zone** (`Sub_Left_Zone`) | Shows **ATEM Camera** (hides Scripture) | Worship & General Service (Camera Wing) |
| **`F2`** | **Left Zone** (`Sub_Left_Zone`) | Shows **EasyWorship Scripture** (hides Camera) | Sermon Focus (Scripture on Wings) |
| **`F3`** | **Left Zone** (`Sub_Left_Zone`) | Shows **Motion Backdrop Only** (clears Cam/Text) | Ambient Stage / Prayer Moment |
| **`F4`** | **Center Zone** (`Sub_Center_Zone`) | Shows **ATEM Camera** (hides Scripture) | Preaching / Guest Speaker Center Spotlight |
| **`F5`** | **Center Zone** (`Sub_Center_Zone`) | Shows **EasyWorship Scripture** (hides Camera) | Praise & Worship Lyrics / Scripture Reading |
| **`F6`** | **Center Zone** (`Sub_Center_Zone`) | Shows **Center Branding Loop Only** | Church Logo / Welcome / Altar Call |
| **`F7`** | **Right Zone** (`Sub_Right_Zone`) | Shows **ATEM Camera** (hides Scripture) | Worship & General Service (Camera Wing) |
| **`F8`** | **Right Zone** (`Sub_Right_Zone`) | Shows **EasyWorship Scripture** (hides Camera) | Sermon Focus (Scripture on Wings) |
| **`F9`** | **Right Zone** (`Sub_Right_Zone`) | Shows **Motion Backdrop Only** (clears Cam/Text) | Ambient Stage / Prayer Moment |
| **`F10`** | **Master Scene** | Switches to **`MAIN_3_Zone_Mix`** | Standard 3-Zone Split Operation |
| **`F11`** | **Master Scene** | Switches to **`ALT_Wide_16x9_Focus`** | Announcements, Video Playback & Sermon Clips |
| **`F12`** | **Master Scene** | Switches to **`ALT_Full_UltraWide`** | Countdown, Walk-in Loop & Full-Banner Graphics |

### Quick Swap Recipes for Operators
* **Upbeat Praise (`Cam | Lyrics | Cam` + Fast Chase):** Press **`F10`**, then **`F1`**, **`F5`**, **`F7`**, and **`Ctrl+2`**.
* **Preaching Spotlight (`Scripture | Cam | Scripture` + Royal Gold):** Press **`F10`**, then **`F2`**, **`F4`**, **`F8`**, and **`Ctrl+4`**.
* **Ambient Prayer (`Backdrop | Branding | Backdrop` + Slow Walk):** Press **`F10`**, then **`F3`**, **`F6`**, **`F9`**, and **`Ctrl+1`**.
* **Video Announcement (`Wing | 16:9 Video | Wing` + Static Frame):** Press **`F11`**, then **`Ctrl+5`**.

---

## 6. Readable HTML/CSS Source Code (For Human Review & Customization)

Below is the unminified, human-readable HTML/CSS/JS source code powering the perimeter border system. It combines:
1. A **`conic-gradient` masked perimeter ring** for true walking-line chase animations (`mode-walk-slow` and `mode-walk-fast`).
2. A **full-frame border layer** for breathing glow and static styles (`mode-breath-rgb`, `mode-gold`, `mode-static`, `mode-off`).
3. An **auto-hiding OBS Interact control bar** (`body:hover .controls`) with buttons and `Ctrl+1`–`Ctrl+6` listeners.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  html, body {
    width: 2304px;
    height: 512px;
    background: transparent;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }

  /* Outer dark corner mask to cleanly round physical LED wall corners */
  .corner-mask {
    position: absolute;
    inset: 0;
    border-radius: 36px;
    box-shadow: 0 0 0 60px #000000;
    z-index: 20;
    pointer-events: none;
  }

  /* Full-frame border layer (Breathing Glow, Gold, Static, Off) */
  .full-border {
    position: absolute;
    inset: 4px;
    border-radius: 32px;
    border: 6px solid transparent;
    transition: opacity 0.5s ease, border-color 0.5s ease, box-shadow 0.5s ease;
    pointer-events: none;
    opacity: 0;
  }

  /* Walking Perimeter Chase ring container */
  .chase-ring {
    position: absolute;
    inset: 4px;
    border-radius: 32px;
    padding: 6px;
    -webkit-mask:
      linear-gradient(#fff 0 0) content-box,
      linear-gradient(#fff 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;
    overflow: hidden;
    transition: opacity 0.5s ease;
    pointer-events: none;
    opacity: 0;
  }

  .chase-beam {
    position: absolute;
    width: 2600px;
    height: 2600px;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: conic-gradient(
      from 0deg,
      transparent 0deg,
      transparent 220deg,
      #ff0055 270deg,
      #00f0ff 315deg,
      #ffffff 350deg,
      transparent 360deg
    );
  }

  /* === STYLE 1: Walking RGB Line (Slow / Ambient) === */
  body.mode-walk-slow .chase-ring { opacity: 1; }
  body.mode-walk-slow .chase-beam { animation: walkPerimeter 7s linear infinite; }

  /* === STYLE 2: Walking RGB Line (Fast Worship Chase) === */
  body.mode-walk-fast .chase-ring { opacity: 1; }
  body.mode-walk-fast .chase-beam { animation: walkPerimeter 2.2s linear infinite; }

  /* === STYLE 3: Breathing Full-Frame RGB Glow === */
  body.mode-breath-rgb .full-border {
    opacity: 1;
    animation: rgbBreath 6s ease-in-out infinite;
  }

  /* === STYLE 4: Royal Gold Sermon Glow === */
  body.mode-gold .full-border {
    opacity: 1;
    animation: goldBreath 4.5s ease-in-out infinite;
  }

  /* === STYLE 5: Static Clean Frame === */
  body.mode-static .full-border {
    opacity: 0.95;
    border-color: #00f0ff;
    box-shadow:
      0 0 14px rgba(0, 240, 255, 0.8),
      inset 0 0 14px rgba(0, 240, 255, 0.7);
  }

  /* === STYLE 6: Off (Rounded Corners Only) === */
  body.mode-off .full-border,
  body.mode-off .chase-ring {
    opacity: 0;
  }

  @keyframes walkPerimeter {
    0%   { transform: translate(-50%, -50%) rotate(0deg); }
    100% { transform: translate(-50%, -50%) rotate(360deg); }
  }

  @keyframes rgbBreath {
    0%, 100% {
      border-color: #ff0055;
      box-shadow: 0 0 12px rgba(255, 0, 85, 0.75), inset 0 0 12px rgba(255, 0, 85, 0.65);
      opacity: 0.75;
    }
    25% {
      border-color: #00f0ff;
      box-shadow: 0 0 22px rgba(0, 240, 255, 1), inset 0 0 18px rgba(0, 240, 255, 0.9);
      opacity: 1;
    }
    50% {
      border-color: #8a2be2;
      box-shadow: 0 0 14px rgba(138, 43, 226, 0.8), inset 0 0 14px rgba(138, 43, 226, 0.7);
      opacity: 0.75;
    }
    75% {
      border-color: #00ff88;
      box-shadow: 0 0 22px rgba(0, 255, 136, 1), inset 0 0 18px rgba(0, 255, 136, 0.9);
      opacity: 1;
    }
  }

  @keyframes goldBreath {
    0%, 100% {
      border-color: #d4af37;
      box-shadow: 0 0 12px rgba(212, 175, 55, 0.65), inset 0 0 12px rgba(212, 175, 55, 0.55);
      opacity: 0.75;
    }
    50% {
      border-color: #ffe875;
      box-shadow: 0 0 24px rgba(255, 215, 0, 1), inset 0 0 18px rgba(255, 215, 0, 0.9);
      opacity: 1;
    }
  }

  /* OBS Interact Popup Control Bar (Invisible until hovered inside OBS Interact window) */
  .controls {
    position: absolute;
    top: 24px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: 10px;
    background: rgba(15, 18, 25, 0.94);
    padding: 12px 18px;
    border-radius: 12px;
    border: 1px solid #3b4252;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.7);
    opacity: 0;
    transition: opacity 0.2s ease;
    z-index: 999;
  }

  body:hover .controls {
    opacity: 1;
  }

  button {
    background: #232834;
    color: #f8fafc;
    border: 1px solid #475569;
    padding: 8px 14px;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  button:hover {
    background: #2563eb;
    border-color: #60a5fa;
  }
</style>
</head>
<body class="mode-breath-rgb">
  <div class="corner-mask"></div>
  <div class="full-border"></div>
  <div class="chase-ring">
    <div class="chase-beam"></div>
  </div>

  <div class="controls">
    <button onclick="setMode('mode-walk-slow')">1. Walk Slow (Ctrl+1)</button>
    <button onclick="setMode('mode-walk-fast')">2. Worship Chase (Ctrl+2)</button>
    <button onclick="setMode('mode-breath-rgb')">3. RGB Breath (Ctrl+3)</button>
    <button onclick="setMode('mode-gold')">4. Royal Gold (Ctrl+4)</button>
    <button onclick="setMode('mode-static')">5. Static Frame (Ctrl+5)</button>
    <button onclick="setMode('mode-off')">6. Border Off (Ctrl+6)</button>
  </div>

  <script>
    function setMode(modeClass) {
      document.body.className = modeClass;
    }

    // Keyboard shortcuts when OBS Interact window has focus (Ctrl+1 through Ctrl+6)
    document.addEventListener('keydown', function(e) {
      if (e.ctrlKey) {
        if (e.key === '1') setMode('mode-walk-slow');
        if (e.key === '2') setMode('mode-walk-fast');
        if (e.key === '3') setMode('mode-breath-rgb');
        if (e.key === '4') setMode('mode-gold');
        if (e.key === '5') setMode('mode-static');
        if (e.key === '6') setMode('mode-off');
      }
    });
  </script>
</body>
</html>
```

---

## 7. Complete Self-Contained OBS Scene Collection Manifest (`LED_18x2_2304x512_RGB_v3.json`)

The JSON manifest below embeds the compressed, URL-encoded version of **Section 6** inside **`Sub_RGB_Border_Controller`** with pre-wired **`Ctrl+1` through `Ctrl+5`** global hotkeys and **OBS Interact** popup support.

```json
{
  "name": "LED_18x2_2304x512_RGB_v3_Master",
  "current_scene": "MAIN_3_Zone_Mix",
  "current_program_scene": "MAIN_3_Zone_Mix",
  "scene_order": [
    {
      "name": "MAIN_3_Zone_Mix"
    },
    {
      "name": "ALT_Wide_16x9_Focus"
    },
    {
      "name": "ALT_Full_UltraWide"
    },
    {
      "name": "Sub_Left_Zone"
    },
    {
      "name": "Sub_Center_Zone"
    },
    {
      "name": "Sub_Right_Zone"
    },
    {
      "name": "Sub_RGB_Border_Controller"
    }
  ],
  "sources": [
    {
      "id": "dshow_input",
      "name": "ATEM_Live_Camera",
      "settings": {
        "buffering": 2,
        "res_type": 1,
        "resolution": "1920x1080",
        "fps_type": 1,
        "fps_matching": false,
        "audio_output_mode": 0
      },
      "hotkeys": {}
    },
    {
      "id": "ndi_source",
      "name": "EasyWorship_NDI",
      "settings": {
        "ndi_bw_mode": 0,
        "ndi_sync": 1
      },
      "hotkeys": {}
    },
    {
      "id": "ffmpeg_source",
      "name": "Zone_Motion_Backdrop",
      "settings": {
        "looping": true,
        "hw_decode": true
      },
      "hotkeys": {}
    },
    {
      "id": "ffmpeg_source",
      "name": "Center_Branding_Loop",
      "settings": {
        "looping": true,
        "hw_decode": true
      },
      "hotkeys": {}
    },
    {
      "id": "ffmpeg_source",
      "name": "Wide_Center_Video",
      "settings": {
        "looping": false,
        "hw_decode": true
      },
      "hotkeys": {}
    },
    {
      "id": "ffmpeg_source",
      "name": "Full_UltraWide_Loop",
      "settings": {
        "looping": true,
        "hw_decode": true
      },
      "hotkeys": {}
    },
    {
      "id": "browser_source",
      "name": "RGB_Style_1_Walk_Slow",
      "settings": {
        "is_local_file": false,
        "url": "data:text/html;charset=utf-8,%3C%21DOCTYPE%20html%3E%3Chtml%3E%3Chead%3E%3Cstyle%3E%2A%7Bbox-sizing%3Aborder-box%3Bmargin%3A0%3Bpadding%3A0%7Dhtml%2Cbody%7Bwidth%3A2304px%3Bheight%3A512px%3Bbackground%3Atransparent%3Boverflow%3Ahidden%3Bfont-family%3Asans-serif%7D.mask%7Bposition%3Aabsolute%3Binset%3A0%3Bborder-radius%3A36px%3Bbox-shadow%3A0%200%200%2060px%20%23000%3Bz-index%3A20%3Bpointer-events%3Anone%7D.fb%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bborder%3A6px%20solid%20transparent%3Btransition%3Aall%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cr%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bpadding%3A6px%3B-webkit-mask%3Alinear-gradient%28%23fff%200%200%29%20content-box%2Clinear-gradient%28%23fff%200%200%29%3B-webkit-mask-composite%3Axor%3Bmask-composite%3Aexclude%3Boverflow%3Ahidden%3Btransition%3Aopacity%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cb%7Bposition%3Aabsolute%3Bwidth%3A2600px%3Bheight%3A2600px%3Btop%3A50%25%3Bleft%3A50%25%3Btransform%3Atranslate%28-50%25%2C-50%25%29%3Bbackground%3Aconic-gradient%28from%200deg%2Ctransparent%200deg%2Ctransparent%20220deg%2C%23ff0055%20270deg%2C%2300f0ff%20315deg%2C%23fff%20350deg%2Ctransparent%20360deg%29%7Dbody.m1%20.cr%7Bopacity%3A1%7Dbody.m1%20.cb%7Banimation%3Awk%207s%20linear%20infinite%7Dbody.m2%20.cr%7Bopacity%3A1%7Dbody.m2%20.cb%7Banimation%3Awk%202.2s%20linear%20infinite%7Dbody.m3%20.fb%7Bopacity%3A1%3Banimation%3Arb%206s%20ease-in-out%20infinite%7Dbody.m4%20.fb%7Bopacity%3A1%3Banimation%3Agb%204.5s%20ease-in-out%20infinite%7Dbody.m5%20.fb%7Bopacity%3A.95%3Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2014px%20rgba%280%2C240%2C255%2C.8%29%2Cinset%200%200%2014px%20rgba%280%2C240%2C255%2C.7%29%7Dbody.m6%20.fb%2Cbody.m6%20.cr%7Bopacity%3A0%7D%40keyframes%20wk%7B0%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%280deg%29%7D100%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%28360deg%29%7D%7D%40keyframes%20rb%7B0%25%2C100%25%7Bborder-color%3A%23ff0055%3Bbox-shadow%3A0%200%2012px%20rgba%28255%2C0%2C85%2C.75%29%2Cinset%200%200%2012px%20rgba%28255%2C0%2C85%2C.65%29%3Bopacity%3A.75%7D25%25%7Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C240%2C255%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C240%2C255%2C.9%29%3Bopacity%3A1%7D50%25%7Bborder-color%3A%238a2be2%3Bbox-shadow%3A0%200%2014px%20rgba%28138%2C43%2C226%2C.8%29%2Cinset%200%200%2014px%20rgba%28138%2C43%2C226%2C.7%29%3Bopacity%3A.75%7D75%25%7Bborder-color%3A%2300ff88%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C255%2C136%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C255%2C136%2C.9%29%3Bopacity%3A1%7D%7D%40keyframes%20gb%7B0%25%2C100%25%7Bborder-color%3A%23d4af37%3Bbox-shadow%3A0%200%2012px%20rgba%28212%2C175%2C55%2C.65%29%2Cinset%200%200%2012px%20rgba%28212%2C175%2C55%2C.55%29%3Bopacity%3A.75%7D50%25%7Bborder-color%3A%23ffe875%3Bbox-shadow%3A0%200%2024px%20rgba%28255%2C215%2C0%2C1%29%2Cinset%200%200%2018px%20rgba%28255%2C215%2C0%2C.9%29%3Bopacity%3A1%7D%7D.ctrl%7Bposition%3Aabsolute%3Btop%3A24px%3Bleft%3A50%25%3Btransform%3AtranslateX%28-50%25%29%3Bdisplay%3Aflex%3Bgap%3A10px%3Bbackground%3Argba%2815%2C18%2C25%2C.94%29%3Bpadding%3A12px%2018px%3Bborder-radius%3A12px%3Bborder%3A1px%20solid%20%233b4252%3Bopacity%3A0%3Btransition%3Aopacity%20.2s%20ease%3Bz-index%3A999%7Dbody%3Ahover%20.ctrl%7Bopacity%3A1%7Dbutton%7Bbackground%3A%23232834%3Bcolor%3A%23fff%3Bborder%3A1px%20solid%20%23475569%3Bpadding%3A8px%2014px%3Bborder-radius%3A6px%3Bfont-size%3A14px%3Bfont-weight%3A600%3Bcursor%3Apointer%7Dbutton%3Ahover%7Bbackground%3A%232563eb%3Bborder-color%3A%2360a5fa%7D%3C%2Fstyle%3E%3C%2Fhead%3E%3Cbody%20class%3D%22m1%22%3E%3Cdiv%20class%3D%22mask%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22fb%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22cr%22%3E%3Cdiv%20class%3D%22cb%22%3E%3C%2Fdiv%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22ctrl%22%3E%3Cbutton%20onclick%3D%22s%28%27m1%27%29%22%3E1.%20Walk%20Slow%20%28Ctrl%2B1%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m2%27%29%22%3E2.%20Worship%20Chase%20%28Ctrl%2B2%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m3%27%29%22%3E3.%20RGB%20Breath%20%28Ctrl%2B3%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m4%27%29%22%3E4.%20Royal%20Gold%20%28Ctrl%2B4%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m5%27%29%22%3E5.%20Static%20Frame%20%28Ctrl%2B5%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m6%27%29%22%3E6.%20Off%20%28Ctrl%2B6%29%3C%2Fbutton%3E%3C%2Fdiv%3E%3Cscript%3Efunction%20s%28c%29%7Bdocument.body.className%3Dc%7Ddocument.addEventListener%28%27keydown%27%2Cfunction%28e%29%7Bif%28e.ctrlKey%29%7Bif%28e.key%3D%3D%3D%271%27%29s%28%27m1%27%29%3Bif%28e.key%3D%3D%3D%272%27%29s%28%27m2%27%29%3Bif%28e.key%3D%3D%3D%273%27%29s%28%27m3%27%29%3Bif%28e.key%3D%3D%3D%274%27%29s%28%27m4%27%29%3Bif%28e.key%3D%3D%3D%275%27%29s%28%27m5%27%29%3Bif%28e.key%3D%3D%3D%276%27%29s%28%27m6%27%29%3B%7D%7D%29%3B%3C%2Fscript%3E%3C%2Fbody%3E%3C%2Fhtml%3E",
        "width": 2304,
        "height": 512,
        "fps": 60,
        "fps_custom": true,
        "reroute_audio": false,
        "shutdown": false
      },
      "hotkeys": {}
    },
    {
      "id": "browser_source",
      "name": "RGB_Style_2_Worship_Chase",
      "settings": {
        "is_local_file": false,
        "url": "data:text/html;charset=utf-8,%3C%21DOCTYPE%20html%3E%3Chtml%3E%3Chead%3E%3Cstyle%3E%2A%7Bbox-sizing%3Aborder-box%3Bmargin%3A0%3Bpadding%3A0%7Dhtml%2Cbody%7Bwidth%3A2304px%3Bheight%3A512px%3Bbackground%3Atransparent%3Boverflow%3Ahidden%3Bfont-family%3Asans-serif%7D.mask%7Bposition%3Aabsolute%3Binset%3A0%3Bborder-radius%3A36px%3Bbox-shadow%3A0%200%200%2060px%20%23000%3Bz-index%3A20%3Bpointer-events%3Anone%7D.fb%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bborder%3A6px%20solid%20transparent%3Btransition%3Aall%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cr%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bpadding%3A6px%3B-webkit-mask%3Alinear-gradient%28%23fff%200%200%29%20content-box%2Clinear-gradient%28%23fff%200%200%29%3B-webkit-mask-composite%3Axor%3Bmask-composite%3Aexclude%3Boverflow%3Ahidden%3Btransition%3Aopacity%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cb%7Bposition%3Aabsolute%3Bwidth%3A2600px%3Bheight%3A2600px%3Btop%3A50%25%3Bleft%3A50%25%3Btransform%3Atranslate%28-50%25%2C-50%25%29%3Bbackground%3Aconic-gradient%28from%200deg%2Ctransparent%200deg%2Ctransparent%20220deg%2C%23ff0055%20270deg%2C%2300f0ff%20315deg%2C%23fff%20350deg%2Ctransparent%20360deg%29%7Dbody.m1%20.cr%7Bopacity%3A1%7Dbody.m1%20.cb%7Banimation%3Awk%207s%20linear%20infinite%7Dbody.m2%20.cr%7Bopacity%3A1%7Dbody.m2%20.cb%7Banimation%3Awk%202.2s%20linear%20infinite%7Dbody.m3%20.fb%7Bopacity%3A1%3Banimation%3Arb%206s%20ease-in-out%20infinite%7Dbody.m4%20.fb%7Bopacity%3A1%3Banimation%3Agb%204.5s%20ease-in-out%20infinite%7Dbody.m5%20.fb%7Bopacity%3A.95%3Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2014px%20rgba%280%2C240%2C255%2C.8%29%2Cinset%200%200%2014px%20rgba%280%2C240%2C255%2C.7%29%7Dbody.m6%20.fb%2Cbody.m6%20.cr%7Bopacity%3A0%7D%40keyframes%20wk%7B0%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%280deg%29%7D100%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%28360deg%29%7D%7D%40keyframes%20rb%7B0%25%2C100%25%7Bborder-color%3A%23ff0055%3Bbox-shadow%3A0%200%2012px%20rgba%28255%2C0%2C85%2C.75%29%2Cinset%200%200%2012px%20rgba%28255%2C0%2C85%2C.65%29%3Bopacity%3A.75%7D25%25%7Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C240%2C255%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C240%2C255%2C.9%29%3Bopacity%3A1%7D50%25%7Bborder-color%3A%238a2be2%3Bbox-shadow%3A0%200%2014px%20rgba%28138%2C43%2C226%2C.8%29%2Cinset%200%200%2014px%20rgba%28138%2C43%2C226%2C.7%29%3Bopacity%3A.75%7D75%25%7Bborder-color%3A%2300ff88%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C255%2C136%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C255%2C136%2C.9%29%3Bopacity%3A1%7D%7D%40keyframes%20gb%7B0%25%2C100%25%7Bborder-color%3A%23d4af37%3Bbox-shadow%3A0%200%2012px%20rgba%28212%2C175%2C55%2C.65%29%2Cinset%200%200%2012px%20rgba%28212%2C175%2C55%2C.55%29%3Bopacity%3A.75%7D50%25%7Bborder-color%3A%23ffe875%3Bbox-shadow%3A0%200%2024px%20rgba%28255%2C215%2C0%2C1%29%2Cinset%200%200%2018px%20rgba%28255%2C215%2C0%2C.9%29%3Bopacity%3A1%7D%7D.ctrl%7Bposition%3Aabsolute%3Btop%3A24px%3Bleft%3A50%25%3Btransform%3AtranslateX%28-50%25%29%3Bdisplay%3Aflex%3Bgap%3A10px%3Bbackground%3Argba%2815%2C18%2C25%2C.94%29%3Bpadding%3A12px%2018px%3Bborder-radius%3A12px%3Bborder%3A1px%20solid%20%233b4252%3Bopacity%3A0%3Btransition%3Aopacity%20.2s%20ease%3Bz-index%3A999%7Dbody%3Ahover%20.ctrl%7Bopacity%3A1%7Dbutton%7Bbackground%3A%23232834%3Bcolor%3A%23fff%3Bborder%3A1px%20solid%20%23475569%3Bpadding%3A8px%2014px%3Bborder-radius%3A6px%3Bfont-size%3A14px%3Bfont-weight%3A600%3Bcursor%3Apointer%7Dbutton%3Ahover%7Bbackground%3A%232563eb%3Bborder-color%3A%2360a5fa%7D%3C%2Fstyle%3E%3C%2Fhead%3E%3Cbody%20class%3D%22m2%22%3E%3Cdiv%20class%3D%22mask%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22fb%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22cr%22%3E%3Cdiv%20class%3D%22cb%22%3E%3C%2Fdiv%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22ctrl%22%3E%3Cbutton%20onclick%3D%22s%28%27m1%27%29%22%3E1.%20Walk%20Slow%20%28Ctrl%2B1%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m2%27%29%22%3E2.%20Worship%20Chase%20%28Ctrl%2B2%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m3%27%29%22%3E3.%20RGB%20Breath%20%28Ctrl%2B3%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m4%27%29%22%3E4.%20Royal%20Gold%20%28Ctrl%2B4%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m5%27%29%22%3E5.%20Static%20Frame%20%28Ctrl%2B5%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m6%27%29%22%3E6.%20Off%20%28Ctrl%2B6%29%3C%2Fbutton%3E%3C%2Fdiv%3E%3Cscript%3Efunction%20s%28c%29%7Bdocument.body.className%3Dc%7Ddocument.addEventListener%28%27keydown%27%2Cfunction%28e%29%7Bif%28e.ctrlKey%29%7Bif%28e.key%3D%3D%3D%271%27%29s%28%27m1%27%29%3Bif%28e.key%3D%3D%3D%272%27%29s%28%27m2%27%29%3Bif%28e.key%3D%3D%3D%273%27%29s%28%27m3%27%29%3Bif%28e.key%3D%3D%3D%274%27%29s%28%27m4%27%29%3Bif%28e.key%3D%3D%3D%275%27%29s%28%27m5%27%29%3Bif%28e.key%3D%3D%3D%276%27%29s%28%27m6%27%29%3B%7D%7D%29%3B%3C%2Fscript%3E%3C%2Fbody%3E%3C%2Fhtml%3E",
        "width": 2304,
        "height": 512,
        "fps": 60,
        "fps_custom": true,
        "reroute_audio": false,
        "shutdown": false
      },
      "hotkeys": {}
    },
    {
      "id": "browser_source",
      "name": "RGB_Style_3_Breath_Glow",
      "settings": {
        "is_local_file": false,
        "url": "data:text/html;charset=utf-8,%3C%21DOCTYPE%20html%3E%3Chtml%3E%3Chead%3E%3Cstyle%3E%2A%7Bbox-sizing%3Aborder-box%3Bmargin%3A0%3Bpadding%3A0%7Dhtml%2Cbody%7Bwidth%3A2304px%3Bheight%3A512px%3Bbackground%3Atransparent%3Boverflow%3Ahidden%3Bfont-family%3Asans-serif%7D.mask%7Bposition%3Aabsolute%3Binset%3A0%3Bborder-radius%3A36px%3Bbox-shadow%3A0%200%200%2060px%20%23000%3Bz-index%3A20%3Bpointer-events%3Anone%7D.fb%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bborder%3A6px%20solid%20transparent%3Btransition%3Aall%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cr%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bpadding%3A6px%3B-webkit-mask%3Alinear-gradient%28%23fff%200%200%29%20content-box%2Clinear-gradient%28%23fff%200%200%29%3B-webkit-mask-composite%3Axor%3Bmask-composite%3Aexclude%3Boverflow%3Ahidden%3Btransition%3Aopacity%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cb%7Bposition%3Aabsolute%3Bwidth%3A2600px%3Bheight%3A2600px%3Btop%3A50%25%3Bleft%3A50%25%3Btransform%3Atranslate%28-50%25%2C-50%25%29%3Bbackground%3Aconic-gradient%28from%200deg%2Ctransparent%200deg%2Ctransparent%20220deg%2C%23ff0055%20270deg%2C%2300f0ff%20315deg%2C%23fff%20350deg%2Ctransparent%20360deg%29%7Dbody.m1%20.cr%7Bopacity%3A1%7Dbody.m1%20.cb%7Banimation%3Awk%207s%20linear%20infinite%7Dbody.m2%20.cr%7Bopacity%3A1%7Dbody.m2%20.cb%7Banimation%3Awk%202.2s%20linear%20infinite%7Dbody.m3%20.fb%7Bopacity%3A1%3Banimation%3Arb%206s%20ease-in-out%20infinite%7Dbody.m4%20.fb%7Bopacity%3A1%3Banimation%3Agb%204.5s%20ease-in-out%20infinite%7Dbody.m5%20.fb%7Bopacity%3A.95%3Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2014px%20rgba%280%2C240%2C255%2C.8%29%2Cinset%200%200%2014px%20rgba%280%2C240%2C255%2C.7%29%7Dbody.m6%20.fb%2Cbody.m6%20.cr%7Bopacity%3A0%7D%40keyframes%20wk%7B0%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%280deg%29%7D100%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%28360deg%29%7D%7D%40keyframes%20rb%7B0%25%2C100%25%7Bborder-color%3A%23ff0055%3Bbox-shadow%3A0%200%2012px%20rgba%28255%2C0%2C85%2C.75%29%2Cinset%200%200%2012px%20rgba%28255%2C0%2C85%2C.65%29%3Bopacity%3A.75%7D25%25%7Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C240%2C255%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C240%2C255%2C.9%29%3Bopacity%3A1%7D50%25%7Bborder-color%3A%238a2be2%3Bbox-shadow%3A0%200%2014px%20rgba%28138%2C43%2C226%2C.8%29%2Cinset%200%200%2014px%20rgba%28138%2C43%2C226%2C.7%29%3Bopacity%3A.75%7D75%25%7Bborder-color%3A%2300ff88%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C255%2C136%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C255%2C136%2C.9%29%3Bopacity%3A1%7D%7D%40keyframes%20gb%7B0%25%2C100%25%7Bborder-color%3A%23d4af37%3Bbox-shadow%3A0%200%2012px%20rgba%28212%2C175%2C55%2C.65%29%2Cinset%200%200%2012px%20rgba%28212%2C175%2C55%2C.55%29%3Bopacity%3A.75%7D50%25%7Bborder-color%3A%23ffe875%3Bbox-shadow%3A0%200%2024px%20rgba%28255%2C215%2C0%2C1%29%2Cinset%200%200%2018px%20rgba%28255%2C215%2C0%2C.9%29%3Bopacity%3A1%7D%7D.ctrl%7Bposition%3Aabsolute%3Btop%3A24px%3Bleft%3A50%25%3Btransform%3AtranslateX%28-50%25%29%3Bdisplay%3Aflex%3Bgap%3A10px%3Bbackground%3Argba%2815%2C18%2C25%2C.94%29%3Bpadding%3A12px%2018px%3Bborder-radius%3A12px%3Bborder%3A1px%20solid%20%233b4252%3Bopacity%3A0%3Btransition%3Aopacity%20.2s%20ease%3Bz-index%3A999%7Dbody%3Ahover%20.ctrl%7Bopacity%3A1%7Dbutton%7Bbackground%3A%23232834%3Bcolor%3A%23fff%3Bborder%3A1px%20solid%20%23475569%3Bpadding%3A8px%2014px%3Bborder-radius%3A6px%3Bfont-size%3A14px%3Bfont-weight%3A600%3Bcursor%3Apointer%7Dbutton%3Ahover%7Bbackground%3A%232563eb%3Bborder-color%3A%2360a5fa%7D%3C%2Fstyle%3E%3C%2Fhead%3E%3Cbody%20class%3D%22m3%22%3E%3Cdiv%20class%3D%22mask%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22fb%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22cr%22%3E%3Cdiv%20class%3D%22cb%22%3E%3C%2Fdiv%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22ctrl%22%3E%3Cbutton%20onclick%3D%22s%28%27m1%27%29%22%3E1.%20Walk%20Slow%20%28Ctrl%2B1%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m2%27%29%22%3E2.%20Worship%20Chase%20%28Ctrl%2B2%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m3%27%29%22%3E3.%20RGB%20Breath%20%28Ctrl%2B3%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m4%27%29%22%3E4.%20Royal%20Gold%20%28Ctrl%2B4%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m5%27%29%22%3E5.%20Static%20Frame%20%28Ctrl%2B5%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m6%27%29%22%3E6.%20Off%20%28Ctrl%2B6%29%3C%2Fbutton%3E%3C%2Fdiv%3E%3Cscript%3Efunction%20s%28c%29%7Bdocument.body.className%3Dc%7Ddocument.addEventListener%28%27keydown%27%2Cfunction%28e%29%7Bif%28e.ctrlKey%29%7Bif%28e.key%3D%3D%3D%271%27%29s%28%27m1%27%29%3Bif%28e.key%3D%3D%3D%272%27%29s%28%27m2%27%29%3Bif%28e.key%3D%3D%3D%273%27%29s%28%27m3%27%29%3Bif%28e.key%3D%3D%3D%274%27%29s%28%27m4%27%29%3Bif%28e.key%3D%3D%3D%275%27%29s%28%27m5%27%29%3Bif%28e.key%3D%3D%3D%276%27%29s%28%27m6%27%29%3B%7D%7D%29%3B%3C%2Fscript%3E%3C%2Fbody%3E%3C%2Fhtml%3E",
        "width": 2304,
        "height": 512,
        "fps": 60,
        "fps_custom": true,
        "reroute_audio": false,
        "shutdown": false
      },
      "hotkeys": {}
    },
    {
      "id": "browser_source",
      "name": "RGB_Style_4_Royal_Gold",
      "settings": {
        "is_local_file": false,
        "url": "data:text/html;charset=utf-8,%3C%21DOCTYPE%20html%3E%3Chtml%3E%3Chead%3E%3Cstyle%3E%2A%7Bbox-sizing%3Aborder-box%3Bmargin%3A0%3Bpadding%3A0%7Dhtml%2Cbody%7Bwidth%3A2304px%3Bheight%3A512px%3Bbackground%3Atransparent%3Boverflow%3Ahidden%3Bfont-family%3Asans-serif%7D.mask%7Bposition%3Aabsolute%3Binset%3A0%3Bborder-radius%3A36px%3Bbox-shadow%3A0%200%200%2060px%20%23000%3Bz-index%3A20%3Bpointer-events%3Anone%7D.fb%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bborder%3A6px%20solid%20transparent%3Btransition%3Aall%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cr%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bpadding%3A6px%3B-webkit-mask%3Alinear-gradient%28%23fff%200%200%29%20content-box%2Clinear-gradient%28%23fff%200%200%29%3B-webkit-mask-composite%3Axor%3Bmask-composite%3Aexclude%3Boverflow%3Ahidden%3Btransition%3Aopacity%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cb%7Bposition%3Aabsolute%3Bwidth%3A2600px%3Bheight%3A2600px%3Btop%3A50%25%3Bleft%3A50%25%3Btransform%3Atranslate%28-50%25%2C-50%25%29%3Bbackground%3Aconic-gradient%28from%200deg%2Ctransparent%200deg%2Ctransparent%20220deg%2C%23ff0055%20270deg%2C%2300f0ff%20315deg%2C%23fff%20350deg%2Ctransparent%20360deg%29%7Dbody.m1%20.cr%7Bopacity%3A1%7Dbody.m1%20.cb%7Banimation%3Awk%207s%20linear%20infinite%7Dbody.m2%20.cr%7Bopacity%3A1%7Dbody.m2%20.cb%7Banimation%3Awk%202.2s%20linear%20infinite%7Dbody.m3%20.fb%7Bopacity%3A1%3Banimation%3Arb%206s%20ease-in-out%20infinite%7Dbody.m4%20.fb%7Bopacity%3A1%3Banimation%3Agb%204.5s%20ease-in-out%20infinite%7Dbody.m5%20.fb%7Bopacity%3A.95%3Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2014px%20rgba%280%2C240%2C255%2C.8%29%2Cinset%200%200%2014px%20rgba%280%2C240%2C255%2C.7%29%7Dbody.m6%20.fb%2Cbody.m6%20.cr%7Bopacity%3A0%7D%40keyframes%20wk%7B0%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%280deg%29%7D100%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%28360deg%29%7D%7D%40keyframes%20rb%7B0%25%2C100%25%7Bborder-color%3A%23ff0055%3Bbox-shadow%3A0%200%2012px%20rgba%28255%2C0%2C85%2C.75%29%2Cinset%200%200%2012px%20rgba%28255%2C0%2C85%2C.65%29%3Bopacity%3A.75%7D25%25%7Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C240%2C255%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C240%2C255%2C.9%29%3Bopacity%3A1%7D50%25%7Bborder-color%3A%238a2be2%3Bbox-shadow%3A0%200%2014px%20rgba%28138%2C43%2C226%2C.8%29%2Cinset%200%200%2014px%20rgba%28138%2C43%2C226%2C.7%29%3Bopacity%3A.75%7D75%25%7Bborder-color%3A%2300ff88%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C255%2C136%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C255%2C136%2C.9%29%3Bopacity%3A1%7D%7D%40keyframes%20gb%7B0%25%2C100%25%7Bborder-color%3A%23d4af37%3Bbox-shadow%3A0%200%2012px%20rgba%28212%2C175%2C55%2C.65%29%2Cinset%200%200%2012px%20rgba%28212%2C175%2C55%2C.55%29%3Bopacity%3A.75%7D50%25%7Bborder-color%3A%23ffe875%3Bbox-shadow%3A0%200%2024px%20rgba%28255%2C215%2C0%2C1%29%2Cinset%200%200%2018px%20rgba%28255%2C215%2C0%2C.9%29%3Bopacity%3A1%7D%7D.ctrl%7Bposition%3Aabsolute%3Btop%3A24px%3Bleft%3A50%25%3Btransform%3AtranslateX%28-50%25%29%3Bdisplay%3Aflex%3Bgap%3A10px%3Bbackground%3Argba%2815%2C18%2C25%2C.94%29%3Bpadding%3A12px%2018px%3Bborder-radius%3A12px%3Bborder%3A1px%20solid%20%233b4252%3Bopacity%3A0%3Btransition%3Aopacity%20.2s%20ease%3Bz-index%3A999%7Dbody%3Ahover%20.ctrl%7Bopacity%3A1%7Dbutton%7Bbackground%3A%23232834%3Bcolor%3A%23fff%3Bborder%3A1px%20solid%20%23475569%3Bpadding%3A8px%2014px%3Bborder-radius%3A6px%3Bfont-size%3A14px%3Bfont-weight%3A600%3Bcursor%3Apointer%7Dbutton%3Ahover%7Bbackground%3A%232563eb%3Bborder-color%3A%2360a5fa%7D%3C%2Fstyle%3E%3C%2Fhead%3E%3Cbody%20class%3D%22m4%22%3E%3Cdiv%20class%3D%22mask%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22fb%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22cr%22%3E%3Cdiv%20class%3D%22cb%22%3E%3C%2Fdiv%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22ctrl%22%3E%3Cbutton%20onclick%3D%22s%28%27m1%27%29%22%3E1.%20Walk%20Slow%20%28Ctrl%2B1%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m2%27%29%22%3E2.%20Worship%20Chase%20%28Ctrl%2B2%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m3%27%29%22%3E3.%20RGB%20Breath%20%28Ctrl%2B3%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m4%27%29%22%3E4.%20Royal%20Gold%20%28Ctrl%2B4%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m5%27%29%22%3E5.%20Static%20Frame%20%28Ctrl%2B5%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m6%27%29%22%3E6.%20Off%20%28Ctrl%2B6%29%3C%2Fbutton%3E%3C%2Fdiv%3E%3Cscript%3Efunction%20s%28c%29%7Bdocument.body.className%3Dc%7Ddocument.addEventListener%28%27keydown%27%2Cfunction%28e%29%7Bif%28e.ctrlKey%29%7Bif%28e.key%3D%3D%3D%271%27%29s%28%27m1%27%29%3Bif%28e.key%3D%3D%3D%272%27%29s%28%27m2%27%29%3Bif%28e.key%3D%3D%3D%273%27%29s%28%27m3%27%29%3Bif%28e.key%3D%3D%3D%274%27%29s%28%27m4%27%29%3Bif%28e.key%3D%3D%3D%275%27%29s%28%27m5%27%29%3Bif%28e.key%3D%3D%3D%276%27%29s%28%27m6%27%29%3B%7D%7D%29%3B%3C%2Fscript%3E%3C%2Fbody%3E%3C%2Fhtml%3E",
        "width": 2304,
        "height": 512,
        "fps": 60,
        "fps_custom": true,
        "reroute_audio": false,
        "shutdown": false
      },
      "hotkeys": {}
    },
    {
      "id": "browser_source",
      "name": "RGB_Style_5_Static_Or_Off",
      "settings": {
        "is_local_file": false,
        "url": "data:text/html;charset=utf-8,%3C%21DOCTYPE%20html%3E%3Chtml%3E%3Chead%3E%3Cstyle%3E%2A%7Bbox-sizing%3Aborder-box%3Bmargin%3A0%3Bpadding%3A0%7Dhtml%2Cbody%7Bwidth%3A2304px%3Bheight%3A512px%3Bbackground%3Atransparent%3Boverflow%3Ahidden%3Bfont-family%3Asans-serif%7D.mask%7Bposition%3Aabsolute%3Binset%3A0%3Bborder-radius%3A36px%3Bbox-shadow%3A0%200%200%2060px%20%23000%3Bz-index%3A20%3Bpointer-events%3Anone%7D.fb%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bborder%3A6px%20solid%20transparent%3Btransition%3Aall%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cr%7Bposition%3Aabsolute%3Binset%3A4px%3Bborder-radius%3A32px%3Bpadding%3A6px%3B-webkit-mask%3Alinear-gradient%28%23fff%200%200%29%20content-box%2Clinear-gradient%28%23fff%200%200%29%3B-webkit-mask-composite%3Axor%3Bmask-composite%3Aexclude%3Boverflow%3Ahidden%3Btransition%3Aopacity%20.5s%20ease%3Bpointer-events%3Anone%3Bopacity%3A0%7D.cb%7Bposition%3Aabsolute%3Bwidth%3A2600px%3Bheight%3A2600px%3Btop%3A50%25%3Bleft%3A50%25%3Btransform%3Atranslate%28-50%25%2C-50%25%29%3Bbackground%3Aconic-gradient%28from%200deg%2Ctransparent%200deg%2Ctransparent%20220deg%2C%23ff0055%20270deg%2C%2300f0ff%20315deg%2C%23fff%20350deg%2Ctransparent%20360deg%29%7Dbody.m1%20.cr%7Bopacity%3A1%7Dbody.m1%20.cb%7Banimation%3Awk%207s%20linear%20infinite%7Dbody.m2%20.cr%7Bopacity%3A1%7Dbody.m2%20.cb%7Banimation%3Awk%202.2s%20linear%20infinite%7Dbody.m3%20.fb%7Bopacity%3A1%3Banimation%3Arb%206s%20ease-in-out%20infinite%7Dbody.m4%20.fb%7Bopacity%3A1%3Banimation%3Agb%204.5s%20ease-in-out%20infinite%7Dbody.m5%20.fb%7Bopacity%3A.95%3Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2014px%20rgba%280%2C240%2C255%2C.8%29%2Cinset%200%200%2014px%20rgba%280%2C240%2C255%2C.7%29%7Dbody.m6%20.fb%2Cbody.m6%20.cr%7Bopacity%3A0%7D%40keyframes%20wk%7B0%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%280deg%29%7D100%25%7Btransform%3Atranslate%28-50%25%2C-50%25%29%20rotate%28360deg%29%7D%7D%40keyframes%20rb%7B0%25%2C100%25%7Bborder-color%3A%23ff0055%3Bbox-shadow%3A0%200%2012px%20rgba%28255%2C0%2C85%2C.75%29%2Cinset%200%200%2012px%20rgba%28255%2C0%2C85%2C.65%29%3Bopacity%3A.75%7D25%25%7Bborder-color%3A%2300f0ff%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C240%2C255%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C240%2C255%2C.9%29%3Bopacity%3A1%7D50%25%7Bborder-color%3A%238a2be2%3Bbox-shadow%3A0%200%2014px%20rgba%28138%2C43%2C226%2C.8%29%2Cinset%200%200%2014px%20rgba%28138%2C43%2C226%2C.7%29%3Bopacity%3A.75%7D75%25%7Bborder-color%3A%2300ff88%3Bbox-shadow%3A0%200%2022px%20rgba%280%2C255%2C136%2C1%29%2Cinset%200%200%2018px%20rgba%280%2C255%2C136%2C.9%29%3Bopacity%3A1%7D%7D%40keyframes%20gb%7B0%25%2C100%25%7Bborder-color%3A%23d4af37%3Bbox-shadow%3A0%200%2012px%20rgba%28212%2C175%2C55%2C.65%29%2Cinset%200%200%2012px%20rgba%28212%2C175%2C55%2C.55%29%3Bopacity%3A.75%7D50%25%7Bborder-color%3A%23ffe875%3Bbox-shadow%3A0%200%2024px%20rgba%28255%2C215%2C0%2C1%29%2Cinset%200%200%2018px%20rgba%28255%2C215%2C0%2C.9%29%3Bopacity%3A1%7D%7D.ctrl%7Bposition%3Aabsolute%3Btop%3A24px%3Bleft%3A50%25%3Btransform%3AtranslateX%28-50%25%29%3Bdisplay%3Aflex%3Bgap%3A10px%3Bbackground%3Argba%2815%2C18%2C25%2C.94%29%3Bpadding%3A12px%2018px%3Bborder-radius%3A12px%3Bborder%3A1px%20solid%20%233b4252%3Bopacity%3A0%3Btransition%3Aopacity%20.2s%20ease%3Bz-index%3A999%7Dbody%3Ahover%20.ctrl%7Bopacity%3A1%7Dbutton%7Bbackground%3A%23232834%3Bcolor%3A%23fff%3Bborder%3A1px%20solid%20%23475569%3Bpadding%3A8px%2014px%3Bborder-radius%3A6px%3Bfont-size%3A14px%3Bfont-weight%3A600%3Bcursor%3Apointer%7Dbutton%3Ahover%7Bbackground%3A%232563eb%3Bborder-color%3A%2360a5fa%7D%3C%2Fstyle%3E%3C%2Fhead%3E%3Cbody%20class%3D%22m5%22%3E%3Cdiv%20class%3D%22mask%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22fb%22%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22cr%22%3E%3Cdiv%20class%3D%22cb%22%3E%3C%2Fdiv%3E%3C%2Fdiv%3E%3Cdiv%20class%3D%22ctrl%22%3E%3Cbutton%20onclick%3D%22s%28%27m1%27%29%22%3E1.%20Walk%20Slow%20%28Ctrl%2B1%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m2%27%29%22%3E2.%20Worship%20Chase%20%28Ctrl%2B2%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m3%27%29%22%3E3.%20RGB%20Breath%20%28Ctrl%2B3%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m4%27%29%22%3E4.%20Royal%20Gold%20%28Ctrl%2B4%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m5%27%29%22%3E5.%20Static%20Frame%20%28Ctrl%2B5%29%3C%2Fbutton%3E%3Cbutton%20onclick%3D%22s%28%27m6%27%29%22%3E6.%20Off%20%28Ctrl%2B6%29%3C%2Fbutton%3E%3C%2Fdiv%3E%3Cscript%3Efunction%20s%28c%29%7Bdocument.body.className%3Dc%7Ddocument.addEventListener%28%27keydown%27%2Cfunction%28e%29%7Bif%28e.ctrlKey%29%7Bif%28e.key%3D%3D%3D%271%27%29s%28%27m1%27%29%3Bif%28e.key%3D%3D%3D%272%27%29s%28%27m2%27%29%3Bif%28e.key%3D%3D%3D%273%27%29s%28%27m3%27%29%3Bif%28e.key%3D%3D%3D%274%27%29s%28%27m4%27%29%3Bif%28e.key%3D%3D%3D%275%27%29s%28%27m5%27%29%3Bif%28e.key%3D%3D%3D%276%27%29s%28%27m6%27%29%3B%7D%7D%29%3B%3C%2Fscript%3E%3C%2Fbody%3E%3C%2Fhtml%3E",
        "width": 2304,
        "height": 512,
        "fps": 60,
        "fps_custom": true,
        "reroute_audio": false,
        "shutdown": false
      },
      "hotkeys": {}
    },
    {
      "id": "scene",
      "name": "Sub_RGB_Border_Controller",
      "settings": {
        "items": [
          {
            "name": "RGB_Style_1_Walk_Slow",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          },
          {
            "name": "RGB_Style_2_Worship_Chase",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          },
          {
            "name": "RGB_Style_3_Breath_Glow",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          },
          {
            "name": "RGB_Style_4_Royal_Gold",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          },
          {
            "name": "RGB_Style_5_Static_Or_Off",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          }
        ]
      },
      "hotkeys": {
        "libobs.show_scene_item.RGB_Style_1_Walk_Slow": [
          {
            "key": "OBS_KEY_1",
            "control": true
          }
        ],
        "libobs.hide_scene_item.RGB_Style_1_Walk_Slow": [
          {
            "key": "OBS_KEY_2",
            "control": true
          },
          {
            "key": "OBS_KEY_3",
            "control": true
          },
          {
            "key": "OBS_KEY_4",
            "control": true
          },
          {
            "key": "OBS_KEY_5",
            "control": true
          }
        ],
        "libobs.show_scene_item.RGB_Style_2_Worship_Chase": [
          {
            "key": "OBS_KEY_2",
            "control": true
          }
        ],
        "libobs.hide_scene_item.RGB_Style_2_Worship_Chase": [
          {
            "key": "OBS_KEY_1",
            "control": true
          },
          {
            "key": "OBS_KEY_3",
            "control": true
          },
          {
            "key": "OBS_KEY_4",
            "control": true
          },
          {
            "key": "OBS_KEY_5",
            "control": true
          }
        ],
        "libobs.show_scene_item.RGB_Style_3_Breath_Glow": [
          {
            "key": "OBS_KEY_3",
            "control": true
          }
        ],
        "libobs.hide_scene_item.RGB_Style_3_Breath_Glow": [
          {
            "key": "OBS_KEY_1",
            "control": true
          },
          {
            "key": "OBS_KEY_2",
            "control": true
          },
          {
            "key": "OBS_KEY_4",
            "control": true
          },
          {
            "key": "OBS_KEY_5",
            "control": true
          }
        ],
        "libobs.show_scene_item.RGB_Style_4_Royal_Gold": [
          {
            "key": "OBS_KEY_4",
            "control": true
          }
        ],
        "libobs.hide_scene_item.RGB_Style_4_Royal_Gold": [
          {
            "key": "OBS_KEY_1",
            "control": true
          },
          {
            "key": "OBS_KEY_2",
            "control": true
          },
          {
            "key": "OBS_KEY_3",
            "control": true
          },
          {
            "key": "OBS_KEY_5",
            "control": true
          }
        ],
        "libobs.show_scene_item.RGB_Style_5_Static_Or_Off": [
          {
            "key": "OBS_KEY_5",
            "control": true
          }
        ],
        "libobs.hide_scene_item.RGB_Style_5_Static_Or_Off": [
          {
            "key": "OBS_KEY_1",
            "control": true
          },
          {
            "key": "OBS_KEY_2",
            "control": true
          },
          {
            "key": "OBS_KEY_3",
            "control": true
          },
          {
            "key": "OBS_KEY_4",
            "control": true
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "Sub_Left_Zone",
      "settings": {
        "items": [
          {
            "name": "Zone_Motion_Backdrop",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "EasyWorship_NDI",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 40.0
            },
            "bounds": {
              "x": 768.0,
              "y": 432.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "ATEM_Live_Camera",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          }
        ]
      },
      "hotkeys": {
        "libobs.show_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F1"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F1"
          }
        ],
        "libobs.show_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F2"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F2"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera.1": [
          {
            "key": "OBS_KEY_F3"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI.1": [
          {
            "key": "OBS_KEY_F3"
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "Sub_Center_Zone",
      "settings": {
        "items": [
          {
            "name": "Center_Branding_Loop",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "EasyWorship_NDI",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 40.0
            },
            "bounds": {
              "x": 768.0,
              "y": 432.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "ATEM_Live_Camera",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          }
        ]
      },
      "hotkeys": {
        "libobs.show_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F4"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F4"
          }
        ],
        "libobs.show_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F5"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F5"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera.1": [
          {
            "key": "OBS_KEY_F6"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI.1": [
          {
            "key": "OBS_KEY_F6"
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "Sub_Right_Zone",
      "settings": {
        "items": [
          {
            "name": "Zone_Motion_Backdrop",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "EasyWorship_NDI",
            "visible": false,
            "pos": {
              "x": 0.0,
              "y": 40.0
            },
            "bounds": {
              "x": 768.0,
              "y": 432.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "ATEM_Live_Camera",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 768.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          }
        ]
      },
      "hotkeys": {
        "libobs.show_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F7"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F7"
          }
        ],
        "libobs.show_scene_item.EasyWorship_NDI": [
          {
            "key": "OBS_KEY_F8"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera": [
          {
            "key": "OBS_KEY_F8"
          }
        ],
        "libobs.hide_scene_item.ATEM_Live_Camera.1": [
          {
            "key": "OBS_KEY_F9"
          }
        ],
        "libobs.hide_scene_item.EasyWorship_NDI.1": [
          {
            "key": "OBS_KEY_F9"
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "MAIN_3_Zone_Mix",
      "hotkeys": {
        "OBSBasic.SelectScene": [
          {
            "key": "OBS_KEY_F10"
          }
        ]
      },
      "settings": {
        "items": [
          {
            "name": "Sub_Left_Zone",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          },
          {
            "name": "Sub_Center_Zone",
            "visible": true,
            "pos": {
              "x": 768.0,
              "y": 0.0
            }
          },
          {
            "name": "Sub_Right_Zone",
            "visible": true,
            "pos": {
              "x": 1536.0,
              "y": 0.0
            }
          },
          {
            "name": "Sub_RGB_Border_Controller",
            "visible": true,
            "locked": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "ALT_Wide_16x9_Focus",
      "hotkeys": {
        "OBSBasic.SelectScene": [
          {
            "key": "OBS_KEY_F11"
          }
        ]
      },
      "settings": {
        "items": [
          {
            "name": "Full_UltraWide_Loop",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 2304.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "Wide_Center_Video",
            "visible": true,
            "pos": {
              "x": 697.0,
              "y": 0.0
            },
            "bounds": {
              "x": 910.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "Sub_RGB_Border_Controller",
            "visible": true,
            "locked": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          }
        ]
      }
    },
    {
      "id": "scene",
      "name": "ALT_Full_UltraWide",
      "hotkeys": {
        "OBSBasic.SelectScene": [
          {
            "key": "OBS_KEY_F12"
          }
        ]
      },
      "settings": {
        "items": [
          {
            "name": "Full_UltraWide_Loop",
            "visible": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            },
            "bounds": {
              "x": 2304.0,
              "y": 512.0
            },
            "bounds_type": 2,
            "bounds_align": 0
          },
          {
            "name": "Sub_RGB_Border_Controller",
            "visible": true,
            "locked": true,
            "pos": {
              "x": 0.0,
              "y": 0.0
            }
          }
        ]
      }
    }
  ]
}
```

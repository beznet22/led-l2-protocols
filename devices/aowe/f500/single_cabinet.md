# Single-Cabinet Reverse-Engineering Runbook — `aowe/f500`

Goal: get real on-wire captures of the CMS130 → AOWE F500 stream **with one cabinet, no Gigabit TAP and no mirror switch**, then restore the wall. Approved scope: the wall may be put into a temporary 1-card / 2-card / 3-card sender layout for these tests; keep all 36 backup files intact; one cabinet only is wired for now.

**Capture point:** the cabinet's **second RJ45 (loop-out)** → a laptop **Gigabit NIC**. The laptop NIC only listens and sends nothing; no switch or TAP is needed when the NIC connects directly to the loop-out.

> **Update 2026-12-29 14:21 — the 100 Mbps FE dongle did not link.** With the loop-out cabled to `Ethernet 8` (Realtek USB FE / RTL8152, Npcap `\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}`) and the cable confirmed good and seated, Windows kept reporting `Disconnected` / `0 bps` while the adapter itself was PnP-OK. The AOWE F500 loop-out therefore appears to be **Gigabit-only**. Attach a **USB Gigabit NIC** (RTL8153/RTL8156 class) to the loop-out — direct into a laptop USB 3 port, **not** the USB hub — put it in LED mode, and substitute its Npcap device for `\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}` in every command below. A plain (non-mirroring) Gigabit switch between loop-out and laptop will **not** work: it filters the unicast video frames addressed to downstream card MACs.

**Current physical wiring (confirmed 2026-12-29):**

| Link | From | To | State |
|---|---|---|---|
| Video | CMS130 back physical port labelled **"1"** (= logical `sender0:port0`) | Cabinet input RJ45 | connected; card 0 answers on port 0, port 1 is empty |
| Capture | Cabinet **loop-out** RJ45 (second port) | Laptop USB **Gigabit** NIC (direct into a USB 3 port, not the hub) | **needs a USB Gigabit NIC** — the 100 Mbps FE `Ethernet 8` stayed Disconnected with the loop-out cabled (cable confirmed good/seated, 2026-12-29 14:21); loop-out appears Gigabit-only |
| Control | CMS130 USB (`USB@1-4.3`) | Laptop USB | connected; NovaLCT must stay closed |

## Safety rules

1. **Active registers only.** `test_topology.ts apply/restore` write the sender's *active* geometry via `applyTopology` / `restoreOscfg(..., { topology: true })` and never call `persistTopology`. The stored 36-card 18×2 layout is untouched, `read_topology.ts` / `test_topology.ts status` still show 36 stored cabinets, and **a CMS130 power cycle reverts the active layout to the full wall**.
2. **Do not open NovaLCT** (or its helpers `MarsServerProvider`, `NovaMonitorManager`, `LCT_XCenter`, `marsproxy`) while a `test_topology.ts` command runs — it holds the USB interface (`LIBUSB_ERROR_ACCESS`). Check with:
   ```powershell
   Get-Process | Where-Object { $_.ProcessName -match 'NovaLCT|MarsServer|NovaMonitor|LCT_XCenter|marsproxy' }
   ```
3. **Do not touch Wi-Fi.** `Ethernet 8` is already in LED mode (only `nmap_npcap` enabled, snapshot in `backups/nic_bindings.json`); leave it there for captures. Restore normal mode only when finished: `.\scripts\nic_normal_mode.ps1 -AdapterName 'Ethernet 8'` (elevated).
4. **Keep port 1 empty and do not daisy-chain a second cabinet** until Tests 1, 2 and 4 are captured. Test 3 needs a second cabinet later.
5. Guardrails: captures go to `captures/aowe/f500/single/*.pcapng` (gitignored), inspect only with `core/query_pcap.ts` (≤ 30 lines, no payload bytes), every live `tshark` capture keeps `-c <packets>` and `-a duration:<sec>`.

## 0. Pre-flight (once, before Test 1)

```powershell
$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"

# 1) link check after attaching the USB Gigabit NIC to the cabinet loop-out:
#    expect Status Up, LinkSpeed 1 Gbps. (Ethernet 8 = 100 Mbps FE stayed Disconnected with the
#    loop-out cabled — the loop-out is Gigabit-only.)
Get-NetAdapter | Format-Table Name, InterfaceDescription, Status, LinkSpeed
bun run core/wpcap_ffi.ts        # note the new adapter's Npcap \Device\NPF_{GUID}
# put the new adapter in LED mode (elevated; this overwrites backups/nic_bindings.json):
#   .\scripts\nic_led_mode.ps1 -AdapterName '<new adapter name>'
# then use its Npcap device in place of \Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD} below.

# 2) read-only CMS130 probe (~20 s): stored layout must still be 18x2 / 36 cabinets,
#    live: sender0:port0 responding=1/18 (first missing k1), sender0:port1 responding=0/18
bun run devices/aowe/f500/test_topology.ts status

# 3) display + tshark sanity (no capture)
bun run core/capture_visuals.ts --list-displays
Test-Path 'C:\Program Files\Wireshark\tshark.exe'
```

If `status` shows anything other than 1 responding card on port 0, stop and record the output before continuing.

## 1. Test layouts

All layouts are generated offline from `backups/aowe_f500_screen.scr` and saved to `devices/aowe/f500/test_layouts/*.scr` (`plan` writes the `.scr` without touching USB; `apply` writes it then applies it to the CMS130).

| Command | `.scr` / layout | Active geometry (sender0:port0) | Sender source crop | Est. raw stream (RGB888 @ 60 Hz) | Test |
|---|---|---|---|---|---|
| `apply --layout chain --n 1` | `p0_chain_n1` | 1×1 grid, k0 at (0,0) | x0 y0, 128×256 | 47.2 Mbps | 1, 4 baseline |
| `apply --layout chain --n 2` | `p0_chain_n2` | 2×1 grid, k0 (0,0), k1 (128,0) | x0 y0, 256×256 | 94.4 Mbps | 2a |
| `apply --layout chain --n 3` | `p0_chain_n3` | 3×1 grid, k0 (0,0), k1 (128,0), k2 (256,0) | x0 y0, 384×256 | 141.6 Mbps | 2b |
| `apply --layout offset-x` | `p0_offset-x` | 1×1 grid, k0 at (**128**,0) | x128 y0, 128×256 | 47.2 Mbps | 4a |
| `apply --layout offset-y` | `p0_offset-y` | 1×1 grid, k0 at (0,**256**) | x0 y256, 128×256 | 47.2 Mbps | 4b |
| `restore` | re-applies `backups/aowe_f500.oscfg` topology | full 18×2 wall, 36 cards | x0 y0, 2304×512 | — | cleanup |

Notes:

- **All of these layouts and `restore` were rehearsed on the CMS130 with the single cabinet on 2026-12-29; every one succeeded.** Each `apply` prints `apply: complete — all N configured card-topology request(s) acknowledged (physical presence: see live probe)`, followed by the live liveness line — with one cabinet attached that line is `live sender0:port0: responding 1/N [k0]` for every layout (N = 1, 2 or 3). The controller acknowledges topology writes addressed to cards k1..kN-1 even though those cards are absent, so **use the live liveness line, not "complete", to know what is physically present**. The sender is now streaming the 2- or 3-card geometry even though only k0 responds.
- **Absent-card safety net:** if a controller ever surfaces a card-addressed `ResponseError`/`TimeoutError` for an absent card, `test_topology.ts` prints `active sender geometry written; SDK stopped at sender0:port0:card1 (SetScaleInfo) …` and `recalculated present cards: k0`. Any other error (including a stop at card 0) is rethrown — stop and record the exact message.
- `plan --layout ...` performs the same build + `.scr` round-trip validation without USB.
- `restore` prints its read-only preflight plan (`topology=true receivingCards=0 persistTopology=false`), then applies the full 36-card layout from `backups/aowe_f500.oscfg`: `restore: complete — all 36 configured card-topology request(s) acknowledged (physical presence: see live probe)`, then probes card 0 of each port → `live sender0:port0: responding 1/1 [k0]`, `live sender0:port1: responding 0/1`.

## 2. Test matrix

Use **solid colours only** (`red`, `green`, `blue`, `black`, `white`, `gray50`). `capture_visuals.ts` renders the pattern at the layout's wall size and stretches it full-screen on the display, while the sender crops only the `source` rectangle above from its DVI input — solid colours are therefore position-independent. Run from the repo root, in a normal (non-elevated) shell unless `tshark` reports a permission error on the adapter; the laptop display will be taken over by Edge for the 5 s capture. `--allow-primary` falls back to the laptop panel when no HDMI display is detected and is ignored when a secondary display exists.

Suggested capture settings: `--duration 5 --max-packets 400000` (tshark starts 1.2 s before Edge launches, so ≥ 3 s of settled pattern lands in the file); `-c 400000` stops early only if the stream carries more than ~80k packets/s.

### Test 1 — one physical card, 1-card layout (does loop-out pass the full stream?)

```powershell
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 1
# expect: apply: complete ... ; live sender0:port0: responding 1/1 [k0] (already the active layout since the rehearsal)

bun run core/capture_visuals.ts --pattern red --cols 1 --rows 1 --allow-primary `
  --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
  --out captures/aowe/f500/single/t1_chain_n1_red.pcapng --duration 5 --max-packets 400000
bun run core/query_pcap.ts captures/aowe/f500/single/t1_chain_n1_red.pcapng --packets 8 --gaps --max-lines 30
```

Then repeat the capture (same layout) for `green`, `blue`, `black` into `t1_chain_n1_green.pcapng`, `t1_chain_n1_blue.pcapng`, `t1_chain_n1_black.pcapng`. These four give the differential set (EtherType/MACs, packet sizes, 60 Hz period, per-channel byte order/bit depth):

```powershell
foreach ($c in 'green','blue','black') {
  bun run core/capture_visuals.ts --pattern $c --cols 1 --rows 1 --allow-primary `
    --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
    --out "captures/aowe/f500/single/t1_chain_n1_$c.pcapng" --duration 5 --max-packets 400000
}
```

**Interpretation**

- **Pass-through (full stream visible):** loop-out carries the card-0 stream itself (~47 Mbps raw payload, likely ~50–60 Mbps on the wire). `query_pcap` shows a steady unicast flow with 60 Hz periodicity; the four colour captures differ only in pixel bytes → this is the primary protocol capture. Record EtherTypes, MACs, packet length histogram, header/tag layout and inter-arrival stats.
- **Strip / regenerate (nothing or only downstream data):** with only one configured card there is nothing downstream, so the loop-out is idle (only link/broadcast noise or an empty capture). Go to Test 2 — the 2- and 3-card geometries give the card residual data to forward.

### Test 2 — virtual downstream cards, 1 physical card (how per-card slices are framed)

```powershell
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 2
# expect: apply: complete ... ; live sender0:port0: responding 1/2 [k0]
bun run core/capture_visuals.ts --pattern red --cols 2 --rows 1 --allow-primary `
  --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
  --out captures/aowe/f500/single/t2a_chain_n2_red.pcapng --duration 5 --max-packets 500000
bun run core/query_pcap.ts captures/aowe/f500/single/t2a_chain_n2_red.pcapng --packets 8 --gaps --max-lines 30

bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 3
# expect: apply: complete ... ; live sender0:port0: responding 1/3 [k0]
bun run core/capture_visuals.ts --pattern red --cols 3 --rows 1 --allow-primary `
  --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
  --out captures/aowe/f500/single/t2b_chain_n3_red.pcapng --duration 5 --max-packets 500000
bun run core/query_pcap.ts captures/aowe/f500/single/t2b_chain_n3_red.pcapng --packets 8 --gaps --max-lines 30
```

Also capture `green` / `blue` for any layout that shows traffic (`t2a_chain_n2_green`, …).

**Interpretation**

- Compare packet count / byte volume and packet lengths against Test 1. If loop-out forwards **only the downstream cards' slices**, Test 2a carries roughly k1's slice (~47 Mbps raw worth) in a distinct frame/header pattern from Test 1; Test 2b adds k2 (~94 Mbps on the loop-out, which is right at the 100 Mbps FE ceiling — expect saturation/drops if raw). If the card **strips its own slice from packets in place** rather than re-framing, compare the per-packet layout between T1 and T2.
- If Test 1 was pass-through, T2 shows whether the card modifies the stream at all, and how k1/k2 data is addressed (card index/port fields in the header, per-card slice offset, packet boundaries).
- If both tests show no video traffic on the loop-out, treat the loop-out as gated on a downstream link and run Test 3 when a second cabinet is available; record the negative result in `protocol_spec.md` and `hardware_topology.md`.

### Test 4 — position variation (is the stream sliced by chain position or canvas position?)

```powershell
bun run devices/aowe/f500/test_topology.ts apply --layout offset-x
# expect: complete ... ; live responding 1/1 [k0]
bun run core/capture_visuals.ts --pattern red --cols 1 --rows 1 --allow-primary `
  --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
  --out captures/aowe/f500/single/t4a_offset_x_red.pcapng --duration 5 --max-packets 400000
bun run core/query_pcap.ts captures/aowe/f500/single/t4a_offset_x_red.pcapng --packets 8 --gaps --max-lines 30

bun run devices/aowe/f500/test_topology.ts apply --layout offset-y
# expect: complete ... ; live responding 1/1 [k0]
bun run core/capture_visuals.ts --pattern red --cols 1 --rows 1 --allow-primary `
  --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
  --out captures/aowe/f500/single/t4b_offset_y_red.pcapng --duration 5 --max-packets 400000
bun run core/query_pcap.ts captures/aowe/f500/single/t4b_offset_y_red.pcapng --packets 8 --gaps --max-lines 30
```

**Interpretation**

- All three 1-card layouts (Test 1 at x0 y0, 4a at x128 y0, 4b at x0 y256) produce the same 47.2 Mbps for one card. Compare each capture (volume, packet sizes, header/tag pattern, per-packet order) with `t1_chain_n1_red.pcapng`:
  - **identical structure and payload layout** → the stream carries a per-chain-index slice, independent of canvas position; sender geometry/position is handled by cropping/ordering in the sender, not in the per-card slice.
  - **different slice order / offsets / header fields** → the stream is addressed by canvas position (X/Y) and we have found where it lives.
- Capture `green`/`blue` too for whichever offset layout differs from Test 1, to check channel/bit-depth assumptions.
- If `apply` rejects an offset layout (validation error before any write), record the message; Tests 1 and 2 still stand.

### Test 3 — real 2-card daisy-chain (only when a second cabinet is available; do NOT do this yet)

1. With the CMS130 powered off or idle, connect **cabinet A loop-out → cabinet B input**. Leave cabinet B loop-out free or connect it to `Ethernet 8` for the final capture.
2. `bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 2` — both cards should now answer: `complete — all 2 configured card(s) acknowledged`, `live sender0:port0: responding 2/2 [k0, k1]`.
3. Capture 5 s of `red` (and `green`/`blue`) with `Ethernet 8` on **A loop-out** (`t3a_chain_n2_a_loopout_red.pcapng`), then move the capture cable to **B loop-out** (`t3b_chain_n2_b_loopout_red.pcapng`), comparing both with Test 1 and Test 2a.
4. Optional: `apply --layout chain --n 3` (k2 virtual) with `Ethernet 8` on B loop-out — shows whether each card strips its own slice before forwarding (`t3c_chain_n3_b_loopout_red.pcapng`).
5. After Test 3, remove the second cabinet if the wall must return to one cabinet; `restore` (or a CMS130 power cycle) re-applies the stored full-wall layout.

## 3. After the captures — restore

```powershell
# Active layout back to the stored 36-card 18x2 wall (preflight + active-only apply; no persist)
bun run devices/aowe/f500/test_topology.ts restore
# Expect: restore: complete ... ; live sender0:port0: responding 1/1 [k0] ; live sender0:port1: responding 0/1
bun run devices/aowe/f500/test_topology.ts status      # stored layout still 18x2, 36 cabinets; live 1/18 on port 0, 0/18 on port 1
```

A CMS130 power cycle also reverts the active layout to the stored full wall. Then take `Ethernet 8` out of LED mode if you need normal networking on it:

```powershell
# elevated PowerShell
.\scripts\nic_normal_mode.ps1 -AdapterName 'Ethernet 8'
```

Write verified findings to `devices/aowe/f500/protocol_spec.md` as soon as they are confirmed (EtherType/MACs, frame period, per-packet structure, slice mapping, loop-out behaviour, canvas-position dependence), and update `hardware_topology.md` with the actual loop-out link speed and capture point.

## 4. What to record per capture

- `query_pcap.ts` summary: packet count, capture duration, bytes, MAC/EtherType tables, length histogram, printable 4-byte payload tags, inter-arrival stats. Never dump payload bytes or `tshark -V` / `-T json`.
- Link speed shown by `Get-NetAdapter -Name 'Ethernet 8'` and whether the file was cut short by `-c` (tshark stops at the limit) or `-a duration:`.
- File path and layout active during the capture.
- For multi-card runs (Test 2b, Test 3): whether packet loss/saturation is evident (comparison of captured rate vs expected stream rate).

## Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| `Ethernet 8` stays `Disconnected` / `0 bps` after cabling the loop-out | **CONFIRMED 2026-12-29 14:21:** cable good and seated, adapter PnP-OK, still no link → the AOWE F500 loop-out is Gigabit-only and will not negotiate 100BASE-TX with the RTL8152 | Use a **USB Gigabit NIC** on the loop-out (RTL8153/RTL8156 class, direct into a laptop USB 3 port — not the USB hub). Put it in LED mode (`.\scripts\nic_led_mode.ps1 -AdapterName '<name>'`, elevated; overwrites `backups/nic_bindings.json` with the new adapter's snapshot), note its Npcap device (`bun run core/wpcap_ffi.ts`), record it in `hardware_topology.md`, and use it in place of `Ethernet 8` / `\Device\NPF_{639BA941-...}`. A plain non-mirroring Gigabit switch in between will not work (it filters unicast video) |
| `tshark` cannot open the adapter / permission error | Npcap restricts capture to administrators | Run the capture command from an elevated PowerShell (or use the `capture_visuals.ts` output to confirm the error); keep `-c` and `-a duration:` |
| Capture file is empty or only broadcast/multicast | loop-out is not forwarding card-0 data (strip/regenerate behaviour) | Run Test 2 (virtual k1/k2); if that is also empty, wait for Test 3 with a second cabinet |
| Test 2 shows growth but Test 2b (3-card) looks lossy/slow | loop-out forwards raw slices and 3 cards exceed the 100 Mbps FE link | Keep 2-card results as-is; record the saturation; a Gigabit NIC on the loop-out resolves it |
| `apply` stops at card 0 or throws a non-card error; live probe shows 0 responding | sender geometry or card did not accept the active layout | Stop, save the exact console text, re-run `status`; stored layout is untouched — run `restore` (if USB still works) or power-cycle the CMS130 to return to the stored full wall |
| `test_topology.ts` fails to open USB (`LIBUSB_ERROR_ACCESS`, busy) | NovaLCT or a helper holds the USB interface | Close NovaLCT and kill `MarsServerProvider`, `NovaMonitorManager`, `LCT_XCenter`, `marsproxy`; retry |
| `capture_visuals.ts` refuses with "No secondary display detected" | HDMI display is not connected | Add `--allow-primary` (included in the commands above), or connect the HDMI display |
| Capture looks fine but the cabinet shows garbage/black | sender is not receiving the pattern, or crop is not where expected | Confirm the active layout (`status` / the `apply` output), check the Edge window is full-screen on the display feeding the CMS130 DVI/HDMI input |

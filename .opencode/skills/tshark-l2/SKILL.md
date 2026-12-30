---
name: tshark-l2
description: Bounded, low-context raw Layer 2 Ethernet capture and pcapng analysis for the LED L2 protocol catalog. Use when starting or writing tshark/dumpcap captures, capturing visual patterns, or inspecting captures/<vendor>/<model>/*.pcapng. Enforces -c packet limits, file-only captures, and <=30-line summaries with no raw packet hex.
---

# tshark-l2 — bounded raw-L2 capture & inspection

Project guardrails (see `docs/BLUEPRINT.md`):

1. **Never print raw packet hex, `tshark -V`, or `tshark -T json/ek/psml/pdml` to stdout.** Capture to
   `captures/<vendor>/<model>/*.pcapng`; inspect only through `core/query_pcap.ts`.
2. **Every live capture must pass `-c <max-packets>`** (and we also pass `-a duration:<sec>` so a
   capture can never run unbounded). Output goes to the file only (`-w <out> -F pcapng`).
3. **Keep `core/query_pcap.ts` stdout to <= 30 lines** (`--max-lines N` overrides; default 30). Use
   `--json` only when feeding another script, never to dump packets.
4. Write verified findings to `devices/<vendor>/<model>/protocol_spec.md`; run `/new` between phases.

## Devices & tools

- List Npcap devices (no tshark needed): `bun run core/wpcap_ffi.ts` or
  `bun run core/stream_engine.ts --list-devices`.
- `tshark.exe` / `dumpcap.exe`: `C:\Program Files\Wireshark\`. `wpcap.dll`:
  `C:\Windows\System32\Npcap\wpcap.dll` (Npcap 1.90). `wpcap_ffi.ts` loads it with `bun:ffi`, no libpcap
  install needed.
- Windows adapter → Npcap name: `\Device\NPF_{InterfaceGuid}` (see
  `devices/aowe/f500/backups/nic_bindings.json` and `hardware_topology.md`).
- `\Device\NPF_Loopback` is available for send/receive self-tests without hardware. Note its quirk:
  `pcap_sendpacket`/sendqueue reject **unicast** destinations on loopback (use broadcast/multicast), and
  tshark records it with linktype 0 (NULL/loopback) even though Ethernet frames loop back unchanged.
- No Python, no PowerShell packet parsing: TypeScript on Bun + `bun:ffi` only.

## Capture commands

Raw bounded capture (always `-c` + `-a duration:`):

```powershell
& 'C:\Program Files\Wireshark\tshark.exe' -n -i '\Device\NPF_{GUID}' -c 200000 -a duration:3 `
    -w captures/aowe/f500/02_red.pcapng -F pcapng
```

Prefer the drivers, which enforce the limits and kill their child processes:

```powershell
# visual pattern shown full-screen on the secondary HDMI display while capturing
bun run core/capture_visuals.ts --pattern red --iface '\Device\NPF_{GUID}' `
    --out captures/aowe/f500/02_red.pcapng --duration 3 --max-packets 200000
bun run core/capture_visuals.ts --list-displays      # pick a display with --display N
bun run core/capture_visuals.ts --list-patterns      # black,red,green,blue,gray50,white,top-left,bottom-right,cabinet-grid,…
bun run core/capture_visuals.ts --pattern brightness-step --steps 255,128,255 --step-ms 1500 --iface … --duration 6
bun run core/capture_visuals.ts --image .\frame.jpg --iface … --duration 3      # or --frames-dir <dir> --fps 60
bun run core/capture_visuals.ts --pattern red --no-capture --allow-primary      # preview only, no NIC
# processor power OFF -> ON startup handshake/LUT burst
bun run core/capture_cold_boot.ts --iface '\Device\NPF_{GUID}' --duration 20 --max-packets 100000
```

`capture_visuals.ts` renders patterns with `sharp` to `patterns/<vendor>/<model>/<name>.png` + a static
HTML page, launches Edge in `--kiosk` on the chosen display (`--user-data-dir` under `patterns/`), starts
tshark first (`--pre-capture-ms`), waits `--settle-ms`, and kills Edge on exit. If no secondary display
is detected it refuses unless `--allow-primary` is passed.

## Inspecting a capture (<= 30 lines)

```powershell
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --gaps --packets 5 --max-lines 25
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --eth-type 0x88b5 --mac 00:34:cb:4c:00:00:03:ca
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --min-len 60 --max-len 1514 --json
```

`query_pcap.ts` is a native streaming pcapng reader (SHB/IDB/EPB/PB/SPB, per-interface timestamp
resolution, truncated-tail tolerant). It prints only derived summaries and headers: file size, interface
list, packet count/span/pps, frame-length histogram, EtherType histogram, top src/dst MACs, flows,
printable 4-byte payload tags (`payloadAsciiTag`, e.g. `"USBC"`), VLAN count, and optional inter-arrival
gap stats. `--packets N` adds one compact header line per packet (index, relative time, length, MACs,
EtherType, tag) — **no payload bytes**.

For protocol-diff work:
- Capture the same window length for every pattern (default 3 s captures ≈ 180 refresh cycles at 60 Hz).
- Compare `--gaps` and frame-length histograms between `01_black` and `02_red`; the delta in frame bytes
  is the per-pixel/per-channel payload footprint.
- Compare `--mac`/`--eth-type` between video captures and `10_cold_boot`/`12_config_push`/`15_cabinet_telemetry`
  to separate the video stream from control/telemetry frames.

## Programmatic use (scripts/tests)

```ts
import { PcapHandle } from './core/wpcap_ffi.ts';
import { queryPcap, formatSummary } from './core/query_pcap.ts';

const h = PcapHandle.open('\\Device\\NPF_{GUID}', { readTimeoutMs: 50 });
try {
  h.sendQueue(frames);            // one pcap_sendqueue_transmit batch (no FCS)
  const pkt = h.next();           // { tsSec, tsUsec, caplen, len, data } | null
  console.log(h.stats());         // { recv, drop, ifdrop }
} finally { h.close(); }

const summary = queryPcap('captures/aowe/f500/02_red.pcapng', { packets: 5, gaps: true, maxLines: 30 });
for (const line of formatSummary(summary, 30)) console.log(line);
```

Live capture helper: `startTsharkCapture({ iface, out, maxPackets, durationSec })` in
`core/capture_util.ts` throws before spawning if `maxPackets` is not a positive integer or `durationSec`
is not > 0. It returns `{ pid, done, kill(), wasKilled() }`.

## Do / Don't

- DO run live tshark only from an elevated shell if Npcap requires it; DO keep `-c` and `-a duration:`.
- DO prefer `wpcap_ffi.ts` (`PcapHandle.sendQueue`) for sending — no external process per frame.
- DO delete stale partial captures or rerun; `query_pcap.ts` reports `WARNING: file truncated tail`.
- DON'T run `tshark -V`, `tshark -T json`, `tshark -x`, or `Get-Content` on a `.pcapng` to stdout.
- DON'T touch the Wi-Fi adapter; LED-mode scripts refuse wireless adapter names.
- DON'T read `.rcfgx` XML into the chat wholesale; use `backup_manifest.json` / targeted queries.

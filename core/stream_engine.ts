/**
 * Generic LED L2 streaming engine.
 *
 * Owns media rendering, 60 Hz pacing, NIC isolation (runs `scripts/nic_led_mode.ps1` on
 * start and `scripts/nic_normal_mode.ps1` on exit/SIGINT) and raw Ethernet transmission via
 * `wpcap.dll` (`PcapHandle.sendQueue`). Device-specific framing lives in an
 * `L2DeviceCodec` plugin (`devices/<vendor>/<model>/codec.ts` or `--codec mock`).
 *
 * Modes:
 *   (default)     stream solid color / pattern / image / frame sequence / sweep at --fps
 *   --provision   ask the codec to provision blank receiving cards
 *   --monitor     poll telemetry via the codec and print parsed samples
 *
 * Examples:
 *   # pipeline smoke test without hardware (built-in mock codec):
 *   bun run core/stream_engine.ts --codec mock --solid '#ff0000' --dry-run --frames 3
 *   bun run core/stream_engine.ts --codec mock --sweep --dry-run --frames 4 --fps 60
 *   # preview a rendered frame as PNG:
 *   bun run core/stream_engine.ts --codec mock --pattern cabinet-grid --dry-run --preview patterns/preview.png
 *   # live (requires elevation for NIC mode scripts + Npcap):
 *   bun run core/stream_engine.ts --codec devices/aowe/f500/codec.ts --solid '#ff0000' \
 *       --iface '\Device\NPF_{GUID}' --adapter 'Ethernet 8' --frames 120
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  solidRgb,
  wallGeometry,
  type CodecContext,
  type L2DeviceCodec,
  type L2Transport,
  type StreamConfig,
  type WallGeometry,
} from './device_codec.ts';
import { generatePattern, loadImageAsWallRgb, patternToPng, resolveColor, SWEEP_PATTERNS } from './patterns.ts';
import { describeEtherType, parseEthernetHeader } from './ether.ts';
import { mockCodec } from './mock_codec.ts';
import { listDevices, PcapHandle, wpcapVersion } from './wpcap_ffi.ts';

const CORE_DIR = import.meta.dir;
const SCRIPTS_DIR = resolve(CORE_DIR, '..', 'scripts');
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);

const USAGE = `Usage: bun run core/stream_engine.ts --codec <mock|path|vendor/model> [options]
Codec:
  --codec <spec>        "mock" (built-in synthetic test codec), a file path, or vendor/model
                        (resolves to devices/<vendor>/<model>/codec.ts exporting L2DeviceCodec)
Wall:
  --cols <n> --rows <n>              cabinet grid (default 18 x 2)
  --cabinet-w <px> --cabinet-h <px>  cabinet pixels (default 128 x 256)
Source:
  --solid <color>       solid color: named (red, green, blue, white, gray50, black) or #RRGGBB
  --pattern <name>      pattern from core/patterns.ts (e.g. cabinet-grid, top-left, bottom-right)
  --image <file>        image resized to the wall (--fit fill|contain|cover, default fill)
  --frames-dir <dir>    image sequence looped at --fps (video verification)
  --max-preload-mb <n>  memory cap for preloaded --frames-dir frames (default 512 MB)
  --sweep               cycle test patterns (red, green, blue, white, gray50, top-left, bottom-right, cabinet-grid)
  --sweep-frames <n>    refresh ticks per sweep pattern (default = --fps, i.e. 1 s)
Streaming:
  --fps <n>             refresh rate (default 60)
  --frames <n>          refresh ticks to send; 0 = until SIGINT (default: 1 in --dry-run, 0 live)
  --iface <device>      Npcap device name (required unless --dry-run)
  --adapter <name>      Windows adapter name for NIC mode scripts (default "Ethernet 8")
  --dry-run             encode only: no NIC open, no transmission, no NIC-mode scripts
  --no-nic-mode         skip scripts/nic_led_mode.ps1 / scripts/nic_normal_mode.ps1 even when live
  --preview <file.png>  write the first rendered frame to a PNG
Modes:
  --provision           call codec.provision(ctx)
  --monitor             telemetry poll loop (codec.buildTelemetryPoll / parseTelemetry)
  --polls <n>           monitor polls (default 5; 0 = until SIGINT)
  --poll-ms <ms>        delay between monitor polls (default 1000)
  --poll-window-ms <ms> reply collection window per poll (default 300)
Other:
  --list-devices        list Npcap devices and exit
  --help                this text`;

interface Args {
  [key: string]: string | boolean | undefined;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}" (try --help)`);
    const eq = arg.indexOf('=');
    if (eq > 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else out[key] = true;
  }
  return out;
}

function numArg(args: Args, name: string, def: number): number {
  const v = args[name];
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name}: "${String(v)}" is not a number`);
  return n;
}

function strArg(args: Args, name: string): string | undefined {
  const v = args[name];
  return typeof v === 'string' ? v : undefined;
}

async function loadCodec(spec: string): Promise<L2DeviceCodec> {
  if (spec === 'mock') {
    const fresh: L2DeviceCodec = { ...mockCodec };
    return fresh;
  }
  const candidates = [spec, resolve(spec), spec.endsWith('.ts') ? '' : join('devices', spec, 'codec.ts')].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(`Codec "${spec}" not found (tried: ${candidates.join(', ')}). Pass "mock" for the built-in test codec.`);
  }
  const mod = (await import(pathToFileURL(resolve(found)).href)) as { codec?: L2DeviceCodec; default?: L2DeviceCodec };
  const codec = mod.codec ?? mod.default;
  if (!codec || typeof codec !== 'object' || typeof codec.encodeFrame !== 'function' || typeof codec.id !== 'string') {
    throw new Error(`${found} must export an L2DeviceCodec as named \`codec\` or default export`);
  }
  return codec;
}

interface Source {
  description: string;
  frameAt(tick: number): Promise<Buffer> | Buffer;
}

async function buildSource(args: Args, geo: WallGeometry, fps: number): Promise<Source> {
  const framesRgbBytes = geo.width * geo.height * 3;
  const solid = strArg(args, 'solid');
  const pattern = strArg(args, 'pattern');
  const image = strArg(args, 'image');
  const framesDir = strArg(args, 'frames-dir');
  const sweep = Boolean(args.sweep);
  const chosen = [solid !== undefined, pattern !== undefined, image !== undefined, framesDir !== undefined, sweep].filter(Boolean).length;
  if (chosen > 1) throw new Error('Choose only one source: --solid, --pattern, --image, --frames-dir or --sweep');

  if (solid !== undefined) {
    const c = resolveColor(solid);
    const rgb = solidRgb(geo.width, geo.height, c.r, c.g, c.b);
    return { description: `solid #${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`, frameAt: () => rgb };
  }
  if (pattern !== undefined) {
    const p = generatePattern(pattern, geo);
    return { description: `pattern ${pattern}: ${p.description}`, frameAt: () => p.rgb };
  }
  if (image !== undefined) {
    const src = resolve(image);
    if (!existsSync(src)) throw new Error(`--image not found: ${src}`);
    const fit = (strArg(args, 'fit') ?? 'fill') as 'fill' | 'contain' | 'cover';
    const rgb = await loadImageAsWallRgb(src, geo, fit);
    return { description: `image ${src} → ${geo.width}x${geo.height} (${fit})`, frameAt: () => rgb };
  }
  if (framesDir !== undefined) {
    const dir = resolve(framesDir);
    if (!existsSync(dir)) throw new Error(`--frames-dir not found: ${dir}`);
    const files = readdirSync(dir)
      .filter((f) => IMAGE_EXTENSIONS.has(extname(f).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (files.length === 0) throw new Error(`No image files in ${dir}`);
    const totalBytes = files.length * framesRgbBytes;
    const maxPreloadMb = Math.max(1, numArg(args, 'max-preload-mb', 512));
    if (totalBytes > maxPreloadMb * 1024 * 1024) {
      throw new Error(
        `--frames-dir too large to preload (${files.length} frames ≈ ${(totalBytes / 1048576).toFixed(0)} MB > ${maxPreloadMb} MB); ` +
          'use fewer frames or raise --max-preload-mb',
      );
    }
    const frames: Buffer[] = [];
    for (const f of files) frames.push(await loadImageAsWallRgb(join(dir, f), geo, 'fill'));
    return {
      description: `frames-dir ${dir}: ${files.length} frame(s) preloaded, looping at ${fps} fps`,
      frameAt: (tick: number) => frames[tick % frames.length]!,
    };
  }
  if (sweep) {
    const dwell = Math.max(1, Math.trunc(numArg(args, 'sweep-frames', Math.max(1, Math.round(fps)))));
    const cache = new Map<string, Buffer>();
    const get = (name: string): Buffer => {
      let rgb = cache.get(name);
      if (!rgb) {
        rgb = generatePattern(name, geo).rgb;
        cache.set(name, rgb);
      }
      return rgb;
    };
    return {
      description: `sweep ${SWEEP_PATTERNS.join(' → ')} (${dwell} ticks each)`,
      frameAt: (tick: number) => get(SWEEP_PATTERNS[Math.floor(tick / dwell) % SWEEP_PATTERNS.length]!),
    };
  }
  const black = solidRgb(geo.width, geo.height, 0, 0, 0);
  return { description: 'solid #000000 (default black)', frameAt: () => black };
}

function runNicScript(script: string, adapter: string): void {
  const r = Bun.spawnSync(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(SCRIPTS_DIR, script), '-AdapterName', adapter],
    { stdout: 'pipe', stderr: 'pipe' },
  );
  const out = r.stdout.toString().trim();
  const err = r.stderr.toString().trim();
  if (r.exitCode !== 0) {
    throw new Error(`${script} failed (exit ${r.exitCode}) for adapter "${adapter}". Run stream_engine.ts from an elevated PowerShell. ${err || out}`.trim());
  }
  if (out) console.log(`[nic] ${out}`);
}

function makeTransport(handle: PcapHandle, cfg: StreamConfig): L2Transport {
  return {
    async send(frames: Buffer | Buffer[]) {
      const list = Array.isArray(frames) ? frames : [frames];
      if (list.length === 0) return;
      handle.sendQueue(list, true);
    },
    async recv(timeoutMs = cfg.pollWindowMs) {
      const deadline = performance.now() + timeoutMs;
      for (;;) {
        const pkt = handle.next();
        if (pkt) return pkt.data;
        if (performance.now() >= deadline) return null;
      }
    },
  };
}

async function sleepUntil(target: number, stop: { value: boolean }): Promise<void> {
  for (;;) {
    if (stop.value) return;
    const remaining = target - performance.now();
    if (remaining <= 0) return;
    if (remaining > 1.5) await Bun.sleep(remaining - 0.8);
    else await Bun.sleep(0);
  }
}

function summarizeFrames(frames: Buffer[]): string {
  if (frames.length === 0) return '0 frames';
  let bytes = 0;
  let minLen = Infinity;
  let maxLen = 0;
  const types = new Map<number, number>();
  for (const f of frames) {
    bytes += f.length;
    minLen = Math.min(minLen, f.length);
    maxLen = Math.max(maxLen, f.length);
    const hdr = parseEthernetHeader(f);
    const key = hdr ? hdr.etherType : -1;
    types.set(key, (types.get(key) ?? 0) + 1);
  }
  const typeTxt = [...types.entries()].map(([t, n]) => `${t === -1 ? 'short/non-eth' : describeEtherType(t)}:${n}`).join(', ');
  return `${frames.length} frames, ${bytes} bytes, len ${minLen}..${maxLen}, ethertypes ${typeTxt}`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (args['list-devices']) {
    console.log(wpcapVersion());
    for (const d of listDevices()) {
      const flags = [d.loopback ? 'loopback' : '', d.up ? 'up' : 'down', d.running ? 'running' : ''].filter(Boolean).join(',');
      console.log(`  ${d.name}  "${d.description}"  [${flags}]`);
    }
    return;
  }

  const dryRun = Boolean(args['dry-run']);
  const codecSpec = strArg(args, 'codec');
  if (!codecSpec) throw new Error('--codec is required: "mock", a path to codec.ts, or vendor/model (e.g. aowe/f500)');
  const geo = wallGeometry(
    Math.trunc(numArg(args, 'cols', 18)),
    Math.trunc(numArg(args, 'rows', 2)),
    Math.trunc(numArg(args, 'cabinet-w', 128)),
    Math.trunc(numArg(args, 'cabinet-h', 256)),
  );
  const fps = numArg(args, 'fps', 60);
  if (!(fps > 0) || fps > 1000) throw new Error('--fps must be > 0 and <= 1000');
  const framesArg = numArg(args, 'frames', dryRun ? 1 : 0);
  if (!Number.isInteger(framesArg) || framesArg < 0) throw new Error('--frames must be a non-negative integer');
  const mode: 'stream' | 'provision' | 'monitor' = args.provision ? 'provision' : args.monitor ? 'monitor' : 'stream';
  if (args.provision && args.monitor) throw new Error('Choose one of --provision / --monitor');

  const cfg: StreamConfig = {
    ...geo,
    fps,
    iface: strArg(args, 'iface') ?? '',
    adapterName: strArg(args, 'adapter') ?? 'Ethernet 8',
    frames: framesArg,
    dryRun,
    pollWindowMs: Math.max(10, numArg(args, 'poll-window-ms', 300)),
  };
  const nicMode = !dryRun && !args['no-nic-mode'];

  const codec = await loadCodec(codecSpec);
  const ctx: CodecContext = { ...cfg };
  const stop = { value: false };
  const onSignal = () => {
    if (!stop.value) console.log('\n[stream] stop requested — cleaning up...');
    stop.value = true;
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGBREAK', onSignal);

  let handle: PcapHandle | undefined;
  let ledApplied = false;
  let codecReady = false;
  let exitCode = 0;

  try {
    // Preview + source are prepared before touching the NIC (validates input early).
    let source: Source | undefined;
    if (mode === 'stream') {
      source = await buildSource(args, geo, fps);
      const previewPath = strArg(args, 'preview');
      if (previewPath) {
        const rgb = await source.frameAt(0);
        const out = resolve(previewPath);
        mkdirSync(dirname(out), { recursive: true });
        await patternToPng(rgb, geo, out);
        console.log(`preview: ${out} (${geo.width}x${geo.height})`);
      }
    }

    console.log(`codec: ${codec.id} — ${codec.description}`);
    console.log(`wall: ${geo.cols}x${geo.rows} cabinets of ${geo.cabinetWidth}x${geo.cabinetHeight} px = ${geo.width}x${geo.height} px`);
    if (source) console.log(`source: ${source.description}`);
    if (mode === 'stream') {
      console.log(
        `stream: fps=${fps} ticks=${cfg.frames === 0 ? 'until SIGINT' : cfg.frames} mode=${dryRun ? 'dry-run' : `live iface=${cfg.iface} adapter=${cfg.adapterName} nicMode=${nicMode ? 'on' : 'off'}`}`,
      );
    }

    if (!dryRun) {
      if (nicMode) {
        runNicScript('nic_led_mode.ps1', cfg.adapterName);
        ledApplied = true;
      }
      if (!cfg.iface) throw new Error('--iface is required for live runs. List devices with: bun run core/stream_engine.ts --list-devices');
      handle = PcapHandle.open(cfg.iface, { readTimeoutMs: 50 });
      ctx.transport = makeTransport(handle, cfg);
      console.log(`nic: opened ${cfg.iface} (${wpcapVersion()})`);
    }

    if (codec.init) {
      await codec.init(ctx);
    }
    codecReady = true;

    if (mode === 'provision') {
      if (!codec.provision) throw new Error(`codec ${codec.id} does not implement provision()`);
      await codec.provision(ctx);
      console.log(`provision: done${dryRun ? ' (dry-run)' : ''}`);
    } else if (mode === 'monitor') {
      if (!codec.buildTelemetryPoll || !codec.parseTelemetry) throw new Error(`codec ${codec.id} does not implement buildTelemetryPoll()/parseTelemetry()`);
      const polls = Math.trunc(numArg(args, 'polls', 5));
      const pollMs = Math.max(0, numArg(args, 'poll-ms', 1000));
      let samples = 0;
      for (let i = 0; polls === 0 || i < polls; i++) {
        if (stop.value) break;
        const pollFrames = await codec.buildTelemetryPoll(ctx);
        const list = Array.isArray(pollFrames) ? pollFrames : [pollFrames];
        if (dryRun) {
          console.log(`[monitor ${i + 1}] dry-run poll: ${summarizeFrames(list)}`);
        } else {
          await ctx.transport!.send(list);
          let rx = 0;
          let parsed = 0;
          const deadline = performance.now() + cfg.pollWindowMs;
          while (performance.now() < deadline && !stop.value) {
            const remaining = Math.max(1, deadline - performance.now());
            const frame = await ctx.transport!.recv(Math.min(remaining, 50));
            if (!frame) continue;
            rx++;
            const sample = codec.parseTelemetry(frame, ctx);
            if (sample) {
              parsed++;
              samples++;
              console.log(`[monitor ${i + 1}] ${sample.summary}`);
            }
          }
          console.log(`[monitor ${i + 1}] poll frames=${list.length} rx=${rx} telemetry=${parsed}`);
        }
        if (pollMs > 0 && (polls === 0 || i < polls - 1) && !stop.value) await Bun.sleep(pollMs);
      }
      if (dryRun) console.log(`monitor: dry-run complete (${polls === 0 ? 'infinite' : polls} poll(s), no frames transmitted)`);
      else console.log(`monitor: complete, telemetry samples=${samples}`);
    } else {
      const periodMs = 1000 / fps;
      const start = performance.now();
      const maxTicks = cfg.frames > 0 ? cfg.frames : Infinity;
      let sentTicks = 0;
      let wireFrames = 0;
      let wireBytes = 0;
      let encodeMs = 0;
      let sendMs = 0;
      let waitMs = 0;
      let firstTickSummary = '';
      for (let tick = 0; tick < maxTicks && !stop.value; tick++) {
        const target = start + tick * periodMs;
        const w0 = performance.now();
        await sleepUntil(target, stop);
        waitMs += performance.now() - w0;
        if (stop.value) break;
        const rgb = await source!.frameAt(tick);
        const expected = geo.width * geo.height * 3;
        if (rgb.length !== expected) throw new Error(`source frame ${tick}: ${rgb.length} bytes, expected ${expected} (${geo.width}x${geo.height}x3)`);
        const e0 = performance.now();
        const encoded = await codec.encodeFrame(rgb, ctx);
        encodeMs += performance.now() - e0;
        const list = Array.isArray(encoded) ? encoded : [encoded];
        if (tick === 0 && dryRun) firstTickSummary = summarizeFrames(list);
        const s0 = performance.now();
        if (!dryRun) await ctx.transport!.send(list);
        sendMs += performance.now() - s0;
        sentTicks++;
        wireFrames += list.length;
        for (const f of list) wireBytes += f.length;
      }
      const elapsedMs = performance.now() - start;
      const elapsedSec = elapsedMs / 1000;
      const achieved = elapsedSec > 0 ? sentTicks / elapsedSec : 0;
      if (firstTickSummary) console.log(`first tick: ${firstTickSummary}`);
      console.log(
        `sent: ${sentTicks} tick(s), ${wireFrames} frame(s), ${(wireBytes / 1048576).toFixed(2)} MiB in ${elapsedSec.toFixed(2)}s` +
          ` (${achieved.toFixed(1)} fps avg; target ${fps}); tick wait avg ${(waitMs / Math.max(1, sentTicks)).toFixed(2)} ms,` +
          ` encode avg ${(encodeMs / Math.max(1, sentTicks)).toFixed(2)} ms, send avg ${(sendMs / Math.max(1, sentTicks)).toFixed(2)} ms${dryRun ? ' [dry-run]' : ''}`,
      );
      if (!dryRun && handle) {
        const st = handle.stats();
        console.log(`nic stats: recv=${st.recv} drop=${st.drop} ifdrop=${st.ifdrop}`);
      }
      if (cfg.frames > 0 && sentTicks < cfg.frames) {
        console.log(`note: stopped early at ${sentTicks}/${cfg.frames} tick(s)`);
        exitCode = 130;
      }
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    exitCode = 1;
  } finally {
    if (codecReady && codec.close) {
      try {
        await codec.close();
      } catch (err) {
        console.error('codec.close failed:', err instanceof Error ? err.message : String(err));
      }
    }
    try {
      handle?.close();
    } catch {
      // ignore close errors
    }
    if (ledApplied) {
      try {
        runNicScript('nic_normal_mode.ps1', cfg.adapterName);
      } catch (err) {
        console.error('failed to restore normal NIC mode:', err instanceof Error ? err.message : String(err));
        exitCode = exitCode || 1;
      }
    }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('SIGBREAK', onSignal);
  }
  if (exitCode !== 0) process.exitCode = exitCode;
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

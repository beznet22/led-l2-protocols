/**
 * Phase 2 visual-pattern capture driver: renders a deterministic test pattern for the
 * LED wall (sharp → PNG/HTML), shows it full-screen on the secondary HDMI display with
 * Edge in kiosk mode, and captures the mirrored processor link with tshark for a bounded
 * window while the pattern is on the wall.
 *
 * Every live capture passes BOTH `-c <max-packets>` and `-a duration:<seconds>`.
 * Only the capture file receives packet data; stdout stays a short status report.
 *
 * Examples:
 *   bun run core/capture_visuals.ts --list-displays
 *   bun run core/capture_visuals.ts --pattern red --out captures/aowe/f500/02_red.pcapng \
 *       --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}'
 *   bun run core/capture_visuals.ts --pattern brightness-step --step-ms 1500 \
 *       --out captures/aowe/f500/09_brightness_step.pcapng --iface '\Device\NPF_...'
 *   bun run core/capture_visuals.ts --image C:\path\frame.jpg --no-capture --allow-primary
 *   bun run core/capture_visuals.ts --pattern cabinet-grid --no-display --out captures/test.pcapng --iface '\Device\NPF_...'
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { wallGeometry, type WallGeometry } from './device_codec.ts';
import { generatePattern, loadImageAsWallRgb, patternToPng, resolveColor, VISUAL_PATTERNS } from './patterns.ts';
import {
  ensureDir,
  fileSize,
  findBrowser,
  findTshark,
  formatBytes,
  killTree,
  listDisplays,
  startTsharkCapture,
  type DisplayInfo,
  type TsharkCapture,
} from './capture_util.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);

const USAGE = `Usage: bun run core/capture_visuals.ts --pattern <name> [options]
Patterns: ${VISUAL_PATTERNS.join(', ')}, color:#RRGGBB, brightness-step, image:<file>
  --pattern <name>       pattern to show (required unless --image / --frames-dir / --list-*)
  --image <file>         show an arbitrary image (resized to the wall)
  --frames-dir <dir>     cycle image files in a folder at --fps (visual video test)
  --fit fill|contain|cover   image fit mode (default fill)
  --steps "255,128,255"  gray levels for brightness-step (default 255,128,255)
  --step-ms <ms>         dwell per brightness step (default 1500)
  --cols <n> --rows <n>  cabinet grid (default 18 x 2)
  --cabinet-w <px> --cabinet-h <px>   cabinet pixels (default 128 x 256)
  --target <vendor/model>   path namespace (default aowe/f500)
  --out <file.pcapng>    capture output (default captures/<target>/<pattern>.pcapng)
  --iface <npcap device> Npcap device name for capture (e.g. \\Device\\NPF_{GUID})
  --duration <sec>       capture duration cap (-a duration:, default 3)
  --max-packets <n>      capture packet limit (-c, default 200000)
  --pre-capture-ms <ms>  wait after starting tshark before showing the pattern (default 1200)
  --settle-ms <ms>       wait after launching the browser before relying on the wall (default 2500)
  --display <index>      display index from --list-displays (default: first non-primary)
  --allow-primary        allow showing on the primary display if no secondary exists
  --no-display           capture only (no browser); useful for tests
  --no-capture           show the pattern only for --duration seconds
  --fps <n>              frames-dir playback rate (default 60)
  --list-displays        print monitors and exit
  --list-patterns        print pattern names and exit
  --help                 this text`;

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
    } else {
      out[key] = true;
    }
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

function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/^color:/, 'color-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pattern';
}

function htmlStatic(imageName: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}img{width:100vw;height:100vh;display:block;object-fit:fill}</style></head><body><img src="${imageName}" alt=""></body></html>`;
}

function htmlFrames(frameUrls: string[], fps: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}img{width:100vw;height:100vh;display:block;object-fit:fill}</style></head><body><img id="v" alt=""><script>
const frames = ${JSON.stringify(frameUrls)};
const fps = ${JSON.stringify(fps)};
for (const u of frames) { const im = new Image(); im.src = u; }
const img = document.getElementById('v');
let i = 0;
function tick() { img.src = frames[i % frames.length]; i++; }
tick();
setInterval(tick, 1000 / fps);
</script></body></html>`;
}

function htmlBrightness(steps: number[], stepMs: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head><body><script>
const steps = ${JSON.stringify(steps)};
const stepMs = ${JSON.stringify(stepMs)};
let i = 0;
function tick() { const v = steps[i % steps.length]; document.body.style.background = 'rgb(' + v + ',' + v + ',' + v + ')'; i++; }
tick();
setInterval(tick, stepMs);
</script></body></html>`;
}

interface BrowserHandle {
  pid: number;
}

function launchBrowser(browser: string, htmlPath: string, display: DisplayInfo, workDir: string): BrowserHandle {
  const profile = join(workDir, 'edge-profile');
  ensureDir(profile);
  const url = pathToFileURL(htmlPath).href;
  const args = [
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience',
    '--autoplay-policy=no-user-gesture-required',
    `--window-position=${display.x},${display.y}`,
    `--window-size=${display.width},${display.height}`,
    '--kiosk',
    url,
  ];
  const proc = Bun.spawn([browser, ...args], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
  return { pid: proc.pid };
}

function pickDisplay(displays: DisplayInfo[], requested: number | undefined, allowPrimary: boolean): DisplayInfo {
  if (requested !== undefined) {
    const d = displays[requested];
    if (!d) throw new Error(`--display ${requested} out of range (found ${displays.length} display(s); use --list-displays)`);
    return d;
  }
  const secondary = displays.find((d) => !d.primary);
  if (secondary) return secondary;
  if (!allowPrimary) {
    throw new Error(
      `No secondary display detected (${displays.map((d) => `${d.device} ${d.width}x${d.height}${d.primary ? ' primary' : ''}`).join(', ') || 'none'}). ` +
        'Connect/enable the HDMI display, pick one with --display N, or pass --allow-primary to preview on the laptop panel.',
    );
  }
  const primary = displays.find((d) => d.primary) ?? displays[0];
  if (!primary) throw new Error('No displays reported by Windows');
  return primary;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args['list-displays']) {
    const displays = listDisplays();
    displays.forEach((d, i) => {
      console.log(`[${i}] ${d.device} pos=${d.x},${d.y} size=${d.width}x${d.height}${d.primary ? ' primary' : ''}`);
    });
    return;
  }
  if (args['list-patterns']) {
    console.log(VISUAL_PATTERNS.join(', '));
    console.log('also: color:#RRGGBB, #RRGGBB, brightness-step, image:<file> (or --image), --frames-dir <dir>');
    return;
  }

  const target = strArg(args, 'target') ?? 'aowe/f500';
  const geo: WallGeometry = wallGeometry(
    Math.trunc(numArg(args, 'cols', 18)),
    Math.trunc(numArg(args, 'rows', 2)),
    Math.trunc(numArg(args, 'cabinet-w', 128)),
    Math.trunc(numArg(args, 'cabinet-h', 256)),
  );
  const workDir = join(REPO_ROOT, 'patterns', target);
  ensureDir(workDir);

  const patternArg = strArg(args, 'pattern');
  const imageArg = strArg(args, 'image');
  const framesDirArg = strArg(args, 'frames-dir');
  if (!patternArg && !imageArg && !framesDirArg) throw new Error('Pass --pattern <name>, --image <file> or --frames-dir <dir> (see --help)');

  // ----- Build the visual page + asset(s) -----
  let htmlPath: string;
  let patternLabel: string;
  let patternDescription: string;
  let assetName: string;

  if (framesDirArg) {
    const dir = resolve(framesDirArg);
    if (!existsSync(dir)) throw new Error(`--frames-dir not found: ${dir}`);
    const files = readdirSync(dir)
      .filter((f) => IMAGE_EXTENSIONS.has(extname(f).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (files.length === 0) throw new Error(`No image files in ${dir}`);
    const urls = files.map((f) => pathToFileURL(join(dir, f)).href);
    const fps = Math.max(1, numArg(args, 'fps', 60));
    assetName = `frames-${slugify(basename(dir))}`;
    htmlPath = join(workDir, `${assetName}.html`);
    writeFileSync(htmlPath, htmlFrames(urls, fps));
    patternLabel = assetName;
    patternDescription = `cycling ${files.length} frame(s) from ${dir} at ${fps} fps (${geo.width}x${geo.height})`;
  } else if (imageArg) {
    const src = resolve(imageArg);
    if (!existsSync(src)) throw new Error(`--image not found: ${src}`);
    const fit = (strArg(args, 'fit') ?? 'fill') as 'fill' | 'contain' | 'cover';
    assetName = `image-${slugify(basename(src, extname(src)))}`;
    const pngPath = join(workDir, `${assetName}.png`);
    const rgb = await loadImageAsWallRgb(src, geo, fit);
    await patternToPng(rgb, geo, pngPath);
    htmlPath = join(workDir, `${assetName}.html`);
    writeFileSync(htmlPath, htmlStatic(`${assetName}.png`));
    patternLabel = assetName;
    patternDescription = `image ${basename(src)} → ${geo.width}x${geo.height} ${fit} (${basename(pngPath)})`;
  } else {
    const raw = patternArg ?? 'black';
    if (raw.trim().toLowerCase() === 'brightness-step') {
      const stepsRaw = strArg(args, 'steps') ?? '255,128,255';
      const steps = stepsRaw.split(',').map((s) => {
        const n = Number(s.trim());
        if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`--steps: "${s}" is not an integer 0..255`);
        return n;
      });
      const stepMs = Math.max(50, numArg(args, 'step-ms', 1500));
      assetName = 'brightness-step';
      htmlPath = join(workDir, `${assetName}.html`);
      writeFileSync(htmlPath, htmlBrightness(steps, stepMs));
      patternLabel = 'brightness-step';
      patternDescription = `gray steps [${steps.join(', ')}] every ${stepMs} ms, looping (${geo.width}x${geo.height})`;
    } else if (raw.toLowerCase().startsWith('image:')) {
      const src = resolve(raw.slice(raw.indexOf(':') + 1));
      if (!existsSync(src)) throw new Error(`image not found: ${src}`);
      assetName = `image-${slugify(basename(src, extname(src)))}`;
      const rgb = await loadImageAsWallRgb(src, geo, 'fill');
      await patternToPng(rgb, geo, join(workDir, `${assetName}.png`));
      htmlPath = join(workDir, `${assetName}.html`);
      writeFileSync(htmlPath, htmlStatic(`${assetName}.png`));
      patternLabel = assetName;
      patternDescription = `image ${basename(src)} → ${geo.width}x${geo.height}`;
    } else {
      const generated = generatePattern(raw, geo);
      const colorMatch = raw.trim().match(/^color:(.+)$/i);
      assetName = slugify(colorMatch ? `color-${colorMatch[1]!}` : raw);
      await patternToPng(generated.rgb, geo, join(workDir, `${assetName}.png`));
      htmlPath = join(workDir, `${assetName}.html`);
      writeFileSync(htmlPath, htmlStatic(`${assetName}.png`));
      patternLabel = slugify(raw);
      patternDescription = generated.description;
    }
  }

  const captureEnabled = !args['no-capture'];
  const displayEnabled = !args['no-display'];
  const durationSec = numArg(args, 'duration', 3);
  const maxPackets = Math.trunc(numArg(args, 'max-packets', 200000));
  const preCaptureMs = Math.max(0, numArg(args, 'pre-capture-ms', 1200));
  const settleMs = Math.max(0, numArg(args, 'settle-ms', 2500));
  const iface = strArg(args, 'iface');
  const outPath = resolve(strArg(args, 'out') ?? join('captures', target, `${assetName}.pcapng`));

  let display: DisplayInfo | undefined;
  let browserPath: string | undefined;
  if (displayEnabled) {
    const displays = listDisplays();
    const req = args.display !== undefined ? Math.trunc(numArg(args, 'display', 0)) : undefined;
    display = pickDisplay(displays, req, Boolean(args['allow-primary']));
    browserPath = findBrowser();
  }

  if (captureEnabled) {
    if (!iface) throw new Error('--iface is required for live capture (or pass --no-capture). List devices with: bun run core/wpcap_ffi.ts');
    findTshark(); // fail fast before touching the browser
    if (!Number.isInteger(maxPackets) || maxPackets <= 0) throw new Error('--max-packets must be a positive integer');
    if (!(durationSec > 0)) throw new Error('--duration must be > 0');
  }

  console.log(`pattern: ${patternLabel} — ${patternDescription}`);
  console.log(`wall: ${geo.cols}x${geo.rows} cabinets of ${geo.cabinetWidth}x${geo.cabinetHeight} px = ${geo.width}x${geo.height} px`);
  console.log(`visual: ${htmlPath}`);
  if (display) console.log(`display: ${display.device} at ${display.x},${display.y} ${display.width}x${display.height}${display.primary ? ' (primary)' : ''}`);
  if (captureEnabled) console.log(`capture: ${iface} -c ${maxPackets} -a duration:${durationSec} -> ${outPath}`);
  else console.log(`capture: disabled (--no-capture); showing for ${durationSec}s`);

  let capture: TsharkCapture | undefined;
  let browser: BrowserHandle | undefined;
  try {
    if (captureEnabled) {
      capture = startTsharkCapture({ iface: iface!, out: outPath, maxPackets, durationSec });
      if (preCaptureMs > 0) await Bun.sleep(preCaptureMs);
    }
    if (displayEnabled && display && browserPath) {
      browser = launchBrowser(browserPath, htmlPath, display, workDir);
      if (settleMs > 0) await Bun.sleep(settleMs);
    }
    if (capture) {
      const result = await capture.done;
      if (result.exitCode !== 0 && !capture.wasKilled()) {
        throw new Error(`tshark failed (exit ${result.exitCode}): ${result.stderr.split(/\r?\n/).slice(-3).join(' | ')}`);
      }
      const bytes = fileSize(outPath);
      if (bytes === 0) throw new Error(`Capture produced no data: ${outPath}${result.stderr ? ` (${result.stderr.split(/\r?\n/).slice(-2).join(' | ')})` : ''}`);
      console.log(`done: ${formatBytes(bytes)} captured in ${(result.durationMs / 1000).toFixed(1)}s${capture.wasKilled() ? ' (stopped early)' : ''} -> ${outPath}`);
    } else {
      await Bun.sleep(Math.max(0, durationSec * 1000));
      console.log('done: pattern shown, no capture requested');
    }
  } finally {
    if (browser) killTree(browser.pid);
    if (capture) capture.kill();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

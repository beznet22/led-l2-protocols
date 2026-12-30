/**
 * Shared helpers for live capture scripts: locate tshark, start a bounded live capture
 * (-c packet limit + -a duration), enumerate displays, locate Edge, kill process trees.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function fileSize(path: string): number {
  return existsSync(path) ? statSync(path).size : 0;
}

function firstExisting(candidates: Array<string | null | undefined>): string | undefined {
  return candidates.find((p): p is string => typeof p === 'string' && p.length > 0 && existsSync(p));
}

/** Locates tshark.exe (env TSHARK_EXE → Program Files → PATH). */
export function findTshark(): string {
  const found = firstExisting([
    process.env.TSHARK_EXE,
    'C:\\Program Files\\Wireshark\\tshark.exe',
    'C:\\Program Files (x86)\\Wireshark\\tshark.exe',
    Bun.which('tshark'),
  ]);
  if (!found) throw new Error('tshark.exe not found. Install Wireshark (silent: installer /S) or set TSHARK_EXE.');
  return found;
}

export function findDumpcap(): string {
  const found = firstExisting([
    process.env.DUMPCAP_EXE,
    'C:\\Program Files\\Wireshark\\dumpcap.exe',
    'C:\\Program Files (x86)\\Wireshark\\dumpcap.exe',
    Bun.which('dumpcap'),
  ]);
  if (!found) throw new Error('dumpcap.exe not found. Install Wireshark or set DUMPCAP_EXE.');
  return found;
}

export interface TsharkCaptureOptions {
  iface: string;
  out: string;
  /** Mandatory `-c` packet limit (must be a positive integer). */
  maxPackets: number;
  /** `-a duration:<seconds>` cap so a capture can never run unbounded. */
  durationSec: number;
}

export interface TsharkCapture {
  pid: number;
  /** Resolves when tshark exits (by itself or after kill()). */
  done: Promise<{ exitCode: number; stderr: string; durationMs: number }>;
  kill(): void;
  wasKilled(): boolean;
}

/**
 * Starts a live tshark capture to a pcapng file. Both `-c <packets>` and
 * `-a duration:<seconds>` are always passed, so every live capture is bounded.
 * Output goes to the file only — nothing is printed to stdout.
 */
export function startTsharkCapture(opts: TsharkCaptureOptions): TsharkCapture {
  if (!Number.isInteger(opts.maxPackets) || opts.maxPackets <= 0) {
    throw new Error(`maxPackets must be a positive integer (got ${opts.maxPackets}); -c limit is mandatory`);
  }
  if (!Number.isFinite(opts.durationSec) || opts.durationSec <= 0) {
    throw new Error(`durationSec must be > 0 (got ${opts.durationSec})`);
  }
  const tshark = findTshark();
  ensureDir(dirname(opts.out));
  const args = ['-n', '-i', opts.iface, '-c', String(opts.maxPackets), '-a', `duration:${opts.durationSec}`, '-w', opts.out, '-F', 'pcapng'];
  const started = performance.now();
  const proc = Bun.spawn([tshark, ...args], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' });
  let killed = false;
  const done = (async () => {
    const stderr = await new Response(proc.stderr as ReadableStream<Uint8Array>).text();
    const exitCode = await proc.exited;
    return { exitCode, stderr: stderr.trim(), durationMs: performance.now() - started };
  })();
  return {
    pid: proc.pid,
    done,
    kill() {
      if (killed) return;
      killed = true;
      killTree(proc.pid);
    },
    wasKilled() {
      return killed;
    },
  };
}

/** Kills a process and its children on Windows (taskkill /T /F). */
export function killTree(pid: number): void {
  try {
    Bun.spawnSync(['taskkill.exe', '/PID', String(pid), '/T', '/F'], { stdout: 'ignore', stderr: 'ignore' });
  } catch {
    // process may already be gone
  }
}

export interface DisplayInfo {
  device: string;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
}

/** Enumerates monitors via System.Windows.Forms (PowerShell). */
export function listDisplays(): DisplayInfo[] {
  const script =
    "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { '{0}|{1}|{2}|{3}|{4}|{5}' -f $_.DeviceName,$_.Bounds.X,$_.Bounds.Y,$_.Bounds.Width,$_.Bounds.Height,$_.Primary }";
  const r = Bun.spawnSync(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script], { stdout: 'pipe', stderr: 'pipe' });
  if (r.exitCode !== 0) throw new Error(`Failed to enumerate displays: ${r.stderr.toString().trim()}`);
  const out: DisplayInfo[] = [];
  for (const line of r.stdout.toString().split(/\r?\n/)) {
    const parts = line.trim().split('|');
    if (parts.length !== 6) continue;
    out.push({
      device: parts[0] ?? '',
      x: Number(parts[1]),
      y: Number(parts[2]),
      width: Number(parts[3]),
      height: Number(parts[4]),
      primary: (parts[5] ?? '').toLowerCase() === 'true',
    });
  }
  return out;
}

/** Locates a Chromium browser (env LED_BROWSER → Edge → Chrome on PATH). */
export function findBrowser(): string {
  const found = firstExisting([
    process.env.LED_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    Bun.which('msedge'),
    Bun.which('chrome'),
  ]);
  if (!found) throw new Error('No Chromium browser found for full-screen pattern display. Set LED_BROWSER to msedge.exe/chrome.exe.');
  return found;
}

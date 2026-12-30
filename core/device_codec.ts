/**
 * Engine ↔ device-plugin contracts.
 *
 * A target device plugin lives at `devices/<vendor>/<model>/codec.ts` and exports
 * `codec` (or a default export) implementing `L2DeviceCodec`. `core/stream_engine.ts`
 * owns media rendering, 60 Hz pacing, NIC isolation (LED/normal mode) and raw
 * Ethernet transmission; the codec only translates RGB frames / commands into
 * protocol-specific Layer 2 frames.
 */

export interface WallGeometry {
  cols: number;
  rows: number;
  cabinetWidth: number;
  cabinetHeight: number;
  /** cols * cabinetWidth, pixels */
  width: number;
  /** rows * cabinetHeight, pixels */
  height: number;
}

export function wallGeometry(cols: number, rows: number, cabinetWidth: number, cabinetHeight: number): WallGeometry {
  const check = (name: string, value: number) => {
    if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer (got ${value})`);
  };
  check('cols', cols);
  check('rows', rows);
  check('cabinetWidth', cabinetWidth);
  check('cabinetHeight', cabinetHeight);
  return { cols, rows, cabinetWidth, cabinetHeight, width: cols * cabinetWidth, height: rows * cabinetHeight };
}

export interface StreamConfig extends WallGeometry {
  /** Refresh / transmission rate in frames per second. */
  fps: number;
  /** Npcap device name, e.g. `\Device\NPF_{GUID}` or `\Device\NPF_Loopback`. Empty in dry-run. */
  iface: string;
  /** Windows adapter name for `scripts/nic_led_mode.ps1` / `scripts/nic_normal_mode.ps1`. */
  adapterName: string;
  /** Number of refresh ticks to transmit; 0 = until SIGINT (live) / 1 (dry-run). */
  frames: number;
  /** When true nothing is transmitted, the NIC is not opened and NIC-mode scripts are skipped. */
  dryRun: boolean;
  /** How long `--monitor` waits for telemetry replies after each poll, ms. */
  pollWindowMs: number;
}

export interface L2Transport {
  /** Transmit one or more complete Ethernet frames (without FCS). */
  send(frames: Buffer | Buffer[]): Promise<void>;
  /** Wait for the next received Ethernet frame, or null on timeout. */
  recv(timeoutMs?: number): Promise<Buffer | null>;
}

export interface CodecContext extends StreamConfig {
  /** Raw NIC transport; undefined in `--dry-run`. */
  transport?: L2Transport;
}

export interface TelemetrySample {
  /** One-line human readable summary printed by `--monitor`. */
  summary: string;
  fields?: Record<string, unknown>;
}

/**
 * Device plugin contract.
 *
 * - `encodeFrame(rgb, ctx)` must return every Ethernet frame needed for ONE refresh
 *   tick of the full wall. `rgb` is `width * height * 3` bytes, row-major, top-left
 *   origin, 8-bit RGB (R,G,B).
 * - `provision(ctx)` writes blank card configuration using `ctx.transport` when live.
 * - `buildTelemetryPoll(ctx)` returns poll frames; `parseTelemetry(frame, ctx)` returns
 *   a sample for reply frames (null for anything unrelated).
 */
export interface L2DeviceCodec {
  readonly id: string;
  readonly description: string;
  init?(ctx: CodecContext): Promise<void> | void;
  encodeFrame(rgb: Buffer, ctx: CodecContext): Promise<Buffer[]> | Buffer[];
  provision?(ctx: CodecContext): Promise<void> | void;
  buildTelemetryPoll?(ctx: CodecContext): Promise<Buffer[]> | Buffer[];
  parseTelemetry?(frame: Buffer, ctx: CodecContext): TelemetrySample | null;
  close?(): Promise<void> | void;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** Parses `#RRGGBB` or `#RGB`. */
export function parseColorHex(input: string): RgbColor {
  const s = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
  }
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return {
      r: parseInt(s[0]! + s[0]!, 16),
      g: parseInt(s[1]! + s[1]!, 16),
      b: parseInt(s[2]! + s[2]!, 16),
    };
  }
  throw new Error(`Invalid color "${input}" — expected #RRGGBB or #RGB`);
}

export function solidRgb(width: number, height: number, r: number, g: number, b: number): Buffer {
  const pixels = width * height;
  const out = Buffer.allocUnsafe(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    const o = i * 3;
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
  }
  return out;
}

/** Fills a rectangle in a raw RGB24 buffer, clipping to the wall bounds. */
export function fillRect(
  rgb: Buffer,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
): void {
  const xs = Math.max(0, x0);
  const ys = Math.max(0, y0);
  const xe = Math.min(width, x0 + w);
  const ye = Math.min(height, y0 + h);
  for (let y = ys; y < ye; y++) {
    for (let x = xs; x < xe; x++) {
      const o = (y * width + x) * 3;
      rgb[o] = r;
      rgb[o + 1] = g;
      rgb[o + 2] = b;
    }
  }
}

export function rgbPixel(rgb: Buffer, width: number, x: number, y: number): RgbColor {
  const o = (y * width + x) * 3;
  return { r: rgb[o] ?? 0, g: rgb[o + 1] ?? 0, b: rgb[o + 2] ?? 0 };
}

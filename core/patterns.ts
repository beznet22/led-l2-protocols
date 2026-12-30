/**
 * Deterministic test patterns for LED wall capture (Phase 2) and streaming verification.
 * Every generator returns a raw RGB24 buffer (width * height * 3, row-major, top-left origin).
 * PNG rendering is done with sharp.
 */
import sharp from 'sharp';
import { fillRect, parseColorHex, solidRgb, type RgbColor, type WallGeometry } from './device_codec.ts';

export const SOLID_NAMED: Record<string, RgbColor> = {
  black: { r: 0, g: 0, b: 0 },
  white: { r: 255, g: 255, b: 255 },
  red: { r: 255, g: 0, b: 0 },
  green: { r: 0, g: 255, b: 0 },
  blue: { r: 0, g: 0, b: 255 },
  gray50: { r: 128, g: 128, b: 128 },
};

/** Patterns accepted by `generatePattern`. `color:#RRGGBB` / `#RRGGBB` also work. */
export const VISUAL_PATTERNS = [
  'black',
  'red',
  'green',
  'blue',
  'gray50',
  'white',
  'top-left',
  'bottom-right',
  'cabinet-grid',
] as const;

/** Order used by `stream_engine.ts --sweep`. */
export const SWEEP_PATTERNS = ['red', 'green', 'blue', 'white', 'gray50', 'top-left', 'bottom-right', 'cabinet-grid'] as const;

export const BLOCK_SIZE = 16;

export interface GeneratedPattern {
  /** Raw RGB24 pixels, width * height * 3 bytes. */
  rgb: Buffer;
  /** Human readable description (never contains raw packet data). */
  description: string;
}

export function parseNamedColor(name: string): RgbColor | null {
  const c = SOLID_NAMED[name.trim().toLowerCase()];
  return c ? { ...c } : null;
}

/** Resolves a named color (`red`, `white`, …) or `#RRGGBB` / `#RGB`. */
export function resolveColor(input: string): RgbColor {
  const named = parseNamedColor(input);
  if (named) return named;
  return parseColorHex(input);
}

/** Color tag for cabinet cell `index` in `cabinet-grid`: unique for up to 65,536 cells. */
export function cabinetGridColor(index: number): RgbColor {
  const r = index & 0xff;
  const g = 255 - (index & 0xff);
  const b = 0x80 ^ ((index >> 8) & 0x7f);
  return { r, g, b };
}

export function generatePattern(name: string, geo: WallGeometry, opts: { blockSize?: number } = {}): GeneratedPattern {
  const raw = name.trim();
  const lower = raw.toLowerCase();
  const solid = parseNamedColor(lower);
  if (solid) {
    return {
      rgb: solidRgb(geo.width, geo.height, solid.r, solid.g, solid.b),
      description: `solid #${[solid.r, solid.g, solid.b].map((v) => v.toString(16).padStart(2, '0')).join('')} (${lower})`,
    };
  }
  const colorSpec = lower.startsWith('color:') ? raw.slice(raw.indexOf(':') + 1) : raw.startsWith('#') ? raw : null;
  if (colorSpec) {
    const c = parseColorHex(colorSpec);
    return {
      rgb: solidRgb(geo.width, geo.height, c.r, c.g, c.b),
      description: `solid #${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
    };
  }

  const block = opts.blockSize ?? BLOCK_SIZE;
  switch (lower) {
    case 'top-left': {
      const rgb = solidRgb(geo.width, geo.height, 0, 0, 0);
      fillRect(rgb, geo.width, geo.height, 0, 0, block, block, 255, 255, 255);
      return { rgb, description: `${block}x${block} white block at top-left (0, 0) on black` };
    }
    case 'bottom-right': {
      const rgb = solidRgb(geo.width, geo.height, 0, 0, 0);
      fillRect(rgb, geo.width, geo.height, geo.width - block, geo.height - block, block, block, 255, 255, 255);
      return {
        rgb,
        description: `${block}x${block} white block at bottom-right (${geo.width - block}, ${geo.height - block}) on black`,
      };
    }
    case 'cabinet-grid': {
      const rgb = Buffer.alloc(geo.width * geo.height * 3);
      for (let row = 0; row < geo.rows; row++) {
        for (let col = 0; col < geo.cols; col++) {
          const index = row * geo.cols + col;
          const c = cabinetGridColor(index);
          fillRect(rgb, geo.width, geo.height, col * geo.cabinetWidth, row * geo.cabinetHeight, geo.cabinetWidth, geo.cabinetHeight, c.r, c.g, c.b);
        }
      }
      const first = cabinetGridColor(0);
      const last = cabinetGridColor(geo.cols * geo.rows - 1);
      return {
        rgb,
        description:
          `unique RGB tag per cabinet cell (${geo.cols}x${geo.rows}=${geo.cols * geo.rows} cells, ${geo.cabinetWidth}x${geo.cabinetHeight} px): ` +
          `index i -> R=i&0xff, G=255-(i&0xff), B=0x80^((i>>8)&0x7f); cell0=#${[first.r, first.g, first.b].map((v) => v.toString(16).padStart(2, '0')).join('')} ` +
          `cell${geo.cols * geo.rows - 1}=#${[last.r, last.g, last.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
      };
    }
    default:
      throw new Error(`Unknown pattern "${name}". Known: ${VISUAL_PATTERNS.join(', ')}, color:#RRGGBB, #RRGGBB`);
  }
}

/** Writes a raw RGB24 buffer as a full-resolution PNG. */
export async function patternToPng(rgb: Buffer, geo: WallGeometry, outPath: string): Promise<void> {
  if (rgb.length !== geo.width * geo.height * 3) {
    throw new Error(`RGB buffer size mismatch: ${rgb.length} != ${geo.width}x${geo.height}x3`);
  }
  await sharp(rgb, { raw: { width: geo.width, height: geo.height, channels: 3 } }).png({ compressionLevel: 3 }).toFile(outPath);
}

/** Decodes any sharp-supported image to an RGB24 wall-sized buffer (alpha flattened onto black). */
export async function loadImageAsWallRgb(
  path: string,
  geo: WallGeometry,
  fit: 'fill' | 'contain' | 'cover' = 'fill',
): Promise<Buffer> {
  const { data, info } = await sharp(path)
    .flatten({ background: { r: 0, g: 0, b: 0 } })
    .resize(geo.width, geo.height, { fit, background: { r: 0, g: 0, b: 0 } })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`sharp returned ${info.channels} channels for ${path} (expected 3)`);
  const rgb = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (rgb.length !== geo.width * geo.height * 3) {
    throw new Error(`Decoded ${path} to ${info.width}x${info.height}x${info.channels}, expected ${geo.width}x${geo.height}x3`);
  }
  return Buffer.from(rgb);
}

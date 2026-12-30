// EDID override generator for LED-wall timings (1152x256, 2304x512, ...).
//
// Replicates what CRU (ToastyX) writes to
//   HKLM\SYSTEM\CurrentControlSet\Enum\DISPLAY\<id>\Device Parameters\EDID_OVERRIDE
// verified byte-for-byte against a manual CRU 1.5.3 edit (see OBS_VERIFICATION.md):
//  - base block: first custom timing replaces the first non-timing descriptor
//    slot (CRU sacrifices the range-limits slot; monitor-name slot preserved),
//    dummy descriptors normalized 0x11 -> 0x10, extension count incremented;
//  - original extension blocks copied verbatim;
//  - one new CTA-861 block (header 02 03 04 00) carrying all custom timings
//    as detailed descriptors starting at offset 4;
//  - checksums fixed per block.
// Timing generation mirrors CRU's "Exact" path: porch/sync/polarity values are
// copied from the monitor's preferred timing (descriptor 0) and the pixel
// clock is ceil(VRate_milliHz * HTotal * VTotal / 10^7) in 10 kHz units
// (CRU DetailedResolutionClass.cpp: CalculateActualPClockFromVRate).
//
// Usage:
//   bun run obs/tools/edid_override.ts verify <orig.bin> <blk0> <blk1> <blk2> <w> <h> <hz>
//   bun run obs/tools/edid_override.ts emit-reg <orig.bin> <enumKeyPath> <w:h:hz[,w:h:hz...]>
// The emit-reg output is a .reg fragment for the EDID_OVERRIDE key (admin).
import { readFileSync } from "node:fs";

export interface TimingSpec {
  width: number;
  height: number;
  /** refresh in milli-Hz (60000 = 60 Hz) */
  refreshMilliHz: number;
}

interface Porches {
  hFront: number;
  hSync: number;
  hBack: number;
  vFront: number;
  vSync: number;
  vBack: number;
  hPolarity: boolean;
  vPolarity: boolean;
}

function unpackPorches(d: Uint8Array): Porches {
  return {
    hFront: d[8]! | ((d[11]! << 2) & 768),
    hSync: d[9]! | ((d[11]! << 4) & 768),
    hBack: (((d[3]! | ((d[4]! & 0x0f) << 8)) - (d[8]! | ((d[11]! << 2) & 768)) - (d[9]! | ((d[11]! << 4) & 768)))),
    vFront: (d[10]! >> 4) | ((d[11]! << 2) & 48),
    vSync: (d[10]! & 15) | ((d[11]! << 4) & 48),
    vBack: 0, // filled below from vBlank
    hPolarity: (d[17]! & 2) !== 0,
    vPolarity: (d[17]! & 4) !== 0,
  };
}

/** Build one 18-byte EDID detailed timing descriptor (Type 0, non-interlaced). */
export function buildTimingDescriptor(spec: TimingSpec, porches: Porches): Uint8Array {
  const hBlank = porches.hFront + porches.hSync + porches.hBack;
  const vBlank = porches.vFront + porches.vSync + porches.vBack;
  const hTotal = spec.width + hBlank;
  const vTotal = spec.height + vBlank;
  // CRU: ActualPClock = ceil(VRate * HTotal * VTotal / Divisor), Divisor = 10^7 (Type 0)
  const clock10k = Math.ceil((spec.refreshMilliHz * hTotal * vTotal) / 10_000_000);
  const d = new Uint8Array(18);
  d[0] = clock10k & 255;
  d[1] = (clock10k >> 8) & 255;
  d[2] = spec.width & 255;
  d[3] = hBlank & 255;
  d[4] = ((spec.width & 3840) >> 4) | ((hBlank & 3840) >> 8);
  d[5] = spec.height & 255;
  d[6] = vBlank & 255;
  d[7] = ((spec.height & 3840) >> 4) | ((vBlank & 3840) >> 8);
  d[8] = porches.hFront & 255;
  d[9] = porches.hSync & 255;
  d[10] = ((porches.vFront & 15) << 4) | (porches.vSync & 15);
  d[11] = ((porches.hFront & 768) >> 2) | ((porches.hSync & 768) >> 4) | ((porches.vFront & 48) >> 2) | ((porches.vSync & 48) >> 4);
  d[12] = (spec.width >> 2) & 255;
  d[13] = (spec.height >> 2) & 255;
  d[14] = (((spec.width >> 2) & 3840) >> 4) | (((spec.height >> 2) & 3840) >> 8);
  d[15] = 0; // HBorder
  d[16] = 0; // VBorder
  d[17] = (porches.hPolarity ? 2 : 0) | (porches.vPolarity ? 4 : 0) | 8 | 16;
  return d;
}

function fixChecksum(block: Uint8Array): void {
  let sum = 0;
  for (let i = 0; i < 127; i++) sum = (sum + block[i]!) & 0xff;
  block[127] = (256 - sum) & 0xff;
}

/**
 * Build EDID_OVERRIDE blocks (array of 128-byte blocks, index = registry value
 * name) adding the given timings to a monitor's original EDID.
 * Mirrors CRU layout exactly for the single-timing case.
 */
export function buildOverrideBlocks(origEdid: Uint8Array, specs: TimingSpec[]): Uint8Array[] {
  if (origEdid.length < 128 || origEdid.length % 128 !== 0) throw new Error("EDID length must be a multiple of 128");
  const base = new Uint8Array(origEdid.slice(0, 128));
  const origExts: Uint8Array[] = [];
  for (let i = 128; i < origEdid.length; i += 128) origExts.push(new Uint8Array(origEdid.slice(i, i + 128)));

  // Porches from preferred timing (descriptor 0), with vBack derived from its vBlank.
  // CRU's dialog stores new timings with +/+ sync polarities (its AutomaticPC
  // table defaults), regardless of the preferred descriptor's flag bits.
  const pref = base.slice(54, 72);
  const porches = unpackPorches(pref);
  const prefVBlank = pref[6]! | ((pref[7]! & 0x0f) << 8);
  porches.vBack = prefVBlank - porches.vFront - porches.vSync;
  porches.hPolarity = true;
  porches.vPolarity = true;

  const descriptors = specs.map((s) => buildTimingDescriptor(s, porches));

  // Place first timing into first non-timing, non-name descriptor slot (CRU behavior).
  let placedInBase = 0;
  for (let slot = 0; slot < 4 && placedInBase < descriptors.length; slot++) {
    const off = 54 + slot * 18;
    const head = [base[off]!, base[off + 1]!, base[off + 2]!, base[off + 3]!];
    const isTiming = (head[0]! | (head[1]! << 8)) !== 0;
    // Non-timing descriptor tag is byte 3: 0xfc = name, 0xff = serial — preserve those.
    const isName = head[0] === 0 && head[1] === 0 && head[2] === 0 && (head[3] === 0xfc || head[3] === 0xff);
    if (!isTiming && !isName) {
      base.set(descriptors[placedInBase]!, off);
      placedInBase++;
    }
  }
  // Normalize dummy descriptors (CRU writes tag 0x10 instead of 0x11).
  for (let slot = 0; slot < 4; slot++) {
    const off = 54 + slot * 18;
    if (base[off] === 0 && base[off + 1] === 0 && base[off + 2] === 0 && base[off + 3] === 0x11) base[off + 3] = 0x10;
  }

  // New CTA block carrying all custom timings (CRU shape: header only, no data blocks).
  const cta = new Uint8Array(128);
  cta[0] = 0x02; cta[1] = 0x03; cta[2] = 0x04; cta[3] = 0x00;
  descriptors.forEach((d, i) => cta.set(d, 4 + i * 18));

  base[126] = (base[126]! + 1) & 0xff;
  fixChecksum(base);
  fixChecksum(cta);
  return [base, ...origExts, cta];
}

function hexList(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join(",");
}

function main(): void {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "verify") {
    const [origPath, b0Path, b1Path, b2Path, w, h, hz] = args;
    const orig = new Uint8Array(readFileSync(origPath!));
    const mine = buildOverrideBlocks(orig, [{ width: +w!, height: +h!, refreshMilliHz: Math.round(+hz! * 1000) }]);
    const cru = [b0Path, b1Path, b2Path].map((p) => new Uint8Array(readFileSync(p!)));
    let ok = true;
    for (let i = 0; i < cru.length; i++) {
      const a = mine[i]!, b = cru[i]!;
      const diffs: number[] = [];
      for (let j = 0; j < 128; j++) if (a[j] !== b[j]) diffs.push(j);
      console.log(`block ${i}: ${diffs.length === 0 ? "IDENTICAL" : `DIFF at offsets ${diffs.slice(0, 20).join(",")}`}`);
      if (diffs.length) {
        ok = false;
        for (const j of diffs.slice(0, 10)) console.log(`  off ${j}: mine=0x${a[j]!.toString(16)} cru=0x${b[j]!.toString(16)}`);
      }
    }
    console.log(ok ? "VERIFY PASS — generator matches CRU byte-for-byte" : "VERIFY FAIL");
    process.exit(ok ? 0 : 1);
  } else if (cmd === "emit-reg") {
    const [origPath, enumKeyPath, specsArg] = args;
    const orig = new Uint8Array(readFileSync(origPath!));
    const specs: TimingSpec[] = specsArg!.split(",").map((s) => {
      const [w, h, hz] = s.split(":").map(Number);
      return { width: w!, height: h!, refreshMilliHz: Math.round(hz! * 1000) };
    });
    const blocks = buildOverrideBlocks(orig, specs);
    console.log("Windows Registry Editor Version 5.00");
    console.log("");
    console.log(`[${enumKeyPath}]`);
    blocks.forEach((b, i) => console.log(`"${i}"=hex:${hexList(b)}`));
  } else {
    console.error("usage: verify <orig.bin> <blk0> <blk1> <blk2> <w> <h> <hz> | emit-reg <orig.bin> <keyPath> <w:h:hz,...>");
    process.exit(2);
  }
}

if (import.meta.main) main();

/**
 * Core engine self-tests (run with `bun test`).
 * Pure-native: no hardware needed. The wpcap loopback test runs only when Npcap's
 * loopback adapter is available and is skipped otherwise.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildEthernetFrame,
  describeEtherType,
  formatMac,
  isBroadcastMac,
  isMulticastMac,
  parseEthernetHeader,
  parseMac,
  payloadAsciiTag,
} from '../core/ether.ts';
import {
  fillRect,
  parseColorHex,
  rgbPixel,
  solidRgb,
  wallGeometry,
  type CodecContext,
  type L2Transport,
} from '../core/device_codec.ts';
import {
  BLOCK_SIZE,
  cabinetGridColor,
  generatePattern,
  loadImageAsWallRgb,
  patternToPng,
  resolveColor,
  SWEEP_PATTERNS,
  VISUAL_PATTERNS,
} from '../core/patterns.ts';
import {
  BLOCK_EPB,
  BLOCK_IDB,
  BLOCK_SPB,
  PcapHandle,
  PcapngReader,
  readPcapngFile,
  writePcapng,
} from '../core/wpcap_ffi.ts';
import { formatSummary, queryPcap } from '../core/query_pcap.ts';
import {
  MOCK_DST,
  MOCK_ETHERTYPE_DATA,
  MOCK_ETHERTYPE_POLL,
  MOCK_ETHERTYPE_PROVISION,
  MOCK_ETHERTYPE_REPLY,
  MOCK_SRC,
  mockCodec,
} from '../core/mock_codec.ts';
import { startTsharkCapture } from '../core/capture_util.ts';

const tmpRoot = mkdtempSync(join(tmpdir(), 'led-l2-core-test-'));
afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

let tmpSeq = 0;
function tmpFile(name: string): string {
  return join(tmpRoot, `${tmpSeq++}-${name}`);
}

const GEO = wallGeometry(18, 2, 128, 256);

function testCtx(overrides: Partial<CodecContext> = {}): CodecContext {
  return { ...wallGeometry(2, 1, 2, 2), fps: 60, iface: '', adapterName: '', frames: 1, dryRun: true, pollWindowMs: 50, ...overrides };
}

// ---------------------------------------------------------------------------
// ether.ts
// ---------------------------------------------------------------------------

describe('ether', () => {
  test('build + parse untagged frame', () => {
    const frame = buildEthernetFrame({
      dst: 'ff:ff:ff:ff:ff:ff',
      src: '02:00:00:00:00:02',
      etherType: 0x88b5,
      payload: Buffer.from('USBC', 'ascii'),
    });
    expect(frame.length).toBe(18);
    expect(formatMac(frame, 0)).toBe('ff:ff:ff:ff:ff:ff');
    expect(formatMac(frame, 6)).toBe('02:00:00:00:00:02');
    const hdr = parseEthernetHeader(frame);
    expect(hdr).toEqual({
      dst: 'ff:ff:ff:ff:ff:ff',
      src: '02:00:00:00:00:02',
      etherType: 0x88b5,
      vlanTpid: null,
      vlanIds: [],
      payloadOffset: 14,
    });
    expect(payloadAsciiTag(frame, hdr)).toBe('USBC');
    expect(frame.subarray(hdr!.payloadOffset).toString('ascii')).toBe('USBC');
  });

  test('VLAN tag shifts payload and exposes inner EtherType', () => {
    const frame = buildEthernetFrame({
      dst: '02:00:00:00:00:01',
      src: '02:00:00:00:00:02',
      etherType: 0x88b6,
      vlanId: 100,
      payload: Buffer.from([1, 2, 3]),
    });
    expect(frame.readUInt16BE(12)).toBe(0x8100);
    expect(frame.readUInt16BE(14)).toBe(100);
    expect(frame.readUInt16BE(16)).toBe(0x88b6);
    const hdr = parseEthernetHeader(frame)!;
    expect(hdr.etherType).toBe(0x88b6);
    expect(hdr.vlanTpid).toBe(0x8100);
    expect(hdr.vlanIds).toEqual([100]);
    expect(hdr.payloadOffset).toBe(18);
    expect(payloadAsciiTag(frame, hdr)).toBeNull(); // payload is 0x01 0x02 0x03, not printable
  });

  test('MAC helpers', () => {
    expect(parseMac('AA-BB-CC-00-11-22').toString('hex')).toBe('aabbcc001122');
    expect(formatMac(parseMac('a:b:c:d:e:f'))).toBe('0a:0b:0c:0d:0e:0f');
    expect(() => parseMac('zz:00:00:00:00:00')).toThrow(/Invalid MAC/);
    expect(() => parseMac('00:11:22')).toThrow(/Invalid MAC/);
    expect(isBroadcastMac('FF:FF:FF:FF:FF:FF')).toBe(true);
    expect(isBroadcastMac('02:00:00:00:00:01')).toBe(false);
    expect(isMulticastMac('01:00:5e:00:00:01')).toBe(true);
    expect(isMulticastMac('02:00:00:00:00:01')).toBe(false);
  });

  test('EtherType names and short frames', () => {
    expect(describeEtherType(0x88b5)).toBe('0x88b5 IEEE 802 local experimental 1');
    expect(describeEtherType(0x0806)).toBe('0x0806 ARP');
    expect(describeEtherType(0x1234)).toBe('0x1234');
    expect(parseEthernetHeader(Buffer.alloc(13))).toBeNull();
    expect(() => buildEthernetFrame({ dst: 'ff:ff:ff:ff:ff:ff', src: '02:00:00:00:00:02', etherType: 0x88b5, vlanId: 0x1fff })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// device_codec.ts + patterns.ts
// ---------------------------------------------------------------------------

describe('geometry, colors, patterns', () => {
  test('wallGeometry', () => {
    expect(GEO).toEqual({ cols: 18, rows: 2, cabinetWidth: 128, cabinetHeight: 256, width: 2304, height: 512 });
    expect(GEO.width * GEO.height).toBe(1_179_648);
    expect(() => wallGeometry(0, 2, 128, 256)).toThrow(/positive integer/);
    expect(() => wallGeometry(18, 2, 128.5, 256)).toThrow(/positive integer/);
  });

  test('parseColorHex and resolveColor', () => {
    expect(parseColorHex('#ff0000')).toEqual({ r: 255, g: 0, b: 0 });
    expect(parseColorHex('#0f0')).toEqual({ r: 0, g: 255, b: 0 });
    expect(parseColorHex('336699')).toEqual({ r: 51, g: 102, b: 153 });
    expect(() => parseColorHex('#gg0000')).toThrow(/Invalid color/);
    expect(resolveColor('gray50')).toEqual({ r: 128, g: 128, b: 128 });
    expect(resolveColor('WHITE')).toEqual({ r: 255, g: 255, b: 255 });
    expect(resolveColor('#102030')).toEqual({ r: 16, g: 32, b: 48 });
  });

  test('solid + corner patterns mark the right pixels', () => {
    const red = generatePattern('red', GEO);
    expect(red.rgb.length).toBe(GEO.width * GEO.height * 3);
    expect(rgbPixel(red.rgb, GEO.width, 0, 0)).toEqual({ r: 255, g: 0, b: 0 });
    expect(rgbPixel(red.rgb, GEO.width, GEO.width - 1, GEO.height - 1)).toEqual({ r: 255, g: 0, b: 0 });

    const tl = generatePattern('top-left', GEO);
    expect(rgbPixel(tl.rgb, GEO.width, 0, 0)).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgbPixel(tl.rgb, GEO.width, BLOCK_SIZE - 1, BLOCK_SIZE - 1)).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgbPixel(tl.rgb, GEO.width, BLOCK_SIZE, 0)).toEqual({ r: 0, g: 0, b: 0 });
    expect(rgbPixel(tl.rgb, GEO.width, 0, BLOCK_SIZE)).toEqual({ r: 0, g: 0, b: 0 });

    const br = generatePattern('bottom-right', GEO);
    expect(rgbPixel(br.rgb, GEO.width, GEO.width - 1, GEO.height - 1)).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgbPixel(br.rgb, GEO.width, GEO.width - BLOCK_SIZE, GEO.height - BLOCK_SIZE)).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgbPixel(br.rgb, GEO.width, GEO.width - BLOCK_SIZE - 1, GEO.height - 1)).toEqual({ r: 0, g: 0, b: 0 });
    expect(rgbPixel(br.rgb, GEO.width, GEO.width - 1, GEO.height - BLOCK_SIZE - 1)).toEqual({ r: 0, g: 0, b: 0 });

    const custom = generatePattern('color:#123456', GEO);
    expect(rgbPixel(custom.rgb, GEO.width, 5, 5)).toEqual({ r: 0x12, g: 0x34, b: 0x56 });
    expect(generatePattern('black', GEO).rgb.every((b) => b === 0)).toBe(true);
    expect(() => generatePattern('nope', GEO)).toThrow(/Unknown pattern/);
  });

  test('cabinet-grid gives every cabinet a unique RGB tag', () => {
    const grid = generatePattern('cabinet-grid', GEO);
    const seen = new Set<string>();
    for (let row = 0; row < GEO.rows; row++) {
      for (let col = 0; col < GEO.cols; col++) {
        const index = row * GEO.cols + col;
        const expected = cabinetGridColor(index);
        const px = rgbPixel(grid.rgb, GEO.width, col * GEO.cabinetWidth + 64, row * GEO.cabinetHeight + 128);
        expect(px).toEqual(expected);
        // boundary pixel of the same cabinet
        expect(rgbPixel(grid.rgb, GEO.width, col * GEO.cabinetWidth, row * GEO.cabinetHeight)).toEqual(expected);
        seen.add(`${px.r},${px.g},${px.b}`);
      }
    }
    expect(seen.size).toBe(36);
    expect(cabinetGridColor(0)).toEqual({ r: 0, g: 255, b: 128 });
    expect(cabinetGridColor(36)).toEqual({ r: 36, g: 219, b: 128 });
    expect(VISUAL_PATTERNS.every((p) => SWEEP_PATTERNS.includes(p as never) || p === 'black')).toBe(true);
  });

  test('fillRect clips to the buffer', () => {
    const buf = solidRgb(4, 4, 0, 0, 0);
    fillRect(buf, 4, 4, -2, -2, 4, 4, 9, 9, 9);
    expect(rgbPixel(buf, 4, 0, 0)).toEqual({ r: 9, g: 9, b: 9 });
    expect(rgbPixel(buf, 4, 1, 1)).toEqual({ r: 9, g: 9, b: 9 });
    expect(rgbPixel(buf, 4, 2, 0)).toEqual({ r: 0, g: 0, b: 0 });
    fillRect(buf, 4, 4, 3, 3, 100, 100, 7, 7, 7);
    expect(rgbPixel(buf, 4, 3, 3)).toEqual({ r: 7, g: 7, b: 7 });
  });

  test('PNG render + image load round trip (sharp)', async () => {
    const red = generatePattern('red', GEO);
    const png = tmpFile('red.png');
    await patternToPng(red.rgb, GEO, png);
    const bytes = readFileSync(png);
    // PNG signature + IHDR width/height
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(bytes.readUInt32BE(16)).toBe(GEO.width);
    expect(bytes.readUInt32BE(20)).toBe(GEO.height);

    const rgb = await loadImageAsWallRgb(png, GEO);
    expect(rgb.length).toBe(GEO.width * GEO.height * 3);
    expect(rgbPixel(rgb, GEO.width, 10, 10)).toEqual({ r: 255, g: 0, b: 0 });
    expect(rgbPixel(rgb, GEO.width, GEO.width - 1, GEO.height - 1)).toEqual({ r: 255, g: 0, b: 0 });
  });
});

// ---------------------------------------------------------------------------
// wpcap_ffi.ts — pcapng reader/writer
// ---------------------------------------------------------------------------

describe('pcapng reader/writer', () => {
  const frameA = buildEthernetFrame({ dst: '02:00:00:00:00:01', src: '02:00:00:00:00:02', etherType: 0x88b5, payload: Buffer.from('A'.repeat(30)) });
  const frameB = buildEthernetFrame({ dst: 'ff:ff:ff:ff:ff:ff', src: '02:00:00:00:00:03', etherType: 0x0806, payload: Buffer.from('B'.repeat(45)) });
  const frameC = buildEthernetFrame({ dst: '02:00:00:00:00:01', src: '02:00:00:00:00:04', etherType: 0x88b5, payload: Buffer.from('C'.repeat(60)) });

  test('round trip with two interfaces and different resolutions', () => {
    const file = tmpFile('two-if.pcapng');
    writePcapng(file, {
      interfaces: [
        { linkType: 1, tsResolSeconds: 1e-6, name: 'eth0', description: 'desc0' },
        { linkType: 1, tsResolSeconds: 1e-9, name: 'eth1' },
      ],
      packets: [
        { ts: 1700000000.123456, data: frameA, interfaceId: 0 },
        { ts: 1700000000.1234567, tsRaw: 1700000000123456789n, data: frameB, interfaceId: 1 },
        { ts: 1700000001.5, data: frameC, interfaceId: 0 },
      ],
    });
    const reader = new PcapngReader(file);
    try {
      const pkts = [...reader.packets()];
      expect(reader.truncated).toBe(false);
      expect(reader.interfaces.length).toBe(2);
      expect(reader.interfaces[0]).toMatchObject({ id: 0, linkType: 1, tsResolSeconds: 1e-6, name: 'eth0', description: 'desc0' });
      expect(reader.interfaces[1]).toMatchObject({ id: 1, linkType: 1, tsResolSeconds: 1e-9, name: 'eth1' });
      expect(pkts.length).toBe(3);
      expect(pkts.map((p) => p.index)).toEqual([0, 1, 2]);
      expect(pkts.map((p) => p.interfaceId)).toEqual([0, 1, 0]);
      expect(pkts[0]!.data.equals(frameA)).toBe(true);
      expect(pkts[1]!.data.equals(frameB)).toBe(true);
      expect(pkts[2]!.data.equals(frameC)).toBe(true);
      expect(pkts[0]!.origlen).toBe(frameA.length);
      expect(pkts[0]!.caplen).toBe(frameA.length);
      expect(Math.abs(pkts[0]!.ts - 1700000000.123456)).toBeLessThan(1e-6);
      // JS numbers can't hold ~2e-7 s resolution at 1.7e9 s; the exact value is in tsRaw.
      expect(pkts[1]!.tsRaw).toBe(1700000000123456789n);
      expect(Math.abs(pkts[1]!.ts - 1700000000.123456789)).toBeLessThan(1e-6);
      expect(pkts[2]!.ts).toBeCloseTo(1700000001.5, 6);
      expect(pkts[0]!.tsRaw).toBe(1700000000123456n);
    } finally {
      reader.close();
    }
    const all = readPcapngFile(file);
    expect(all.packets.length).toBe(3);
    expect(all.truncated).toBe(false);
  });

  test('tolerates a truncated tail after valid blocks', () => {
    const file = tmpFile('trunc.pcapng');
    writePcapng(file, { interfaces: [{ linkType: 1 }], packets: [{ ts: 1000.000001, data: frameA }, { ts: 1000.016668, data: frameC }] });
    const valid = readFileSync(file);
    // A cut-off EPB header: block type EPB, claims 0x400 bytes but the file ends immediately.
    const cut = Buffer.alloc(12);
    cut.writeUInt32LE(BLOCK_EPB, 0);
    cut.writeUInt32LE(0x400, 4);
    cut.writeUInt32LE(0, 8);
    writeFileSync(file, Buffer.concat([valid, cut]));

    const reader = new PcapngReader(file);
    try {
      const pkts = [...reader.packets()];
      expect(pkts.length).toBe(2);
      expect(reader.truncated).toBe(true);
    } finally {
      reader.close();
    }
  });

  test('reads SPB (obsolete simple packet block)', () => {
    const file = tmpFile('spb.pcapng');
    writePcapng(file, { interfaces: [{ linkType: 1, snaplen: 20 }], packets: [] });
    // Append an SPB: type 3, body = origlen(4) + data padded to 4-byte multiple; total = 12 + body
    const data = Buffer.alloc(24, 0x55);
    const body = Buffer.alloc(4 + 24);
    body.writeUInt32LE(40, 0); // origlen 40
    data.copy(body, 4);
    const total = body.length + 12;
    const spb = Buffer.alloc(total);
    spb.writeUInt32LE(BLOCK_SPB, 0);
    spb.writeUInt32LE(total, 4);
    body.copy(spb, 8);
    spb.writeUInt32LE(total, total - 4);
    writeFileSync(file, Buffer.concat([readFileSync(file), spb]));

    const reader = new PcapngReader(file);
    try {
      const pkts = [...reader.packets()];
      expect(pkts.length).toBe(1);
      expect(pkts[0]!.interfaceId).toBe(0);
      expect(pkts[0]!.origlen).toBe(40);
      expect(pkts[0]!.caplen).toBe(20); // clamped by IDB snaplen 20
      expect(pkts[0]!.data.equals(data.subarray(0, 20))).toBe(true);
      expect(pkts[0]!.ts).toBe(0);
    } finally {
      reader.close();
    }
  });

  test('rejects invalid writer inputs', () => {
    expect(() => writePcapng(tmpFile('bad.pcapng'), { interfaces: [], packets: [] })).toThrow(/at least one interface/);
    expect(() =>
      writePcapng(tmpFile('bad2.pcapng'), {
        interfaces: [{ linkType: 1, tsResolSeconds: 0.5 }],
        packets: [],
      }),
    ).toThrow(/power of ten/);
  });

  test('block type constants are distinct', () => {
    expect(new Set([BLOCK_IDB, BLOCK_SPB, BLOCK_EPB]).size).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// query_pcap.ts
// ---------------------------------------------------------------------------

describe('query_pcap', () => {
  function buildSample(): string {
    const file = tmpFile('sample.pcapng');
    const packets: Array<{ ts: number; data: Buffer }> = [];
    const base = 1700000000;
    for (let i = 0; i < 5; i++) {
      packets.push({
        ts: base + i / 60,
        data: buildEthernetFrame({
          dst: '02:00:00:00:00:01',
          src: 'aa:bb:cc:dd:ee:01',
          etherType: 0x88b5,
          payload: Buffer.concat([Buffer.from('USBC', 'ascii'), Buffer.alloc(60, 0xab)]),
        }),
      });
    }
    for (let i = 0; i < 3; i++) {
      packets.push({
        ts: base + 0.1 + i * 0.5,
        data: buildEthernetFrame({
          dst: 'ff:ff:ff:ff:ff:ff',
          src: '02:00:00:00:00:09',
          etherType: 0x0806,
          payload: Buffer.alloc(46, 0xcd),
        }),
      });
    }
    for (let i = 0; i < 2; i++) {
      packets.push({
        ts: base + 2 + i / 60,
        data: buildEthernetFrame({
          dst: '02:00:00:00:00:01',
          src: 'aa:bb:cc:dd:ee:01',
          etherType: 0x88b5,
          vlanId: 100,
          payload: Buffer.concat([Buffer.from('TAGX', 'ascii'), Buffer.alloc(40, 0xef)]),
        }),
      });
    }
    packets.sort((a, b) => a.ts - b.ts);
    writePcapng(file, { interfaces: [{ linkType: 1 }], packets });
    return file;
  }

  test('aggregates counts, flows, tags and gaps', () => {
    const file = buildSample();
    const s = queryPcap(file, { packets: 2, gaps: true, maxLines: 30 });
    expect(s.totalPackets).toBe(10);
    expect(s.matchedPackets).toBe(10);
    expect(s.truncatedPackets).toBe(0);
    expect(s.fileTruncated).toBe(false);
    expect(s.vlanPackets).toBe(2);
    expect(s.nonEthernetPackets).toBe(0);
    expect(s.spanSec).toBeCloseTo(2 + 1 / 60, 3);
    expect(s.etherTypes).toContainEqual({ etherType: 0x88b5, count: 7 });
    expect(s.etherTypes).toContainEqual({ etherType: 0x0806, count: 3 });
    expect(s.payloadTags).toEqual([
      { tag: 'USBC', count: 5 },
      { tag: 'TAGX', count: 2 },
    ]);
    expect(s.flows).toContainEqual({ flow: 'aa:bb:cc:dd:ee:01->02:00:00:00:00:01', count: 7 });
    expect(s.packetLines.length).toBe(2);
    expect(s.gapsUs).toBeDefined();
    expect(s.gapsUs!.n).toBe(9);
    expect(s.gapsUs!.min).toBeGreaterThanOrEqual(0);
    expect(s.gapsUs!.max).toBeGreaterThan(s.gapsUs!.min);

    const lines = formatSummary(s, 30);
    expect(lines.length).toBeLessThanOrEqual(30);
    expect(lines.some((l) => l.startsWith('packets: 10'))).toBe(true);
    expect(lines.some((l) => l.includes('ethertypes:'))).toBe(true);
    // Guardrail: never print raw payload bytes.
    const joined = lines.join('\n').toLowerCase();
    expect(joined).not.toContain('ababab');
    expect(joined).not.toContain('cdcdcd');
    expect(joined).not.toContain('efefef');
  });

  test('filters by ethertype, mac and length; line budget is enforced', () => {
    const file = buildSample();
    const byType = queryPcap(file, { ethType: 0x88b5, packets: 0, gaps: true, maxLines: 30 });
    expect(byType.matchedPackets).toBe(7);
    expect(byType.gapsUs!.n).toBe(6);

    const byMac = queryPcap(file, { mac: '02:00:00:00:00:09', packets: 0, gaps: false, maxLines: 30 });
    expect(byMac.matchedPackets).toBe(3);

    const byLen = queryPcap(file, { minLen: 80, maxLen: 90, packets: 0, gaps: false, maxLines: 30 });
    // USBC frames: 14 + 4 + 60 = 78; TAGX frames: 18 + 4 + 40 = 62; ARP frames: 14 + 46 = 60
    expect(byLen.matchedPackets).toBe(0);

    const short = formatSummary(queryPcap(file, { packets: 8, gaps: true, maxLines: 30 }), 7);
    expect(short.length).toBeLessThanOrEqual(7);
    expect(short[short.length - 1]).toContain('suppressed');
  });

  test('empty file yields a clean zero summary', () => {
    const file = tmpFile('empty.pcapng');
    writePcapng(file, { interfaces: [{ linkType: 1 }], packets: [] });
    const s = queryPcap(file, { packets: 0, gaps: false, maxLines: 30 });
    expect(s.totalPackets).toBe(0);
    expect(s.matchedPackets).toBe(0);
    const lines = formatSummary(s, 30);
    expect(lines.some((l) => l.includes('no packets matched'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// mock_codec.ts
// ---------------------------------------------------------------------------

describe('mock codec', () => {
  test('chunks a full frame with sequence + chunk headers', () => {
    const ctx = testCtx();
    mockCodec.init!(ctx);
    const rgb = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
    const frames = mockCodec.encodeFrame(rgb, ctx) as Buffer[];
    expect(frames.length).toBe(1);
    const f = frames[0]!;
    const hdr = parseEthernetHeader(f)!;
    expect(hdr.dst).toBe(MOCK_DST);
    expect(hdr.src).toBe(MOCK_SRC);
    expect(hdr.etherType).toBe(MOCK_ETHERTYPE_DATA);
    const p = hdr.payloadOffset;
    expect(f.readUInt32BE(p)).toBe(1);
    expect(f.readUInt16BE(p + 4)).toBe(0);
    expect(f.readUInt16BE(p + 6)).toBe(1);
    expect(f.subarray(p + 8).equals(rgb)).toBe(true);
  });

  test('splits large frames across multiple chunks and reassembles', () => {
    // 2000 px wide x 1 row tall = 6000 bytes -> 5 chunks of <= 1400 bytes
    const ctx = testCtx({ ...wallGeometry(1, 1, 2000, 1), fps: 60 });
    mockCodec.init!(ctx);
    const rgb = Buffer.alloc(6000);
    for (let i = 0; i < rgb.length; i++) rgb[i] = i & 0xff;
    const frames = mockCodec.encodeFrame(rgb, ctx) as Buffer[];
    expect(frames.length).toBe(5);
    const parts: Buffer[] = [];
    frames.forEach((f, i) => {
      const hdr = parseEthernetHeader(f)!;
      const p = hdr.payloadOffset;
      expect(f.readUInt32BE(p)).toBe(1);
      expect(f.readUInt16BE(p + 4)).toBe(i);
      expect(f.readUInt16BE(p + 6)).toBe(5);
      expect(f.length).toBeLessThanOrEqual(14 + 8 + 1400);
      parts.push(f.subarray(p + 8));
    });
    expect(Buffer.concat(parts).equals(rgb)).toBe(true);
    // Next tick increments sequence number
    const next = mockCodec.encodeFrame(rgb, ctx) as Buffer[];
    expect(next[0]!.readUInt32BE(14)).toBe(2);
  });

  test('provision sends one broadcast frame with geometry', async () => {
    const sent: Buffer[] = [];
    const transport: L2Transport = {
      async send(frames) {
        sent.push(...(Array.isArray(frames) ? frames : [frames]));
      },
      async recv() {
        return null;
      },
    };
    const ctx = testCtx({ transport, ...wallGeometry(18, 2, 128, 256), dryRun: false });
    await mockCodec.provision!(ctx);
    expect(sent.length).toBe(1);
    const hdr = parseEthernetHeader(sent[0]!)!;
    expect(hdr.etherType).toBe(MOCK_ETHERTYPE_PROVISION);
    expect(hdr.dst).toBe('ff:ff:ff:ff:ff:ff');
    const p = hdr.payloadOffset;
    expect(sent[0]!.subarray(p, p + 4).toString('ascii')).toBe('PROV');
    expect(sent[0]!.readUInt16BE(p + 4)).toBe(18);
    expect(sent[0]!.readUInt16BE(p + 6)).toBe(2);
    expect(sent[0]!.readUInt16BE(p + 8)).toBe(128);
    expect(sent[0]!.readUInt16BE(p + 10)).toBe(256);
  });

  test('telemetry poll + reply parsing', () => {
    const ctx = testCtx();
    const polls = mockCodec.buildTelemetryPoll!(ctx) as Buffer[];
    expect(polls.length).toBe(1);
    expect(parseEthernetHeader(polls[0]!)!.etherType).toBe(MOCK_ETHERTYPE_POLL);

    const payload = Buffer.alloc(8);
    payload.write('TELM', 0, 'ascii');
    payload.writeInt16BE(4250, 4); // 42.50 C
    payload.writeUInt16BE(1200, 6); // 12.00 V
    const reply = buildEthernetFrame({ dst: MOCK_SRC, src: MOCK_DST, etherType: MOCK_ETHERTYPE_REPLY, payload });
    const sample = mockCodec.parseTelemetry!(reply, ctx);
    expect(sample).not.toBeNull();
    expect(sample!.fields).toEqual({ tempC: 42.5, volts: 12 });
    expect(sample!.summary).toContain('42.50C');
    expect(mockCodec.parseTelemetry!(polls[0]!, ctx)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// capture_util.ts — live capture guardrails
// ---------------------------------------------------------------------------

describe('capture guardrails', () => {
  test('startTsharkCapture refuses missing -c limit or zero duration', () => {
    const out = tmpFile('cap.pcapng');
    expect(() => startTsharkCapture({ iface: 'x', out, maxPackets: 0, durationSec: 5 })).toThrow(/positive integer/);
    expect(() => startTsharkCapture({ iface: 'x', out, maxPackets: 1.5, durationSec: 5 })).toThrow(/positive integer/);
    expect(() => startTsharkCapture({ iface: 'x', out, maxPackets: 10, durationSec: 0 })).toThrow(/durationSec must be > 0/);
    expect(existsSync(out)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// wpcap FFI integration (loopback; skipped when Npcap is unavailable)
// ---------------------------------------------------------------------------

describe('wpcap FFI (Npcap loopback)', () => {
  test('sendQueue + next round trip on \\Device\\NPF_Loopback', () => {
    let h: PcapHandle;
    try {
      h = PcapHandle.open('\\Device\\NPF_Loopback', { readTimeoutMs: 20 });
    } catch {
      console.log('  (skipped: Npcap loopback device not available)');
      return;
    }
    try {
      const src = '02:00:00:00:00:77';
      const tag = 'L2T0';
      const payload = Buffer.concat([Buffer.from(tag, 'ascii'), Buffer.alloc(48, 0x5a)]);
      const frame = buildEthernetFrame({ dst: 'ff:ff:ff:ff:ff:ff', src, etherType: 0x88b5, payload });
      const res = h.sendQueue([frame, frame], true);
      expect(res.frames).toBe(2);
      expect(res.payloadBytes).toBe(frame.length * 2);
      h.sendPacket(frame);

      let found = 0;
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && found < 2) {
        const pkt = h.next();
        if (!pkt) continue;
        const hdr = parseEthernetHeader(pkt.data);
        if (hdr && hdr.etherType === 0x88b5 && hdr.src === src && payloadAsciiTag(pkt.data, hdr) === tag) {
          expect(pkt.data.equals(frame)).toBe(true);
          found++;
        }
      }
      expect(found).toBeGreaterThanOrEqual(2);
      expect(() => h.sendPacket(Buffer.alloc(8))).toThrow(/too short/);
    } finally {
      h.close();
      expect(() => h.next()).toThrow(/closed/);
    }
  });
});

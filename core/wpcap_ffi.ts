/**
 * Native Windows packet I/O for the LED L2 catalog — zero external processes for
 * send/receive, zero Python:
 *
 *   - `bun:ffi` bindings to Npcap's `wpcap.dll` (raw Ethernet open, capture, send,
 *     `pcap_sendqueue_*` batch transmit), with no libpcap installed separately.
 *   - Streaming `.pcapng` block parser (SHB / IDB / EPB / obsolete Packet Block / SPB)
 *     with per-interface timestamp resolution. Used by `core/query_pcap.ts` and by
 *     unit tests; never prints raw packet bytes.
 *   - Minimal `.pcapng` writer used by the self-tests (and handy for synthetic fixtures).
 *
 * Run directly to check the wpcap bindings and list Npcap capture devices:
 *   bun run core/wpcap_ffi.ts
 */
import { dlopen, FFIType, ptr, read, toBuffer } from 'bun:ffi';
import { closeSync, existsSync, fstatSync, openSync, readSync, writeFileSync } from 'node:fs';

// ---------------------------------------------------------------------------
// wpcap.dll (Npcap) bindings
// ---------------------------------------------------------------------------

const WPCAP_CANDIDATES = [
  process.env.WPCAP_DLL,
  'C:\\Windows\\System32\\Npcap\\wpcap.dll',
  'C:\\Windows\\System32\\wpcap.dll',
].filter((p): p is string => Boolean(p));

const SYMBOLS = {
  pcap_lib_version: { args: [], returns: FFIType.cstring },
  pcap_findalldevs: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  pcap_freealldevs: { args: [FFIType.ptr], returns: FFIType.void },
  pcap_open: { args: [FFIType.cstring, FFIType.i32, FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.ptr },
  pcap_close: { args: [FFIType.ptr], returns: FFIType.void },
  pcap_next_ex: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  pcap_sendpacket: { args: [FFIType.ptr, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
  pcap_sendqueue_alloc: { args: [FFIType.u32], returns: FFIType.ptr },
  pcap_sendqueue_queue: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  pcap_sendqueue_transmit: { args: [FFIType.ptr, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
  pcap_sendqueue_destroy: { args: [FFIType.ptr], returns: FFIType.void },
  pcap_geterr: { args: [FFIType.ptr], returns: FFIType.cstring },
  pcap_setnonblock: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  pcap_stats: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  pcap_datalink: { args: [FFIType.ptr], returns: FFIType.i32 },
  pcap_breakloop: { args: [FFIType.ptr], returns: FFIType.void },
} as const;

const ERRBUF_SIZE = 256;
/** PCAP_OPENFLAG_PROMISCUOUS */
const OPENFLAG_PROMISCUOUS = 0x1;

let loaded: { path: string; symbols: Record<keyof typeof SYMBOLS, (...args: any[]) => any> } | null = null;

function wpcap() {
  if (loaded) return loaded;
  const path = WPCAP_CANDIDATES.find((p) => existsSync(p));
  if (!path) {
    throw new Error(
      'wpcap.dll not found. Install Npcap (https://npcap.com/) — free build needs the interactive GUI installer; ' +
        'verify C:\\Windows\\System32\\Npcap\\wpcap.dll exists. Set WPCAP_DLL to override the path.',
    );
  }
  const lib = dlopen(path, SYMBOLS);
  loaded = { path, symbols: lib.symbols as unknown as Record<keyof typeof SYMBOLS, (...args: any[]) => any> };
  return loaded;
}

function cstrFromBuf(buf: Uint8Array): string {
  const end = buf.indexOf(0);
  return Buffer.from(buf.buffer, buf.byteOffset, end < 0 ? buf.byteLength : end).toString('utf8');
}

/** e.g. "Npcap version 1.90, based on libpcap version 1.10.7 (64-bit time_t)" */
export function wpcapVersion(): string {
  return wpcap().symbols.pcap_lib_version() ?? '';
}

/** Absolute path of the wpcap.dll that was loaded. */
export function wpcapPath(): string {
  return wpcap().path;
}

export interface PcapDevice {
  name: string;
  description: string;
  loopback: boolean;
  up: boolean;
  running: boolean;
}

/** Enumerates capture devices (`pcap_findalldevs`). */
export function listDevices(): PcapDevice[] {
  const sym = wpcap().symbols;
  const errbuf = new Uint8Array(ERRBUF_SIZE);
  const holder = new BigUint64Array(1);
  if (sym.pcap_findalldevs(ptr(holder), ptr(errbuf)) !== 0) {
    throw new Error(`pcap_findalldevs failed: ${cstrFromBuf(errbuf)}`);
  }
  const out: PcapDevice[] = [];
  try {
    let cur = Number(holder[0] ?? 0n);
    while (cur !== 0) {
      // struct pcap_if { next*, name*, description*, addresses*, flags; }  (x64: 8/8/8/8/4 + pad)
      const next = read.ptr(cur, 0);
      const namePtr = read.ptr(cur, 8);
      const descPtr = read.ptr(cur, 16);
      const flags = read.u32(cur, 32);
      out.push({
        name: namePtr ? toBuffer(namePtr).toString('utf8') : '',
        description: descPtr ? toBuffer(descPtr).toString('utf8') : '',
        loopback: (flags & 0x1) !== 0,
        up: (flags & 0x2) !== 0,
        running: (flags & 0x4) !== 0,
      });
      cur = next;
    }
  } finally {
    // pcap_freealldevs takes the pcap_if_t* list head, not the pointer-to-pointer holder.
    const head = holder[0] ?? 0n;
    if (head !== 0n) sym.pcap_freealldevs(head);
  }
  return out;
}

export interface PcapOpenOptions {
  /** Default true. */
  promiscuous?: boolean;
  /** Default 65535. */
  snaplen?: number;
  /** Read timeout in ms (default 100). Live capture only. */
  readTimeoutMs?: number;
}

export interface PcapPacket {
  tsSec: number;
  tsUsec: number;
  caplen: number;
  len: number;
  data: Buffer;
}

export interface PcapStats {
  recv: number;
  drop: number;
  ifdrop: number;
}

function assertFrame(frame: Buffer): void {
  if (frame.length < 14) throw new Error(`Ethernet frame too short (${frame.length} bytes, need >= 14)`);
  if (frame.length > 65535) throw new Error(`Ethernet frame too long (${frame.length} bytes)`);
}

/**
 * One open Npcap handle. Use `PcapHandle.open(device)`; call `close()` when done.
 * Not safe to share across concurrent async tasks — the stream engine owns one handle.
 */
export class PcapHandle {
  #p: number;
  #hdrHolder = new BigUint64Array(1);
  #dataHolder = new BigUint64Array(1);
  #closed = false;

  private constructor(p: number) {
    this.#p = p;
  }

  static open(device: string, opts: PcapOpenOptions = {}): PcapHandle {
    const sym = wpcap().symbols;
    const errbuf = new Uint8Array(ERRBUF_SIZE);
    const flags = opts.promiscuous === false ? 0 : OPENFLAG_PROMISCUOUS;
    const p = sym.pcap_open(device, opts.snaplen ?? 65535, flags, opts.readTimeoutMs ?? 100, ptr(errbuf));
    const pnum = Number(p);
    if (!p || pnum === 0) throw new Error(`pcap_open('${device}') failed: ${cstrFromBuf(errbuf)}`);
    return new PcapHandle(pnum);
  }

  #assertOpen(): void {
    if (this.#closed) throw new Error('PcapHandle is closed');
  }

  get errbuf(): string {
    const sym = wpcap().symbols;
    return this.#closed ? '' : (sym.pcap_geterr(this.#p as unknown as number) ?? '');
  }

  datalink(): number {
    this.#assertOpen();
    return wpcap().symbols.pcap_datalink(this.#p as unknown as number);
  }

  /** Switch between blocking (timeout-bounded) and non-blocking reads. */
  setNonBlock(nonblock: boolean): void {
    this.#assertOpen();
    const errbuf = new Uint8Array(ERRBUF_SIZE);
    const rc = wpcap().symbols.pcap_setnonblock(this.#p as unknown as number, nonblock ? 1 : 0, ptr(errbuf));
    if (rc !== 0) throw new Error(`pcap_setnonblock failed: ${cstrFromBuf(errbuf)}`);
  }

  /**
   * Reads the next packet. Returns null on read timeout or non-blocking "no packet".
   * Throws on adapter errors (e.g. cable unplugged / adapter disabled).
   */
  next(): PcapPacket | null {
    this.#assertOpen();
    const sym = wpcap().symbols;
    const rc = sym.pcap_next_ex(this.#p as unknown as number, ptr(this.#hdrHolder), ptr(this.#dataHolder));
    if (rc === 0 || rc === -2) return null;
    if (rc !== 1) throw new Error(`pcap_next_ex failed: ${this.errbuf || `rc=${rc}`}`);
    const hdr = Number(this.#hdrHolder[0] ?? 0n);
    const dataAddr = Number(this.#dataHolder[0] ?? 0n);
    if (hdr === 0 || dataAddr === 0) return null;
    const tsSec = read.u32(hdr, 0);
    const tsUsec = read.u32(hdr, 4);
    const caplen = read.u32(hdr, 8);
    const len = read.u32(hdr, 12);
    const data = Buffer.from(toBuffer(dataAddr, 0, caplen));
    return { tsSec, tsUsec, caplen, len, data };
  }

  /** Transmit one Ethernet frame (without FCS). */
  sendPacket(frame: Buffer): void {
    this.#assertOpen();
    assertFrame(frame);
    const rc = wpcap().symbols.pcap_sendpacket(this.#p as unknown as number, ptr(frame), frame.length);
    if (rc !== 0) throw new Error(`pcap_sendpacket failed: ${this.errbuf || `rc=${rc}`}`);
  }

  /**
   * Transmit several Ethernet frames in one `pcap_sendqueue_transmit` batch.
   * `sync=true` blocks until the batch has been handed to the driver.
   */
  sendQueue(frames: Buffer[], sync = true): { frames: number; payloadBytes: number } {
    this.#assertOpen();
    if (frames.length === 0) return { frames: 0, payloadBytes: 0 };
    let payloadBytes = 0;
    let queueBytes = 4096;
    for (const frame of frames) {
      assertFrame(frame);
      payloadBytes += frame.length;
      queueBytes += frame.length + 16 + 16; // pcap_pkthdr + data + slack
    }
    const sym = wpcap().symbols;
    const queue = sym.pcap_sendqueue_alloc(queueBytes);
    const queueNum = Number(queue);
    if (!queue || queueNum === 0) throw new Error('pcap_sendqueue_alloc failed');
    try {
      const hdr = Buffer.alloc(16);
      for (const frame of frames) {
        hdr.writeUInt32LE(0, 0);
        hdr.writeUInt32LE(0, 4);
        hdr.writeUInt32LE(frame.length, 8); // caplen
        hdr.writeUInt32LE(frame.length, 12); // len
        const qrc = sym.pcap_sendqueue_queue(queueNum, ptr(hdr), ptr(frame));
        if (qrc !== 0) throw new Error(`pcap_sendqueue_queue failed (rc=${qrc})`);
      }
      // WinPcap/Npcap: 0 on success, -1 if some/all packets could not be sent.
      const trc = sym.pcap_sendqueue_transmit(this.#p as unknown as number, queueNum, sync ? 1 : 0);
      if (trc !== 0) throw new Error(`pcap_sendqueue_transmit failed: ${this.errbuf || `rc=${trc}`}`);
    } finally {
      sym.pcap_sendqueue_destroy(queueNum);
    }
    return { frames: frames.length, payloadBytes };
  }

  /** Capture statistics since open. */
  stats(): PcapStats {
    this.#assertOpen();
    const buf = Buffer.alloc(16);
    const rc = wpcap().symbols.pcap_stats(this.#p as unknown as number, ptr(buf));
    if (rc !== 0) return { recv: 0, drop: 0, ifdrop: 0 };
    return { recv: buf.readUInt32LE(0), drop: buf.readUInt32LE(4), ifdrop: buf.readUInt32LE(8) };
  }

  breakloop(): void {
    if (!this.#closed) wpcap().symbols.pcap_breakloop(this.#p as unknown as number);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    wpcap().symbols.pcap_close(this.#p as unknown as number);
  }
}

// ---------------------------------------------------------------------------
// .pcapng reader (streaming)
// ---------------------------------------------------------------------------

export const BLOCK_SHB = 0x0a0d0d0a;
export const BLOCK_IDB = 0x00000001;
export const BLOCK_PB_OBSOLETE = 0x00000002;
export const BLOCK_SPB = 0x00000003;
export const BLOCK_EPB = 0x00000006;

const TS_BOM = 0x1a2b3c4d;

export interface PcapngInterface {
  id: number;
  linkType: number;
  snaplen: number;
  /** Seconds per timestamp tick (if_tsresol); default 1e-6. */
  tsResolSeconds: number;
  name?: string;
  description?: string;
}

export interface PcapngPacket {
  /** Zero-based packet index within the file. */
  index: number;
  interfaceId: number;
  /** Seconds (float) derived from the raw timestamp and the interface resolution. 0 for SPB. */
  ts: number;
  tsRaw: bigint;
  caplen: number;
  origlen: number;
  data: Buffer;
}

export interface PcapngFile {
  interfaces: PcapngInterface[];
  packets: PcapngPacket[];
  /** True if the file ended with a truncated/corrupt trailing block (e.g. interrupted capture). */
  truncated: boolean;
}

/**
 * Streaming pcapng reader. Iterate `packets()`; `interfaces` is filled as IDB blocks
 * are encountered (IDBs always precede the packets that use them).
 * Handles multiple sections, both byte orders, and stops cleanly on a truncated tail.
 */
export class PcapngReader {
  readonly interfaces: PcapngInterface[] = [];
  truncated = false;
  #fd: number;
  #size: number;
  #pos = 0;
  #littleEndian = true;
  #closed = false;

  constructor(path: string) {
    this.#fd = openSync(path, 'r');
    this.#size = fstatSync(this.#fd).size;
  }

  close(): void {
    if (!this.#closed) {
      closeSync(this.#fd);
      this.#closed = true;
    }
  }

  *packets(): Generator<PcapngPacket, void, void> {
    let index = 0;
    const u16 = (b: Buffer, o: number) => (this.#littleEndian ? b.readUInt16LE(o) : b.readUInt16BE(o));
    const u32 = (b: Buffer, o: number) => (this.#littleEndian ? b.readUInt32LE(o) : b.readUInt32BE(o));

    while (this.#pos + 12 <= this.#size) {
      const head = Buffer.allocUnsafe(12);
      if (readSync(this.#fd, head, 0, 12, this.#pos) !== 12) break;
      if (head.readUInt32LE(0) === BLOCK_SHB) {
        const bom = head.readUInt32LE(8);
        if (bom === TS_BOM) this.#littleEndian = true;
        else if (head.readUInt32BE(8) === TS_BOM) this.#littleEndian = false;
        else {
          this.truncated = true;
          break;
        }
      }
      const blockType = u32(head, 0);
      const totalLen = u32(head, 4);
      if (totalLen < 12 || totalLen % 4 !== 0 || this.#pos + totalLen > this.#size) {
        this.truncated = true;
        break;
      }
      // body = bytes between the 8-byte block header and the 4-byte trailing length
      const body = Buffer.allocUnsafe(totalLen - 12);
      if (readSync(this.#fd, body, 0, body.length, this.#pos + 8) !== body.length) {
        this.truncated = true;
        break;
      }
      const trailer = Buffer.allocUnsafe(4);
      readSync(this.#fd, trailer, 0, 4, this.#pos + totalLen - 4);
      if (u32(trailer, 0) !== totalLen) {
        this.truncated = true;
        break;
      }
      this.#pos += totalLen;

      if (blockType === BLOCK_SHB) {
        this.interfaces.length = 0;
        continue;
      }

      if (blockType === BLOCK_IDB) {
        if (body.length < 8) continue;
        const iface: PcapngInterface = {
          id: this.interfaces.length,
          linkType: u16(body, 0),
          snaplen: u32(body, 4),
          tsResolSeconds: 1e-6,
        };
        let o = 8;
        while (o + 4 <= body.length) {
          const code = u16(body, o);
          const len = u16(body, o + 2);
          const valStart = o + 4;
          if (code === 0) break;
          if (valStart + len > body.length) break;
          if (code === 9 && len >= 1) {
            const v = body[valStart] ?? 6;
            iface.tsResolSeconds = (v & 0x80) !== 0 ? 2 ** -(v & 0x7f) : 10 ** -v;
          } else if (code === 2) {
            iface.name = body.subarray(valStart, valStart + len).toString('utf8').replace(/\0+$/, '');
          } else if (code === 3) {
            iface.description = body.subarray(valStart, valStart + len).toString('utf8').replace(/\0+$/, '');
          }
          o = valStart + ((len + 3) & ~3);
        }
        this.interfaces.push(iface);
        continue;
      }

      if (blockType === BLOCK_EPB || blockType === BLOCK_PB_OBSOLETE) {
        const obsolete = blockType === BLOCK_PB_OBSOLETE;
        let interfaceId: number;
        let tsHigh: number;
        let tsLow: number;
        let caplen: number;
        let origlen: number;
        let dataStart: number;
        if (obsolete) {
          // interface id (u16) + drops (u16) + ts_high + ts_low + caplen + origlen
          if (body.length < 20) continue;
          interfaceId = u16(body, 0);
          tsHigh = u32(body, 4);
          tsLow = u32(body, 8);
          caplen = u32(body, 12);
          origlen = u32(body, 16);
          dataStart = 20;
        } else {
          if (body.length < 20) continue;
          interfaceId = u32(body, 0);
          tsHigh = u32(body, 4);
          tsLow = u32(body, 8);
          caplen = u32(body, 12);
          origlen = u32(body, 16);
          dataStart = 20;
        }
        if (dataStart + caplen > body.length) continue;
        const tsRaw = (BigInt(tsHigh) << 32n) | BigInt(tsLow);
        const iface = this.interfaces[interfaceId];
        const ts = Number(tsRaw) * (iface?.tsResolSeconds ?? 1e-6);
        yield {
          index: index++,
          interfaceId,
          ts,
          tsRaw,
          caplen,
          origlen,
          data: Buffer.from(body.subarray(dataStart, dataStart + caplen)),
        };
        continue;
      }

      if (blockType === BLOCK_SPB) {
        if (body.length < 4) continue;
        const origlen = u32(body, 0);
        const iface0 = this.interfaces[0];
        const snaplen = iface0 && iface0.snaplen > 0 ? iface0.snaplen : 65535;
        const caplen = Math.min(origlen, snaplen, body.length - 4);
        yield {
          index: index++,
          interfaceId: 0,
          ts: 0,
          tsRaw: 0n,
          caplen,
          origlen,
          data: Buffer.from(body.subarray(4, 4 + caplen)),
        };
        continue;
      }
      // Unknown block types are skipped (forward compatibility).
    }
  }
}

/** Convenience: read an entire pcapng file into memory (use for analysis of modest captures). */
export function readPcapngFile(path: string): PcapngFile {
  const reader = new PcapngReader(path);
  try {
    const packets: PcapngPacket[] = [];
    for (const pkt of reader.packets()) packets.push(pkt);
    return { interfaces: reader.interfaces, packets, truncated: reader.truncated };
  } finally {
    reader.close();
  }
}

// ---------------------------------------------------------------------------
// .pcapng writer (minimal, little-endian; for tests and synthetic fixtures)
// ---------------------------------------------------------------------------

export interface PcapngWriteInterface {
  /** Default 1 (Ethernet). */
  linkType?: number;
  /** Default 262144. */
  snaplen?: number;
  /** Default 1e-6 (microseconds); must be a power of ten between 1 and 1e-9. */
  tsResolSeconds?: number;
  name?: string;
  description?: string;
}

export interface PcapngWritePacket {
  /** Default 0. */
  interfaceId?: number;
  /** Timestamp in seconds since epoch. */
  ts: number;
  /** Exact raw timestamp in interface ticks; overrides `ts` when present. */
  tsRaw?: bigint;
  data: Buffer;
  origlen?: number;
}

function pcapngBlock(type: number, body: Buffer): Buffer {
  const total = body.length + 12;
  if (total % 4 !== 0) throw new Error('pcapng block body must be 4-byte aligned');
  const out = Buffer.alloc(total);
  out.writeUInt32LE(type >>> 0, 0);
  out.writeUInt32LE(total, 4);
  body.copy(out, 8);
  out.writeUInt32LE(total, total - 4);
  return out;
}

function pcapngOption(code: number, value: Buffer): Buffer {
  const padded = (value.length + 3) & ~3;
  const out = Buffer.alloc(4 + padded);
  out.writeUInt16LE(code, 0);
  out.writeUInt16LE(value.length, 2);
  value.copy(out, 4);
  return out;
}

/** Writes a little-endian pcapng file. Timestamps are rounded to the interface resolution. */
export function writePcapng(
  path: string,
  spec: { interfaces: PcapngWriteInterface[]; packets: PcapngWritePacket[] },
): void {
  if (spec.interfaces.length === 0) throw new Error('pcapng needs at least one interface');
  const blocks: Buffer[] = [];

  // Section Header Block
  {
    const body = Buffer.alloc(16);
    body.writeUInt32LE(TS_BOM, 0);
    body.writeUInt16LE(1, 4); // major
    body.writeUInt16LE(0, 6); // minor
    body.writeBigInt64LE(-1n, 8); // section length unknown
    blocks.push(pcapngBlock(BLOCK_SHB, body));
  }

  const exps: number[] = [];
  for (const iface of spec.interfaces) {
    const tsResol = iface.tsResolSeconds ?? 1e-6;
    const exp = Math.round(-Math.log10(tsResol));
    if (exp < 0 || exp > 9 || Math.abs(10 ** -exp - tsResol) > tsResol * 1e-9) {
      throw new Error(`tsResolSeconds must be a power of ten between 1 and 1e-9 (got ${tsResol})`);
    }
    exps.push(exp);
    const options: Buffer[] = [];
    if (iface.tsResolSeconds !== undefined) {
      options.push(pcapngOption(9, Buffer.from([exp & 0x7f])));
    }
    if (iface.name) options.push(pcapngOption(2, Buffer.from(iface.name, 'utf8')));
    if (iface.description) options.push(pcapngOption(3, Buffer.from(iface.description, 'utf8')));
    options.push(pcapngOption(0, Buffer.alloc(0)));
    const optBuf = Buffer.concat(options);
    const body = Buffer.alloc(8 + optBuf.length);
    body.writeUInt16LE(iface.linkType ?? 1, 0);
    body.writeUInt16LE(0, 2);
    body.writeUInt32LE(iface.snaplen ?? 262144, 4);
    optBuf.copy(body, 8);
    blocks.push(pcapngBlock(BLOCK_IDB, body));
  }

  for (const pkt of spec.packets) {
    const ifaceId = pkt.interfaceId ?? 0;
    const exp = exps[ifaceId];
    if (exp === undefined) throw new Error(`packet references unknown interface ${ifaceId}`);
    const tsRaw = pkt.tsRaw ?? BigInt(Math.max(0, Math.round(pkt.ts * 10 ** exp)));
    const data = pkt.data;
    const padded = (data.length + 3) & ~3;
    const body = Buffer.alloc(20 + padded);
    body.writeUInt32LE(ifaceId, 0);
    body.writeUInt32LE(Number((tsRaw >> 32n) & 0xffffffffn), 4);
    body.writeUInt32LE(Number(tsRaw & 0xffffffffn), 8);
    body.writeUInt32LE(data.length, 12);
    body.writeUInt32LE(pkt.origlen ?? data.length, 16);
    data.copy(body, 20);
    blocks.push(pcapngBlock(BLOCK_EPB, body));
  }

  writeFileSync(path, Buffer.concat(blocks));
}

// ---------------------------------------------------------------------------
// CLI: report the wpcap version and list devices
// ---------------------------------------------------------------------------

if (import.meta.main) {
  try {
    console.log(wpcapVersion());
    console.log(`dll: ${wpcapPath()}`);
    for (const d of listDevices()) {
      const flags = [d.loopback ? 'loopback' : '', d.up ? 'up' : 'down', d.running ? 'running' : ''].filter(Boolean).join(',');
      console.log(`  ${d.name}  "${d.description}"  [${flags}]`);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

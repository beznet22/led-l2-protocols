/**
 * Ethernet II frame helpers shared by the core engine, device codec plugins and pcap tools.
 * Pure functions, no I/O.
 */

export const ETHERTYPE_NAMES: Record<number, string> = {
  0x0800: 'IPv4',
  0x0806: 'ARP',
  0x8100: '802.1Q VLAN',
  0x86dd: 'IPv6',
  0x8808: 'Ethernet flow control',
  0x8847: 'MPLS unicast',
  0x8863: 'PPPoE discovery',
  0x8864: 'PPPoE session',
  0x88a8: '802.1ad QinQ',
  0x88b5: 'IEEE 802 local experimental 1',
  0x88b6: 'IEEE 802 local experimental 2',
  0x88cc: 'LLDP',
};

/** `0x88b5 IEEE 802 local experimental 1` for known types, plain hex otherwise. */
export function describeEtherType(etherType: number): string {
  const hex = `0x${(etherType & 0xffff).toString(16).padStart(4, '0')}`;
  const name = ETHERTYPE_NAMES[etherType & 0xffff];
  return name ? `${hex} ${name}` : hex;
}

export function isVlanTpid(etherType: number): boolean {
  return etherType === 0x8100 || etherType === 0x88a8 || etherType === 0x9100;
}

export interface EthernetHeader {
  dst: string;
  src: string;
  /** EtherType of the payload (inner EtherType when VLAN tags are present). */
  etherType: number;
  /** Outermost VLAN TPID, or null when untagged. */
  vlanTpid: number | null;
  vlanIds: number[];
  /** Byte offset of the L3 / experimental payload. */
  payloadOffset: number;
}

export function formatMac(bytes: Uint8Array, offset = 0): string {
  const part = (i: number) => (bytes[offset + i] ?? 0).toString(16).padStart(2, '0');
  return `${part(0)}:${part(1)}:${part(2)}:${part(3)}:${part(4)}:${part(5)}`;
}

export function parseMac(mac: string): Buffer {
  const parts = mac.trim().split(/[:-]/);
  if (parts.length !== 6) throw new Error(`Invalid MAC address: ${mac}`);
  const out = Buffer.alloc(6);
  for (let i = 0; i < 6; i++) {
    const part = parts[i] ?? '';
    if (!/^[0-9a-fA-F]{1,2}$/.test(part)) throw new Error(`Invalid MAC address: ${mac}`);
    out[i] = parseInt(part, 16);
  }
  return out;
}

export function parseEthernetHeader(frame: Uint8Array): EthernetHeader | null {
  if (frame.length < 14) return null;
  const dst = formatMac(frame, 0);
  const src = formatMac(frame, 6);
  let offset = 12;
  let tpid = ((frame[offset] ?? 0) << 8) | (frame[offset + 1] ?? 0);
  let vlanTpid: number | null = null;
  const vlanIds: number[] = [];
  while (isVlanTpid(tpid)) {
    if (offset + 4 > frame.length) return null;
    vlanTpid ??= tpid;
    const tci = ((frame[offset + 2] ?? 0) << 8) | (frame[offset + 3] ?? 0);
    vlanIds.push(tci & 0x0fff);
    offset += 4;
    tpid = ((frame[offset] ?? 0) << 8) | (frame[offset + 1] ?? 0);
  }
  return { dst, src, etherType: tpid, vlanTpid, vlanIds, payloadOffset: offset + 2 };
}

export interface EthernetFrameSpec {
  dst: string | Uint8Array;
  src: string | Uint8Array;
  etherType: number;
  payload?: Uint8Array;
  vlanId?: number;
}

/** Builds an Ethernet II frame (optional single 802.1Q tag). FCS is never included. */
export function buildEthernetFrame(spec: EthernetFrameSpec): Buffer {
  const dst = typeof spec.dst === 'string' ? parseMac(spec.dst) : spec.dst;
  const src = typeof spec.src === 'string' ? parseMac(spec.src) : spec.src;
  if (dst.length !== 6 || src.length !== 6) throw new Error('MAC address must be 6 bytes');
  const payload = spec.payload ?? new Uint8Array(0);
  const vlan = spec.vlanId !== undefined;
  const headerLen = vlan ? 18 : 14;
  const frame = Buffer.alloc(headerLen + payload.length);
  frame.set(dst, 0);
  frame.set(src, 6);
  if (vlan) {
    frame.writeUInt16BE(0x8100, 12);
    frame.writeUInt16BE(spec.vlanId! & 0x0fff, 14);
    frame.writeUInt16BE(spec.etherType & 0xffff, 16);
  } else {
    frame.writeUInt16BE(spec.etherType & 0xffff, 12);
  }
  frame.set(payload, headerLen);
  return frame;
}

/**
 * Printable ASCII tag at the start of the payload (e.g. vendor command tags like "USBC").
 * Returns null when the first `maxLen` payload bytes are not all printable ASCII.
 */
export function payloadAsciiTag(frame: Uint8Array, header: EthernetHeader | null, maxLen = 4): string | null {
  if (!header) return null;
  const start = header.payloadOffset;
  if (frame.length < start + maxLen) return null;
  let out = '';
  for (let i = 0; i < maxLen; i++) {
    const b = frame[start + i] ?? 0;
    if (b < 0x20 || b > 0x7e) return null;
    out += String.fromCharCode(b);
  }
  return out;
}

export function etherTypeOf(frame: Uint8Array): number | null {
  return parseEthernetHeader(frame)?.etherType ?? null;
}

export function isBroadcastMac(mac: string): boolean {
  return mac.toLowerCase() === 'ff:ff:ff:ff:ff:ff';
}

export function isMulticastMac(mac: string): boolean {
  const first = parseInt(mac.slice(0, 2), 16);
  return Number.isFinite(first) && (first & 0x01) === 1;
}

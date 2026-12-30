/**
 * Compact pcapng inspection for the LED L2 catalog.
 *
 * Guardrail-friendly: parses pcapng natively (no tshark -V / -T json), prints a short
 * text summary capped at 30 lines by default, and NEVER prints raw packet hex or
 * payload bytes — only headers, lengths, counts, MACs, EtherTypes and printable tags.
 *
 * Usage:
 *   bun run core/query_pcap.ts <file.pcapng> [options]
 * Options:
 *   --packets N        list first N matching packets (compact header lines, no payload)
 *   --eth-type T       only packets with this EtherType (e.g. 0x88b5 or 34997)
 *   --mac M            only packets whose src or dst is M (aa:bb:cc:dd:ee:ff)
 *   --min-len N        only packets with original length >= N
 *   --max-len N        only packets with original length <= N
 *   --gaps             include inter-arrival time statistics (us) for matching packets
 *   --max-lines N      output line budget (default 30)
 *   --json             emit a single JSON summary object (compact, not line-limited) — for scripts
 */
import { statSync } from 'node:fs';
import { basename } from 'node:path';
import { PcapngReader, type PcapngPacket } from './wpcap_ffi.ts';
import { describeEtherType, formatMac, parseEthernetHeader, payloadAsciiTag } from './ether.ts';

export interface QueryOptions {
  ethType?: number;
  mac?: string;
  minLen?: number;
  maxLen?: number;
  /** Number of matched packets to list (0 = none). */
  packets: number;
  gaps: boolean;
  /** Output line budget (default 30). */
  maxLines: number;
}

export interface QuerySummary {
  file: string;
  sizeBytes: number;
  interfaces: Array<{ id: number; linkType: number; snaplen: number; tsResolSeconds: number; name?: string }>;
  totalPackets: number;
  matchedPackets: number;
  truncatedPackets: number;
  fileTruncated: boolean;
  firstTs: number | null;
  lastTs: number | null;
  spanSec: number;
  totalBytes: number;
  etherTypes: Array<{ etherType: number; count: number }>;
  frameLengths: Array<{ len: number; count: number }>;
  srcMacs: Array<{ mac: string; count: number }>;
  dstMacs: Array<{ mac: string; count: number }>;
  flows: Array<{ flow: string; count: number }>;
  payloadTags: Array<{ tag: string; count: number }>;
  vlanPackets: number;
  nonEthernetPackets: number;
  gapsUs?: { n: number; min: number; median: number; p95: number; max: number; top: Array<{ gapUs: number; count: number }> };
  packetLines: string[];
}

const LINKTYPE_NAMES: Record<number, string> = {
  0: 'NULL/loopback',
  1: 'Ethernet',
  9: 'PPP',
  101: 'Raw IP',
  105: 'IEEE 802.11',
  113: 'Linux SLL',
  127: 'radiotap',
  276: 'Linux SLL2',
};

function linkTypeName(linkType: number): string {
  const n = LINKTYPE_NAMES[linkType];
  return n ? `${n}(${linkType})` : `linktype ${linkType}`;
}

function topN(map: Map<string | number, number>, n: number): Array<[string | number, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);
}

function pct(count: number, total: number): string {
  return total > 0 ? `${((count / total) * 100).toFixed(0)}%` : '0%';
}

function parseMacFilter(mac: string): string {
  const raw = mac.trim().toLowerCase().replace(/-/g, ':');
  const m = /^([0-9a-f]{1,2})(?::([0-9a-f]{1,2})){5}$/.test(raw);
  if (!m) throw new Error(`Invalid MAC filter "${mac}"`);
  return raw
    .split(':')
    .map((p) => p.padStart(2, '0'))
    .join(':');
}

function matches(pkt: PcapngPacket, frame: ReturnType<typeof parseEthernetHeader>, opts: QueryOptions, mac: string | undefined): boolean {
  if (opts.ethType !== undefined) {
    if (!frame || frame.etherType !== opts.ethType) return false;
  }
  if (mac !== undefined) {
    if (!frame || (frame.src !== mac && frame.dst !== mac)) return false;
  }
  if (opts.minLen !== undefined && pkt.origlen < opts.minLen) return false;
  if (opts.maxLen !== undefined && pkt.origlen > opts.maxLen) return false;
  return true;
}

/** Scans a pcapng file and builds the compact summary (single streaming pass). */
export function queryPcap(path: string, opts: QueryOptions): QuerySummary {
  const sizeBytes = statSync(path).size;
  const macFilter = opts.mac !== undefined ? parseMacFilter(opts.mac) : undefined;
  const reader = new PcapngReader(path);

  let totalPackets = 0;
  let matchedPackets = 0;
  let truncatedPackets = 0;
  let firstTs: number | null = null;
  let lastTs: number | null = null;
  let totalBytes = 0;
  let vlanPackets = 0;
  let nonEthernetPackets = 0;

  const etherTypes = new Map<number, number>();
  const lengthCounts = new Map<number, number>();
  const srcMacs = new Map<string, number>();
  const dstMacs = new Map<string, number>();
  const flowCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const packetLines: string[] = [];

  const gapList: number[] = [];
  const gapCounts = new Map<number, number>();
  let prevTs: number | null = null;

  try {
    for (const pkt of reader.packets()) {
      totalPackets++;
      totalBytes += pkt.origlen;
      if (pkt.caplen < pkt.origlen) truncatedPackets++;
      if (pkt.origlen === 0 && pkt.ts === 0) continue;
      if (pkt.ts > 0) {
        if (firstTs === null || pkt.ts < firstTs) firstTs = pkt.ts;
        if (lastTs === null || pkt.ts > lastTs) lastTs = pkt.ts;
      }
      const frame = parseEthernetHeader(pkt.data);
      if (!matches(pkt, frame, opts, macFilter)) continue;
      matchedPackets++;
      if (!frame) {
        nonEthernetPackets++;
        etherTypes.set(-1, (etherTypes.get(-1) ?? 0) + 1);
        continue;
      }
      if (frame.vlanTpid !== null) vlanPackets++;
      etherTypes.set(frame.etherType, (etherTypes.get(frame.etherType) ?? 0) + 1);
      lengthCounts.set(pkt.origlen, (lengthCounts.get(pkt.origlen) ?? 0) + 1);
      srcMacs.set(frame.src, (srcMacs.get(frame.src) ?? 0) + 1);
      dstMacs.set(frame.dst, (dstMacs.get(frame.dst) ?? 0) + 1);
      const flow = `${frame.src}->${frame.dst}`;
      flowCounts.set(flow, (flowCounts.get(flow) ?? 0) + 1);
      const tag = payloadAsciiTag(pkt.data, frame, 4);
      if (tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);

      if (opts.gaps && pkt.ts > 0) {
        if (prevTs !== null) {
          const gapUs = Math.max(0, Math.round((pkt.ts - prevTs) * 1e6));
          gapList.push(gapUs);
          gapCounts.set(gapUs, (gapCounts.get(gapUs) ?? 0) + 1);
        }
        prevTs = pkt.ts;
      }

      if (packetLines.length < opts.packets) {
        const rel = firstTs !== null && pkt.ts > 0 ? pkt.ts - firstTs : 0;
        const vlan = frame.vlanIds.length > 0 ? ` vlan=${frame.vlanIds.join(',')}` : '';
        const tagTxt = tag ? ` tag="${tag}"` : '';
        packetLines.push(
          `  #${pkt.index + 1} +${rel.toFixed(6)}s if${pkt.interfaceId} len=${pkt.origlen} ${frame.src}->${frame.dst} type=0x${frame.etherType.toString(16).padStart(4, '0')}${vlan}${tagTxt}`,
        );
      }
    }
  } finally {
    reader.close();
  }

  const spanSec = firstTs !== null && lastTs !== null ? Math.max(0, lastTs - firstTs) : 0;
  let gapsUs: QuerySummary['gapsUs'];
  if (opts.gaps) {
    const sorted = gapList.slice().sort((a, b) => a - b);
    const at = (q: number) => (sorted.length === 0 ? 0 : (sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] ?? 0));
    gapsUs = {
      n: sorted.length,
      min: sorted[0] ?? 0,
      median: at(0.5),
      p95: at(0.95),
      max: sorted[sorted.length - 1] ?? 0,
      top: topN(gapCounts, 5).map(([gapUs, count]) => ({ gapUs: Number(gapUs), count })),
    };
  }

  return {
    file: path,
    sizeBytes,
    interfaces: reader.interfaces.map((i) => ({ id: i.id, linkType: i.linkType, snaplen: i.snaplen, tsResolSeconds: i.tsResolSeconds, name: i.name })),
    totalPackets,
    matchedPackets,
    truncatedPackets,
    fileTruncated: reader.truncated,
    firstTs,
    lastTs,
    spanSec,
    totalBytes,
    etherTypes: topN(new Map([...etherTypes.entries()].map(([k, v]) => [String(k), v])), 8).map(([k, v]) => ({ etherType: Number(k), count: v })),
    frameLengths: topN(lengthCounts, 6).map(([len, count]) => ({ len: Number(len), count })),
    srcMacs: topN(srcMacs, 5).map(([mac, count]) => ({ mac: String(mac), count })),
    dstMacs: topN(dstMacs, 5).map(([mac, count]) => ({ mac: String(mac), count })),
    flows: topN(flowCounts, 6).map(([flow, count]) => ({ flow: String(flow), count })),
    payloadTags: topN(tagCounts, 6).map(([tag, count]) => ({ tag: String(tag), count })),
    vlanPackets,
    nonEthernetPackets,
    gapsUs,
    packetLines,
  };
}

/** Formats a summary as compact text lines, capped at `maxLines` (default 30). */
export function formatSummary(s: QuerySummary, maxLines = 30): string[] {
  const lines: string[] = [];
  const m = s.matchedPackets;
  const total = s.totalPackets;

  lines.push(`file: ${basename(s.file)} (${(s.sizeBytes / 1024).toFixed(1)} KB)`);
  const ifc = s.interfaces.map((i) => `[${i.id}] ${linkTypeName(i.linkType)} snaplen=${i.snaplen} tsresol=${i.tsResolSeconds}`).join(' | ');
  lines.push(`interfaces: ${s.interfaces.length}${ifc ? ` ${ifc}` : ''}`);
  const span = s.spanSec > 0 ? `${s.spanSec.toFixed(4)} s  avg: ${(m / s.spanSec).toFixed(0)} pps` : 'n/a';
  lines.push(
    `packets: ${total}${m !== total ? ` (matched: ${m} with filters)` : ''}  span: ${span}  captured<orig: ${s.truncatedPackets}${s.fileTruncated ? '  WARNING: file truncated tail' : ''}`,
  );
  if (m === 0) {
    lines.push('(no packets matched)');
    return capLines(lines, maxLines);
  }

  lines.push(`bytes(origlen): ${s.totalBytes}  avg: ${(s.totalBytes / Math.max(1, total)).toFixed(1)} B/frame`);
  if (s.frameLengths.length > 0) {
    lines.push(`frame lengths: ${s.frameLengths.map((x) => `${x.len}:${x.count}(${pct(x.count, m)})`).join(' ')}`);
  }
  if (s.etherTypes.length > 0) {
    lines.push(`ethertypes: ${s.etherTypes.map((x) => `${x.etherType === -1 ? 'short/non-eth' : describeEtherType(x.etherType)}:${x.count}(${pct(x.count, m)})`).join('  ')}`);
  }
  if (s.srcMacs.length > 0) lines.push(`src MACs: ${s.srcMacs.map((x) => `${x.mac}:${x.count}(${pct(x.count, m)})`).join(' ')}`);
  if (s.dstMacs.length > 0) lines.push(`dst MACs: ${s.dstMacs.map((x) => `${x.mac}:${x.count}(${pct(x.count, m)})`).join(' ')}`);
  if (s.flows.length > 0) lines.push(`flows: ${s.flows.map((x) => `${x.flow}:${x.count}`).join('  ')}`);
  if (s.payloadTags.length > 0) lines.push(`payload tags: ${s.payloadTags.map((x) => `"${x.tag}":${x.count}`).join(' ')}`);
  if (s.vlanPackets > 0) lines.push(`vlan-tagged packets: ${s.vlanPackets}`);
  if (s.gapsUs) {
    const g = s.gapsUs;
    const top = g.top.map((x) => `${x.gapUs}us:${x.count}`).join(' ');
    lines.push(`inter-arrival: n=${g.n} min=${g.min}us median=${g.median}us p95=${g.p95}us max=${g.max}us  top: ${top}`);
  }
  if (s.packetLines.length > 0) {
    lines.push(`packets (first ${s.packetLines.length} of ${m} matching; headers only):`);
    lines.push(...s.packetLines);
  }
  return capLines(lines, maxLines);
}

function capLines(lines: string[], maxLines: number): string[] {
  if (lines.length <= maxLines) return lines;
  const keep = Math.max(1, maxLines - 1);
  const hidden = lines.length - keep;
  return [...lines.slice(0, keep), `... (${hidden} more line(s) suppressed; --max-lines to raise, --packets/--gaps to narrow)`];
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `Usage: bun run core/query_pcap.ts <file.pcapng> [options]
  --packets N     list first N matching packets (headers only, no payload bytes)
  --eth-type T    filter by EtherType (hex 0x88b5 or decimal)
  --mac M         filter by src or dst MAC
  --min-len N     filter: original length >= N
  --max-len N     filter: original length <= N
  --gaps          inter-arrival statistics for matching packets
  --max-lines N   output line budget (default 30)
  --json          single-line JSON summary (for scripts)
  --help          this text`;

function parseIntArg(name: string, value: string | undefined): number {
  if (value === undefined) throw new Error(`${name} needs a value`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${name}: "${value}" is not a number`);
  return n;
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    let file = '';
    let json = false;
    const opts: QueryOptions = { packets: 0, gaps: false, maxLines: 30 };
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i] ?? '';
      if (arg === '--help' || arg === '-h') {
        console.log(USAGE);
        process.exit(0);
      } else if (arg === '--json') json = true;
      else if (arg === '--gaps') opts.gaps = true;
      else if (arg === '--packets') opts.packets = Math.max(0, Math.trunc(parseIntArg(arg, argv[++i])));
      else if (arg === '--eth-type') {
        const v = parseIntArg(arg, argv[++i]);
        opts.ethType = v & 0xffff;
      } else if (arg === '--mac') opts.mac = argv[++i] ?? '';
      else if (arg === '--min-len') opts.minLen = parseIntArg(arg, argv[++i]);
      else if (arg === '--max-len') opts.maxLen = parseIntArg(arg, argv[++i]);
      else if (arg === '--max-lines') opts.maxLines = Math.max(5, Math.trunc(parseIntArg(arg, argv[++i])));
      else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg} (try --help)`);
      else if (!file) file = arg;
      else throw new Error(`Unexpected argument "${arg}"`);
    }
    if (!file) throw new Error(`No capture file given.\n${USAGE}`);
    const summary = queryPcap(file, opts);
    if (json) {
      console.log(JSON.stringify(summary));
    } else {
      for (const line of formatSummary(summary, opts.maxLines)) console.log(line);
      if (summary.fileTruncated) process.exitCode = 2;
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

/**
 * Built-in mock `L2DeviceCodec` used to exercise `core/stream_engine.ts` and the
 * wpcap transport without real LED hardware. NOT a real LED protocol.
 *
 * Frame layout (all big-endian):
 *   data frames      EtherType 0x88b5, payload = seq:u32, chunk:u16, chunks:u16, rgb data (<= 1400 B)
 *   provision frame  EtherType 0x88b6 to ff:ff:ff:ff:ff:ff, payload = "PROV", cols:u16, rows:u16, cabW:u16, cabH:u16
 *   telemetry poll   EtherType 0x88b7, payload = "POLL"
 *   telemetry reply  EtherType 0x88b8, payload = "TELM", temp:i16, volts:u16  (parsed by parseTelemetry)
 */
import { buildEthernetFrame, parseEthernetHeader } from './ether.ts';
import type { CodecContext, L2DeviceCodec, TelemetrySample } from './device_codec.ts';

export const MOCK_ETHERTYPE_DATA = 0x88b5;
export const MOCK_ETHERTYPE_PROVISION = 0x88b6;
export const MOCK_ETHERTYPE_POLL = 0x88b7;
export const MOCK_ETHERTYPE_REPLY = 0x88b8;
export const MOCK_SRC = '02:00:00:00:00:02';
/** Broadcast so the synthetic frames also loop back on `\Device\NPF_Loopback` (which rejects unicast sends). */
export const MOCK_DST = 'ff:ff:ff:ff:ff:ff';
export const MOCK_CHUNK_BYTES = 1400;
const HEADER_BYTES = 8;

let seq = 0;

export const mockCodec: L2DeviceCodec = {
  id: 'mock',
  description: 'Synthetic test codec (chunked RGB frames, EtherType 0x88b5..0x88b8) — not a real LED protocol',

  init() {
    seq = 0;
  },

  encodeFrame(rgb: Buffer, ctx: CodecContext): Buffer[] {
    const expected = ctx.width * ctx.height * 3;
    if (rgb.length !== expected) throw new Error(`mock encodeFrame: rgb length ${rgb.length} != ${expected}`);
    const chunkCount = Math.max(1, Math.ceil(rgb.length / MOCK_CHUNK_BYTES));
    const mySeq = (seq = (seq + 1) >>> 0);
    const frames: Buffer[] = [];
    for (let chunk = 0; chunk < chunkCount; chunk++) {
      const start = chunk * MOCK_CHUNK_BYTES;
      const end = Math.min(rgb.length, start + MOCK_CHUNK_BYTES);
      const payload = Buffer.allocUnsafe(HEADER_BYTES + (end - start));
      payload.writeUInt32BE(mySeq, 0);
      payload.writeUInt16BE(chunk, 4);
      payload.writeUInt16BE(chunkCount, 6);
      payload.set(rgb.subarray(start, end), HEADER_BYTES);
      frames.push(buildEthernetFrame({ dst: MOCK_DST, src: MOCK_SRC, etherType: MOCK_ETHERTYPE_DATA, payload }));
    }
    return frames;
  },

  async provision(ctx: CodecContext) {
    const payload = Buffer.alloc(12);
    payload.write('PROV', 0, 'ascii');
    payload.writeUInt16BE(ctx.cols, 4);
    payload.writeUInt16BE(ctx.rows, 6);
    payload.writeUInt16BE(ctx.cabinetWidth, 8);
    payload.writeUInt16BE(ctx.cabinetHeight, 10);
    const frame = buildEthernetFrame({ dst: 'ff:ff:ff:ff:ff:ff', src: MOCK_SRC, etherType: MOCK_ETHERTYPE_PROVISION, payload });
    if (ctx.transport) {
      await ctx.transport.send([frame]);
      console.log(`[mock] provision frame sent (${frame.length} bytes): cols=${ctx.cols} rows=${ctx.rows} cab=${ctx.cabinetWidth}x${ctx.cabinetHeight}`);
    } else {
      console.log(`[mock] provision dry-run: would send 1 frame (${frame.length} bytes): cols=${ctx.cols} rows=${ctx.rows} cab=${ctx.cabinetWidth}x${ctx.cabinetHeight}`);
    }
  },

  buildTelemetryPoll(): Buffer[] {
    return [buildEthernetFrame({ dst: MOCK_DST, src: MOCK_SRC, etherType: MOCK_ETHERTYPE_POLL, payload: Buffer.from('POLL', 'ascii') })];
  },

  parseTelemetry(frame: Buffer): TelemetrySample | null {
    const hdr = parseEthernetHeader(frame);
    if (!hdr || hdr.etherType !== MOCK_ETHERTYPE_REPLY) return null;
    const p = hdr.payloadOffset;
    if (frame.length < p + 8) return null;
    const tempC = frame.readInt16BE(p + 4) / 100;
    const volts = frame.readUInt16BE(p + 6) / 100;
    return {
      summary: `mock telemetry: temp=${tempC.toFixed(2)}C volts=${volts.toFixed(2)}V`,
      fields: { tempC, volts },
    };
  },
};

// Headless ATEM media-pool still upload + player/DSK control (no ATEM Software Control GUI).
//
// Uses the atem-connection library installed by the ATEM MCP server
// (%LOCALAPPDATA%\Programs\atem-mcp-server\node_modules). The MCP server itself
// exposes switching/transitions/DSK start-stop, but not media upload or
// media-player still selection — those go through this direct-API helper.
//
// Usage:
//   bun run obs/tools/atem_media_stills.ts upload <atemHost>   (uploads the 3 test stills)
//   bun run obs/tools/atem_media_stills.ts still <atemHost> <index>
//   bun run obs/tools/atem_media_stills.ts dsk <atemHost> on|off
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
// @ts-ignore - library types via the MCP server install
import { Atem } from "C:/Users/oguch/AppData/Local/Programs/atem-mcp-server/node_modules/atem-connection/dist/index.js";

const mediaDir = new URL("../test_media", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** Minimal PNG (non-interlaced, 8-bit) -> RGBA decoder (uploadStill wants raw RGBA). */
function decodePngToRGBA(buf: Buffer): Buffer {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let off = 8;
  let w = 0, h = 0, colorType = 6;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); colorType = data[9]!;
      if (data[12] !== 0) throw new Error("interlaced PNG unsupported");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const out = Buffer.alloc(w * h * 4);
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const un = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? un[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const v = row[i]!;
      un[i] = filter === 0 ? v : filter === 1 ? (v + a) & 255 : filter === 2 ? (v + b) & 255 : filter === 3 ? (v + ((a + b) >> 1)) & 255 : (v + pr) & 255;
    }
    un.copy(prev);
    for (let x = 0; x < w; x++) {
      const si = x * bpp, di = (y * w + x) * 4;
      if (colorType === 6) { out[di] = un[si]!; out[di + 1] = un[si + 1]!; out[di + 2] = un[si + 2]!; out[di + 3] = un[si + 3]!; }
      else if (colorType === 2) { out[di] = un[si]!; out[di + 1] = un[si + 1]!; out[di + 2] = un[si + 2]!; out[di + 3] = 255; }
      else { const g = un[si]!; out[di] = g; out[di + 1] = g; out[di + 2] = g; out[di + 3] = colorType === 4 ? un[si + 1]! : 255; }
    }
  }
  return out;
}

const [cmd, host, arg] = process.argv.slice(2);
if (!cmd || !host) {
  console.error("usage: upload <host> | still <host> <index> | dsk <host> on|off");
  process.exit(2);
}

const atem = new Atem({ address: host, port: 9910 });
atem.on("error", (e: unknown) => console.log("[atem error]", String(e).slice(0, 250)));
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("connect timeout")), 20000);
  atem.on("connected", () => { clearTimeout(t); resolve(); });
  atem.connect(host);
});
console.log("connected to", host);

if (cmd === "upload") {
  const stills: Array<[number, string, string]> = [
    [0, "atem_lower_third.png", "Lower Third Test"],
    [1, "atem_bug.png", "Logo Bug Test"],
    [2, "atem_background.png", "Background Test"],
  ];
  for (const [idx, file, name] of stills) {
    const buf = decodePngToRGBA(readFileSync(`${mediaDir}/${file}`));
    await atem.uploadStill(idx, buf, name, "");
    console.log(`still ${idx} uploaded: ${name}`);
  }
} else if (cmd === "still") {
  await atem.setMediaPlayerSource({ sourceType: 1, stillIndex: Number(arg), clipIndex: 0 }, 0);
  console.log("media player 1 still =", arg);
} else if (cmd === "dsk") {
  if (arg === "on") {
    await atem.setMediaPlayerSource({ sourceType: 1, stillIndex: 0, clipIndex: 0 }, 0);
    await atem.setDownstreamKeyFillSource(3010, 0);
    await atem.setDownstreamKeyCutSource(3011, 0);
    await atem.setDownstreamKeyGeneralProperties({ preMultiply: true }, 0);
    await atem.setDownstreamKeyOnAir(true, 0);
    console.log("DSK on (media player 1, still 0, pre-multiplied)");
  } else {
    await atem.setDownstreamKeyOnAir(false, 0);
    console.log("DSK off");
  }
} else {
  console.error("unknown command:", cmd);
  process.exit(2);
}
atem.disconnect();
process.exit(0);

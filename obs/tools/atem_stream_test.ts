// Headless ATEM streaming test helper (no ATEM Software Control GUI).
//
// The stream key is read from a local file and never printed:
//   %LOCALAPPDATA%\atem\stream_key.txt   (or $env:ATEM_STREAM_KEY_FILE)
// Commands:
//   bun run obs/tools/atem_stream_test.ts status <atemHost>
//   bun run obs/tools/atem_stream_test.ts prepare <atemHost>   (set key only; does NOT go live)
//   bun run obs/tools/atem_stream_test.ts preset <atemHost> <lowBps>:<highBps>  (e.g. 4500000:7000000 = Streaming Medium)
//   bun run obs/tools/atem_stream_test.ts go <atemHost> <seconds>  (start, poll stats, stop)
import { readFileSync, existsSync } from "node:fs";
// @ts-ignore - library types via the MCP server install
import { Atem } from "C:/Users/oguch/AppData/Local/Programs/atem-mcp-server/node_modules/atem-connection/dist/index.js";

if (process.env.NODE_ENV === "test") process.exit(0); // bun test discovery guard
const [cmd, host, arg] = process.argv.slice(2);
if (!cmd || !host) {
  console.error("usage: status <host> | prepare <host> | go <host> <seconds>");
  process.exit(2);
}

function keyFilePath(): string {
  return process.env.ATEM_STREAM_KEY_FILE ?? `${process.env.LOCALAPPDATA}\\atem\\stream_key.txt`;
}

const atem = new Atem({ address: host, port: 9910 });
atem.on("error", (e: unknown) => console.log("[atem error]", String(e).slice(0, 200)));
await new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("connect timeout")), 20000);
  atem.on("connected", () => { clearTimeout(t); resolve(); });
  atem.connect(host);
});
await new Promise((r) => setTimeout(r, 2000));

function printService(tag: string): void {
  const s: any = (atem.state as any)?.streaming ?? {};
  console.log(tag, {
    serviceName: s.service?.serviceName ?? "(none)",
    url: s.service?.url ?? "(none)",
    bitrates: s.service?.bitrates ?? "(none)",
    keyPresent: Boolean(s.service?.key),
    keyLength: s.service?.key?.length ?? 0,
    status: s.status ?? "(none)",
    stats: s.stats ?? "(none)",
  });
}

if (cmd === "status") {
  printService("streaming:");
} else if (cmd === "prepare") {
  const kf = keyFilePath();
  if (!existsSync(kf)) throw new Error(`key file not found: ${kf}`);
  const key = readFileSync(kf, "utf8").trim();
  if (!key) throw new Error(`key file empty: ${kf}`);
  await atem.setStreamingService({ key });
  await new Promise((r) => setTimeout(r, 2000));
  printService("after prepare (NOT live):");
  console.log("READY — stream key set on switcher, streaming NOT started. Awaiting operator confirmation to go live.");
} else if (cmd === "preset") {
  const [low, high] = (arg ?? "").split(":").map(Number);
  if (!low || !high) throw new Error("usage: preset <host> <lowBps>:<highBps>  e.g. 4500000:7000000");
  await atem.setStreamingService({ bitrates: [low, high] });
  await new Promise((r) => setTimeout(r, 2000));
  printService("after preset change (NOT live):");
} else if (cmd === "go") {
  const seconds = Math.max(5, Math.min(3600, Number(arg ?? 60) || 60));
  await atem.startStreaming();
  console.log(`streaming started for ${seconds}s (polling every 5s)`);
  const started = Date.now();
  let maxCache = 0;
  let bitrateSum = 0, samples = 0;
  while (Date.now() - started < seconds * 1000) {
    await new Promise((r) => setTimeout(r, 5000));
    const s: any = (atem.state as any)?.streaming ?? {};
    const cache = s.stats?.cacheUsed ?? 0;
    const br = s.stats?.encodingBitrate ?? 0;
    maxCache = Math.max(maxCache, cache);
    if (br > 0) { bitrateSum += br; samples++; }
    console.log(`t=${Math.round((Date.now() - started) / 1000)}s status=${JSON.stringify(s.status)} cacheUsed=${cache} encodingBitrate=${br}`);
    if (s.status && s.status.error !== 0) console.log("  !! stream error code:", s.status.error);
  }
  await atem.stopStreaming();
  await new Promise((r) => setTimeout(r, 1500));
  printService("after stop:");
  console.log(`summary: maxCacheUsed=${maxCache} avgEncodingBitrate=${samples ? Math.round(bitrateSum / samples) : 0} samples=${samples}`);
} else {
  console.error("unknown command:", cmd);
  process.exit(2);
}
atem.disconnect();
process.exit(0);

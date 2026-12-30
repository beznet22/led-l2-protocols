/**
 * Cold-boot capture driver (Phase 2, `10_cold_boot.pcapng`):
 * starts a bounded live tshark capture (-c + -a duration:), prompts you to power OFF
 * then power ON the sending processor so the startup handshake / LUT burst lands in
 * the file, and reports the capture size. The wall keeps running while you do this.
 *
 * Usage:
 *   bun run core/capture_cold_boot.ts --iface '\Device\NPF_{GUID}' \
 *       [--out captures/aowe/f500/10_cold_boot.pcapng] [--duration 20] [--max-packets 100000]
 */
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';
import { fileSize, findTshark, formatBytes, startTsharkCapture, type TsharkCapture } from './capture_util.ts';

const USAGE = `Usage: bun run core/capture_cold_boot.ts --iface <npcap device> [options]
  --iface <npcap device> Npcap device name of the mirrored processor link (required)
  --out <file.pcapng>    output capture (default captures/aowe/f500/10_cold_boot.pcapng)
  --duration <sec>       capture window after the power-ON (default 20)
  --max-packets <n>      -c packet limit (default 100000)
  --help                 this text`;

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}" (try --help)`);
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else out[key] = true;
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const iface = typeof args.iface === 'string' ? args.iface : '';
  if (!iface) throw new Error(`--iface is required.\n${USAGE}`);
  const out = resolve(typeof args.out === 'string' ? args.out : 'captures/aowe/f500/10_cold_boot.pcapng');
  const durationSec = args.duration !== undefined ? Number(args.duration) : 20;
  const maxPackets = args['max-packets'] !== undefined ? Math.trunc(Number(args['max-packets'])) : 100000;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('--duration must be > 0');
  if (!Number.isInteger(maxPackets) || maxPackets <= 0) throw new Error('--max-packets must be a positive integer');
  findTshark();

  console.log('Cold-boot capture (processor power OFF -> ON).');
  console.log('Have the power switch/outlet for the sending processor within reach; the wall stays controlled by it.');
  console.log(`iface: ${iface}  limits: -c ${maxPackets} -a duration:${durationSec}  out: ${out}`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let capture: TsharkCapture | undefined;
  try {
    await rl.question('1) Power OFF the processor now and wait for the wall/processor to go dark. Press Enter when it is OFF: ');

    capture = startTsharkCapture({ iface, out, maxPackets, durationSec });
    console.log(`capture running (${durationSec}s window)...`);
    const answer = rl.question('2) Power ON the processor now, then press Enter: ');
    const outcome = await Promise.race([answer.then(() => 'confirmed' as const), capture.done.then(() => 'ended' as const)]);
    if (outcome === 'ended') {
      console.log('note: capture window ended before power-ON was confirmed — use a larger --duration for a retake');
    }

    const result = await capture.done;
    if (result.exitCode !== 0 && !capture.wasKilled()) {
      throw new Error(`tshark failed (exit ${result.exitCode}): ${result.stderr.split(/\r?\n/).slice(-3).join(' | ')}`);
    }
    const bytes = fileSize(out);
    if (bytes === 0) throw new Error(`Capture produced no data: ${out}`);
    console.log(`done: ${formatBytes(bytes)} in ${(result.durationMs / 1000).toFixed(1)}s -> ${out}`);
    console.log('inspect with: bun run core/query_pcap.ts "' + out + '"');
  } finally {
    rl.close();
    capture?.kill();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}

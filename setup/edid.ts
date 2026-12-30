// EDID apply/reset inside the setup app (replaces apply_edid_timings.ps1 /
// reset_edid_override.ps1). Registry reads/driver restart go through
// PowerShell snippets; generation uses the verified generator in
// obs/tools/edid_override.ts. HKLM writes need elevation: the app
// re-launches itself (`edid-apply` / `edid-reset` subcommands) via
// Start-Process -Verb RunAs -Wait.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildOverrideBlocks } from "../obs/tools/edid_override.ts";

const MONITOR_MATCH = "NOVE45E";

function ps(script: string): { status: number; stdout: string } {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    encoding: "utf8",
  });
  return { status: r.status ?? 1, stdout: (r.stdout ?? "").trim() };
}

export function isAdmin(): boolean {
  const r = ps(
    "(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
  );
  return r.stdout === "True";
}

/** Re-launch this app elevated with the given subcommand args; wait for it. */
export function elevateSelf(scriptPath: string, args: string[]): void {
  const exe = process.execPath;
  const isBun = /(^|[\\/])bun(\.exe)?$/i.test(exe);
  const filePath = isBun ? exe : exe;
  const argList = isBun ? ["run", scriptPath, ...args] : args;
  const quoted = argList.map((a) => `'${a.replaceAll("'", "''")}'`).join(",");
  const script = `Start-Process -FilePath '${filePath.replaceAll("'", "''")}' -ArgumentList @(${quoted}) -Verb RunAs -Wait`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Error("Elevation was cancelled or failed.");
}

function restartDisplayDriver(): void {
  const r = ps(
    "$d = Get-PnpDevice -Class Display -PresentOnly -ErrorAction SilentlyContinue | Select-Object -First 1\n" +
      "if ($d) { Write-Host 'Restarting display driver via pnputil (screen will flicker)...'; & pnputil.exe /restart-device $d.InstanceId }",
  );
  if (r.status === 0) console.log("Display driver restart requested.");
  else console.log("No display adapter found to restart; reboot to activate the override.");
}

/** Find the NovaStar Enum DISPLAY instance; dump its EDID to tmpBin. Returns the registry key name. */
function readOriginalEdid(tmpBin: string): string {
  const script = [
    `$m = Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\DISPLAY' | Where-Object { $_.PSChildName -like '*${MONITOR_MATCH}*' } | Select-Object -First 1`,
    "if (-not $m) { throw 'No Enum DISPLAY key matching NOVE45E' }",
    "$i = Get-ChildItem $m.PSPath | Select-Object -First 1",
    "$p = Get-ItemProperty -Path (Join-Path $i.PSPath 'Device Parameters')",
    "if (-not $p.EDID -or $p.EDID.Length -lt 128) { throw 'Original EDID not found' }",
    `[IO.File]::WriteAllBytes('${tmpBin.replaceAll("'", "''")}', [byte[]]$p.EDID)`,
    "Write-Output $i.Name",
  ].join("\n");
  const r = ps(script);
  if (r.status !== 0 || !r.stdout) throw new Error(`Could not read monitor EDID (is the NovaStar HDMI detected?)`);
  return r.stdout.split(/\r?\n/).pop()!.trim();
}

function hklm(keyName: string): string {
  return keyName.replace(/^HKEY_LOCAL_MACHINE/, "HKLM");
}

export function parseTimings(spec: string): { width: number; height: number; refreshMilliHz: number }[] {
  return spec.split(",").map((s) => {
    const [w, h, hz] = s.split(":").map(Number);
    return { width: w!, height: h!, refreshMilliHz: Math.round(hz! * 1000) };
  });
}

/** Must run elevated for the registry write; call elevateSelf first if not admin. */
export function applyEdidElevated(timings: string): void {
  const tmpBin = join(tmpdir(), "led_edid_orig.bin");
  const tmpReg = join(tmpdir(), "led_edid_override.reg");
  const keyName = readOriginalEdid(tmpBin);
  const orig = new Uint8Array(readFileSync(tmpBin));
  const blocks = buildOverrideBlocks(orig, parseTimings(timings));
  const regPath = `${keyName}\\Device Parameters\\EDID_OVERRIDE`;
  const lines = ["Windows Registry Editor Version 5.00", "", `[${regPath}]`];
  blocks.forEach((b, i) => lines.push(`"${i}"=hex:${[...b].map((x) => x.toString(16).padStart(2, "0")).join(",")}`));
  writeFileSync(tmpReg, lines.join("\r\n") + "\r\n", "ascii");
  const target = hklm(regPath);
  spawnSync("reg.exe", ["delete", target, "/f"], { stdio: "ignore" });
  const r = spawnSync("reg.exe", ["import", tmpReg], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`reg import failed: ${r.stderr ?? ""}`);
  console.log("EDID_OVERRIDE written.");
  restartDisplayDriver();
  console.log(`Done. HDMI display should now offer: ${timings}`);
}

export function resetEdidElevated(): void {
  const tmpBin = join(tmpdir(), "led_edid_orig.bin");
  const keyName = readOriginalEdid(tmpBin);
  const target = hklm(`${keyName}\\Device Parameters\\EDID_OVERRIDE`);
  const r = spawnSync("reg.exe", ["delete", target, "/f"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("reg delete failed (override may not exist).");
  console.log("EDID_OVERRIDE removed.");
  restartDisplayDriver();
}

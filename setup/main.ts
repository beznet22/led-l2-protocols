// LED Wall setup app — compiled replacement for the bash `led-wall-setup`.
// Double-click launch (console opens itself via install.cmd / shortcuts).
//
//   (no args)     menu — Install or Update/Reset/Uninstall, depending on state
//   --update      download latest GitHub release, back up, fresh-install it
//   --fresh       reset to scratch (backup first), then install templates
//   --uninstall   remove LED profile + collection (+ optional EDID), reset defaults
//   --dry-run     print every action, change nothing (combine with env below)
//
// Test overrides: LED_OBS_APPDATA, LED_USERPROFILE, LED_DESKTOP, LED_REPO,
// LED_SKIP_SHORTCUTS=1, LED_ASSUME_OBS_CLOSED=1, LED_SKIP_NOVA_CHECK=1, LED_OBS_EXE
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prompter } from "./prompts.ts";
import { COLL_NAME, PROFILE_NAME, resolvePaths, type SetupPaths } from "./paths.ts";
import { applyEdidElevated, elevateSelf, isAdmin, resetEdidElevated } from "./edid.ts";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const IS_BUN = /(^|[\\/])bun(\.exe)?$/i.test(process.execPath);
const IS_COMPILED = !IS_BUN;

const prompt = new Prompter();
let DRY = false;
let P: SetupPaths;

function say(s = ""): void {
  console.log(s);
}
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function linger(sec: number): void {
  if (prompt.isTTY) sleep(sec * 1000);
}
function die(msg: string): never {
  say();
  say(`ERROR: ${msg}`);
  linger(30);
  process.exit(1);
}

// ---------- filesystem helpers honoring --dry-run ----------
function act(label: string, fn: () => void): void {
  if (DRY) say(`DRY-RUN: ${label}`);
  else fn();
}
const mkdirp = (p: string) => act(`mkdir -p ${p}`, () => mkdirSync(p, { recursive: true }));
const cp = (src: string, dest: string, recursive = false) =>
  act(`cp ${recursive ? "-r " : ""}${src} -> ${dest}`, () => {
    const target =
      !recursive && existsSync(dest) && statSync(dest).isDirectory() ? join(dest, src.split(/[\\/]/).pop()!) : dest;
    cpSync(src, target, { recursive });
  });
const rmrf = (p: string) => act(`rm -rf ${p}`, () => rmSync(p, { recursive: true, force: true }));
const rmfile = (p: string) => act(`rm -f ${p}`, () => rmSync(p, { force: true }));

// ---------- root / version resolution ----------
function hasTemplates(dir: string): boolean {
  return existsSync(join(dir, "obs", "profile_LED_Wall_2304x512_basic.ini"));
}
function resolveRoot(): string {
  const scriptRoot = resolve(dirname(SCRIPT_PATH), "..");
  const exeDir = dirname(process.execPath);
  const payloadDir = join(process.env.LOCALAPPDATA ?? "", "LEDWall");
  // Compiled: script path is the virtual B:\~BUN bundle — exe dir (payload
  // layout: exe + obs/ + VERSION side by side) must win.
  const candidates = IS_COMPILED ? [exeDir, payloadDir, scriptRoot] : [scriptRoot, exeDir, payloadDir];
  for (const c of candidates) if (c && hasTemplates(c)) return c;
  return IS_COMPILED ? exeDir : scriptRoot;
}
function readVersion(root: string): string {
  for (const dir of [root, dirname(process.execPath), dirname(SCRIPT_PATH)]) {
    const f = join(dir, "VERSION");
    if (existsSync(f)) return readFileSync(f, "utf8").trim().replace(/\r/g, "") || "unknown";
  }
  return "unknown";
}

// ---------- state ----------
const installed = () => existsSync(P.profileDir) || existsSync(P.collFile);

function obsRunning(): boolean {
  if (process.env.LED_ASSUME_OBS_CLOSED === "1") return false;
  const r = spawnSync("tasklist.exe", [], { encoding: "utf8" });
  return /obs64\.exe/i.test(r.stdout ?? "");
}

async function checkObsClosed(): Promise<void> {
  while (obsRunning()) {
    say("OBS Studio is running. Close OBS (File > Exit), then press Enter to continue (type exit to cancel).");
    const ans = await prompt.ask("");
    if (ans.trim() === "exit") die("Cancelled: OBS still running.");
  }
}

// ---------- manifest path rewrite (parity with bash perl/sed version) ----------
export function rewriteManifestPaths(text: string, winRoot: string): string {
  const fwd = winRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  const bk = fwd.replaceAll("/", "\\\\");
  return text
    .replaceAll("C:/Users/Public/led-l2-protocols/obs/test_media/", `${fwd}/obs/test_media/`)
    .replaceAll("C:\\\\Users\\\\Public\\\\led-l2-protocols\\\\obs\\\\test_media\\\\", `${bk}\\\\obs\\\\test_media\\\\`);
}

// ---------- user.ini reset (pure core exported for tests) ----------
export function applyUserIniReset(text: string, fbProfile: string, fbColl: string): string {
  if (!new RegExp(`^(Profile|SceneCollection)=(${PROFILE_NAME}|${COLL_NAME})`, "m").test(text)) return text;
  return text
    .replace(new RegExp(`^Profile=${PROFILE_NAME}$`, "m"), `Profile=${fbProfile}`)
    .replace(new RegExp(`^ProfileDir=${PROFILE_NAME}$`, "m"), `ProfileDir=${fbProfile}`)
    .replace(new RegExp(`^SceneCollection=${COLL_NAME}$`, "m"), `SceneCollection=${fbColl}`)
    .replace(new RegExp(`^SceneCollectionFile=${COLL_NAME}\\.json$`, "m"), `SceneCollectionFile=${fbColl}.json`);
}

function resetUserIni(): void {
  const userIni = join(P.obsAppdata, "user.ini");
  if (!existsSync(userIni)) return;
  let fbProfile = "Untitled";
  let fbColl = "Untitled";
  const profilesDir = join(P.obsBasic, "profiles");
  if (existsSync(profilesDir)) {
    for (const n of readdirSync(profilesDir).sort()) {
      if (n !== PROFILE_NAME && statSync(join(profilesDir, n)).isDirectory()) {
        fbProfile = n;
        break;
      }
    }
  }
  const scenesDir = join(P.obsBasic, "scenes");
  if (existsSync(scenesDir)) {
    for (const f of readdirSync(scenesDir).sort()) {
      if (f.endsWith(".json") && f.slice(0, -5) !== COLL_NAME) {
        fbColl = f.slice(0, -5);
        break;
      }
    }
  }
  const orig = readFileSync(userIni, "utf8");
  const next = applyUserIniReset(orig, fbProfile, fbColl);
  if (next !== orig) {
    say(`Resetting OBS defaults in user.ini -> Profile=${fbProfile} SceneCollection=${fbColl}`);
    act("sed user.ini defaults", () => writeFileSync(userIni, next));
  }
}

// ---------- compat / grid ----------
async function compatCheck(): Promise<void> {
  say("== Compatibility check ==");
  const obsExe = process.env.LED_OBS_EXE ?? "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe";
  if (existsSync(obsExe)) {
    say("OBS Studio: found.");
  } else {
    say("OBS Studio: NOT found in C:\\Program Files\\obs-studio.");
    if (await prompt.askYn("Install OBS Studio now via winget (free, official)?", "y")) {
      if (DRY) say("DRY-RUN: winget install OBSProject.OBSStudio");
      else {
        const r = spawnSync("winget.exe", ["install", "--id", "OBSProject.OBSStudio", "-e", "--accept-package-agreements", "--accept-source-agreements"], { stdio: "inherit" });
        if (r.status !== 0) say("winget failed — install OBS from https://obsproject.com, then re-run setup.");
      }
    } else {
      say("Continuing without OBS; install it before first use.");
    }
  }
  if (process.env.LED_SKIP_NOVA_CHECK !== "1") {
    const r = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "(Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\DISPLAY' -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -like '*NOVE45E*' }).Count"],
      { encoding: "utf8" },
    );
    const n = (r.stdout ?? "").trim().replace(/\r/g, "");
    if (n === "0" || n === "") {
      say("NovaStar HDMI display: not detected yet. Check the HDMI cable into the");
      say("NovaStar input and that it is powered on. (EDID step will be skipped if still missing.)");
    } else {
      say("NovaStar HDMI display: detected.");
    }
  }
  await checkObsClosed();
}

interface Grid {
  label: string;
  timing: string;
  scaleNote: string;
  timingPair: string;
}

async function gridPrompt(): Promise<Grid> {
  say();
  say("Wall layout? (The script cannot read the physical cabinets over HDMI,");
  say("so tell it what NovaLCT is configured with.)");
  say("  1  18x2 full wall   -> HDMI 2304x512@60, NovaStar SCALE OFF   [default]");
  say("  2  9x1 test wall    -> HDMI 2304x512@60 input, NovaStar SCALE ON");
  say("  3  Custom          -> cabinets wide x tall (EDID timing generated)");
  const ans = (await prompt.ask("Choose [1] ")).trim() || "1";
  let g: Grid = { label: "18x2", timing: "2304x512@60", scaleNote: "SCALE OFF", timingPair: "1152:256:60,2304:512:60" };
  if (ans === "2") {
    g = { ...g, label: "9x1", scaleNote: "SCALE ON" };
  } else if (ans === "3") {
    const w = Number((await prompt.ask("Cabinets wide: ")).trim()) || 18;
    const h = Number((await prompt.ask("Cabinets tall: ")).trim()) || 2;
    const tw = w * 128;
    const th = h * 256;
    g = { label: `${w}x${h}`, timing: `${tw}x${th}@60`, scaleNote: "SCALE OFF", timingPair: `${tw}:${th}:60,2304:512:60` };
    say(`Note: shipped scene collection is built for 2304x512; a custom grid`);
    say(`gets the correct HDMI timing but zone geometry may need adjustment.`);
  }
  if (!(await prompt.askYn(`In NovaLCT, is the stored layout ${g.label}? (Required for a correct picture)`, "y"))) {
    die(`Layout mismatch. Fix the stored layout in NovaLCT (Devices > Configure...), then re-run setup.`);
  }
  return g;
}

// ---------- backup / remove / install ----------
function backupCurrent(): void {
  if (!installed()) return;
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const dest = join(P.backups, ts);
  say(`Backup -> ${dest}`);
  mkdirp(dest);
  if (existsSync(P.profileDir)) cp(P.profileDir, join(dest, `profile_${PROFILE_NAME}`), true);
  if (existsSync(P.collFile)) cp(P.collFile, dest);
  if (existsSync(`${P.collFile}.bak`)) cp(`${P.collFile}.bak`, dest);
}

function removeInstall(): void {
  say("Removing profile, collection and desktop buttons...");
  if (existsSync(P.profileDir)) rmrf(P.profileDir);
  rmfile(P.collFile);
  rmfile(`${P.collFile}.bak`);
  resetUserIni();
  for (const l of ["LED Wall Update", "LED Wall Reset - Install", "LED Wall Uninstall"]) {
    rmfile(join(P.desktop, `${l}.lnk`));
  }
}

function installProfileCollection(): void {
  say("Installing profile + scene collection...");
  mkdirp(P.profileDir);
  mkdirp(join(P.obsBasic, "scenes"));
  const profilesDir = join(P.obsBasic, "profiles");
  if (existsSync(profilesDir)) {
    for (const n of readdirSync(profilesDir).sort()) {
      const dir = join(profilesDir, n);
      if (n === PROFILE_NAME || !statSync(dir).isDirectory()) continue;
      say(`Seeding profile files from ${n}`);
      for (const f of readdirSync(dir).sort()) {
        if (f.endsWith(".bak")) continue;
        const src = join(dir, f);
        if (statSync(src).isFile()) cp(src, P.profileDir);
      }
      break;
    }
  }
  const tmpl = join(P.root, "obs", "profile_LED_Wall_2304x512_basic.ini");
  if (!existsSync(tmpl)) die(`Profile template missing: ${tmpl}`);
  cp(tmpl, join(P.profileDir, "basic.ini"));

  const src = join(P.root, "obs", "LED_18x2_2304x512_RGB_v3_fixed.json");
  if (!existsSync(src)) die(`Scene collection template missing: ${src}`);
  const rewritten = rewriteManifestPaths(readFileSync(src, "utf8"), P.root);
  if (DRY) {
    say(`DRY-RUN: install rewritten manifest -> ${P.collFile} (${rewritten.length} bytes)`);
  } else {
    try {
      writeFileSync(P.collFile, rewritten);
    } catch {
      die(`Could not write ${P.collFile}`);
    }
  }
  say(`Installed: ${P.profileDir}`);
  say(`Installed: ${P.collFile}`);
}

// ---------- EDID ----------
async function edidStep(pair: string, chosenTiming: string): Promise<void> {
  say();
  say(`EDID timings: NovaStar HDMI will additionally offer ${pair}.`);
  say("Approving the admin prompt restarts the display driver (screen flickers).");
  if (DRY) {
    say(`DRY-RUN: elevated led-wall-setup edid-apply ${pair}`);
    return;
  }
  try {
    if (isAdmin()) applyEdidElevated(pair);
    else elevateSelf(SCRIPT_PATH, ["edid-apply", pair]);
  } catch (e) {
    say(`EDID step failed (${e instanceof Error ? e.message : e}) — continuing without it.`);
    return;
  }
  sleep(2000);
  if (await prompt.askYn(`Is ${chosenTiming} now offered in Windows Display Settings?`, "y")) {
    say("EDID timing verified by operator.");
  } else {
    say("Timing not offered yet: check HDMI cable/NovaStar input, or reboot once and check again.");
    say("Setup continues; the timing can be selected after a reboot.");
  }
}

// ---------- shortcuts ----------
function shortcutTarget(): { file: string; argsPrefix: string } {
  return IS_COMPILED
    ? { file: process.execPath, argsPrefix: "" }
    : { file: process.execPath, argsPrefix: `run "${SCRIPT_PATH}" ` };
}

function createShortcuts(): void {
  if (process.env.LED_SKIP_SHORTCUTS === "1") {
    say("Shortcuts skipped (LED_SKIP_SHORTCUTS=1).");
    return;
  }
  say("Creating desktop buttons (Update / Reset-Install / Uninstall)...");
  mkdirp(P.payload);
  const target = shortcutTarget();
  const shim = join(P.payload, "led-wall.cmd");
  const shimText = [
    "@echo off",
    "rem LED Wall launcher - created by led-wall-setup. Safe to delete with Uninstall.",
    `"${target.file}" ${target.argsPrefix}%*`,
    "if errorlevel 1 pause",
    "",
  ].join("\r\n");
  if (DRY) {
    say(`DRY-RUN: write shim ${shim} and 3 Desktop shortcuts`);
    return;
  }
  writeFileSync(shim, shimText);
  const psScript = [
    "param([string]$Target, [string]$ArgsPrefix, [string]$Desktop)",
    "$ws = New-Object -ComObject WScript.Shell",
    "$items = @(",
    '  @{ Name = "LED Wall Update"; Args = "--update" },',
    '  @{ Name = "LED Wall Reset - Install"; Args = "--fresh" },',
    '  @{ Name = "LED Wall Uninstall"; Args = "--uninstall" }',
    ")",
    "foreach ($i in $items) {",
    "  $lnk = $ws.CreateShortcut((Join-Path $Desktop ($i.Name + '.lnk')))",
    "  $lnk.TargetPath = $Target",
    "  $lnk.Arguments = $ArgsPrefix + $i.Args",
    "  $lnk.WorkingDirectory = Split-Path $Target -Parent",
    "  $lnk.Description = 'LED Wall setup'",
    "  $lnk.Save()",
    "}",
  ].join("\n");
  const psPath = join(P.payload, "make_shortcuts.ps1");
  writeFileSync(psPath, psScript);
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath, "-Target", target.file, "-ArgsPrefix", target.argsPrefix, "-Desktop", P.desktop],
    { encoding: "utf8" },
  );
  if (r.status !== 0) say("Warning: could not create desktop shortcuts (non-fatal).");
}

// ---------- flows ----------
async function freshInstall(withEdid: boolean): Promise<void> {
  say("== LED Wall fresh install (reset to scratch) ==");
  say("This erases custom scenes/sources in the LED collection (a backup is saved first).");
  if (!DRY) {
    const confirm = await prompt.ask("Type RESET to continue: ");
    if (confirm.trim() !== "RESET") die("Cancelled.");
  }
  await compatCheck();
  const g = await gridPrompt();
  if (withEdid || (await prompt.askYn("Also install HDMI EDID timings (recommended for the NovaStar)?", "n"))) {
    await edidStep(g.timingPair, g.timing);
  }
  backupCurrent();
  removeInstall();
  installProfileCollection();
  createShortcuts();
  say();
  say(`Setup complete (wall: ${g.label}, timing ${g.timing}, NovaStar ${g.scaleNote}).`);
  say("Now in OBS:");
  say(`  1. Profile -> ${PROFILE_NAME}`);
  say(`  2. Scene Collection -> ${COLL_NAME}`);
  say("  3. Camera source -> Properties -> pick your capture device");
  say("  4. Scripture source -> Properties -> paste your FreeShow web output URL");
  say(`  5. Small Wall Test scene -> Fullscreen Projector -> HDMI screen at ${g.timing}`);
  say(`  6. In NovaLCT confirm stored layout = ${g.label} and ${g.scaleNote}.`);
  linger(5);
}

async function uninstallFlow(): Promise<void> {
  say("== LED Wall uninstall ==");
  if (!installed()) say("No LED profile/collection found — checking shortcuts/EDID only.");
  if (!(await prompt.askYn("Remove the LED profile, scene collection and desktop buttons?", "y"))) die("Cancelled.");
  backupCurrent();
  if (await prompt.askYn("Also remove the HDMI EDID timings (recommended if retiring this wall)?", "n")) {
    if (DRY) {
      say("DRY-RUN/skip: elevated led-wall-setup edid-reset");
    } else {
      try {
        if (isAdmin()) resetEdidElevated();
        else elevateSelf(SCRIPT_PATH, ["edid-reset"]);
      } catch (e) {
        say(`EDID removal failed (${e instanceof Error ? e.message : e}) — continuing.`);
      }
    }
  }
  removeInstall();
  say("Uninstall done. OBS defaults were reset if they pointed at the LED setup.");
  say(`Repo/payload files were NOT deleted (remove ${P.payload} manually if desired).`);
  linger(5);
}

async function updateFlow(currentVersion: string): Promise<void> {
  say(`== LED Wall update (current version: ${currentVersion}) ==`);
  if (DRY) {
    say(`DRY-RUN: would check ${P.repo} latest release, download + extract payload, back up OBS config, exec --fresh`);
    return;
  }
  let tag = "";
  try {
    const res = await fetch(`https://api.github.com/repos/${P.repo}/releases/latest`, {
      headers: { "User-Agent": "led-wall-setup" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { tag_name?: string };
    tag = json.tag_name ?? "";
  } catch {
    die(`Could not reach GitHub releases for ${P.repo} (internet required for update).`);
  }
  const latest = tag.replace(/^v/, "");
  if (latest === currentVersion) {
    say(`Already up to date (${currentVersion}).`);
    linger(5);
    return;
  }
  say(`Latest release: ${tag} (you have ${currentVersion}). Downloading...`);
  mkdirp(P.payload);
  const zip = join(P.payload, `update-${tag}.zip`);
  const stage = mkdtempSync(join(tmpdir(), "ledwall-update-"));
  try {
    const res = await fetch(`https://github.com/${P.repo}/releases/download/${tag}/led-wall-release.zip`);
    if (!res.ok || !res.body) die("Release zip download failed.");
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    if (e instanceof Error && e.message === "Release zip download failed.") throw e;
    die("Release zip download failed.");
  }
  const tarExe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const ex = spawnSync(tarExe, ["-xf", zip, "-C", stage], { encoding: "utf8" });
  if (ex.status !== 0) die("Release zip extraction failed.");

  // Copy everything except the running exe first, then rename-swap the exe.
  const stageExe = join(stage, "led-wall-setup.exe");
  for (const entry of readdirSync(stage)) {
    if (entry === "led-wall-setup.exe" || entry === "led-wall-setup") continue;
    cpSync(join(stage, entry), join(P.payload, entry), { recursive: true });
  }
  writeFileSync(join(P.payload, ".ledwall-payload"), "");
  say(`Updated payload to ${tag}. Backing up and reinstalling...`);

  if (IS_COMPILED && existsSync(stageExe) && resolve(stageExe) !== resolve(process.execPath)) {
    const dest = process.execPath;
    const old = `${dest}.old`;
    rmSync(old, { force: true });
    renameSync(dest, old); // a running exe can be renamed, not overwritten
    cpSync(stageExe, dest);
    say(`Replaced ${dest} (previous kept as ${old}). Relaunching...`);
    const r = spawnSync(dest, ["--fresh"], { stdio: "inherit" });
    process.exit(r.status ?? 1);
  }
  // Dev / no-exe payload: templates were copied into PAYLOAD — install from there.
  if (hasTemplates(P.payload)) P = { ...P, root: P.payload };
  await freshInstall(false);
}

async function mainMenu(currentVersion: string): Promise<void> {
  say(`LED WALL SETUP  (version ${currentVersion})`);
  await checkObsClosed();
  const choice = ((await prompt.ask(installed() ? "  1 Update  2 Reset/Install  3 Uninstall  4 Exit\nChoose [1] " : "  1 Install  2 Install + HDMI timings (EDID)  3 Exit\nChoose [1] ")).trim()) || "1";
  if (installed()) {
    if (choice === "1") await updateFlow(currentVersion);
    else if (choice === "2") await freshInstall(false);
    else if (choice === "3") await uninstallFlow();
    else say("Bye.");
  } else {
    if (choice === "1") await freshInstall(false);
    else if (choice === "2") await freshInstall(true);
    else say("Bye.");
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let action = "";
  for (const a of args) {
    if (a === "--dry-run") DRY = true;
    else if (a === "--update" || a === "--fresh" || a === "--uninstall") action = a;
    else if (a === "edid-apply" || a === "edid-reset") action = a;
    else if (/^\d+:\d+:\d+(,\d+:\d+:\d+)*$/.test(a)) action = `timings:${a}`;
    else {
      console.error(`Unknown option: ${a}`);
      process.exit(2);
    }
  }

  if (action === "edid-apply" || action.startsWith("timings:")) {
    const timings = action === "edid-apply" ? args[args.indexOf("edid-apply") + 1]! : action.slice(8);
    applyEdidElevated(timings);
    return;
  }
  if (action === "edid-reset") {
    resetEdidElevated();
    return;
  }

  P = resolvePaths(resolveRoot());
  const currentVersion = readVersion(P.root);
  if (action === "--fresh") await freshInstall(false);
  else if (action === "--uninstall") await uninstallFlow();
  else if (action === "--update") await updateFlow(currentVersion);
  else await mainMenu(currentVersion);
}

if (import.meta.main) {
  main()
    .catch((e) => {
      console.error(`ERROR: ${e instanceof Error ? e.message : e}`);
      linger(30);
      process.exit(1);
    })
    .finally(() => prompt.close());
}

// Parity tests for the TS setup app vs the old bash installer flows:
// install -> custom inject -> fresh (backs up + wipes) -> uninstall (user.ini reset).
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rewriteManifestPaths, applyUserIniReset } from "./main.ts";
import { COLL_NAME, PROFILE_NAME } from "./paths.ts";

const MAIN = join(import.meta.dir, "main.ts");

function fakeTree() {
  const base = mkdtempSync(join(tmpdir(), "ledsetup-test-"));
  const user = join(base, "user");
  const obsAppdata = join(user, "AppData", "Roaming", "obs-studio");
  const basic = join(obsAppdata, "basic");
  mkdirSync(join(basic, "profiles", "Untitled"), { recursive: true });
  mkdirSync(join(basic, "scenes"), { recursive: true });
  mkdirSync(join(user, "Desktop"), { recursive: true });
  writeFileSync(join(basic, "profiles", "Untitled", "basic.ini"), "untitled-profile\n");
  writeFileSync(join(basic, "profiles", "Untitled", "hotkeys.ini"), "seed-me\n");
  writeFileSync(join(basic, "scenes", "Untitled.json"), "{}\n");
  writeFileSync(
    join(obsAppdata, "user.ini"),
    [`Profile=${PROFILE_NAME}`, `ProfileDir=${PROFILE_NAME}`, `SceneCollection=${COLL_NAME}`, `SceneCollectionFile=${COLL_NAME}.json`, ""].join("\n"),
  );
  const env = {
    ...process.env,
    LED_OBS_APPDATA: obsAppdata,
    LED_USERPROFILE: user,
    LED_DESKTOP: join(user, "Desktop"),
    LED_SKIP_SHORTCUTS: "1",
    LED_ASSUME_OBS_CLOSED: "1",
    LED_SKIP_NOVA_CHECK: "1",
    LED_OBS_EXE: "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe",
  };
  const run = (args: string[], input: string) =>
    spawnSync(process.execPath, ["run", MAIN, ...args], { input, encoding: "utf8", env });
  return { base, user, obsAppdata, basic, run };
}

describe("manifest path rewrite (both slash forms)", () => {
  test("rewrites forward-slash and backslash-escaped baked-in paths", () => {
    const input =
      '"C:/Users/Public/led-l2-protocols/obs/test_media/a.mp4" ' +
      '"C:\\\\Users\\\\Public\\\\led-l2-protocols\\\\obs\\\\test_media\\\\b.mp4"';
    const out = rewriteManifestPaths(input, "D:\\Wall");
    expect(out).toContain("D:/Wall/obs/test_media/a.mp4");
    expect(out).toContain("D:\\\\Wall\\\\obs\\\\test_media\\\\b.mp4");
    expect(out).not.toContain("C:/Users/Public");
    expect(out).not.toContain("C:\\\\Users");
  });
});

describe("user.ini reset", () => {
  test("falls back to first other profile/collection", () => {
    const text = `Profile=${PROFILE_NAME}\nProfileDir=${PROFILE_NAME}\nSceneCollection=${COLL_NAME}\nSceneCollectionFile=${COLL_NAME}.json\n`;
    const out = applyUserIniReset(text, "Untitled", "Untitled");
    expect(out).toContain("Profile=Untitled\n");
    expect(out).toContain("SceneCollectionFile=Untitled.json\n");
    expect(applyUserIniReset("Profile=Untitled\n", "Untitled", "Untitled")).toBe("Profile=Untitled\n");
  });
});

test(
  "install -> inject custom -> fresh backs up and wipes -> uninstall resets user.ini",
  () => {
    const t = fakeTree();
    const collFile = join(t.basic, "scenes", `${COLL_NAME}.json`);
    const profileDir = join(t.basic, "profiles", PROFILE_NAME);

    // 1) fresh install: RESET, grid 1, NovaLCT y (default), EDID n
    let r = t.run(["--fresh"], "RESET\n1\n\nn\n");
    expect(r.status).toBe(0);
    expect(existsSync(profileDir)).toBe(true);
    expect(readFileSync(join(profileDir, "basic.ini"), "utf8")).toContain("Name=LED_Wall_2304x512");
    expect(readFileSync(join(profileDir, "hotkeys.ini"), "utf8")).toBe("seed-me\n");
    expect(JSON.parse(readFileSync(collFile, "utf8"))).toBeTruthy();

    // 2) operator customizes the installed copy
    writeFileSync(collFile, '{"custom":true}\n');
    writeFileSync(join(profileDir, "custom.txt"), "keep-me-in-backup\n");

    // 3) fresh again: backup must contain the custom files, install must wipe them
    r = t.run(["--fresh"], "RESET\n1\n\nn\n");
    expect(r.status).toBe(0);
    const backupsRoot = join(t.user, "led-obs-backups");
    const stamps = readdirSync(backupsRoot);
    expect(stamps.length).toBeGreaterThan(0);
    const latest = join(backupsRoot, stamps.sort().pop()!);
    expect(readFileSync(join(latest, `${COLL_NAME}.json`), "utf8")).toContain('"custom":true');
    expect(readFileSync(join(latest, `profile_${PROFILE_NAME}`, "custom.txt"), "utf8")).toContain("keep-me-in-backup");
    expect(existsSync(join(profileDir, "custom.txt"))).toBe(false);
    expect(readFileSync(collFile, "utf8")).not.toContain('"custom":true');

    // 4) uninstall: remove y, EDID n -> files gone, user.ini back to Untitled
    r = t.run(["--uninstall"], "y\nn\n");
    expect(r.status).toBe(0);
    expect(existsSync(profileDir)).toBe(false);
    expect(existsSync(collFile)).toBe(false);
    const ini = readFileSync(join(t.obsAppdata, "user.ini"), "utf8");
    expect(ini).toContain("Profile=Untitled\n");
    expect(ini).toContain("SceneCollection=Untitled\n");
  },
  180_000,
);

test(
  "--dry-run changes nothing",
  () => {
    const t = fakeTree();
    const r = t.run(["--fresh", "--dry-run"], "1\n\nn\n");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("DRY-RUN");
    expect(existsSync(join(t.basic, "profiles", PROFILE_NAME))).toBe(false);
  },
  120_000,
);

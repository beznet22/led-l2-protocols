// Stage-2 fixer: patch hotkey bindings into the OBS-saved (v2 format)
// scene collection created from the stage-1 manifest.
//
// OBS stores bindings per scene source in its `hotkeys` dict:
//   "OBSBasic.SelectScene"            -> switch to that scene  (F10/F11/F12)
//   "libobs.show_scene_item.<id>"     -> show item <id> in that scene
//   "libobs.hide_scene_item.<id>"     -> hide item <id> in that scene
// A physical key fires EVERY binding attached to it (across dicts), which is
// how one keypress shows one source and hides the others (blueprint recipes).
//
// Usage: bun run obs/apply_hotkeys.ts <collection.json> [collection.json]
import { readFileSync, writeFileSync } from "node:fs";

type Binding = { key: string; shift?: boolean; control?: boolean; alt?: boolean; command?: boolean };
const key = (k: string): Binding[] => [{ key: k }];
const ctrl = (k: string): Binding[] => [{ key: k, control: true }];

// Zone visibility recipes (blueprint section 5):
//   Sub_Left_Zone:   F1 = ATEM only, F2 = EasyWorship only, F3 = backdrop only
//   Sub_Center_Zone: F4 = ATEM only, F5 = EasyWorship only, F6 = branding only
//   Sub_Right_Zone:  F7 = ATEM only, F8 = EasyWorship only, F9 = backdrop only
const ZONE_RECIPES = ["Sub_Left_Zone", "Sub_Center_Zone", "Sub_Right_Zone"] as const;
const ZONE_KEYS: Record<string, [string, string, string]> = {
  Sub_Left_Zone: ["OBS_KEY_F1", "OBS_KEY_F2", "OBS_KEY_F3"],
  Sub_Center_Zone: ["OBS_KEY_F4", "OBS_KEY_F5", "OBS_KEY_F6"],
  Sub_Right_Zone: ["OBS_KEY_F7", "OBS_KEY_F8", "OBS_KEY_F9"],
};
// Role of each source inside a zone scene -> recipe index (0 ATEM, 1 scripture, 2 backdrop/branding)
function role(srcName: string): number {
  if (srcName.includes("ATEM")) return 0;
  if (srcName.includes("EasyWorship")) return 1;
  return 2; // Zone_Motion_Backdrop / Center_Branding_Loop
}
// Border styles: Ctrl+1..5 show that style; Ctrl+6 hides all (Off).
const BORDER_ORDER = [
  "RGB_Style_1_Walk_Slow",
  "RGB_Style_2_Worship_Chase",
  "RGB_Style_3_Breath_Glow",
  "RGB_Style_4_Royal_Gold",
  "RGB_Style_5_Static_Or_Off",
];
const SCENE_SWITCH: Record<string, string> = {
  MAIN_3_Zone_Mix: "OBS_KEY_F10",
  ALT_Wide_16x9_Focus: "OBS_KEY_F11",
  ALT_Full_UltraWide: "OBS_KEY_F12",
};

function patch(path: string) {
  const doc = JSON.parse(readFileSync(path, "utf8"));
  const scenes = new Map<string, any>();
  for (const s of doc.sources ?? []) if (s.id === "scene") scenes.set(s.name, s);

  // Zone recipes.
  for (const zone of ZONE_RECIPES) {
    const sc = scenes.get(zone);
    if (!sc) throw new Error(`missing scene ${zone}`);
    sc.hotkeys ??= {};
    const keys = ZONE_KEYS[zone];
    if (!keys) throw new Error(`no recipe keys for ${zone}`);
    for (const item of sc.settings.items) {
      const id = item.id;
      if (typeof id !== "number") throw new Error(`${zone}/${item.name} has no numeric item id; run after OBS import/save`);
      const r = role(item.name);
      // Accumulate: one action (e.g. hide this item) carries a binding for
      // EVERY recipe key that should hide it — overwriting would drop keys.
      const showBindings: Binding[] = [];
      const hideBindings: Binding[] = [];
      for (let i = 0; i < 3; i++) (i === r ? showBindings : hideBindings).push({ key: keys[i]! });
      sc.hotkeys[`libobs.show_scene_item.${id}`] = showBindings;
      sc.hotkeys[`libobs.hide_scene_item.${id}`] = hideBindings;
      console.log(`${zone}: ${item.name} (id ${id}, role ${r}) -> show ${keys[r]!}, hide others`);
    }
  }

  // Border controller: Ctrl+1..5 show one style (hide rest), Ctrl+6 hides all.
  const border = scenes.get("Sub_RGB_Border_Controller");
  border.hotkeys ??= {};
  for (const item of border.settings.items) {
    const idx = BORDER_ORDER.indexOf(item.name);
    if (idx < 0) throw new Error(`unexpected border item ${item.name}`);
    const id = item.id;
    if (typeof id !== "number") throw new Error(`border/${item.name} has no numeric item id`);
    // One action may carry several bindings (any of them triggers it):
    // show this style on its own Ctrl+N; hide it on every other Ctrl+N and on Ctrl+6 (Off).
    border.hotkeys[`libobs.show_scene_item.${id}`] = ctrl(`OBS_KEY_${idx + 1}`);
    const hideBindings: Binding[] = [];
    for (let i = 0; i < 5; i++) if (i !== idx) hideBindings.push({ key: `OBS_KEY_${i + 1}`, control: true });
    hideBindings.push({ key: "OBS_KEY_6", control: true });
    border.hotkeys[`libobs.hide_scene_item.${id}`] = hideBindings;
    console.log(`border: ${item.name} (id ${id}) -> show Ctrl+${idx + 1}, hide Ctrl+others+Ctrl+6`);
  }

  // Master scene switching F10/F11/F12.
  for (const [name, k] of Object.entries(SCENE_SWITCH)) {
    const sc = scenes.get(name);
    sc.hotkeys ??= {};
    sc.hotkeys["OBSBasic.SelectScene"] = key(k);
    console.log(`scene switch: ${name} -> ${k}`);
  }

  writeFileSync(path, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`patched ${path}`);
}

for (const p of process.argv.slice(2)) patch(p);
if (process.argv.length < 3) {
  console.error("usage: bun run obs/apply_hotkeys.ts <collection.json> [...]");
  process.exit(2);
}

// Stage-1 fixer: LED_18x2_2304x512_RGB_v3.json -> fixed geometry manifest.
// Fixes vs the shipped v3 manifest (see OBS_VERIFICATION.md):
//  - nested scene items (zone subscenes, border controller) get explicit
//    bounds + bounds_type 2 (Scale to outer bounds) + bounds_align 0,
//    which the blueprint (section 3) promises but v3 omits;
//  - border-controller items get the same explicit 2304x512 outer bounds.
// Hotkeys are NOT wired here: they are patched into the OBS-saved (v2 format)
// collection after OBS import assigns item ids/uuids. See apply_hotkeys.ts.
import { readFileSync, writeFileSync } from "node:fs";

const inPath = process.argv[2] ?? "obs/LED_18x2_2304x512_RGB_v3.json";
const outPath = process.argv[3] ?? "obs/LED_18x2_2304x512_RGB_v3_stage1.json";

const doc = JSON.parse(readFileSync(inPath, "utf8"));
const scenes = new Map<string, any>();
for (const s of doc.sources ?? []) if (s.id === "scene") scenes.set(s.name, s);

function outerBounds(item: any, w: number, h: number, label: string) {
  item.bounds = { x: w, y: h };
  item.bounds_type = 2;
  item.bounds_align = 0;
  console.log(`bounds ${label}: ${item.name} -> ${w}x${h} type2 align0`);
}

// MAIN_3_Zone_Mix zone subscenes: intentionally left WITHOUT bounds.
// Verified live in OBS 33 (see OBS_VERIFICATION.md): all scenes share the
// 2304x512 canvas, so a nested scene item with 768x512 bounds gets the whole
// subscene canvas scaled into 768px (zones render at 1/3 width). Native
// (no-bounds, scale 1) nesting at x=0/768/1536 renders exact thirds.
const main = scenes.get("MAIN_3_Zone_Mix");
for (const item of main.settings.items) {
  if (item.name === "Sub_RGB_Border_Controller") outerBounds(item, 2304, 512, "MAIN_3_Zone_Mix");
}
// ALT scenes: border controller nested item.
for (const name of ["ALT_Wide_16x9_Focus", "ALT_Full_UltraWide"]) {
  for (const item of scenes.get(name).settings.items) {
    if (item.name === "Sub_RGB_Border_Controller") outerBounds(item, 2304, 512, name);
  }
}
// Sub_RGB_Border_Controller: browser items at native 2304x512.
for (const item of scenes.get("Sub_RGB_Border_Controller").settings.items) {
  outerBounds(item, 2304, 512, "Sub_RGB_Border_Controller");
}

writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
console.log(`wrote ${outPath}`);

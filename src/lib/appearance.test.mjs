import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { appearanceKey, parseAppearance, persistAppearance } from "./appearance.ts";

const bootstrap = readFileSync(new URL("../../public/appearance-init.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function boot(getItem) {
  const dataset = {};
  runInNewContext(bootstrap, {
    document: { documentElement: { dataset } },
    window: { localStorage: { getItem } },
  });
  return dataset.appearance;
}

test("only explicit light and dark override System at startup", () => {
  for (const value of ["light", "dark", "system", null, "invalid"]) {
    const mode = parseAppearance(value);
    assert.equal(mode, value === "light" || value === "dark" ? value : "system");
    assert.equal(boot((key) => {
      assert.equal(key, appearanceKey);
      return value;
    }), mode === "system" ? undefined : mode);
  }
  assert.equal(boot(() => { throw new Error("blocked"); }), undefined);
});

test("persists all modes and handles storage failures", () => {
  const storage = new Map();
  for (const mode of ["light", "dark", "system"]) {
    persistAppearance(mode, () => ({ setItem: storage.set.bind(storage) }));
    assert.equal(storage.get(appearanceKey), mode);
  }
  assert.doesNotThrow(() => persistAppearance("dark", () => { throw new Error("blocked"); }));
});

test("CSS handles OS changes and explicit overrides", () => {
  assert.match(css, /:root\[data-appearance="dark"\]\s*\{\s*color-scheme: dark/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-appearance="light"\]\)\s*\{\s*color-scheme: dark/);
});

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map((pair) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

test("representative text and controls meet contrast thresholds in both palettes", () => {
  const palette = new Map();
  for (const [, name, light, dark] of css.matchAll(/--billy-([\w-]+): (?:light-dark\()?(#[\da-f]{6})(?:, (#[\da-f]{6})\))?;/g)) {
    palette.set(name, [light, dark ?? light]);
  }
  const pairs = [
    ...["canvas", "surface", "sidebar", "hover", "selected", "user", "inline-code"].map((surface) => ["text", surface, 4.5]),
    ...["canvas", "surface", "sidebar"].map((surface) => ["secondary", surface, 4.5]),
    ...["button", "button-hover", "button-active"].map((surface) => ["button-text", surface, 4.5]),
    ["danger", "error-surface", 4.5], ["danger", "surface", 4.5],
    ["success", "surface", 4.5], ["code-text", "code", 4.5],
    ["focus", "surface", 3], ["focus", "sidebar", 3],
    ["control-border", "surface", 3], ["control-border", "sidebar", 3],
  ];
  for (const [foreground, background, minimum] of pairs) {
    for (const mode of [0, 1]) {
      const values = [foreground, background].map((name) => luminance(palette.get(name)[mode]));
      const contrast = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
      assert.ok(contrast >= minimum, `${foreground} on ${background} (palette ${mode}): ${contrast.toFixed(2)}`);
    }
  }
});

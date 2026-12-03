/**
 * Pure placement tests for floating popups (model menu, token popover).
 *
 * Run with: npm test
 *
 * These assertions pin the boundary rules: popups stay inside the viewport,
 * flip above near the bottom, clamp horizontally and shrink on mobile.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { placePopup } from "./popup-position.ts";

const viewport = { width: 1024, height: 768 };
const anchor = { top: 40, bottom: 72, left: 100, right: 300 };

test("opens below the anchor when there is room", () => {
  const p = placePopup({ anchor, viewport, width: 320, contentHeight: 400 });
  assert.equal(p.placement, "below");
  assert.equal(p.top, 78);
  assert.equal(p.left, 100);
  assert.equal(p.maxHeight, 768 - 6 - 78);
  assert.ok(p.top + Math.min(400, p.maxHeight) <= viewport.height - 6);
});

test("clamps to the right edge without horizontal overflow", () => {
  const p = placePopup({
    anchor: { ...anchor, left: 900, right: 1000 }, viewport, width: 320, contentHeight: 200,
  });
  assert.equal(p.left, 1024 - 320 - 6);
  assert.ok(p.left + p.width <= viewport.width - 6);
});

test("clamps to the left edge", () => {
  const p = placePopup({
    anchor: { ...anchor, left: -40, right: 80 }, viewport, width: 320, contentHeight: 200,
  });
  assert.equal(p.left, 6);
});

test("aligns to the trigger's end edge when asked", () => {
  const p = placePopup({
    anchor: { ...anchor, left: 600, right: 800 }, viewport, width: 320, contentHeight: 200, align: "end",
  });
  assert.equal(p.left, 800 - 320);
});

test("clamps width on a mobile viewport", () => {
  const mobile = { width: 320, height: 640 };
  const p = placePopup({
    anchor: { top: 20, bottom: 44, left: 10, right: 180 }, viewport: mobile, width: 320, contentHeight: 300,
  });
  assert.equal(p.width, mobile.width - 12);
  assert.equal(p.left, 6);
  assert.ok(p.left + p.width <= mobile.width - 6);
});

test("flips above near the bottom of the viewport", () => {
  const p = placePopup({
    anchor: { top: 700, bottom: 730, left: 100, right: 300 }, viewport, width: 320, contentHeight: 300,
  });
  assert.equal(p.placement, "above");
  assert.equal(p.top, 700 - 6 - 300);
  assert.equal(p.top + 300, 700 - 6);
  assert.ok(p.top >= 6);
});

test("keeps very tall content inside the viewport when flipped above", () => {
  const p = placePopup({
    anchor: { top: 700, bottom: 730, left: 100, right: 300 }, viewport, width: 320, contentHeight: 2000,
  });
  assert.equal(p.placement, "above");
  assert.ok(p.top >= 6);
  assert.equal(p.maxHeight, 700 - 12);
  assert.ok(p.top + p.maxHeight <= viewport.height - 6);
});

test("never exceeds the viewport bounds for any anchor position", () => {
  const contentHeight = 300;
  for (const top of [-50, 0, 40, 300, 600, 760, 800, 1200]) {
    for (const left of [-100, 0, 400, 900, 1023]) {
      const p = placePopup({
        anchor: { top, bottom: top + 32, left, right: left + 120 }, viewport, width: 320, contentHeight,
      });
      const renderedHeight = Math.min(contentHeight, p.maxHeight);
      assert.ok(p.left >= 6, `left ${p.left} for anchor ${left}`);
      assert.ok(p.left + p.width <= viewport.width - 6);
      assert.ok(p.top >= 6, `top ${p.top} for anchor top ${top}`);
      assert.ok(p.top + renderedHeight <= viewport.height - 6);
      assert.ok(p.maxHeight <= viewport.height - 12);
      assert.ok(p.maxHeight >= 0);
    }
  }
});

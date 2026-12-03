/**
 * Regression tests for the token usage popover.
 *
 * Run with: npm test
 *
 * The disclosure is a compact muted button beside the timestamp; details live
 * in a fixed-position panel, so opening it never reflows the message header.
 * Measured zero stays visible, and only provider-confirmed usage is rendered
 * upstream (see token-usage.ts and gateway-chat tests).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { renderTsx } from "./render-tsx.mjs";

const POPOVER = new URL("./token-usage-popover.tsx", import.meta.url);
const usage = { promptTokens: 1234, completionTokens: 5678, totalTokens: 6912, usageSource: "provider" };

test("trigger stays compact and muted beside the timestamp", () => {
  const html = renderTsx(POPOVER, "TokenUsagePopover", { usage });
  assert.match(html, />6,912 tokens</);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /tabular-nums/);
  assert.match(html, /text-secondary-text/);
  // Closed popover adds nothing to the layout.
  assert.doesNotMatch(html, /role="dialog"/);
});

test("panel renders aligned tabular rows with a provider caption", () => {
  const html = renderTsx(POPOVER, "TokenUsagePanel", { usage, panelId: "usage-panel" });
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-label="Provider-reported token usage"/);
  assert.match(html, /<dt class="text-secondary-text">Input<\/dt><dd class="text-right tabular-nums text-primary-text">1,234<\/dd>/);
  assert.match(html, /<dt class="text-secondary-text">Output<\/dt><dd class="text-right tabular-nums text-primary-text">5,678<\/dd>/);
  assert.match(html, /<dt class="text-secondary-text">Total<\/dt><dd class="text-right font-medium tabular-nums text-primary-text">6,912<\/dd>/);
  assert.match(html, /Provider-reported usage/);
  assert.match(html, /class="grid grid-cols-\[auto_1fr\]/);
  // Floating panel: fixed positioning keeps the message header stable.
  assert.match(html, /class="fixed z-50 /);
});

test("measured zero usage is displayed, not hidden", () => {
  const zero = { promptTokens: 0, completionTokens: 0, totalTokens: 0, usageSource: "provider" };
  const trigger = renderTsx(POPOVER, "TokenUsagePopover", { usage: zero });
  assert.match(trigger, />0 tokens</);
  const panel = renderTsx(POPOVER, "TokenUsagePanel", { usage: zero, panelId: "zero" });
  assert.equal((panel.match(/>0<\/dd>/g) ?? []).length, 3);
});

/**
 * Regression tests for the model picker.
 *
 * Run with: npm test
 *
 * The picker is a custom listbox, not a native `<select>`: a compact trigger
 * carries only the selected model name and a chevron, while registry
 * descriptions live inside the floating menu. The note gate must branch on
 * the status value — a JSX element is never null. Static markup only: live
 * pointer/keyboard behaviour is exercised in the browser.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as modelUtils from "./model-utils.ts";
import { renderTsx } from "./render-tsx.mjs";

const { isModelPickerNoteStatus } = modelUtils;
const PICKER = new URL("./model-picker.tsx", import.meta.url);

/** Seven selectable registry models plus one excluded maintenance model. */
const MODELS = [
  { id: "model-1", displayName: "Model One", description: "Fast general assistant for everyday questions.", capabilities: [], status: "available" },
  { id: "model-2", displayName: "Model Two", description: "Balanced reasoning model.", capabilities: [], status: "available" },
  { id: "model-3", displayName: "Model Three", description: "Deep reasoning for long-form analysis and multi-step planning across large contexts and long conversations.", capabilities: [], status: "available" },
  { id: "model-4", displayName: "Model Four", description: "Code-focused model.", capabilities: [], status: "degraded" },
  { id: "model-5", displayName: "Model Five", capabilities: [], status: "available" },
  { id: "model-6", displayName: "Model Six", description: "Multilingual conversations.", capabilities: [], status: "available" },
  { id: "model-7", displayName: "Model Seven", description: "Lightweight drafting model.", capabilities: [], status: "available" },
  { id: "model-maintenance", displayName: "Model Maintenance", description: "Temporarily unavailable.", capabilities: [], status: "maintenance" },
];

describe("isModelPickerNoteStatus", () => {
  it("shows a note for states without a usable selector", () => {
    assert.equal(isModelPickerNoteStatus("login-required"), true);
    assert.equal(isModelPickerNoteStatus("disabled"), true);
    assert.equal(isModelPickerNoteStatus("error"), true);
  });

  it("renders the selector while loading and when ready", () => {
    assert.equal(isModelPickerNoteStatus("loading"), false);
    assert.equal(isModelPickerNoteStatus("ready"), false);
  });
});

describe("ModelPicker trigger", () => {
  it("shows only the selected model name and a chevron, with no repeated description", () => {
    for (const variant of ["compact", "sidebar"]) {
      const html = renderTsx(PICKER, "ModelPicker", {
        status: "ready", models: MODELS, selectedId: "model-3", onSelect() {}, variant,
      });
      assert.doesNotMatch(html, /<select\b/);
      assert.doesNotMatch(html, /<option\b/);
      assert.match(html, /aria-haspopup="listbox"/);
      assert.match(html, /aria-expanded="false"/);
      assert.match(html, /Model Three/);
      // Descriptions belong to the open menu, never to the closed header.
      assert.doesNotMatch(html, /Deep reasoning for long-form analysis/);
      assert.match(html, /<path d="M6 8l4 4 4-4"/);
      // Closed picker renders no floating menu at all.
      assert.doesNotMatch(html, /role="listbox"/);
    }
  });

  it("keeps loading and empty catalogs on a disabled trigger", () => {
    const loading = renderTsx(PICKER, "ModelPicker", {
      status: "loading", models: [], selectedId: null, onSelect() {}, variant: "compact",
    });
    assert.match(loading, /disabled=""/);
    assert.match(loading, /Loading…/);

    const empty = renderTsx(PICKER, "ModelPicker", {
      status: "ready", models: [], selectedId: null, onSelect() {}, variant: "compact",
    });
    assert.match(empty, /disabled=""/);
    assert.match(empty, /No models/);
  });

  it("keeps error and unavailable notes instead of the dropdown", () => {
    const error = renderTsx(PICKER, "ModelPicker", {
      status: "error", models: [], selectedId: null, onSelect() {}, errorMessage: "Catalog offline", onRetry() {}, variant: "compact",
    });
    assert.match(error, /role="alert"/);
    assert.match(error, /Catalog offline/);
    assert.match(error, /Reload models/);
    assert.doesNotMatch(error, /aria-haspopup="listbox"/);

    const required = renderTsx(PICKER, "ModelPicker", {
      status: "login-required", models: [], selectedId: null, onSelect() {}, variant: "compact",
    });
    assert.match(required, /Sign in below to load models\./);
  });
});

describe("ModelListbox", () => {
  it("offers all seven selectable models and excludes maintenance", () => {
    const html = renderTsx(PICKER, "ModelListbox", {
      models: MODELS, selectedId: "model-1", onSelect() {},
    });
    assert.equal((html.match(/role="option"/g) ?? []).length, 7);
    for (const model of MODELS.filter((entry) => entry.status !== "maintenance")) {
      assert.match(html, new RegExp(`data-model-id="${model.id}"`));
    }
    assert.doesNotMatch(html, /data-model-id="model-maintenance"/);
    assert.doesNotMatch(html, /Temporarily unavailable/);
  });

  it("marks only the selected model and shows a minimal checkmark", () => {
    const html = renderTsx(PICKER, "ModelListbox", {
      models: MODELS, selectedId: "model-4", onSelect() {},
    });
    assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1);
    assert.match(html, /aria-selected="true"[^>]*data-model-id="model-4"/);
    assert.match(html, /<path d="M4 10.5l4 4 8-9"/);
  });

  it("renders registry descriptions as naturally wrapping muted text", () => {
    const html = renderTsx(PICKER, "ModelListbox", {
      models: MODELS, selectedId: "model-1", onSelect() {},
    });
    const longDescription = "Deep reasoning for long-form analysis and multi-step planning across large contexts and long conversations.";
    assert.ok(html.includes(longDescription));
    assert.match(html, /class="mt-0\.5 block whitespace-normal break-words text-xs leading-4 text-secondary-text"/);
    // No truncation or nowrap classes on the description.
    assert.doesNotMatch(html, /truncate[^>]*>Deep reasoning/);
    // Menu is a listbox with a specified role and no fixed pixel height cap in markup.
    assert.match(html, /role="listbox"/);
    assert.match(html, /aria-label="Model"/);
  });
});

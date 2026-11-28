/**
 * Tests for the sidebar history helpers (Task 25BP).
 *
 * Run with: npm test
 *
 * Pure functions only: no DOM, no network.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  conversationTitle,
  filterConversations,
  groupConversations,
  groupConversationHistory,
  mergeConversationPages,
} from "./conversation-utils.ts";

function conversation(id, { title = null, pinned = false } = {}) {
  return {
    id,
    title,
    status: "active",
    messageCount: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    pinned,
  };
}

describe("filterConversations", () => {
  it("matches titles case-insensitively and keeps list order", () => {
    const list = [conversation("a", { title: "Next.js auth" }), conversation("b", { title: "Trip" })];
    assert.deepEqual(
      filterConversations(list, "  NEXT ").map((entry) => entry.id),
      ["a"],
    );
  });

  it("returns the full list for an empty query and drops untitled rows", () => {
    const list = [conversation("a", { title: null }), conversation("b", { title: "Trip" })];
    assert.deepEqual(
      filterConversations(list, "   ").map((entry) => entry.id),
      ["a", "b"],
    );
    assert.deepEqual(
      filterConversations(list, "trip").map((entry) => entry.id),
      ["b"],
    );
  });
});

describe("groupConversations", () => {
  it("puts pinned rows first and preserves server order inside each group", () => {
    const list = [
      conversation("a"),
      conversation("b", { pinned: true }),
      conversation("c"),
      conversation("d", { pinned: true }),
    ];
    const { pinned, others } = groupConversations(list);
    assert.deepEqual(
      pinned.map((entry) => entry.id),
      ["b", "d"],
    );
    assert.deepEqual(
      others.map((entry) => entry.id),
      ["a", "c"],
    );
  });

  it("handles an all-pinned and an empty list", () => {
    assert.deepEqual(
      groupConversations([conversation("a", { pinned: true })]).others,
      [],
    );
    assert.deepEqual(groupConversations([]), { pinned: [], others: [] });
  });
});

it("merges live conversation pages by ID while keeping first-seen order and newest row data", () => {
  const first = [conversation("a", { title: "Old A" }), conversation("b")];
  const next = [conversation("c"), conversation("a", { title: "Updated A", pinned: true })];
  const merged = mergeConversationPages(first, next);
  assert.deepEqual(merged.map(({ id }) => id), ["a", "b", "c"]);
  assert.equal(merged[0].title, "Updated A");
  assert.equal(merged[0].pinned, true);
});

describe("conversationTitle", () => {
  it("never renders an empty label", () => {
    assert.equal(conversationTitle(conversation("a", { title: "Trip" })), "Trip");
    assert.equal(conversationTitle(conversation("a", { title: null })), "Untitled conversation");
    assert.equal(conversationTitle(conversation("a", { title: "" })), "Untitled conversation");
  });
});

it("groups pinned and dated history in local calendar order without sorting rows", () => {
  const now = new Date(2026, 10, 8, 12);
  const entry = (id, day, pinned = false) => ({
    ...conversation(id, { pinned }),
    updatedAt: new Date(2026, 10, day, 11).toISOString(),
  });
  const rows = [
    entry("today-first", 8), entry("seven-days", 1), entry("pinned", 1, true),
    entry("yesterday", 7), entry("today-second", 8), entry("older", 0),
    { ...entry("invalid", 1), updatedAt: "invalid" },
  ];
  assert.deepEqual(groupConversationHistory(rows, now).map(({ label, conversations }) => [
    label, conversations.map(({ id }) => id),
  ]), [
    ["Pinned", ["pinned"]],
    ["Today", ["today-first", "today-second"]],
    ["Yesterday", ["yesterday"]],
    ["Previous 7 days", ["seven-days"]],
    ["Older", ["older", "invalid"]],
  ]);
  assert.deepEqual(groupConversationHistory([], now), []);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestedDraft, promptSuggestions, validDraft, MAX_MESSAGE_LENGTH, isNearBottom, shouldFollowScroll } from "./chat-presentation.ts";
import { highlightCode } from "./code-highlighting.ts";
import { markdownImageLink, copyText, originalCode } from "./message-markdown-utils.ts";

test("suggestions populate empty drafts and preserve existing input exactly", () => {
  assert.equal(promptSuggestions.length, 3);
  for (const { prompt } of promptSuggestions) {
    assert.ok(validDraft(prompt));
    assert.equal(suggestedDraft("", prompt), prompt);
    assert.equal(suggestedDraft(" draft\n", prompt), " draft\n");
    assert.equal(suggestedDraft(" ", prompt), " ");
  }
});

test("composer accepts 8,000 characters and rejects empty and oversized messages", () => {
  assert.equal(MAX_MESSAGE_LENGTH, 8_000);
  assert.equal(validDraft("a".repeat(8_000)), true);
  assert.equal(validDraft("a".repeat(8_001)), false);
  assert.equal(validDraft("  \n"), false);
});

test("follow only within the bottom threshold", () => {
  assert.equal(isNearBottom(404, 500, 1000), true);
  assert.equal(isNearBottom(403, 500, 1000), false);
  assert.equal(isNearBottom(0, 500, 400), true);
  assert.equal(shouldFollowScroll(900, 900, 1200), true);
  assert.equal(shouldFollowScroll(40, 900, 1200), false);
  assert.equal(shouldFollowScroll(300, 900, 300), true);
});

test("Markdown images can become HTTP(S) links only", () => {
  assert.equal(markdownImageLink("https://example.test/image.png"), "https://example.test/image.png");
  for (const src of [null, "//example.test/a", "/logo.png", "javascript:alert(1)", "data:image/png,test", "https://"]) {
    assert.equal(markdownImageLink(src), undefined);
  }
});

test("highlighting preserves source and falls back on unknown or oversized input", () => {
  const examples = {
    js: 'const answer = 42; // note',
    ts: 'interface User { name: string }',
    html: '<p class="test">Text</p>',
    css: '/* comment */ p { color: var(--x) }',
    json: '{"count": 1}',
    python: 'def example():\n    return "value"',
    sql: 'select * from songs',
    bash: 'if true; then echo "hello"; fi',
    pwsh: 'function Get-Value { return 1 }',
  };
  for (const [language, source] of Object.entries(examples)) {
    const tokens = highlightCode(language, source);
    assert.equal(tokens.map(({ text }) => text).join(""), source);
    assert.ok(tokens.some(({ kind }) => kind), language);
  }
  const source = "  <script>safe text</script>\n";
  assert.deepEqual(highlightCode("unknown", source), [{ text: source }]);
  assert.deepEqual(highlightCode("js", source.repeat(1000)), [{ text: source.repeat(1000) }]);
});

test("copy uses original code including meaningful whitespace and reports failures", async () => {
  const code = "  const answer = 42;\n\n";
  let written;
  assert.equal(await copyText(originalCode(code + "\n"), { async writeText(text) { written = text; } }), "copied");
  assert.equal(written, code);
  assert.equal(await copyText(code, undefined), "failed");
  assert.equal(await copyText(code, { async writeText() { throw new Error("denied"); } }), "failed");
});

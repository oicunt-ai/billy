import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveConversationTitle } from "./conversation-title.ts";
import { matchChatShortcut, shortcutKeys } from "./chat-shortcuts.ts";
import { appearanceKey, persistAppearance } from "../../lib/appearance.ts";
import { ChatLifecycle, isSending, SessionRequired } from "./chat-lifecycle.ts";
import { isComposerSendKey, runCompletionStream, SseParser } from "./chat-client.ts";

test("titles are concise, faithful, and normalize common Markdown", () => {
  assert.equal(deriveConversationTitle("# **Compare**\n\n- [React](https://example.test) and `Vue`"), "Compare React and Vue");
  assert.equal(deriveConversationTitle("  \n\t --- "), "New conversation");
  assert.equal(deriveConversationTitle("```ts\nconst value = 1;\n```"), "const value = 1;");
  const long = "Explain how to design a reliable frontend component with accessible controls and useful focus states";
  const result = deriveConversationTitle(long);
  assert.ok(result.length >= 50 && result.length <= 64 && result.endsWith("…"));
  assert.ok(long.startsWith(result.slice(0, -1) + " "));
});

test("title limits preserve graphemes across multilingual prompts, emoji and long URLs", () => {
  const family = "👩🏽‍💻";
  const source = family.repeat(40);
  const title = deriveConversationTitle(source);
  assert.equal(title.slice(0, -1), family.repeat(Math.floor(63 / family.length)));
  for (const text of ["日本語の長い質問について詳しく説明してください".repeat(8), "https://example.test/" + "a".repeat(200), "e\u0301".repeat(100)]) {
    const result = deriveConversationTitle(text);
    assert.ok(result.length <= 64 && result.isWellFormed());
    assert.ok(text.startsWith(result.slice(0, -1)));
  }
});

test("only creation derives an automatic title; existing conversations are never renamed", async () => {
  const creates = [], completions = [];
  const { lifecycle } = harness({
    create: async (_, title) => { creates.push(title); return "server-new"; },
    complete: async ({ body }) => { completions.push(body.conversationId); return { ok: true }; },
  });
  await send(lifecycle, "# A readable title");
  assert.equal(lifecycle.getSnapshot().createdTitle, "A readable title");
  await send(lifecycle, "This is another prompt");
  await lifecycle.select("manually-renamed");
  await send(lifecycle, "Keep the manual title");
  assert.deepEqual(creates, ["A readable title"]);
  assert.deepEqual(completions, ["server-new", "server-new", "manually-renamed"]);
  assert.equal(lifecycle.getSnapshot().createdTitle, null);
});

test("Stop during creation aborts locally, refreshes the list, and never sends the prompt", async () => {
  const create = deferred();
  let signal, completionCalls = 0, listCalls = 0;
  const { lifecycle } = harness({
    create: (value) => { signal = value; return create.promise; },
    complete: async () => { completionCalls++; return { ok: true }; },
  });
  const pending = send(lifecycle, "draft", () => listCalls++);
  await lifecycle.stop();
  assert.equal(signal.aborted, true);
  assert.equal(lifecycle.getSnapshot().messages[0].persistence, "not-sent");
  create.resolve("late-created-id");
  await pending;
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.equal(lifecycle.canSend(), true);
  assert.deepEqual([completionCalls, listCalls], [0, 1]);
});

test("Stop before the first token transfers ownership until read-only reconciliation", async () => {
  const started = deferred(), done = deferred(), history = deferred();
  let reads = 0, posts = 0;
  const { lifecycle } = harness({
    complete(input) {
      posts++;
      if (posts === 1) { started.resolve(input); return done.promise; }
      return Promise.resolve({ ok: true });
    },
    history: () => { reads++; return history.promise; },
  });
  const old = send(lifecycle, "first");
  const input = await started.promise;
  const stopped = lifecycle.stop();
  assert.equal(input.signal.aborted, true);
  assert.equal(lifecycle.getSnapshot().phase, "reconciling");
  assert.equal(lifecycle.stop(), undefined);
  await send(lifecycle, "blocked");
  input.onToken("late");
  input.onFinish();
  assert.equal(reads, 1);
  history.resolve({ messages: [], hasMore: false });
  await stopped;
  assert.equal(lifecycle.getSnapshot().messages[0].persistence, "unconfirmed");
  await send(lifecycle, "new turn");
  done.resolve({ ok: true });
  await old;
  assert.equal(lifecycle.getSnapshot().phase, "completed");
  assert.equal(posts, 2);
  assert.deepEqual(lifecycle.getSnapshot().messages.map((message) => message.content), ["first", "new turn"]);
});

test("Stop preserves partial text across truncated or failed history reconciliation", async () => {
  for (const truncated of [true, false]) {
    const started = deferred(), completion = deferred();
    const { lifecycle } = harness({
      complete: (input) => { started.resolve(input); return completion.promise; },
      history: async () => {
        if (!truncated) throw new Error("offline");
        return { messages: [], hasMore: true };
      },
    });
    const pending = send(lifecycle, "first");
    const input = await started.promise;
    input.onToken("received");
    await lifecycle.stop();
    input.onToken("late");
    completion.resolve({ ok: true });
    await pending;
    const state = lifecycle.getSnapshot();
    assert.equal(state.phase, "interrupted");
    assert.equal(state.messages[1].content, "received");
    assert.equal(state.messages[1].persistence, "interrupted");
    assert.match(state.error.message, truncated ? /incomplete/ : /could not refresh/);
    assert.equal(lifecycle.canSend(), true);
  }
});

test("Stop reconciliation can find a committed response without duplicating its partial text", async () => {
  const started = deferred(), completion = deferred();
  const { lifecycle } = harness({
    complete: (input) => { started.resolve(input); return completion.promise; },
    history: async () => ({ hasMore: false, messages: [
      { id: "persisted-user", role: "user", content: "prompt" },
      { id: "persisted-assistant", role: "assistant", content: "Partial plus saved ending" },
    ] }),
  });
  const pending = send(lifecycle, "prompt");
  (await started.promise).onToken("Partial");
  await lifecycle.stop();
  completion.resolve({ ok: false, code: "ABORTED", message: "Cancelled" });
  await pending;
  assert.deepEqual(lifecycle.getSnapshot().messages.map((item) => item.id), ["persisted-user", "persisted-assistant"]);
  assert.equal(lifecycle.getSnapshot().messages[1].persistence, undefined);
});

test("an SSE finish wins a Stop race before the transport promise settles", async () => {
  let lifecycle, stopped;
  ({ lifecycle } = harness({
    complete: (input) => runCompletionStream({
      ...input,
      fetchFn: async () => new Response('event: token\ndata: {"delta":"Done"}\n\nevent: finish\ndata: {"finishReason":"stop","usage":{"promptTokens":1,"completionTokens":1,"totalTokens":2}}\n\n'),
      onFinish: () => { input.onFinish(); stopped = lifecycle.stop(); },
    }),
    history: () => assert.fail("finished turns must not be reconciled by Stop"),
  }));
  await send(lifecycle, "prompt");
  assert.equal(stopped, undefined);
  assert.equal(lifecycle.getSnapshot().phase, "completed");
  assert.equal(lifecycle.getSnapshot().messages[1].persistence, undefined);
});

test("Stop reconciliation respects session expiry and New Chat invalidation", async () => {
  for (const expire of [true, false]) {
    const started = deferred(), completion = deferred(), history = deferred();
    let historySignal;
    const { lifecycle } = harness({
      complete: (input) => { started.resolve(input); return completion.promise; },
      history: (_, signal) => { historySignal = signal; return history.promise; },
    });
    const turn = send(lifecycle, "private prompt");
    await started.promise;
    const stopped = lifecycle.stop();
    if (expire) history.reject(new SessionRequired());
    else {
      lifecycle.reset();
      assert.equal(historySignal.aborted, true);
      history.resolve(page("stale"));
    }
    await stopped;
    completion.resolve({ ok: true });
    await turn;
    assert.deepEqual(lifecycle.getSnapshot().messages, []);
    assert.equal(lifecycle.getSnapshot().session, expire ? "required" : "authenticated");
    assert.equal(lifecycle.getSnapshot().phase, "idle");
  }
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness(transport = {}) {
  let clears = 0;
  const lifecycle = new ChatLifecycle({
    create: async () => "server-chat",
    history: async () => ({ messages: [], hasMore: false }),
    complete: async () => ({ ok: true }),
    ...transport,
  }, () => { clears++; });
  const boot = lifecycle.begin("models");
  lifecycle.acceptResourceResponse("models", boot, 200);
  lifecycle.finish("models", boot);
  return { lifecycle, clears: () => clears };
}

const model = "oicunt.model.test-alpha";
const send = (lifecycle, text, refresh = () => {}) => lifecycle.send(text, model, "Test", refresh);
const page = (content, hasMore = false) => ({ messages: [{ id: content, role: "user", content }], hasMore });

test("reset aborts A; late creation and finally cannot change B", async () => {
  const a = deferred();
  const b = deferred();
  const calls = [];
  const { lifecycle } = harness({
    create(signal) { calls.push(signal); return calls.length === 1 ? a.promise : b.promise; },
  });
  const first = send(lifecycle, "first");
  lifecycle.reset();
  const second = send(lifecycle, "second");
  assert.equal(calls[0].aborted, true);
  a.resolve("stale-server-id");
  await first;
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.equal(isSending(lifecycle.getSnapshot().phase), true);
  assert.equal(lifecycle.canSend(), false);
  b.resolve("current-server-id");
  await second;
  assert.equal(lifecycle.getSnapshot().conversationId, "current-server-id");
  assert.deepEqual(lifecycle.getSnapshot().messages.map((m) => m.content), ["second"]);
});

test("duplicate synchronous sends and stale tokens cannot modify a newer turn", async () => {
  const first = deferred();
  const started = deferred();
  const next = deferred();
  const calls = [];
  const { lifecycle } = harness({
    complete(input) {
      calls.push(input);
      if (calls.length === 1) { started.resolve(); return first.promise; }
      return next.promise;
    },
  });
  const a = send(lifecycle, "A");
  await send(lifecycle, "duplicate");
  await started.promise;
  calls[0].onToken("accepted A");
  lifecycle.reset();
  const b = send(lifecycle, "B");
  calls[0].onToken("late A");
  first.resolve({ ok: true });
  await a;
  assert.equal(calls.length, 2);
  assert.equal(calls[0].signal.aborted, true);
  assert.deepEqual(lifecycle.getSnapshot().messages.map((m) => m.content), ["B"]);
  next.resolve({ ok: true });
  await b;
  calls[1].onToken("after finish");
  assert.deepEqual(lifecycle.getSnapshot().messages.map((m) => m.content), ["B"]);
});

test("history owns the transcript until ready; abandoned responses cannot overwrite a send", async () => {
  const old = deferred(), current = deferred(), completion = deferred();
  const { lifecycle } = harness({
    history: (id) => id === "old" ? old.promise : current.promise,
    complete: () => completion.promise,
  });
  const a = lifecycle.select("old");
  const b = lifecycle.select("current");
  await send(lifecycle, "too early");
  assert.equal(lifecycle.getSnapshot().phase, "history-loading");
  assert.equal(lifecycle.getSnapshot().messages.length, 0);
  current.resolve(page("saved"));
  await b;
  const active = send(lifecycle, "optimistic");
  old.resolve(page("stale"));
  await a;
  assert.deepEqual(lifecycle.getSnapshot().messages.map((m) => m.content), ["saved", "optimistic"]);
  await lifecycle.select("blocked");
  assert.equal(lifecycle.getSnapshot().conversationId, "current");
  completion.resolve({ ok: true });
  await active;
});

test("a stale history failure, including a late 401, cannot affect the selected conversation", async () => {
  for (const error of [new Error("late body"), new SessionRequired()]) {
    const old = deferred();
    const { lifecycle } = harness({ history: (id) => id === "old" ? old.promise : Promise.resolve(page("new")) });
    const a = lifecycle.select("old");
    await lifecycle.select("new");
    old.reject(error);
    await a;
    assert.equal(lifecycle.getSnapshot().session, "authenticated");
    assert.equal(lifecycle.getSnapshot().error, null);
    assert.equal(lifecycle.getSnapshot().conversationId, "new");
  }
});

test("401 clears protected state, aborts every owner and rejects stale authenticated reads", async () => {
  const completion = deferred(), started = deferred();
  const { lifecycle, clears } = harness({ complete: (input) => { started.resolve(input); return completion.promise; } });
  const turn = send(lifecycle, "private");
  const input = await started.promise;
  const list = lifecycle.begin("conversations");
  const catalog = lifecycle.begin("models");
  const mutation = lifecycle.begin("mutation");
  lifecycle.acceptResourceResponse("conversations", list, 401);
  assert.equal(clears(), 1);
  assert.ok(input.signal.aborted && mutation.signal.aborted);
  assert.equal(lifecycle.acceptResourceResponse("models", catalog, 200), false);
  input.onToken("private token");
  completion.resolve({ ok: true });
  await turn;
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
  assert.equal(lifecycle.getSnapshot().session, "required");
  assert.equal(lifecycle.canSend(), false);
  lifecycle.changeSession("checking");
  assert.equal(lifecycle.canSend(), false);
});

test("create failure marks the draft not sent, refreshes sidebar and permits a new send", async () => {
  let completions = 0, refreshes = 0;
  const { lifecycle } = harness({
    create: async () => { throw new Error("creation uncertain"); },
    complete: async () => { completions++; return { ok: true }; },
  });
  await send(lifecycle, "draft", () => refreshes++);
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.equal(lifecycle.getSnapshot().messages[0].persistence, "not-sent");
  assert.equal(lifecycle.getSnapshot().phase, "failed");
  assert.equal(lifecycle.canSend(), true);
  assert.deepEqual([completions, refreshes], [0, 1]);
});

test("ambiguous completion refreshes once without replay and retains partial text for incomplete history", async () => {
  let completions = 0, histories = 0, lists = 0;
  const { lifecycle } = harness({
    complete: async ({ onToken }) => { completions++; onToken("Partial"); return { ok: false, code: "STREAM_INTERRUPTED", message: "Interrupted." }; },
    history: async () => { histories++; return page("saved", true); },
  });
  await send(lifecycle, "input", () => lists++);
  const snapshot = lifecycle.getSnapshot();
  assert.equal(snapshot.phase, "interrupted");
  assert.equal(snapshot.truncated, true);
  assert.match(snapshot.error.message, /could not confirm/);
  assert.deepEqual(snapshot.messages.map((m) => m.persistence), [undefined, "unconfirmed", "interrupted"]);
  assert.equal(snapshot.messages.at(-1).isStreaming, false);
  assert.deepEqual([completions, histories, lists], [1, 1, 1]);
  assert.equal(lifecycle.canSend(), true);
});

test("reconciliation renders a matching saved turn once and reports history-read failure honestly", async () => {
  for (const saved of [true, false]) {
    const { lifecycle } = harness({
      complete: async ({ onToken }) => { onToken("Partial"); return { ok: false, code: "STREAM_FAILED", message: "Interrupted." }; },
      history: async () => {
        if (!saved) throw new Error("offline");
        return { hasMore: false, messages: [
          { id: "user-server", role: "user", content: "input" },
          { id: "reply-server", role: "assistant", content: "Partial plus remaining text" },
        ] };
      },
    });
    await send(lifecycle, "input");
    const state = lifecycle.getSnapshot();
    assert.equal(state.messages.length, 2);
    assert.equal(state.messages[1].persistence, saved ? undefined : "interrupted");
    assert.match(state.error.message, saved ? /refreshed/ : /could not refresh/);
  }
});

test("unmount cleanup aborts owned work and allows fresh setup after Strict Mode cleanup", async () => {
  const history = deferred();
  let signal;
  const { lifecycle } = harness({ history: (_, value) => { signal = value; return history.promise; } });
  const old = lifecycle.select("old");
  lifecycle.dispose();
  const next = lifecycle.begin("models");
  assert.equal(signal.aborted, true);
  history.resolve(page("stale"));
  await old;
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
  assert.ok(lifecycle.owns("models", next));
});

test("IME composition and Shift+Enter do not submit", () => {
  assert.equal(isComposerSendKey({ key: "Enter", shiftKey: false, isComposing: true }), false);
  assert.equal(isComposerSendKey({ key: "Enter", shiftKey: true, isComposing: false }), false);
  assert.equal(isComposerSendKey({ key: "Enter", shiftKey: false, isComposing: false }), true);
});

test("SSE finish releases and cancels an open reader; abort releases a pending read", async () => {
  const finish = 'event: finish\ndata: {"finishReason":"stop","usage":{"promptTokens":1,"completionTokens":1,"totalTokens":2}}\n\n';
  for (const terminal of [true, false]) {
    const controller = new AbortController();
    const pulled = deferred();
    let cancelled = 0;
    const stream = new ReadableStream({
      start(wire) { if (terminal) wire.enqueue(new TextEncoder().encode(finish)); },
      pull() { pulled.resolve(); },
      cancel() { cancelled++; },
    });
    const result = runCompletionStream({
      fetchFn: async () => new Response(stream),
      body: { conversationId: "id", model, message: "test" },
      signal: controller.signal,
      onToken: () => assert.fail("unexpected token"),
    });
    if (!terminal) { await pulled.promise; controller.abort(); }
    const outcome = await result;
    assert.equal(outcome.ok, terminal);
    assert.equal(cancelled, 1);
    assert.equal(stream.locked, false);
  }
});

test("a completion 401 invalidates the session without waiting for its error body", async () => {
  let cancelled = false;
  const { lifecycle } = harness({
    complete: (input) => runCompletionStream({
      ...input,
      fetchFn: async () => new Response(new ReadableStream({
        cancel() { cancelled = true; },
      }), { status: 401 }),
    }),
  });
  await send(lifecycle, "expired");
  assert.equal(lifecycle.getSnapshot().session, "required");
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
  assert.equal(cancelled, true);
});

test("SSE parses CRLF even when a chunk splits a carriage return from its line feed", () => {
  const parser = new SseParser();
  assert.deepEqual(parser.push("event: token\r"), []);
  assert.deepEqual(parser.push('\ndata: {"delta":"ok"}\r\n\r'), []);
  assert.deepEqual(parser.push("\n"), [{ event: "token", delta: "ok" }]);
});

test("sign-out aborts active generation and all protected owners before revoking", async () => {
  const started = deferred(), stream = deferred(), logout = deferred();
  let calls = 0;
  const { lifecycle, clears } = harness({
    complete(input) { started.resolve(input); return stream.promise; },
  });
  const sending = send(lifecycle, "private draft");
  const input = await started.promise;
  input.onToken("private reply");
  const catalog = lifecycle.begin("models");
  const list = lifecycle.begin("conversations");
  const mutation = lifecycle.begin("mutation");
  const before = lifecycle.getSnapshot().clearSignal;
  const revocation = lifecycle.signOut(() => { calls++; return logout.promise; });
  await lifecycle.signOut(() => { calls++; return logout.promise; });
  assert.equal(calls, 1);
  assert.equal(clears(), 1);
  assert.equal(lifecycle.getSnapshot().session, "signing-out");
  assert.equal(lifecycle.getSnapshot().clearSignal, before + 1);
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
  assert.ok([input, catalog, list, mutation].every(({ signal }) => signal.aborted));
  assert.equal(lifecycle.canReadProtected(), false);
  assert.equal(lifecycle.acceptResourceResponse("models", catalog, 200), false);
  assert.equal(lifecycle.acceptResourceResponse("conversations", list, 200), false);
  input.onToken("late token");
  input.onFinish();
  stream.resolve({ ok: true });
  await sending;
  logout.resolve();
  await revocation;
  assert.equal(lifecycle.getSnapshot().session, "required");
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
});

test("sign-out aborts history reads during selection or reconciliation", async () => {
  for (const reconciling of [false, true]) {
    const history = deferred(), started = deferred();
    const { lifecycle } = harness({
      history: (_, signal) => { started.resolve(signal); return history.promise; },
      complete: async () => ({ ok: false, code: "STREAM_FAILED", message: "Interrupted." }),
    });
    const work = reconciling ? send(lifecycle, "private") : lifecycle.select("existing");
    const signal = await started.promise;
    assert.equal(lifecycle.getSnapshot().phase, reconciling ? "reconciling" : "history-loading");
    await lifecycle.signOut(async () => {});
    assert.equal(signal.aborted, true);
    history.resolve(page("private old history"));
    await work;
    assert.equal(lifecycle.getSnapshot().session, "required");
    assert.deepEqual(lifecycle.getSnapshot().messages, []);
    assert.equal(lifecycle.getSnapshot().error, null);
  }
});

test("an ambiguous sign-out keeps protected access locked until revocation is confirmed", async () => {
  let posts = 0;
  const appearance = new Map();
  persistAppearance("dark", () => ({ setItem: appearance.set.bind(appearance) }));
  const { lifecycle } = harness({
    complete: async () => { posts++; return { ok: true }; },
  });
  await send(lifecycle, "first");
  await lifecycle.signOut(async () => { throw new Error("network dropped"); });
  assert.equal(lifecycle.getSnapshot().session, "logout-unconfirmed");
  assert.equal(lifecycle.canReadProtected(), false);
  assert.equal(lifecycle.canSend(), false);
  await send(lifecycle, "unsafe");
  await lifecycle.select("old");
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.equal(appearance.get(appearanceKey), "dark");

  await lifecycle.signOut(async () => {});
  lifecycle.changeSession("checking");
  const probe = lifecycle.begin("conversations");
  assert.equal(lifecycle.acceptResourceResponse("conversations", probe, 200), true);
  assert.equal(lifecycle.getSnapshot().session, "authenticated");
  assert.equal(lifecycle.canSend(), true);
  assert.equal(posts, 1, "subsequent sign-in must not replay a completion");
});

test("unmount aborts sign-out ownership and ignores a late revocation result", async () => {
  const pending = deferred();
  let signal;
  const { lifecycle, clears } = harness();
  const revocation = lifecycle.signOut((owner) => { signal = owner; return pending.promise; });
  lifecycle.dispose();
  assert.equal(signal.aborted, true);
  pending.resolve();
  await revocation;
  assert.equal(clears(), 1);
});

test("shortcut bindings match exact modifiers and reject overlays, editable controls and repeats", () => {
  const event = {
    code: "KeyN", ctrlKey: true, metaKey: false, altKey: true, shiftKey: true,
    isComposing: false, repeat: false, defaultPrevented: false, getModifierState: () => false,
  };
  const context = { mac: false, editable: false, overlay: false, desktop: true };
  assert.equal(matchChatShortcut(event, context), "new-chat");
  assert.equal(matchChatShortcut({ ...event, code: "KeyK" }, context), "search");
  assert.equal(matchChatShortcut({ ...event, code: "KeyB" }, context), "sidebar");
  assert.equal(matchChatShortcut({ ...event, code: "KeyB" }, { ...context, desktop: false }), undefined);
  for (const change of [
    { isComposing: true }, { repeat: true }, { defaultPrevented: true }, { getModifierState: () => true },
    { altKey: false }, { shiftKey: false }, { ctrlKey: false }, { metaKey: true },
  ]) assert.equal(matchChatShortcut({ ...event, ...change }, context), undefined);
  assert.equal(matchChatShortcut(event, { ...context, overlay: true }), undefined);
  assert.equal(matchChatShortcut(event, { ...context, editable: true }), undefined);
  assert.equal(matchChatShortcut({ ...event, ctrlKey: false, metaKey: true }, { ...context, mac: true }), "new-chat");
  assert.deepEqual(shortcutKeys(true, "N"), ["⌘", "Option", "Shift", "N"]);
  assert.deepEqual(shortcutKeys(false, "N"), ["Ctrl", "Alt", "Shift", "N"]);
});

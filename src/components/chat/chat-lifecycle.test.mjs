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
    assert.match(state.error.message, truncated ? /cannot confirm/ : /could not refresh/);
    assert.equal(lifecycle.canSend(), true);
  }
});

test("Stop reconciliation retains local partial content when persisted IDs cannot be correlated", async () => {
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
  const messages = lifecycle.getSnapshot().messages;
  assert.equal(messages.length, 4);
  assert.deepEqual(messages.slice(2).map((item) => item.id), ["persisted-user", "persisted-assistant"]);
  assert.equal(messages[1].persistence, "interrupted");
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

test("completed turns retain only confirmed usage and the selected model attribution", async () => {
  const { lifecycle } = harness({
    complete: async (input) => {
      input.onToken("Reply");
      input.onFinish({ event: "finish", finishReason: "length", usage: {
        promptTokens: 0, completionTokens: 0, totalTokens: 0, usageSource: "provider",
      } });
      return { ok: true };
    },
  });
  await lifecycle.send("first", "oicunt.model.first", "First model", () => {});
  await lifecycle.send("second", "oicunt.model.second", "Second model", () => {});
  const assistants = lifecycle.getSnapshot().messages.filter((message) => message.role === "assistant");
  assert.deepEqual(assistants.map((message) => message.model), ["First model", "Second model"]);
  assert.deepEqual(assistants.map((message) => message.usage?.totalTokens), [0, 0]);
  assert.deepEqual(assistants.map((message) => message.finishReason), ["length", "length"]);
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

test("temporary Identity outage stays distinct from confirmed sign-out and can recover", () => {
  const { lifecycle } = harness();
  lifecycle.changeSession("unavailable");
  assert.equal(lifecycle.getSnapshot().session, "unavailable");
  assert.equal(lifecycle.canReadProtected(), false);
  lifecycle.markAuthenticated();
  assert.equal(lifecycle.getSnapshot().session, "authenticated");
  lifecycle.changeSession("required");
  assert.equal(lifecycle.getSnapshot().session, "required");
  lifecycle.changeSession("denied");
  lifecycle.markAuthenticated();
  assert.equal(lifecycle.getSnapshot().session, "authenticated");
});

test("session revalidation hides protected state until confirmation without clearing a live session", () => {
  const { lifecycle } = harness();
  lifecycle.beginSessionCheck();
  assert.equal(lifecycle.getSnapshot().session, "checking");
  assert.equal(lifecycle.getSnapshot().clearSignal, 0);
  lifecycle.markAuthenticated();
  assert.equal(lifecycle.getSnapshot().session, "authenticated");
});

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
  let completions = 0, refreshes = 0, restorations = 0;
  const { lifecycle } = harness({
    create: async () => { throw new Error("creation uncertain"); },
    complete: async () => { completions++; return { ok: true }; },
  });
  await lifecycle.send("draft", model, "Test", () => refreshes++, () => restorations++);
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.equal(lifecycle.getSnapshot().messages[0].persistence, "not-sent");
  assert.equal(lifecycle.getSnapshot().phase, "failed");
  assert.equal(lifecycle.canSend(), true);
  assert.deepEqual([completions, refreshes, restorations], [0, 1, 1]);
});

test("successful and uncertain completions do not request draft restoration", async () => {
  for (const outcome of [{ ok: true }, { ok: false, code: "STREAM_INTERRUPTED", message: "Interrupted." }]) {
    let restorations = 0;
    const { lifecycle } = harness({
      complete: async () => outcome,
      history: async () => page("saved", false),
    });
    await lifecycle.send("draft", model, "Test", () => {}, () => restorations++);
    assert.equal(restorations, 0);
  }
});

test("definitive daily denial shows its reason without a misleading save warning", async () => {
  let historyCalls = 0, restorations = 0;
  const { lifecycle } = harness({
    create: async () => 'server-chat',
    complete: async () => ({ ok: false, code: 'DAILY_LIMITED',
      message: "You've reached your daily message limit. Please try again after your limit resets.", definitive: true }),
    history: async () => { historyCalls++; return page('server-chat', false); },
  });
  await lifecycle.send('message', model, 'Test', () => {}, () => restorations++);
  const snapshot = lifecycle.getSnapshot();
  assert.equal(snapshot.phase, 'failed');
  assert.equal(snapshot.error.code, 'DAILY_LIMITED');
  assert.equal(snapshot.error.message, "You've reached your daily message limit. Please try again after your limit resets.");
  assert.equal(snapshot.messages[0].persistence, 'not-sent');
  assert.equal(historyCalls, 0);
  assert.equal(restorations, 1);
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
  assert.match(snapshot.error.message, /cannot confirm/);
  assert.deepEqual(snapshot.messages.map((m) => m.persistence), ["unconfirmed", "interrupted", undefined]);
  assert.equal(snapshot.messages[1].isStreaming, false);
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
    assert.equal(state.messages.length, saved ? 4 : 2);
    assert.equal(state.messages[1].persistence, "interrupted");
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

test("earlier-message pages merge by persisted ID, preserve sequence order, and advance exclusive cursors", async () => {
  const requested = [];
  const { lifecycle } = harness({
    history: async (id, signal, beforeSequence) => {
      requested.push([id, beforeSequence, signal.aborted]);
      return beforeSequence === undefined
        ? { messages: [
          { id: "m101", role: "user", content: "latest", sequenceNumber: 101 },
          { id: "m105", role: "assistant", content: "tail", sequenceNumber: 105 },
        ], hasMore: true, page: { limit: 50, nextBeforeSequence: 101 } }
        : { messages: [
          { id: "m1", role: "user", content: "older", sequenceNumber: 1 },
          { id: "m101", role: "user", content: "latest corrected", sequenceNumber: 101 },
        ], hasMore: false, page: { limit: 50, nextBeforeSequence: null } };
    },
  });
  await lifecycle.select("conversation");
  assert.equal(lifecycle.canLoadEarlier(), true);
  await lifecycle.loadEarlier();
  assert.deepEqual(requested.map((item) => item[1]), [undefined, 101]);
  assert.deepEqual(lifecycle.getSnapshot().messages.map((message) => [message.id, message.sequenceNumber]), [
    ["m1", 1], ["m101", 101], ["m105", 105],
  ]);
  assert.equal(lifecycle.getSnapshot().messages[1].content, "latest corrected");
  assert.equal(lifecycle.getSnapshot().earlierCursor, null);
  assert.equal(lifecycle.canLoadEarlier(), false);
});

test("stale earlier pages are ignored after conversation switching and New Chat", async () => {
  const older = deferred();
  let pageCalls = 0;
  const { lifecycle } = harness({
    history: async (id, signal, beforeSequence) => {
      if (beforeSequence !== undefined) { pageCalls++; return older.promise; }
      return { messages: [{ id: id + "-last", role: "user", content: id, sequenceNumber: 50 }],
        hasMore: true, page: { limit: 50, nextBeforeSequence: 50 } };
    },
  });
  await lifecycle.select("A");
  const pending = lifecycle.loadEarlier();
  lifecycle.reset();
  older.resolve({ messages: [{ id: "stale", role: "user", content: "stale", sequenceNumber: 1 }],
    hasMore: false, page: { limit: 50, nextBeforeSequence: null } });
  await pending;
  assert.equal(pageCalls, 1);
  assert.equal(lifecycle.getSnapshot().conversationId, null);
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
});

test("sign-out invalidates an outstanding earlier page and clears its pagination state", async () => {
  const older = deferred();
  let signal;
  const { lifecycle } = harness({
    history: async (id, requestSignal, beforeSequence) => {
      if (beforeSequence !== undefined) { signal = requestSignal; return older.promise; }
      return { messages: [{ id: "latest", role: "user", content: "latest", sequenceNumber: 10 }],
        hasMore: true, page: { limit: 50, nextBeforeSequence: 10 } };
    },
  });
  await lifecycle.select("conversation");
  const pending = lifecycle.loadEarlier();
  lifecycle.changeSession("required");
  assert.equal(signal.aborted, true);
  older.resolve({ messages: [{ id: "private", role: "user", content: "private", sequenceNumber: 1 }],
    hasMore: false, page: { limit: 50, nextBeforeSequence: null } });
  await pending;
  assert.deepEqual(lifecycle.getSnapshot().messages, []);
  assert.equal(lifecycle.getSnapshot().earlierCursor, null);
});

test("earlier-page retry keeps the last good cursor and reconciliation keeps loaded history", async () => {
  const row = (sequenceNumber) => ({ id: "m" + sequenceNumber, sequenceNumber, role: "user", content: "saved" });
  const makePage = (messages, nextBeforeSequence) => ({
    messages, hasMore: nextBeforeSequence !== null, page: { limit: 50, nextBeforeSequence },
  });
  let latest = 0, earlier = 0, completions = 0;
  const { lifecycle } = harness({
    history: async (_, __, cursor) => {
      if (cursor === undefined) return ++latest === 1
        ? makePage([row(70), row(80)], 70)
        : makePage([row(80), row(90)], 80);
      assert.equal(cursor, 70);
      if (++earlier === 1) return makePage([row(60)], 70);
      return makePage([row(40), row(60)], 40);
    },
    complete: async ({ onToken }) => {
      completions++;
      onToken("partial");
      return { ok: false, code: "STREAM_INTERRUPTED", message: "Disconnected." };
    },
  });
  await lifecycle.select("conversation");
  await lifecycle.loadEarlier();
  assert.match(lifecycle.getSnapshot().earlierError, /invalid continuation/);
  assert.equal(lifecycle.getSnapshot().earlierCursor, 70);
  await lifecycle.loadEarlier();
  await send(lifecycle, "saved");
  const state = lifecycle.getSnapshot();
  assert.equal(state.earlierCursor, 40);
  assert.deepEqual(state.messages.filter((message) => message.sequenceNumber).map((message) => message.sequenceNumber),
    [40, 60, 70, 80, 90]);
  assert.deepEqual(state.messages.slice(-2).map((message) => message.persistence), ["unconfirmed", "interrupted"]);
  assert.equal(completions, 1);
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

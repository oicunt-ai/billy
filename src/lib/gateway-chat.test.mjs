/**
 * Tests for the server-side conversation/completion client.
 *
 * Run with: npm run test
 *
 * Upstream is fully stubbed: no network, no provider, no database writes.
 * Fixture tokens are throwaway values.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GATEWAY_COMPLETIONS_PATH,
  GATEWAY_CONVERSATIONS_PATH,
  GatewayModelsError,
  fetchDailyUsage,
  MAX_USER_MESSAGE_LENGTH,
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  parseConversationPageQuery,
  parseMessagePageQuery,
  openCompletionStream,
  updateConversation,
  validateCompletionInput,
  validateConversationId,
} from "./gateway-chat.ts";

const FIXTURE_TOKEN = "fixture.dev.token";
const GATEWAY_URL = "http://127.0.0.1:3000";
const MODEL = "oicunt.model.test-alpha";
const CONVERSATION_ID = "conv_abc123";

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

it("drops unknown upstream error codes and messages", async () => {
  await assert.rejects(
    createConversation({
      gatewayUrl: GATEWAY_URL,
      readTokenFile: async () => FIXTURE_TOKEN,
      fetchFn: async () => jsonResponse(409, {
        error: { code: "NONPUBLIC_FIXTURE", message: "internal fixture detail" },
      }),
    }),
    (error) => error instanceof GatewayModelsError && error.status === 409 &&
      error.code === "VALIDATION_ERROR" && !error.message.includes("fixture"),
  );
});

function upstreamConversation() {
  return {
    success: true,
    data: {
      id: "conv_server_generated",
      title: null,
      status: "active",
      messageCount: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      pinned: true,
      tenantId: "hidden-tenant",
      internalNotes: "must not pass through",
    },
  };
}

describe("createConversation", () => {
  it("uses the server-generated ID and projects safe fields only", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, upstreamConversation());
    };
    const conversation = await createConversation({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GATEWAY_URL}${GATEWAY_CONVERSATIONS_PATH}`);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${FIXTURE_TOKEN}`);
    const sent = JSON.parse(calls[0].init.body);
    assert.deepEqual(sent, {});
    assert.ok(!("id" in sent) && !("conversationId" in sent));
    assert.equal(conversation.id, "conv_server_generated");
    assert.equal(conversation.pinned, true);
    assert.deepEqual(Object.keys(conversation).sort(), [
      "createdAt",
      "id",
      "messageCount",
      "pinned",
      "status",
      "title",
      "updatedAt",
    ]);
  });

  it("forwards a valid title and rejects bad ones without calling upstream", async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      return jsonResponse(200, upstreamConversation());
    };
    const base = {
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
    };
    await createConversation({ ...base, title: "My chat" });
    assert.equal(calls, 1);
    for (const title of ["", "   ", "x".repeat(201), 42]) {
      await assert.rejects(
        createConversation({ ...base, title }),
        (error) => error instanceof GatewayModelsError && error.status === 400,
        JSON.stringify(title)?.slice(0, 20),
      );
    }
    assert.equal(calls, 1);
  });

  it("maps upstream failures and rejects responses without an ID", async () => {
    const base = { readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL };
    const unauthorized = await createConversation({
      ...base,
      fetchFn: async () => jsonResponse(401, { success: false }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(unauthorized instanceof GatewayModelsError);
    assert.equal(unauthorized.code, "TOKEN_REJECTED");
    const missingId = await createConversation({
      ...base,
      fetchFn: async () => jsonResponse(200, { success: true, data: { title: "x" } }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(missingId instanceof GatewayModelsError);
    assert.equal(missingId.code, "BAD_RESPONSE");
  });
});

describe("validateCompletionInput", () => {
  it("accepts a well-formed request", () => {
    assert.deepEqual(
      validateCompletionInput({ conversationId: CONVERSATION_ID, model: MODEL, message: "hi" }),
      { conversationId: CONVERSATION_ID, model: MODEL, message: "hi" },
    );
  });

  it("rejects malformed requests without touching the network", () => {
    const bad = [
      null,
      "nope",
      [],
      {},
      { conversationId: "", model: MODEL, message: "hi" },
      { conversationId: CONVERSATION_ID, model: "gpt-4", message: "hi" },
      { conversationId: CONVERSATION_ID, model: "oicunt.model.UPPER", message: "hi" },
      { conversationId: CONVERSATION_ID, model: MODEL, message: "" },
      { conversationId: CONVERSATION_ID, model: MODEL, message: "   " },
      { conversationId: CONVERSATION_ID, model: MODEL, message: "x".repeat(MAX_USER_MESSAGE_LENGTH + 1) },
      { conversationId: CONVERSATION_ID, model: MODEL },
    ];
    for (const body of bad) {
      assert.throws(
        () => validateCompletionInput(body),
        (error) => error instanceof GatewayModelsError && error.status === 400,
      );
    }
  });
});

describe("openCompletionStream", () => {
  const input = { conversationId: CONVERSATION_ID, model: MODEL, message: "Hello" };

  it("submits only the new user message with streaming enabled", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return { status: 200, ok: true, body: "stream" };
    };
    const response = await openCompletionStream({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      input,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GATEWAY_URL}${GATEWAY_COMPLETIONS_PATH}`);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${FIXTURE_TOKEN}`);
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.stream, true);
    assert.equal(sent.exposeReasoning, false);
    assert.equal(sent.conversationId, CONVERSATION_ID);
    assert.equal(sent.model, MODEL);
    assert.equal(sent.messages.length, 1);
    assert.deepEqual(sent.messages[0], { role: "user", content: "Hello" });
    assert.equal(response.body, "stream");
  });

  it("propagates the client abort signal and maps cancellation without retry", async () => {
    const calls = [];
    const controller = new AbortController();
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      controller.abort();
      throw new DOMException("This operation was aborted", "AbortError");
    };
    const error = await openCompletionStream({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      input,
      clientSignal: controller.signal,
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.equal(calls.length, 1);
    assert.ok(calls[0].init.signal instanceof AbortSignal);
    assert.ok(error instanceof GatewayModelsError);
    assert.equal(error.code, "CLIENT_ABORTED");
  });

  it("maps gateway rejections with a single attempt", async () => {
    const calls = [];
    const error = await openCompletionStream({
      fetchFn: async (url, init) => {
        calls.push({ url, init });
        return jsonResponse(400, { success: false, error: { code: "VALIDATION_ERROR" } });
      },
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      input,
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.equal(calls.length, 1);
    assert.ok(error instanceof GatewayModelsError);
    assert.equal(error.status, 400);
  });

  it("distinguishes daily allowance exhaustion from transient rate limits", async () => {
    for (const [upstreamCode, expectedCode] of [["DAILY_LIMITED", "DAILY_LIMITED"], ["RATE_LIMITED", "RATE_LIMITED"]]) {
      const error = await openCompletionStream({
        fetchFn: async () => jsonResponse(429, { error: { code: upstreamCode } }),
        readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL, input,
      }).catch((failure) => failure);
      assert.equal(error.code, expectedCode);
      assert.equal(error.status, 429);
      if (expectedCode === "DAILY_LIMITED")
        assert.equal(error.message, "You've reached your daily message limit. Please try again after your limit resets.");
    }
  });
});

it("reads only validated daily usage from the Gateway", async () => {
  const deps = { readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL };
  const valid = { limit: 50, used: 9, remaining: 41, resetAt: "2026-12-03T00:00:00.000Z" };
  assert.deepEqual(await fetchDailyUsage({ ...deps,
    fetchFn: async (url, init) => {
      assert.equal(String(url), `${GATEWAY_URL}/api/v1/ai/usage`);
      assert.equal(init.headers.Authorization, `Bearer ${FIXTURE_TOKEN}`);
      return jsonResponse(200, { success: true, data: valid });
    },
  }), valid);
  await assert.rejects(fetchDailyUsage({ ...deps,
    fetchFn: async () => jsonResponse(200, { data: { ...valid, remaining: 50 } }),
  }), (error) => error instanceof GatewayModelsError && error.code === "BAD_RESPONSE");
});

function upstreamConversationList() {
  return {
    success: true,
    data: {
      conversations: [
        {
          id: "conv_1",
          title: "First",
          status: "active",
          messageCount: 4,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-02T00:00:00.000Z",
          pinned: true,
          tenantId: "hidden-tenant",
          userId: "hidden-user",
        },
        {
          id: "conv_2",
          title: null,
          status: "active",
          messageCount: 0,
          createdAt: "2026-01-03T00:00:00.000Z",
          updatedAt: "2026-01-03T00:00:00.000Z",
        },
      ],
      total: 2,
      hasMore: false,
      page: { limit: 20, nextCursor: null },
    },
  };
}

function upstreamMessages() {
  return {
    success: true,
    data: {
      messages: [
        {
          id: "msg_a",
          conversationId: "conv_1",
          turnId: "turn_1",
          sequenceNumber: 1,
          role: "user",
          content: "Hello",
          createdAt: "2026-01-01T00:00:01.000Z",
        },
        {
          id: "msg_b",
          conversationId: "conv_1",
          turnId: "turn_1",
          sequenceNumber: 2,
          role: "assistant",
          content: "World",
          createdAt: "2026-01-01T00:00:02.000Z",
          tokenEstimate: 3,
          metadata: { model: "hidden-model" },
        },
        {
          id: "msg_c",
          conversationId: "conv_1",
          turnId: "turn_2",
          sequenceNumber: 3,
          role: "assistant",
          content: [
            { type: "text", text: "Structured " },
            { type: "thinking", thinking: "must stay hidden" },
            { type: "text", text: "reply" },
            { type: "tool_call", id: "t", name: "n", arguments: {} },
          ],
          createdAt: "2026-01-01T00:00:03.000Z",
        },
        {
          id: "msg_empty",
          conversationId: "conv_1",
          turnId: "turn_2",
          sequenceNumber: 4,
          role: "assistant",
          content: [{ type: "image", mimeType: "image/png", data: "x" }],
          createdAt: "2026-01-01T00:00:04.000Z",
        },
      ],
      hasMore: true,
      page: { limit: 50, nextBeforeSequence: 1 },
    },
  };
}

describe("updateConversation", () => {
  it("PATCHes only the given fields and projects the server copy", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, {
        success: true,
        data: { ...upstreamConversation().data, title: "Renamed" },
      });
    };
    const base = {
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
    };

    const renamed = await updateConversation({
      ...base,
      conversationId: CONVERSATION_ID,
      title: "  Renamed  ",
    });
    assert.equal(calls[0].url, `${GATEWAY_URL}${GATEWAY_CONVERSATIONS_PATH}/${CONVERSATION_ID}`);
    assert.equal(calls[0].init.method, "PATCH");
    assert.deepEqual(JSON.parse(calls[0].init.body), { title: "Renamed" });
    assert.equal(renamed.title, "Renamed");

    const pinned = await updateConversation({
      ...base,
      conversationId: CONVERSATION_ID,
      pinned: false,
    });
    assert.deepEqual(JSON.parse(calls[1].init.body), { pinned: false });
    assert.equal(pinned.pinned, true);
  });

  it("rejects invalid updates without calling upstream", async () => {
    let calls = 0;
    const base = {
      fetchFn: async () => {
        calls += 1;
        return jsonResponse(200, upstreamConversation());
      },
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      conversationId: CONVERSATION_ID,
    };
    const bad = [
      {},
      { title: "" },
      { title: "   " },
      { title: "x".repeat(201) },
      { title: 42 },
      { pinned: "yes" },
    ];
    for (const patch of bad) {
      await assert.rejects(
        updateConversation({ ...base, ...patch }),
        (error) => error instanceof GatewayModelsError && error.status === 400,
        JSON.stringify(patch),
      );
    }
    await assert.rejects(
      updateConversation({ ...base, conversationId: "", title: "x" }),
      (error) => error instanceof GatewayModelsError && error.status === 400,
    );
    assert.equal(calls, 0);
  });

  it("maps a rejected update and unreadable replies", async () => {
    const base = {
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      conversationId: CONVERSATION_ID,
      title: "x",
    };
    const forbidden = await updateConversation({
      ...base,
      fetchFn: async () =>
        jsonResponse(404, { success: false, error: { code: "VALIDATION_ERROR" } }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(forbidden instanceof GatewayModelsError);
    assert.equal(forbidden.status, 404);
    const unreadable = await updateConversation({
      ...base,
      fetchFn: async () => jsonResponse(200, { success: true }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(unreadable instanceof GatewayModelsError);
    assert.equal(unreadable.code, "BAD_RESPONSE");
  });
});

describe("deleteConversation", () => {
  it("DELETEs the fixed path and confirms the server's answer", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, {
        success: true,
        data: { deleted: true, conversationId: CONVERSATION_ID, hard: false },
      });
    };
    const result = await deleteConversation({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      conversationId: CONVERSATION_ID,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GATEWAY_URL}${GATEWAY_CONVERSATIONS_PATH}/${CONVERSATION_ID}`);
    assert.equal(calls[0].init.method, "DELETE");
    assert.equal(calls[0].init.body, undefined);
    assert.deepEqual(result, { deleted: true, conversationId: CONVERSATION_ID });
  });

  it("never reports success on a partial or failed response", async () => {
    const base = {
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      conversationId: CONVERSATION_ID,
    };
    const partial = await deleteConversation({
      ...base,
      fetchFn: async () => jsonResponse(200, { success: true, data: { deleted: true } }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(partial instanceof GatewayModelsError);
    assert.equal(partial.code, "BAD_RESPONSE");
    const denied = await deleteConversation({
      ...base,
      fetchFn: async () =>
        jsonResponse(403, { success: false, error: { code: "FORBIDDEN" } }),
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(denied instanceof GatewayModelsError);
    assert.equal(denied.status, 403);
  });
});

describe("validateConversationId", () => {
  it("accepts server-shaped IDs and rejects the rest without network", () => {
    assert.equal(validateConversationId("conv_abc123"), "conv_abc123");
    for (const bad of ["", null, undefined, 42, {}, "x".repeat(257)]) {
      assert.throws(
        () => validateConversationId(bad),
        (error) => error instanceof GatewayModelsError && error.status === 400,
      );
    }
  });
});

describe("history pagination query validation", () => {
  it("normalizes bounded allowlisted queries and rejects duplicates or unsupported keys", () => {
    const cursor = "eyJ2IjoxLCJraW5kIjoiY29udmVyc2F0aW9ucyIsInVwZGF0ZWRBdCI6IjIwMjYtMTEtMjhUMTI6MDA6MDAuMTIzNDU2WiIsImlkIjoiY29udl8wMSJ9";
    assert.deepEqual(parseConversationPageQuery(new URLSearchParams("limit=20")), { limit: 20 });
    assert.equal(parseConversationPageQuery(new URLSearchParams(`limit=20&cursor=${cursor}`)).cursor, cursor);
    assert.deepEqual(parseMessagePageQuery(new URLSearchParams("latest=true&limit=50&beforeSequence=101")), {
      limit: 50, beforeSequence: 101,
    });
    for (const query of ["limit=2&limit=3", "limit=0", "cursor=x", "tenantId=x", "limit=101"]) {
      assert.throws(() => parseConversationPageQuery(new URLSearchParams(query)), GatewayModelsError, query);
    }
    for (const query of ["limit=50", "latest=false", "latest=true&latest=true", "latest=true&beforeSequence=0", "latest=true&offset=2"]) {
      assert.throws(() => parseMessagePageQuery(new URLSearchParams(query)), GatewayModelsError, query);
    }
  });
});

describe("listConversations", () => {
  it("forwards a fixed GET and projects safe public fields", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, upstreamConversationList());
    };
    const result = await listConversations({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GATEWAY_URL}${GATEWAY_CONVERSATIONS_PATH}?limit=20`);
    assert.equal(calls[0].init.method, "GET");
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${FIXTURE_TOKEN}`);
    assert.equal(result.conversations.length, 2);
    assert.equal(result.total, 2);
    assert.equal(result.hasMore, false);
    assert.deepEqual(Object.keys(result.conversations[0]).sort(), [
      "createdAt",
      "id",
      "messageCount",
      "pinned",
      "status",
      "title",
      "updatedAt",
    ]);
    assert.equal(result.conversations[0].pinned, true);
    assert.equal(result.conversations[1].pinned, false);
    assert.ok(!JSON.stringify(result).includes(FIXTURE_TOKEN));
    assert.ok(!JSON.stringify(result).includes("hidden-tenant"));
  });

  it("rejects malformed envelopes and maps failures", async () => {
    const base = { readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL };
    const empty = await listConversations({
      ...base,
      fetchFn: async () => jsonResponse(200, { success: true, data: {} }),
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.ok(empty instanceof GatewayModelsError);
    assert.equal(empty.code, "BAD_RESPONSE");
    const denied = await listConversations({
      ...base,
      fetchFn: async () => jsonResponse(401, { success: false }),
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.ok(denied instanceof GatewayModelsError);
    assert.equal(denied.code, "TOKEN_REJECTED");
  });
});

describe("listMessages", () => {
  it("retains confirmed usage and output-limit metadata across a history page", async () => {
    const data = upstreamMessages().data;
    const assistant = data.messages[1];
    const messages = [
      { ...assistant, metadata: { model: "oicunt.model.alpha", finishReason: "length", usage: {
        promptTokens: 0, completionTokens: 0, totalTokens: 0, usageSource: "provider",
      } } },
      { ...assistant, id: "msg_unknown", sequenceNumber: 3, metadata: { usage: {
        promptTokens: 0, completionTokens: 0, totalTokens: 0, usageSource: "unknown",
      } } },
      { ...assistant, id: "msg_invalid", sequenceNumber: 4, metadata: { usage: {
        promptTokens: 1, completionTokens: -1, totalTokens: 0, usageSource: "provider",
      } } },
    ];
    const result = await listMessages({
      fetchFn: async () => jsonResponse(200, { success: true, data: {
        messages, hasMore: true, page: { limit: 50, nextBeforeSequence: 2 },
      } }),
      readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL, conversationId: "conv_1",
    });
    assert.equal(result.messages[0].usage.totalTokens, 0);
    assert.equal(result.messages[0].finishReason, "length");
    assert.equal(result.messages[0].model, "oicunt.model.alpha");
    assert.equal(result.messages[1].usage, undefined);
    assert.equal(result.messages[2].usage, undefined);
    assert.equal(result.hasMore, true);
  });
  it("forwards exclusive boundaries and rejects legacy, nonprogressing, or out-of-bound pages", async () => {
    const base = { readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL, conversationId: "conv_1" };
    const makePage = () => upstreamMessages().data;
    for (const data of [
      { ...makePage(), page: undefined },
      { ...makePage(), page: { limit: 50, nextBeforeSequence: 2 } },
      { ...makePage(), messages: [{ ...makePage().messages[0], sequenceNumber: 101 }] },
    ]) {
      await assert.rejects(listMessages({ ...base, fetchFn: async (url) => {
        assert.equal(new URL(url).search, "?latest=true&limit=50&beforeSequence=101");
        return jsonResponse(200, { data });
      } }, { beforeSequence: 101 }), { status: 502, code: "BAD_RESPONSE" });
    }
  });
  it("encodes the ID into the fixed path and normalizes in sequence order", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, upstreamMessages());
    };
    const result = await listMessages({
      fetchFn,
      readTokenFile: async () => FIXTURE_TOKEN,
      gatewayUrl: GATEWAY_URL,
      conversationId: "conv_1",
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${GATEWAY_URL}/api/v1/ai/conversations/conv_1/messages?latest=true&limit=50`);
    assert.equal(calls[0].init.headers.Authorization, `Bearer ${FIXTURE_TOKEN}`);
    assert.equal(result.hasMore, true);
    assert.deepEqual(
      result.messages.map((m) => [m.sequenceNumber, m.role, m.content]),
      [
        [1, "user", "Hello"],
        [2, "assistant", "World"],
        [3, "assistant", "Structured reply"],
        [4, "assistant", ""],
      ],
    );
    assert.ok(!JSON.stringify(result).includes("hidden-model"));
    assert.ok(!JSON.stringify(result).includes("must stay hidden"));
    assert.ok(!JSON.stringify(result).includes(FIXTURE_TOKEN));
  });

  it("encodes special characters and rejects bad IDs before fetching", async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, { success: true, data: { messages: [], hasMore: false, page: { limit: 50, nextBeforeSequence: null } } });
    };
    const base = { fetchFn, readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL };
    await listMessages({ ...base, conversationId: "conv a/b" });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith("/api/v1/ai/conversations/conv%20a%2Fb/messages?latest=true&limit=50"));
    for (const bad of ["", null, "x".repeat(257)]) {
      await assert.rejects(
        listMessages({ ...base, conversationId: bad }),
        (error) => error instanceof GatewayModelsError && error.status === 400,
      );
    }
    assert.equal(calls.length, 1);
  });

  it("maps unknown conversations and transport failures", async () => {
    const base = { readTokenFile: async () => FIXTURE_TOKEN, gatewayUrl: GATEWAY_URL };
    const missing = await listMessages({
      ...base,
      fetchFn: async () =>
        jsonResponse(404, { success: false, error: { code: "VALIDATION_ERROR" } }),
      conversationId: "conv_missing",
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.ok(missing instanceof GatewayModelsError);
    assert.equal(missing.status, 404);
    const down = await listMessages({
      ...base,
      fetchFn: async () => {
        throw new Error("connect ECONNREFUSED");
      },
      conversationId: "conv_1",
    }).then(
      () => null,
      (failure) => failure,
    );
    assert.ok(down instanceof GatewayModelsError);
    assert.equal(down.code, "GATEWAY_UNREACHABLE");
  });
});

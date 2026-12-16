import { expect, it } from "@effect/vitest";
import {
  AnswerModel,
  ChatAnswerCleanup,
  ChatArticleContext,
  ChatCitations,
  ChatClock,
  ChatConfig,
  ChatConversationStore,
  ChatHistoryAnswerSchema,
  ChatMessageAnswerSchema,
  ChatMessageStore,
  ChatRateLimits,
  ChatRoom,
  ChatSessionsAnswerSchema,
  CustomerAlerts,
  FirstAnswerCache,
  answerModelFailure,
  emptyUsage,
  hashVisitorSecret,
  memoryChatConversations,
  memoryChatMessages,
} from "@rat-stack/core";
import type {
  ChatAnswerCleanupOperations,
  ChatArticleContextOperations,
  ChatCitationsOperations,
  ChatConversationSeed,
  ChatMessage,
  ChatMessageRole,
  ChatRateLimitOperations,
  ChatRoomMessage,
  ChatRoomOperations,
  CustomerAlertOperations,
  FirstAnswerCacheOperations,
  HandoffAlert,
  NewConversationAlert,
  NewMessageAlert,
} from "@rat-stack/core";
import { Effect, Layer, Ref, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { withCors } from "../src/server/embed-cors.js";
import { makeHelpChatRoutes } from "../src/server/help-chat-routes.js";

const NOW = 1_700_000_000;

const SITE = "https://help.hypertask.ai";

const OWNER_SECRET = "owner-test-secret";

const OTHER_SECRET = "other-test-secret";

const CITATION = {
  slug: "pricing-plans",
  title: "Pricing plans",
  url: "https://help.hypertask.ai/help/pricing-plans",
};

const ARTICLE_CONTEXT = "AVAILABLE ARTICLES:\nTitle: Pricing plans";

const StreamEventSchema = Schema.Struct({
  content: Schema.optionalKey(Schema.String),
  conversationId: Schema.String,
  error: Schema.optionalKey(Schema.String),
  fullContent: Schema.optionalKey(Schema.String),
  messageId: Schema.optionalKey(Schema.String),
  partial: Schema.optionalKey(Schema.Boolean),
  sources: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        slug: Schema.String,
        title: Schema.String,
        url: Schema.String,
      })
    )
  ),
  type: Schema.Literals(["chunk", "connected", "done", "error"]),
  visitorSecret: Schema.optionalKey(Schema.String),
});

type StreamEvent = typeof StreamEventSchema.Type;

const decodeStreamEvent = Schema.decodeUnknownEffect(
  Schema.fromJsonString(StreamEventSchema)
);

const ErrorBodySchema = Schema.Struct({ error: Schema.String });

const decodeErrorBody = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ErrorBodySchema)
);

const decodeMessageAnswer = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ChatMessageAnswerSchema)
);

const decodeHistory = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ChatHistoryAnswerSchema)
);

const decodeSessions = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ChatSessionsAnswerSchema)
);

const bodyOf = (response: Response): Effect.Effect<string> =>
  Effect.promise(() => response.text());

const payloadOf = (frame: string): string =>
  frame
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice("data: ".length))
    .join("\n");

const eventsOf = (body: string): Effect.Effect<readonly StreamEvent[]> =>
  Effect.forEach(
    body.split("\n\n").filter((frame) => frame.trim() !== ""),
    (frame) => decodeStreamEvent(payloadOf(frame)).pipe(Effect.orDie)
  );

const messageRequest = (body: string, evalToken?: string): Request => {
  const headers = new Headers({ "content-type": "application/json" });

  if (evalToken !== undefined) {
    headers.set("x-eval-token", evalToken);
  }

  return new Request(`${SITE}/api/chat/message`, {
    body,
    headers,
    method: "POST",
  });
};

const readRequest = (input: {
  readonly authorization?: string | undefined;
  readonly path: string;
}): Request => {
  const headers = new Headers();

  if (input.authorization !== undefined) {
    headers.set("authorization", input.authorization);
  }

  return new Request(`${SITE}${input.path}`, { headers });
};

const chatSeed = ({
  id,
  ...overrides
}: Partial<ChatConversationSeed> & {
  readonly id: string;
}): ChatConversationSeed => ({
  archived: false,
  createdAt: NOW - 100,
  email: undefined,
  hasAccount: "unknown",
  id,
  isEval: false,
  name: undefined,
  profileCompleted: false,
  status: "bot",
  updatedAt: NOW - 100,
  visitorId: "visitor-1",
  visitorSecretHash: undefined,
  ...overrides,
});

const storedMessage = (input: {
  readonly content: string;
  readonly conversationId: string;
  readonly createdAt?: number | undefined;
  readonly id: string;
  readonly role?: ChatMessageRole | undefined;
}): ChatMessage => ({
  content: input.content,
  conversationId: input.conversationId,
  createdAt: input.createdAt ?? NOW,
  id: input.id,
  role: input.role ?? "user",
});

interface ScriptedAnswer {
  readonly pieces: readonly string[];
}

interface StackInput {
  readonly answers?: readonly ScriptedAnswer[] | undefined;
  readonly chats?: readonly ChatConversationSeed[] | undefined;
  readonly evalSecret?: string | undefined;
  readonly limitChat?: boolean | undefined;
  readonly limitNewConversation?: boolean | undefined;
  readonly messages?: readonly ChatMessage[] | undefined;
}

const scriptedAnswerModel = (answers: readonly ScriptedAnswer[]) =>
  Effect.gen(function* buildScriptedAnswerModel() {
    const remaining = yield* Ref.make(answers);
    const calls = yield* Ref.make(0);

    const stream: AnswerModel["Service"]["stream"] = (_request, onText) =>
      Effect.gen(function* streamScriptedAnswer() {
        const held = yield* Ref.get(remaining);
        const [answer, ...rest] = held;

        yield* Ref.set(remaining, rest);
        yield* Ref.update(calls, (count) => count + 1);

        if (answer === undefined) {
          return yield* Effect.fail(
            answerModelFailure.AnswerRefused({ detail: "no script", status: 0 })
          );
        }

        yield* Effect.forEach(answer.pieces, (piece) => onText(piece), {
          discard: true,
        });

        return {
          stopReason: "end_turn",
          thinkingTokens: 0,
          usage: emptyUsage(),
        };
      });

    return { calls: Ref.get(calls), operations: { stream } };
  });

const buildStack = (input: StackInput = {}) =>
  Effect.gen(function* buildHelpChatStack() {
    const conversations = yield* memoryChatConversations(input.chats ?? []);
    const transcript = yield* memoryChatMessages(input.messages ?? []);

    const model = yield* scriptedAnswerModel(
      input.answers ?? [{ pieces: ["An answer."] }]
    );

    const charged = yield* Ref.make<readonly string[]>([]);
    const room = yield* Ref.make<readonly ChatRoomMessage[]>([]);
    const newMessages = yield* Ref.make<readonly NewMessageAlert[]>([]);

    const newConversations = yield* Ref.make<readonly NewConversationAlert[]>(
      []
    );

    const handoffs = yield* Ref.make<readonly HandoffAlert[]>([]);
    const cleaned = yield* Ref.make<readonly string[]>([]);

    const cleanup: ChatAnswerCleanupOperations = {
      clean: ({ text }) =>
        Ref.update(cleaned, (held) => [...held, text]).pipe(Effect.as(text)),
    };

    const articles: ChatArticleContextOperations = {
      forQuestion: () => Effect.succeed(ARTICLE_CONTEXT),
    };

    const citations: ChatCitationsOperations = {
      sourcesFor: () => Effect.succeed([CITATION]),
    };

    const rateLimits: ChatRateLimitOperations = {
      limitChat: (key) =>
        Ref.update(charged, (held) => [...held, `chat:${key}`]).pipe(
          Effect.as({ success: input.limitChat ?? true })
        ),
      limitNewConversation: (key) =>
        Ref.update(charged, (held) => [...held, `new:${key}`]).pipe(
          Effect.as({ success: input.limitNewConversation ?? true })
        ),
    };

    const roomOperations: ChatRoomOperations = {
      visitorMessage: (message) =>
        Ref.update(room, (held) => [...held, message]),
    };

    const alerts: CustomerAlertOperations = {
      handoffRequested: (alert) =>
        Ref.update(handoffs, (held) => [...held, alert]).pipe(Effect.as(true)),
      newConversation: (alert) =>
        Ref.update(newConversations, (held) => [...held, alert]).pipe(
          Effect.as(true)
        ),
      newMessage: (alert) =>
        Ref.update(newMessages, (held) => [...held, alert]).pipe(
          Effect.as(true)
        ),
    };

    const cache: FirstAnswerCacheOperations = {
      lookup: () => Effect.undefined,
      save: () => Effect.void,
    };

    const layer = Layer.mergeAll(
      SecureRandom.layerWebCrypto,
      ChatConfig.configLayer({
        adminPassword: "",
        evalIngestSecret: input.evalSecret ?? "",
      }),
      Layer.succeed(ChatClock, { now: Effect.succeed(NOW) }),
      Layer.succeed(ChatConversationStore, conversations.operations),
      Layer.succeed(ChatMessageStore, transcript.operations),
      Layer.succeed(AnswerModel, model.operations),
      Layer.succeed(ChatAnswerCleanup, cleanup),
      Layer.succeed(ChatArticleContext, articles),
      Layer.succeed(ChatCitations, citations),
      Layer.succeed(ChatRateLimits, rateLimits),
      Layer.succeed(ChatRoom, roomOperations),
      Layer.succeed(CustomerAlerts, alerts),
      Layer.succeed(FirstAnswerCache, cache)
    );

    return {
      alerts: {
        handoffs: Ref.get(handoffs),
        newConversations: Ref.get(newConversations),
        newMessages: Ref.get(newMessages),
      },
      charged: Ref.get(charged),
      cleaned: Ref.get(cleaned),
      conversations,
      messages: transcript.messages,
      modelCalls: model.calls,
      room: Ref.get(room),
      routes: makeHelpChatRoutes(layer),
      transcript: transcript.operations,
    };
  });

it.effect("streams answer chunks as SSE from POST /api/chat/message", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack({
      answers: [{ pieces: ["Pro is ", "$16 per ", "user."] }],
    });

    const response = yield* stack.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "How much is Pro?", visitorId: "visitor-1" })
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-cache");

    const events = yield* eventsOf(yield* bodyOf(response));

    expect(events.map((event) => event.type)).toEqual([
      "connected",
      "chunk",
      "chunk",
      "chunk",
      "done",
    ]);
    expect(
      events
        .filter((event) => event.type === "chunk")
        .map((event) => event.content ?? "")
        .join("")
    ).toBe("Pro is $16 per user.");
    expect(events.at(-1)?.fullContent).toBe("Pro is $16 per user.");
    expect(events.at(-1)?.sources).toEqual([CITATION]);
    expect(yield* stack.modelCalls).toBe(1);
    expect(
      (yield* stack.messages).map((message) => [message.role, message.content])
    ).toEqual([
      ["user", "How much is Pro?"],
      ["bot", "Pro is $16 per user."],
    ]);
  })
);

it.effect("issues one visitor secret and stores only its hash", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack();

    const response = yield* stack.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "Hello", visitorId: "visitor-1" })
      )
    );

    const events = yield* eventsOf(yield* bodyOf(response));
    const [connected] = events;
    const secret = connected?.visitorSecret ?? "";
    const conversationId = connected?.conversationId ?? "";
    const hash = yield* hashVisitorSecret(secret);

    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(
      yield* stack.conversations.operations.readAsVisitor({
        id: conversationId,
        secretHash: hash,
      })
    ).toMatchObject({ id: conversationId });
    expect(
      yield* stack.conversations.operations.readAsVisitor({
        id: conversationId,
        secretHash: secret,
      })
    ).toBeUndefined();
  })
);

it.effect("rejects a rate-limited message before it is stored", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack({ limitChat: false });

    const response = yield* stack.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "Blocked", visitorId: "visitor-1" })
      )
    );

    const body = yield* decodeErrorBody(yield* bodyOf(response));

    expect(response.status).toBe(429);
    expect(body).toEqual({ error: "Too many requests. Please slow down." });
    expect(yield* stack.conversations.conversations).toEqual([]);
    expect(yield* stack.messages).toEqual([]);
    expect(yield* stack.modelCalls).toBe(0);
  })
);

it.effect("rejects a new conversation over the per-minute limit", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack({ limitNewConversation: false });

    const response = yield* stack.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "Hello", visitorId: "visitor-1" })
      )
    );

    const body = yield* decodeErrorBody(yield* bodyOf(response));

    expect(response.status).toBe(429);
    expect(body).toEqual({
      error: "Too many new conversations. Please try again later.",
    });
    expect(yield* stack.conversations.conversations).toEqual([]);
  })
);

it.effect("answers a human conversation without calling the model", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack({
      chats: [
        chatSeed({
          email: "ada@example.com",
          id: "conv-human",
          name: "Ada",
          status: "human",
        }),
      ],
    });

    const response = yield* stack.routes.answerMessage(
      messageRequest(
        JSON.stringify({
          conversationId: "conv-human",
          message: "  Are you there?  ",
        })
      )
    );

    const body = yield* decodeMessageAnswer(yield* bodyOf(response));
    const stored = yield* stack.messages;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(body).toEqual({
      conversationId: "conv-human",
      message: "Message sent",
      status: "human",
    });
    expect(yield* stack.modelCalls).toBe(0);
    expect(stored.map((message) => [message.role, message.content])).toEqual([
      ["user", "Are you there?"],
    ]);
    expect(yield* stack.room).toEqual([
      {
        content: "Are you there?",
        conversationId: "conv-human",
        messageId: stored[0]?.id,
      },
    ]);
    expect(yield* stack.alerts.newMessages).toHaveLength(1);
  })
);

it.effect(
  "answers a handoff-requested conversation without calling the model",
  () =>
    Effect.gen(function* runScenario() {
      const stack = yield* buildStack({
        chats: [chatSeed({ id: "conv-handoff", status: "handoff_requested" })],
      });

      const response = yield* stack.routes.answerMessage(
        messageRequest(
          JSON.stringify({
            conversationId: "conv-handoff",
            message: "Anyone?",
          })
        )
      );

      const body = yield* decodeMessageAnswer(yield* bodyOf(response));

      expect(response.status).toBe(200);
      expect(body).toEqual({
        conversationId: "conv-handoff",
        message: "Message sent",
        status: "handoff_requested",
      });
      expect(yield* stack.modelCalls).toBe(0);
    })
);

it.effect("marks a new conversation as eval only for a matching token", () =>
  Effect.gen(function* runScenario() {
    const marked = yield* buildStack({ evalSecret: "eval-test-secret" });

    const markedResponse = yield* marked.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "Replay", visitorId: "visitor-1" }),
        "eval-test-secret"
      )
    );

    yield* bodyOf(markedResponse);

    expect(yield* marked.conversations.conversations).toMatchObject([
      { isEval: true },
    ]);

    const unmarked = yield* buildStack({ evalSecret: "eval-test-secret" });

    const unmarkedResponse = yield* unmarked.routes.answerMessage(
      messageRequest(
        JSON.stringify({ message: "Replay", visitorId: "visitor-1" }),
        "wrong-token"
      )
    );

    yield* bodyOf(unmarkedResponse);

    expect(yield* unmarked.conversations.conversations).toMatchObject([
      { isEval: false },
    ]);
  })
);

it.effect("refuses malformed JSON and a message with no text", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* buildStack();

    const malformed = yield* stack.routes.answerMessage(
      messageRequest("not json")
    );

    const blank = yield* stack.routes.answerMessage(
      messageRequest(JSON.stringify({ message: "   " }))
    );

    expect(malformed.status).toBe(400);
    expect(yield* decodeErrorBody(yield* bodyOf(malformed))).toEqual({
      error: "Invalid request body",
    });
    expect(blank.status).toBe(400);
    expect(yield* decodeErrorBody(yield* bodyOf(blank))).toEqual({
      error: "Message or image is required",
    });
  })
);

it.effect("keeps history and session reads inside the visitor secret", () =>
  Effect.gen(function* runScenario() {
    const ownerHash = yield* hashVisitorSecret(OWNER_SECRET);
    const otherHash = yield* hashVisitorSecret(OTHER_SECRET);

    const stack = yield* buildStack({
      chats: [
        chatSeed({
          id: "conv-owned",
          updatedAt: NOW - 20,
          visitorId: "visitor-1",
          visitorSecretHash: ownerHash,
        }),
        chatSeed({
          id: "conv-other",
          updatedAt: NOW - 30,
          visitorId: "visitor-2",
          visitorSecretHash: otherHash,
        }),
      ],
      messages: [
        storedMessage({
          content: "first question",
          conversationId: "conv-owned",
          createdAt: NOW - 60,
          id: "msg-1",
          role: "user",
        }),
        storedMessage({
          content: "An answer.",
          conversationId: "conv-owned",
          createdAt: NOW - 50,
          id: "msg-2",
          role: "bot",
        }),
        storedMessage({
          content: "other visitor note",
          conversationId: "conv-other",
          createdAt: NOW - 40,
          id: "msg-3",
          role: "user",
        }),
      ],
    });

    const ownerHistory = yield* stack.routes.answerHistory(
      readRequest({
        authorization: `Bearer ${OWNER_SECRET}`,
        path: "/api/chat/history/conv-owned",
      }),
      "conv-owned"
    );

    expect(ownerHistory.status).toBe(200);
    expect(yield* decodeHistory(yield* bodyOf(ownerHistory))).toEqual({
      messages: [
        {
          content: "first question",
          created_at: NOW - 60,
          id: "msg-1",
          role: "user",
        },
        {
          content: "An answer.",
          created_at: NOW - 50,
          id: "msg-2",
          role: "bot",
        },
      ],
      status: "bot",
    });

    const otherHistory = yield* stack.routes.answerHistory(
      readRequest({
        authorization: `Bearer ${OTHER_SECRET}`,
        path: "/api/chat/history/conv-owned",
      }),
      "conv-owned"
    );

    const anonymousHistory = yield* stack.routes.answerHistory(
      readRequest({ path: "/api/chat/history/conv-owned" }),
      "conv-owned"
    );

    expect(otherHistory.status).toBe(403);
    expect(yield* decodeErrorBody(yield* bodyOf(otherHistory))).toEqual({
      error: "Forbidden",
    });
    expect(anonymousHistory.status).toBe(401);
    expect(yield* decodeErrorBody(yield* bodyOf(anonymousHistory))).toEqual({
      error: "Unauthorized",
    });

    const ownerSessions = yield* stack.routes.answerSession(
      readRequest({
        authorization: `Bearer ${OWNER_SECRET}`,
        path: "/api/chat/session?visitorId=visitor-1",
      })
    );

    expect(ownerSessions.status).toBe(200);
    expect(
      (yield* decodeSessions(yield* bodyOf(ownerSessions))).sessions.map(
        (session) => session.id
      )
    ).toEqual(["conv-owned"]);

    const otherSessions = yield* stack.routes.answerSession(
      readRequest({
        authorization: `Bearer ${OTHER_SECRET}`,
        path: "/api/chat/session?visitorId=visitor-1",
      })
    );

    const missingVisitor = yield* stack.routes.answerSession(
      readRequest({
        authorization: `Bearer ${OWNER_SECRET}`,
        path: "/api/chat/session",
      })
    );

    expect(otherSessions.status).toBe(403);
    expect(missingVisitor.status).toBe(400);
    expect(yield* decodeErrorBody(yield* bodyOf(missingVisitor))).toEqual({
      error: "visitorId is required",
    });
  })
);

it.effect("applies CORS headers around chat route responses", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* makeStack({});

    const messageRequestWithOrigin = new Request(`${SITE}/api/chat/message`, {
      body: "not json",
      headers: {
        "content-type": "application/json",
        origin: "https://hypertask.ai",
      },
      method: "POST",
    });

    const answered = withCors(
      messageRequestWithOrigin,
      yield* stack.routes.answerMessage(messageRequestWithOrigin)
    );

    expect(answered.status).toBe(400);
    expect(answered.headers.get("access-control-allow-origin")).toBe(
      "https://hypertask.ai"
    );

    const sessionRequestWithOrigin = new Request(
      `${SITE}/api/chat/session?visitorId=visitor-1`,
      {
        headers: { origin: "https://docs.hypertask.ai" },
      }
    );

    const sessionResponse = withCors(
      sessionRequestWithOrigin,
      yield* stack.routes.answerSession(sessionRequestWithOrigin)
    );

    expect(sessionResponse.status).toBe(401);
    expect(sessionResponse.headers.get("access-control-allow-origin")).toBe(
      "https://docs.hypertask.ai"
    );
  })
);

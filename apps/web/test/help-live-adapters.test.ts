import { describe, expect, it } from "@effect/vitest";
import {
  AnswerModel,
  ChatAnswerCleanup,
  ChatArticleContext,
  ChatCitations,
  ChatConfig,
  ChatRateLimits,
  ChatRoom,
  ChatRoomClock,
  CustomerAlerts,
  HAIKU_MODEL,
  HandoffEmail,
} from "@rat-stack/core";
import type { HandoffEmailMessage } from "@rat-stack/core";
import { Effect, Option, Predicate, Ref, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  cloudflareRateLimitsLayer,
  durableChatRoomLayer,
  helpLiveRuntimeEnvSchema,
  makeLiveHelpRuntimeLayers,
  recordedArticleCitationsLayer,
  recordedArticleContextLayer,
  resendHandoffEmailOperations,
} from "../src/server/help-live-adapters.js";
import type {
  CloudflareDurableObjectNamespace,
  CloudflareDurableObjectStub,
  CloudflareRateLimiter,
} from "../src/server/help-live-adapters.js";

interface CapturedRequest {
  readonly body: string;
  readonly header: Record<string, string>;
  readonly method: string;
  readonly url: string;
}

interface LimiterStub {
  readonly calls: readonly string[];
  readonly limiter: CloudflareRateLimiter;
}

const handoffMessage: HandoffEmailMessage = {
  conversationId: "conv-1",
  from: "Hypertask Help <help@hypertask.ai>",
  replyTo: "ada@example.com",
  subject: "Help chat: ada@example.com - Billing question",
  text: "Visitor email: ada@example.com\nConversation id: conv-1\n\nuser: Where is my invoice?",
  to: "help@hypertask.ai",
};

const validEnvBase = {
  ANTHROPIC_API_KEY: "test-anthropic-key",
  ANTHROPIC_MODEL: HAIKU_MODEL,
  CLOUDFLARE_ACCOUNT_ID: "test-account-id",
};

const ResendPayloadSchema = Schema.Struct({
  from: Schema.String,
  reply_to: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  to: Schema.String,
});

const decodeResendPayload = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ResendPayloadSchema)
);

const RoomFrameSchema = Schema.Struct({
  content: Schema.String,
  id: Schema.String,
  role: Schema.Literal("user"),
  timestamp: Schema.Finite,
});

const decodeRoomFrame = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RoomFrameSchema)
);

const limiterOf = (success: boolean): LimiterStub => {
  const calls: string[] = [];

  return {
    calls,
    limiter: {
      limit: (options) => {
        calls.push(options.key);

        return Promise.resolve({ success });
      },
    },
  };
};

const capturingHttpClient = (
  captured: Ref.Ref<readonly CapturedRequest[]>,
  status: number
): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    Effect.gen(function* captureHttpRequest() {
      const { body } = request;

      const bytes = Predicate.isTagged(body, "Uint8Array")
        ? body.body
        : new Uint8Array();

      yield* Ref.update(captured, (all) => [
        ...all,
        {
          body: new TextDecoder().decode(bytes),
          header: request.headers,
          method: request.method,
          url: request.url,
        },
      ]);

      return HttpClientResponse.fromWeb(
        request,
        new Response("{}", { status })
      );
    })
  );

const unreachableHttpClient: HttpClient.HttpClient = HttpClient.make(() =>
  Effect.die("Resend is unreachable")
);

describe("live Cloudflare Help adapters", () => {
  it.effect(
    "allows and rejects chat and new conversation limits through the Cloudflare bindings",
    () =>
      Effect.gen(function* limitThroughBindings() {
        const allowedChat = limiterOf(true);
        const allowedNew = limiterOf(true);

        const allowedLayer = cloudflareRateLimitsLayer({
          CHAT_LIMITER: allowedChat.limiter,
          NEW_CONV_LIMITER: allowedNew.limiter,
        });

        const allowed = yield* Effect.gen(function* useAllowedLimits() {
          const limits = yield* ChatRateLimits;
          const chat = yield* limits.limitChat("203.0.113.7");
          const fresh = yield* limits.limitNewConversation("203.0.113.7");

          return { chat, fresh };
        }).pipe(Effect.provide(allowedLayer));

        expect(allowed).toEqual({
          chat: { success: true },
          fresh: { success: true },
        });
        expect(allowedChat.calls).toEqual(["203.0.113.7"]);
        expect(allowedNew.calls).toEqual(["203.0.113.7"]);

        const rejectedChat = limiterOf(false);
        const rejectedNew = limiterOf(false);

        const blockedLayer = cloudflareRateLimitsLayer({
          CHAT_LIMITER: rejectedChat.limiter,
          NEW_CONV_LIMITER: rejectedNew.limiter,
        });

        const blocked = yield* Effect.gen(function* useBlockedLimits() {
          const limits = yield* ChatRateLimits;
          const chat = yield* limits.limitChat("203.0.113.7");
          const fresh = yield* limits.limitNewConversation("203.0.113.7");

          return { chat, fresh };
        }).pipe(Effect.provide(blockedLayer));

        expect(blocked).toEqual({
          chat: { success: false },
          fresh: { success: false },
        });
        expect(rejectedChat.calls).toEqual(["203.0.113.7"]);
        expect(rejectedNew.calls).toEqual(["203.0.113.7"]);
      })
  );

  it.effect(
    "serves bundled Help articles and valid help URLs for real questions",
    () =>
      Effect.gen(function* readBundledHelpArticles() {
        const context = yield* Effect.gen(function* askArticleContext() {
          const articles = yield* ChatArticleContext;

          return yield* articles.forQuestion("change my plan");
        }).pipe(Effect.provide(recordedArticleContextLayer));

        expect(context).toContain(
          "AVAILABLE ARTICLES (ONLY link to these - do NOT invent other URLs):"
        );
        expect(context).toContain("Slug: pricing-plans");
        expect(context).toContain(
          "Title: Hypertask pricing, free trial and Free plan limits"
        );
        expect(context).toContain(
          "URL: https://help.hypertask.ai/help/pricing-plans"
        );

        const empty = yield* Effect.gen(function* askEmptyArticleContext() {
          const articles = yield* ChatArticleContext;

          return yield* articles.forQuestion("zzzqx");
        }).pipe(Effect.provide(recordedArticleContextLayer));

        expect(empty).toContain("AVAILABLE ARTICLES: None found.");

        const linked = yield* Effect.gen(function* askLinkedCitations() {
          const citations = yield* ChatCitations;

          return yield* citations.sourcesFor(
            "See [Hypertask pricing](https://help.hypertask.ai/help/pricing-plans) and https://help.hypertask.ai/help/pricing-plans."
          );
        }).pipe(Effect.provide(recordedArticleCitationsLayer));

        expect(linked).toEqual([
          {
            slug: "pricing-plans",
            title: "Hypertask pricing, free trial and Free plan limits",
            url: "https://help.hypertask.ai/help/pricing-plans",
          },
        ]);

        const titled = yield* Effect.gen(function* askTitledCitations() {
          const citations = yield* ChatCitations;

          return yield* citations.sourcesFor(
            "The article Hypertask pricing, free trial and Free plan limits explains plan changes."
          );
        }).pipe(Effect.provide(recordedArticleCitationsLayer));

        expect(titled).toEqual(linked);

        const withoutSources = yield* Effect.gen(
          function* askMissingCitations() {
            const citations = yield* ChatCitations;

            return yield* citations.sourcesFor("No links here.");
          }
        ).pipe(Effect.provide(recordedArticleCitationsLayer));

        expect(withoutSources).toEqual([]);
      })
  );

  it.effect(
    "sends the Resend handoff email payload with the Bearer token",
    () =>
      Effect.gen(function* sendResendEmail() {
        const captured = yield* Ref.make<readonly CapturedRequest[]>([]);

        const operations = resendHandoffEmailOperations({
          apiKey: "resend-test-key",
          client: capturingHttpClient(captured, 200),
        });

        const delivered = yield* operations.deliver(handoffMessage);
        const requests = yield* Ref.get(captured);

        expect(delivered).toBe(true);
        expect(requests).toHaveLength(1);

        const [request] = requests;

        if (request === undefined) {
          throw new Error("The Resend request was not captured.");
        }

        expect(request.url).toBe("https://api.resend.com/emails");
        expect(request.method).toBe("POST");
        expect(request.header.authorization).toBe("Bearer resend-test-key");
        expect(request.header["content-type"]).toBe("application/json");

        const payload = yield* decodeResendPayload(request.body);

        expect(payload).toEqual({
          from: handoffMessage.from,
          reply_to: handoffMessage.replyTo,
          subject: handoffMessage.subject,
          text: handoffMessage.text,
          to: handoffMessage.to,
        });
      })
  );

  it.effect(
    "returns false when the Resend key is missing or the request fails",
    () =>
      Effect.gen(function* refuseResendDelivery() {
        const captured = yield* Ref.make<readonly CapturedRequest[]>([]);
        const client = capturingHttpClient(captured, 200);
        const missing = resendHandoffEmailOperations({ client });
        const empty = resendHandoffEmailOperations({ apiKey: "", client });

        expect(yield* missing.deliver(handoffMessage)).toBe(false);
        expect(yield* empty.deliver(handoffMessage)).toBe(false);
        expect(yield* Ref.get(captured)).toEqual([]);

        const failureCaptured = yield* Ref.make<readonly CapturedRequest[]>([]);

        const failed = resendHandoffEmailOperations({
          apiKey: "resend-test-key",
          client: capturingHttpClient(failureCaptured, 500),
        });

        expect(yield* failed.deliver(handoffMessage)).toBe(false);

        const unreachable = resendHandoffEmailOperations({
          apiKey: "resend-test-key",
          client: unreachableHttpClient,
        });

        expect(yield* unreachable.deliver(handoffMessage)).toBe(false);
      })
  );

  it("accepts only claude-haiku-5-5 in the runtime env schema", () => {
    const decodeEnv = Schema.decodeUnknownOption(helpLiveRuntimeEnvSchema);

    expect(Option.isSome(decodeEnv({ ...validEnvBase }))).toBe(true);
    expect(
      Option.isNone(
        decodeEnv({
          ...validEnvBase,
          ANTHROPIC_MODEL: "claude-sonnet-4-5",
        })
      )
    ).toBe(true);

    const { limiter } = limiterOf(true);

    expect(() =>
      makeLiveHelpRuntimeLayers({
        ANTHROPIC_API_KEY: "test-anthropic-key",
        ANTHROPIC_MODEL: "claude-opus-4-1",
        CHAT_LIMITER: limiter,
        CLOUDFLARE_ACCOUNT_ID: "test-account-id",
        NEW_CONV_LIMITER: limiter,
      })
    ).toThrow(/claude-haiku-5-5/u);

    expect(() =>
      makeLiveHelpRuntimeLayers({
        ANTHROPIC_API_KEY: "test-anthropic-key",
        CHAT_LIMITER: limiter,
        CLOUDFLARE_ACCOUNT_ID: "test-account-id",
        NEW_CONV_LIMITER: limiter,
      })
    ).toThrow(/claude-haiku-5-5/u);
  });

  it.effect(
    "forwards visitor messages to the bound ChatRoom durable object",
    () =>
      Effect.gen(function* forwardToChatRoom() {
        const requests: Request[] = [];
        const roomNames: string[] = [];
        const roomIds: string[] = [];

        const namespace: CloudflareDurableObjectNamespace<string> = {
          get: (id) => {
            roomIds.push(id);

            const stub: CloudflareDurableObjectStub = {
              fetch: (request) => {
                requests.push(request);

                return Promise.resolve(
                  Response.json({ recipients: 0, success: true })
                );
              },
            };

            return stub;
          },
          idFromName: (name) => {
            roomNames.push(name);

            return name;
          },
        };

        const room = yield* ChatRoom.pipe(
          Effect.provide(durableChatRoomLayer(namespace))
        );

        yield* room
          .visitorMessage({
            content: "Hi",
            conversationId: "conv-1",
            messageId: "msg-1",
          })
          .pipe(
            Effect.provideService(ChatRoomClock, {
              now: Effect.succeed(1000),
            })
          );

        expect(requests).toHaveLength(1);

        const [request] = requests;

        if (request === undefined) {
          throw new Error("The ChatRoom stub received no request.");
        }

        const body = yield* Effect.promise(() => request.text());
        const frame = yield* decodeRoomFrame(body);

        expect(frame).toEqual({
          content: "Hi",
          id: "msg-1",
          role: "user",
          timestamp: 1000,
        });
        expect(request.method).toBe("POST");
        expect(new URL(request.url).pathname).toBe("/broadcast");
        expect(roomNames).toEqual(["conv-1"]);
        expect(roomIds).toEqual(["conv-1"]);
      })
  );

  it.effect("degrades safely when CHAT_ROOM is unbound or unreachable", () =>
    Effect.gen(function* degradeChatRoom() {
      const unbound = yield* ChatRoom.pipe(
        Effect.provide(durableChatRoomLayer())
      );

      const sent = yield* unbound
        .visitorMessage({
          content: "Hi",
          conversationId: "conv-1",
          messageId: "msg-1",
        })
        .pipe(Effect.as(true));

      expect(sent).toBe(true);

      const failing: CloudflareDurableObjectNamespace<string> = {
        get: () => ({
          fetch: () => Promise.reject(new Error("ChatRoom is unreachable")),
        }),
        idFromName: (name) => name,
      };

      const degraded = yield* ChatRoom.pipe(
        Effect.provide(durableChatRoomLayer(failing))
      );

      const survived = yield* degraded
        .visitorMessage({
          content: "Hi",
          conversationId: "conv-1",
          messageId: "msg-1",
        })
        .pipe(Effect.as(true));

      expect(survived).toBe(true);
    })
  );

  it.effect(
    "composes the live runtime services when the Haiku model is configured",
    () => {
      const env = {
        ...validEnvBase,
        CHAT_LIMITER: limiterOf(true).limiter,
        NEW_CONV_LIMITER: limiterOf(true).limiter,
      };

      const layer = makeLiveHelpRuntimeLayers(env);

      return Effect.gen(function* useComposedRuntime() {
        const outcome = yield* Effect.gen(function* useLiveServices() {
          const alerts = yield* CustomerAlerts;
          const model = yield* AnswerModel;
          const limits = yield* ChatRateLimits;
          const articles = yield* ChatArticleContext;
          const citations = yield* ChatCitations;
          const config = yield* ChatConfig;
          const cleanup = yield* ChatAnswerCleanup;
          const email = yield* HandoffEmail;
          const room = yield* ChatRoom;
          const chat = yield* limits.limitChat("203.0.113.7");
          const context = yield* articles.forQuestion("change my plan");

          const sources = yield* citations.sourcesFor(
            "See https://help.hypertask.ai/help/pricing-plans"
          );

          const cleaned = yield* cleanup.clean({
            conversationId: "conv-1",
            text: "Costs $16. [PROFILE_NAME: Ada] [PROFILE_EMAIL: ada@example.com] [PROFILE_ACCOUNT: paid] [HANDOFF]",
          });

          yield* room.visitorMessage({
            content: "Hi",
            conversationId: "conv-1",
            messageId: "msg-1",
          });

          const delivered = yield* email.deliver(handoffMessage);

          const alerted = yield* alerts.newConversation({
            conversationId: "conv-1",
            isEval: true,
            message: "Hi",
          });

          return {
            alerted,
            chat,
            citations: sources,
            cleaned,
            config,
            context,
            delivered,
            model,
          };
        }).pipe(Effect.provide(layer));

        expect(outcome.alerted).toBe(false);
        expect(outcome.chat).toEqual({ success: true });
        expect(outcome.citations.map((source) => source.slug)).toEqual([
          "pricing-plans",
        ]);
        expect(outcome.cleaned).toBe("Costs $16.");
        expect(outcome.config.adminPassword).toBe("");
        expect(outcome.config.evalIngestSecret).toBe("");
        expect(outcome.context).toContain(
          "https://help.hypertask.ai/help/pricing-plans"
        );
        expect(outcome.delivered).toBe(false);
        expect(outcome.model).toBeDefined();
      });
    }
  );
});

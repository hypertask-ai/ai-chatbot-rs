import { describe, expect, it } from "@effect/vitest";
import {
  AnswerModel,
  ChatAnswerCleanup,
  ChatArticleContext,
  ChatCitations,
  ChatClock,
  ChatConfig,
  ChatConversationStore,
  ChatMessageStore,
  ChatRateLimits,
  ChatRoom,
  CustomerAlerts,
  FirstAnswerCache,
  emptyUsage,
  hashVisitorSecret,
  memoryChatConversations,
  memoryChatMessages,
} from "@rat-stack/core";
import type {
  ChatAnswerCleanupOperations,
  ChatArticleContextOperations,
  ChatCitationsOperations,
  ChatClockValue,
  ChatConversationOperations,
  ChatConversationSeed,
  ChatMessageOperations,
  ChatRateLimitOperations,
  ChatRoomOperations,
  CustomerAlertOperations,
  FirstAnswerCacheOperations,
  HandoffEmailOperations,
} from "@rat-stack/core";
import type {
  AdminConversationOperations,
  AdminInboxRowValue,
} from "@rat-stack/core/admin-conversation-store";
import { Effect, Layer, Option } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Base64Url } from "effect/encoding";
import type { DocumentAssets } from "foldkit/experimental/server";

import { makeHelpLiveRouter } from "../src/server/help-live-router.js";
import type { HelpLiveRouter } from "../src/server/help-live-router.js";

const SITE = "https://help.hypertask.ai";

const NOW = 1_700_000_000;

const ADMIN_PASSWORD = "admin-test-password";

const VISITOR_SECRET = "visitor-test-secret";

const TEAM_DOMAIN = "team.example.test";

const ORIGIN = `https://${TEAM_DOMAIN}`;

const AUDIENCE = "aud-help-live-test";

const KEY_ID = "test-signing-key";

const UNAUTHORIZED_BODY = '{"error":"Unauthorized"}';

const adminAssets: DocumentAssets = {
  entryScript: "/assets/admin.js",
  modulePreloads: [],
  stylesheets: ["/assets/admin.css"],
};

interface SigningKeys {
  readonly privateKey: CryptoKey;
  readonly publicJwk: JsonWebKey;
}

interface TestClaims {
  readonly aud?: string;
  readonly exp?: number;
  readonly iss?: string;
}

const RSA_KEYGEN: RsaHashedKeyGenParams = {
  hash: "SHA-256",
  modulusLength: 2048,
  name: "RSASSA-PKCS1-v1_5",
  publicExponent: new Uint8Array([1, 0, 1]),
};

const encoder = new TextEncoder();

const makeSigningKeys = Effect.gen(function* makeKeys() {
  const pair = yield* Effect.promise(() =>
    crypto.subtle.generateKey(RSA_KEYGEN, true, ["sign", "verify"])
  );

  const publicJwk = yield* Effect.promise(() =>
    crypto.subtle.exportKey("jwk", pair.publicKey)
  );

  return { privateKey: pair.privateKey, publicJwk };
});

const fetchJwksOf = (keys: SigningKeys) => () =>
  Effect.succeed({
    keys: [
      {
        e: keys.publicJwk.e ?? "",
        kid: KEY_ID,
        kty: "RSA",
        n: keys.publicJwk.n ?? "",
      },
    ],
  });

const signJwt = (keys: SigningKeys, claims: TestClaims) =>
  Effect.gen(function* signAccessToken() {
    const header = Base64Url.encode(
      JSON.stringify({ alg: "RS256", kid: KEY_ID })
    );

    const payload = Base64Url.encode(JSON.stringify(claims));

    const signature = yield* Effect.promise(() =>
      crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        keys.privateKey,
        encoder.encode(`${header}.${payload}`)
      )
    );

    return `${header}.${payload}.${Base64Url.encode(new Uint8Array(signature))}`;
  });

const INBOX_ROW: AdminInboxRowValue = {
  archived: 0,
  created_at: 900,
  has_hypertask_account: "paid",
  id: "conv-admin-1",
  is_eval: 0,
  last_message: "Hello",
  last_message_role: "user",
  last_message_time: 1200,
  message_count: 1,
  profile_completed: 1,
  status: "handoff_requested",
  updated_at: 1200,
  visitor_email: "ada@example.com",
  visitor_id: "visitor-admin-1",
  visitor_name: "Ada Lovelace",
};

const storeOf = (): AdminConversationOperations => ({
  appendMessage: () => Effect.void,
  archiveMany: () => Effect.void,
  listCustomer: () => Effect.succeed([]),
  listInbox: () => Effect.succeed([INBOX_ROW]),
  listMessages: () => Effect.succeed([]),
  readConversation: () => Effect.succeed(Option.none()),
  setArchived: () => Effect.void,
  setStatus: () => Effect.void,
  setUpdatedAt: () => Effect.void,
  usageRows: () => Effect.succeed([]),
});

const scriptedAnswerModel: AnswerModel["Service"] = {
  stream: (_request, onText) =>
    Effect.gen(function* streamScriptedAnswer() {
      yield* onText("Hello ");
      yield* onText("world.");

      return {
        stopReason: "end_turn",
        thinkingTokens: 0,
        usage: emptyUsage(),
      };
    }),
};

const identityCleanup: ChatAnswerCleanupOperations = {
  clean: ({ text }) => Effect.succeed(text),
};

const emptyArticleContext: ChatArticleContextOperations = {
  forQuestion: () => Effect.succeed(""),
};

const noCitations: ChatCitationsOperations = {
  sourcesFor: () => Effect.succeed([]),
};

const openRateLimits: ChatRateLimitOperations = {
  limitChat: () => Effect.succeed({ success: true }),
  limitNewConversation: () => Effect.succeed({ success: true }),
};

const noRoom: ChatRoomOperations = {
  visitorMessage: () => Effect.void,
};

const customerAlerts: CustomerAlertOperations = {
  handoffRequested: () => Effect.succeed(true),
  newConversation: () => Effect.succeed(true),
  newMessage: () => Effect.succeed(true),
};

const noFirstAnswerCache: FirstAnswerCacheOperations = {
  lookup: () => Effect.undefined,
  save: () => Effect.void,
};

const handoffEmail: HandoffEmailOperations = {
  deliver: () => Effect.succeed(true),
};

const chatClock: ChatClockValue = { now: Effect.succeed(NOW) };

const chatLayerOf = (
  conversations: ChatConversationOperations,
  messages: ChatMessageOperations
) =>
  Layer.mergeAll(
    SecureRandom.layerWebCrypto,
    ChatConfig.configLayer({ adminPassword: "", evalIngestSecret: "" }),
    Layer.succeed(ChatClock, chatClock),
    Layer.succeed(ChatConversationStore, conversations),
    Layer.succeed(ChatMessageStore, messages),
    Layer.succeed(AnswerModel, scriptedAnswerModel),
    Layer.succeed(ChatAnswerCleanup, identityCleanup),
    Layer.succeed(ChatArticleContext, emptyArticleContext),
    Layer.succeed(ChatCitations, noCitations),
    Layer.succeed(ChatRateLimits, openRateLimits),
    Layer.succeed(ChatRoom, noRoom),
    Layer.succeed(CustomerAlerts, customerAlerts),
    Layer.succeed(FirstAnswerCache, noFirstAnswerCache)
  );

const conversationSeed = ({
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

const withRouter = <A>(
  keys: SigningKeys,
  use: (router: HelpLiveRouter) => Effect.Effect<A>
) =>
  Effect.scoped(
    Effect.gen(function* runLiveRouter() {
      const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

      const conversations = yield* memoryChatConversations([
        conversationSeed({ id: "c-profile", visitorSecretHash }),
        conversationSeed({
          email: "ada@example.com",
          id: "c-handoff",
          name: "Ada",
          visitorSecretHash,
        }),
        conversationSeed({
          email: "ada@example.com",
          id: "c-email",
          name: "Ada",
          visitorSecretHash,
        }),
        conversationSeed({
          id: "c-history",
          updatedAt: NOW - 20,
          visitorId: "visitor-history",
          visitorSecretHash,
        }),
      ]);

      const messages = yield* memoryChatMessages([]);

      const router = makeHelpLiveRouter({
        access: {
          audience: AUDIENCE,
          fetchJwks: fetchJwksOf(keys),
          nowSeconds: Effect.succeed(NOW),
          teamDomain: TEAM_DOMAIN,
        },
        adminPassword: ADMIN_PASSWORD,
        articles: [
          {
            category: "Agents",
            slug: "docs-connect-an-agent",
            title: "Connect an Agent",
          },
        ],
        assets: adminAssets,
        chatServices: chatLayerOf(
          conversations.operations,
          messages.operations
        ),
        clock: chatClock,
        handoff: {
          alerts: customerAlerts,
          clock: chatClock,
          conversations: conversations.operations,
          email: handoffEmail,
          messages: messages.operations,
        },
        store: storeOf(),
        theme: "dark",
      });

      yield* Effect.addFinalizer(() => router.dispose);

      return yield* use(router);
    })
  );

const answerOf = (router: HelpLiveRouter, request: Request) =>
  Effect.gen(function* answerRouterRequest() {
    const response = yield* router.answer(request);

    if (response === null) {
      return null;
    }

    const body = yield* Effect.promise(() => response.text());

    return { body, headers: response.headers, status: response.status };
  });

describe("help live router", () => {
  it.effect(
    "streams chat chunks through POST /api/chat/message with CORS",
    () =>
      Effect.gen(function* runMessage() {
        const keys = yield* makeSigningKeys;

        yield* withRouter(keys, (router) =>
          Effect.gen(function* requestMessage() {
            const answered = yield* answerOf(
              router,
              new Request(`${SITE}/api/chat/message`, {
                body: JSON.stringify({
                  message: "Hi",
                  visitorId: "visitor-message",
                }),
                headers: {
                  "content-type": "application/json",
                  origin: "https://hypertask.ai",
                },
                method: "POST",
              })
            );

            expect(answered?.status).toBe(200);
            expect(answered?.headers.get("content-type")).toBe(
              "text/event-stream"
            );
            expect(answered?.headers.get("cache-control")).toBe("no-cache");
            expect(answered?.headers.get("access-control-allow-origin")).toBe(
              "https://hypertask.ai"
            );
            expect(answered?.body).toContain('"type":"chunk"');
            expect(answered?.body).toContain("Hello ");
            expect(answered?.body).toContain("world.");
            expect(answered?.body).toContain('"type":"done"');
          })
        );
      })
  );

  it.effect(
    "answers chat history and session reads through the live routes with CORS",
    () =>
      Effect.gen(function* runReads() {
        const keys = yield* makeSigningKeys;

        yield* withRouter(keys, (router) =>
          Effect.gen(function* requestReads() {
            const history = yield* answerOf(
              router,
              new Request(`${SITE}/api/chat/history/c-history`, {
                headers: {
                  authorization: `Bearer ${VISITOR_SECRET}`,
                  origin: "https://docs.hypertask.ai",
                },
                method: "GET",
              })
            );

            expect(history?.status).toBe(200);
            expect(history?.headers.get("access-control-allow-origin")).toBe(
              "https://docs.hypertask.ai"
            );

            const session = yield* answerOf(
              router,
              new Request(
                `${SITE}/api/chat/session?visitorId=visitor-history`,
                {
                  headers: {
                    authorization: `Bearer ${VISITOR_SECRET}`,
                    origin: "https://hypertask.ai",
                  },
                  method: "GET",
                }
              )
            );

            expect(session?.status).toBe(200);
            expect(session?.body).toContain("c-history");
          })
        );
      })
  );

  it.effect(
    "routes profile and handoff POSTs through the handoff handler with CORS",
    () =>
      Effect.gen(function* runHandoffs() {
        const keys = yield* makeSigningKeys;

        yield* withRouter(keys, (router) =>
          Effect.gen(function* requestHandoffs() {
            const profile = yield* answerOf(
              router,
              new Request(`${SITE}/api/chat/profile`, {
                body: JSON.stringify({
                  conversationId: "c-profile",
                  name: "Ada",
                }),
                headers: {
                  authorization: `Bearer ${VISITOR_SECRET}`,
                  "content-type": "application/json",
                  origin: "https://hypertask.ai",
                },
                method: "POST",
              })
            );

            expect(profile?.status).toBe(200);
            expect(profile?.headers.get("access-control-allow-origin")).toBe(
              "https://hypertask.ai"
            );
            expect(profile?.headers.get("vary")).toContain("Origin");
            expect(profile?.body).toContain('"success":true');

            const handoff = yield* answerOf(
              router,
              new Request(`${SITE}/api/chat/handoff`, {
                body: JSON.stringify({ conversationId: "c-handoff" }),
                headers: {
                  "content-type": "application/json",
                  origin: "https://hypertask.ai",
                },
                method: "POST",
              })
            );

            expect(handoff?.status).toBe(200);
            expect(handoff?.headers.get("access-control-allow-origin")).toBe(
              "https://hypertask.ai"
            );
            expect(handoff?.body).toContain("handoff_requested");

            const email = yield* answerOf(
              router,
              new Request(`${SITE}/api/chat/handoff-email`, {
                body: JSON.stringify({
                  conversationId: "c-email",
                  email: "grace@example.com",
                }),
                headers: {
                  authorization: `Bearer ${VISITOR_SECRET}`,
                  "content-type": "application/json",
                  origin: "https://hypertask.ai",
                },
                method: "POST",
              })
            );

            expect(email?.status).toBe(200);
            expect(email?.headers.get("access-control-allow-origin")).toBe(
              "https://hypertask.ai"
            );
            expect(email?.body).toContain('"emailed":true');
          })
        );
      })
  );

  it.effect(
    "redirects unauthenticated admin pages and renders the dashboard when authenticated",
    () =>
      Effect.gen(function* runAdminPage() {
        const keys = yield* makeSigningKeys;

        const token = yield* signJwt(keys, {
          aud: AUDIENCE,
          exp: NOW + 60,
          iss: ORIGIN,
        });

        yield* withRouter(keys, (router) =>
          Effect.gen(function* requestAdminPage() {
            const denied = yield* answerOf(
              router,
              new Request(`${SITE}/admin`, { method: "GET" })
            );

            expect(denied?.status).toBe(302);
            expect(denied?.headers.get("location")).toBe(
              `${ORIGIN}/cdn-cgi/access/login/help.hypertask.ai?redirect_url=%2Fadmin`
            );

            const deniedSlash = yield* answerOf(
              router,
              new Request(`${SITE}/admin/`, { method: "GET" })
            );

            expect(deniedSlash?.status).toBe(302);

            const allowed = yield* answerOf(
              router,
              new Request(`${SITE}/admin`, {
                headers: { "cf-access-jwt-assertion": token },
                method: "GET",
              })
            );

            expect(allowed?.status).toBe(200);
            expect(allowed?.headers.get("content-type")).toBe(
              "text/html; charset=UTF-8"
            );
            expect(allowed?.headers.get("x-robots-tag")).toBe(
              "noindex, nofollow"
            );
            expect(allowed?.body).toContain("Admin - Chat Support");
            expect(allowed?.body).toContain("Ada Lovelace");
          })
        );
      })
  );

  it.effect(
    "enforces auth on /admin/api and returns admin JSON when authenticated",
    () =>
      Effect.gen(function* runAdminApi() {
        const keys = yield* makeSigningKeys;

        const token = yield* signJwt(keys, {
          aud: AUDIENCE,
          exp: NOW + 60,
          iss: ORIGIN,
        });

        yield* withRouter(keys, (router) =>
          Effect.gen(function* requestAdminApi() {
            const denied = yield* answerOf(
              router,
              new Request(`${SITE}/admin/api/conversations`, {
                method: "GET",
              })
            );

            expect(denied?.status).toBe(401);
            expect(denied?.body).toBe(UNAUTHORIZED_BODY);

            const bearer = yield* answerOf(
              router,
              new Request(`${SITE}/admin/api/conversations`, {
                headers: { authorization: `Bearer ${ADMIN_PASSWORD}` },
                method: "GET",
              })
            );

            expect(bearer?.status).toBe(200);
            expect(bearer?.headers.get("content-type")).toBe(
              "application/json"
            );
            expect(bearer?.body).toContain('"id":"conv-admin-1"');

            const access = yield* answerOf(
              router,
              new Request(`${SITE}/admin/api/conversations`, {
                headers: { "cf-access-jwt-assertion": token },
                method: "GET",
              })
            );

            expect(access?.status).toBe(200);
            expect(access?.body).toContain('"id":"conv-admin-1"');
          })
        );
      })
  );

  it.effect("ignores paths outside the live help and admin routes", () =>
    Effect.gen(function* runOtherPaths() {
      const keys = yield* makeSigningKeys;

      yield* withRouter(keys, (router) =>
        Effect.gen(function* requestOtherPaths() {
          const help = yield* router.answer(
            new Request(`${SITE}/help`, { method: "GET" })
          );

          const widget = yield* router.answer(
            new Request(`${SITE}/widget/chat`, { method: "GET" })
          );

          expect(help).toBeNull();
          expect(widget).toBeNull();
        })
      );
    })
  );
});

import { describe, expect, it } from "@effect/vitest";
import { AdminInboxItem } from "@rat-stack/core/admin-conversation-store";
import type {
  AdminConversationOperations,
  AdminConversationRowValue,
  AdminInboxRowValue,
} from "@rat-stack/core/admin-conversation-store";
import { Effect, Option, Schema } from "effect";
import { Base64Url } from "effect/encoding";

import { verifyAccessJwt } from "../src/server/access-jwt.js";
import type {
  AccessJwksDocument,
  AccessJwtVerifier,
} from "../src/server/access-jwt.js";
import { createHelpAdminHandler } from "../src/server/help-admin-routes.js";
import type { HelpAdminHandler } from "../src/server/help-admin-routes.js";

const SITE = "https://help.hypertask.ai";

const TEAM_DOMAIN = "team.example.test";

const ORIGIN = `https://${TEAM_DOMAIN}`;

const AUDIENCE = "aud-help-admin-test";

const ADMIN_PASSWORD = "admin-test-password";

const KEY_ID = "test-signing-key";

const NOW = 1_700_000_000;

const UNAUTHORIZED_BODY = '{"error":"Unauthorized"}';

interface SigningKeys {
  readonly privateKey: CryptoKey;
  readonly publicJwk: JsonWebKey;
}

interface TestClaims {
  readonly aud?: string;
  readonly exp?: number;
  readonly iss?: string;
  readonly nbf?: number;
}

interface Answered {
  readonly body: string;
  readonly headers: Headers;
  readonly status: number;
}

interface RefusedLogin {
  readonly headers: Readonly<Record<string, string>>;
  readonly name: string;
}

const RSA_KEYGEN: RsaHashedKeyGenParams = {
  hash: "SHA-256",
  modulusLength: 2048,
  name: "RSASSA-PKCS1-v1_5",
  publicExponent: new Uint8Array([1, 0, 1]),
};

const encoder = new TextEncoder();

const decodeInbox = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(AdminInboxItem))
);

const makeSigningKeys: Effect.Effect<SigningKeys> = Effect.gen(
  function* makeKeys() {
    const pair = yield* Effect.promise(() =>
      crypto.subtle.generateKey(RSA_KEYGEN, true, ["sign", "verify"])
    );
    const publicJwk = yield* Effect.promise(() =>
      crypto.subtle.exportKey("jwk", pair.publicKey)
    );

    return { privateKey: pair.privateKey, publicJwk };
  }
);

const jwksOf = (keys: SigningKeys): AccessJwksDocument => ({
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

const verifierOf = (keys: SigningKeys): AccessJwtVerifier => ({
  audience: AUDIENCE,
  fetchJwks: () => Effect.succeed(jwksOf(keys)),
  nowSeconds: NOW,
  teamDomain: TEAM_DOMAIN,
});

const CONVERSATION_ROW: AdminConversationRowValue = {
  archived: 0,
  created_at: 900,
  has_hypertask_account: "paid",
  id: "conv-admin-1",
  is_eval: 0,
  profile_completed: 1,
  status: "handoff_requested",
  updated_at: 1200,
  visitor_email: "ada@example.com",
  visitor_id: "visitor-admin-1",
  visitor_name: "Ada Lovelace",
};

const INBOX_ROW: AdminInboxRowValue = {
  ...CONVERSATION_ROW,
  last_message: "Hello",
  last_message_role: "user",
  last_message_time: 1200,
  message_count: 1,
};

const storeOf = (): AdminConversationOperations => ({
  appendMessage: () => Effect.void,
  archiveMany: () => Effect.void,
  listCustomer: () => Effect.succeed([]),
  listInbox: () => Effect.succeed([INBOX_ROW]),
  listMessages: () => Effect.succeed([]),
  readConversation: () => Effect.succeed(Option.some(CONVERSATION_ROW)),
  setArchived: () => Effect.void,
  setStatus: () => Effect.void,
  setUpdatedAt: () => Effect.void,
  usageRows: () => Effect.succeed([]),
});

const REFUSED_LOGINS: readonly RefusedLogin[] = [
  { headers: {}, name: "no login" },
  {
    headers: { authorization: "Bearer wrong-password" },
    name: "a wrong bearer password",
  },
  {
    headers: { "cf-access-jwt-assertion": "not-a-token" },
    name: "a malformed Access token",
  },
];

const answerOf = (handler: HelpAdminHandler, request: Request) =>
  Effect.gen(function* answerRequest() {
    const response = yield* handler.answer(request);

    if (response === null) {
      return null;
    }

    const body = yield* Effect.promise(() => response.text());

    return { body, headers: response.headers, status: response.status };
  });

const withAdminHandler = <A>(
  keys: SigningKeys,
  use: (handler: HelpAdminHandler) => Effect.Effect<A>
) =>
  Effect.scoped(
    Effect.gen(function* runAdminHandler() {
      const handler = createHelpAdminHandler({
        access: {
          audience: AUDIENCE,
          fetchJwks: () => Effect.succeed(jwksOf(keys)),
          nowSeconds: Effect.succeed(NOW),
          teamDomain: TEAM_DOMAIN,
        },
        adminPassword: ADMIN_PASSWORD,
        clock: { now: Effect.succeed(NOW) },
        store: storeOf(),
      });

      yield* Effect.addFinalizer(() => handler.dispose);

      return yield* use(handler);
    })
  );

describe("verifyAccessJwt", () => {
  it.effect("accepts a signed token with the right audience and issuer", () =>
    Effect.gen(function* acceptsToken() {
      const keys = yield* makeSigningKeys;
      const token = yield* signJwt(keys, {
        aud: AUDIENCE,
        exp: NOW + 60,
        iss: ORIGIN,
        nbf: NOW - 60,
      });

      expect(yield* verifyAccessJwt(token, verifierOf(keys))).toBe(true);
    })
  );

  it.effect("refuses an expired token", () =>
    Effect.gen(function* refusesExpired() {
      const keys = yield* makeSigningKeys;
      const token = yield* signJwt(keys, {
        aud: AUDIENCE,
        exp: NOW,
        iss: ORIGIN,
      });

      expect(yield* verifyAccessJwt(token, verifierOf(keys))).toBe(false);
    })
  );

  it.effect("refuses a token for another audience", () =>
    Effect.gen(function* refusesAudience() {
      const keys = yield* makeSigningKeys;
      const token = yield* signJwt(keys, {
        aud: "another-audience",
        exp: NOW + 60,
        iss: ORIGIN,
      });

      expect(yield* verifyAccessJwt(token, verifierOf(keys))).toBe(false);
    })
  );

  it.effect("refuses a token from another issuer", () =>
    Effect.gen(function* refusesIssuer() {
      const keys = yield* makeSigningKeys;
      const token = yield* signJwt(keys, {
        aud: AUDIENCE,
        exp: NOW + 60,
        iss: "https://elsewhere.example.test",
      });

      expect(yield* verifyAccessJwt(token, verifierOf(keys))).toBe(false);
    })
  );

  it.effect("refuses an absent token", () =>
    Effect.gen(function* refusesAbsent() {
      const keys = yield* makeSigningKeys;

      expect(yield* verifyAccessJwt(undefined, verifierOf(keys))).toBe(false);
      expect(yield* verifyAccessJwt("", verifierOf(keys))).toBe(false);
    })
  );
});

describe("createHelpAdminHandler", () => {
  it.effect("answers the admin API with a bearer login", () =>
    Effect.gen(function* listsConversations() {
      const keys = yield* makeSigningKeys;
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(
          handler,
          new Request(`${SITE}/admin/api/conversations`, {
            headers: { authorization: `Bearer ${ADMIN_PASSWORD}` },
            method: "GET",
          })
        )
      );

      expect(answered?.status).toBe(200);

      const items = decodeInbox(answered?.body ?? "");

      expect(items.map((item) => item.id)).toEqual(["conv-admin-1"]);
      expect(items.map((item) => item.has_new_message)).toEqual([true]);
    })
  );

  it.effect("answers the admin API from a valid Access token", () =>
    Effect.gen(function* answersUnderBasePath() {
      const keys = yield* makeSigningKeys;
      const token = yield* signJwt(keys, {
        aud: AUDIENCE,
        exp: NOW + 60,
        iss: ORIGIN,
      });
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(
          handler,
          new Request(`${SITE}/ratstack/admin/api/conversations`, {
            headers: { "cf-access-jwt-assertion": token },
            method: "GET",
          })
        )
      );

      expect(answered?.status).toBe(200);
    })
  );

  it.effect("accepts a handoff through the admin API", () =>
    Effect.gen(function* acceptsHandoff() {
      const keys = yield* makeSigningKeys;
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(
          handler,
          new Request(`${SITE}/admin/api/conversations/conv-admin-1/accept`, {
            headers: { authorization: `Bearer ${ADMIN_PASSWORD}` },
            method: "POST",
          })
        )
      );

      expect(answered?.status).toBe(200);
      expect(answered?.body).toBe('{"status":"human"}');
    })
  );

  it.effect("refuses the admin API for every bad or missing login", () =>
    Effect.gen(function* refusesApiLogins() {
      const keys = yield* makeSigningKeys;

      yield* withAdminHandler(keys, (handler) =>
        Effect.gen(function* checkRefusals() {
          for (const refusal of REFUSED_LOGINS) {
            const answered = yield* answerOf(
              handler,
              new Request(`${SITE}/admin/api/conversations`, {
                headers: refusal.headers,
                method: "GET",
              })
            );

            expect(answered?.status, refusal.name).toBe(401);
            expect(answered?.body, refusal.name).toBe(UNAUTHORIZED_BODY);
          }
        })
      );
    })
  );

  it.effect(
    "redirects an unauthenticated admin page to Cloudflare Access",
    () =>
      Effect.gen(function* redirectsAdminPage() {
        const keys = yield* makeSigningKeys;
        const answered = yield* withAdminHandler(keys, (handler) =>
          answerOf(handler, new Request(`${SITE}/admin`, { method: "GET" }))
        );

        expect(answered?.status).toBe(302);
        expect(answered?.headers.get("location")).toBe(
          `${ORIGIN}/cdn-cgi/access/login/help.hypertask.ai?redirect_url=%2Fadmin`
        );
      })
  );

  it.effect("refuses an unauthenticated admin write with 401", () =>
    Effect.gen(function* refusesAdminWrite() {
      const keys = yield* makeSigningKeys;
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(handler, new Request(`${SITE}/admin`, { method: "POST" }))
      );

      expect(answered?.status).toBe(401);
      expect(answered?.body).toBe(UNAUTHORIZED_BODY);
    })
  );

  it.effect("hands an authenticated admin page to the page layer", () =>
    Effect.gen(function* handsAdminPage() {
      const keys = yield* makeSigningKeys;
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(
          handler,
          new Request(`${SITE}/admin`, {
            headers: { authorization: `Bearer ${ADMIN_PASSWORD}` },
            method: "GET",
          })
        )
      );

      expect(answered).toBeNull();
    })
  );

  it.effect("ignores routes that are not admin routes", () =>
    Effect.gen(function* ignoresOtherRoutes() {
      const keys = yield* makeSigningKeys;
      const answered = yield* withAdminHandler(keys, (handler) =>
        answerOf(
          handler,
          new Request(`${SITE}/help`, {
            headers: { authorization: `Bearer ${ADMIN_PASSWORD}` },
            method: "GET",
          })
        )
      );

      expect(answered).toBeNull();
    })
  );
});

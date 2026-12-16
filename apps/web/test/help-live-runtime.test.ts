import { describe, expect, it } from "@effect/vitest";
import { HAIKU_MODEL } from "@rat-stack/core";
import { Effect, Option } from "effect";
import { Base64Url } from "effect/encoding";
import type { DocumentAssets } from "foldkit/experimental/server";

import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  SqlParam,
} from "../src/server/help-d1-bridge.js";
import type {
  CloudflareDurableObjectNamespace,
  CloudflareRateLimiter,
} from "../src/server/help-live-adapters.js";
import {
  answerHelpLiveRequest,
  resolveHelpLiveEnv,
} from "../src/server/help-live-runtime.js";
import type { HelpLiveWorkerEnv } from "../src/server/help-live-runtime.js";
import { answerHelpSite } from "../src/server/help-site.js";
import { sitePath } from "../src/site-base-path.js";

const SITE = "https://help.hypertask.ai";

const TEAM_DOMAIN = "team.example.test";

const ORIGIN = `https://${TEAM_DOMAIN}`;

const AUDIENCE = "aud-help-live-runtime";

const KEY_ID = "test-signing-key";

const ADMIN_PASSWORD = "admin-test-password";

const TOKEN_EXP = 4_000_000_000;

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

interface CapturedQuery {
  readonly params: readonly SqlParam[];
  readonly sql: string;
}

interface FakeD1 {
  readonly database: CloudflareD1Database;
  readonly queries: readonly CapturedQuery[];
}

interface LimiterStub {
  readonly calls: string[];
  readonly limiter: CloudflareRateLimiter;
}

interface RoomCapture {
  readonly names: string[];
  readonly requests: Request[];
}

const RSA_KEYGEN: RsaHashedKeyGenParams = {
  hash: "SHA-256",
  modulusLength: 2048,
  name: "RSASSA-PKCS1-v1_5",
  publicExponent: new Uint8Array([1, 0, 1]),
};

const encoder = new TextEncoder();

const makeSigningKeys = Effect.gen(function* makeSigningKeyPair() {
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

const fakeD1 = (
  respond: (sql: string, params: readonly SqlParam[]) => readonly unknown[]
): FakeD1 => {
  const queries: CapturedQuery[] = [];

  const statement = (
    sql: string,
    params: readonly SqlParam[]
  ): CloudflareD1PreparedStatement => ({
    all: () => {
      queries.push({ params, sql });

      return Promise.resolve({ results: respond(sql, params) });
    },
    bind: (...values) => statement(sql, values),
    run: () => {
      queries.push({ params, sql });

      return Promise.resolve({ results: [] });
    },
  });

  const database: CloudflareD1Database = {
    prepare: (query) => statement(query, []),
  };

  return { database, queries };
};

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

const roomNamespaceOf = (
  capture: RoomCapture
): CloudflareDurableObjectNamespace<string> => ({
  get: () => ({
    fetch: (request) => {
      capture.requests.push(request);

      return Promise.resolve(Response.json({ recipients: 0, success: true }));
    },
  }),
  idFromName: (name) => {
    capture.names.push(name);

    return name;
  },
});

const baseConversationRow = {
  archived: 0,
  created_at: 900,
  has_hypertask_account: "paid",
  id: "conv-human",
  is_eval: 0,
  profile_completed: 1,
  status: "human",
  updated_at: 1200,
  visitor_email: "ada@example.com",
  visitor_id: "visitor-live-1",
  visitor_name: "Ada Lovelace",
};

const humanRow = { ...baseConversationRow };

const handoffRow = {
  ...baseConversationRow,
  id: "conv-handoff",
  status: "bot",
  updated_at: 1000,
};

const adminInboxRow = {
  ...baseConversationRow,
  id: "conv-admin-1",
  last_message: "Hello",
  last_message_role: "user",
  last_message_time: 1200,
  message_count: 1,
  status: "handoff_requested",
};

const d1ReplyOf = (
  sql: string,
  params: readonly SqlParam[]
): readonly unknown[] => {
  const [first] = params;

  if (sql.includes("INSERT INTO")) {
    return [];
  }

  if (sql.includes("UPDATE ")) {
    return [];
  }

  if (sql.includes("AS last_message")) {
    return [adminInboxRow];
  }

  if (
    sql.includes("SELECT archived, created_at") &&
    sql.includes("WHERE id = ?")
  ) {
    if (first === "conv-human") {
      return [humanRow];
    }

    if (first === "conv-handoff") {
      return [handoffRow];
    }
  }

  return [];
};

const liveEnvOf = (
  keys: SigningKeys,
  d1: FakeD1,
  limiter: CloudflareRateLimiter,
  rooms: CloudflareDurableObjectNamespace<string>
): HelpLiveWorkerEnv<string> => ({
  ACCESS_FETCH_JWKS: fetchJwksOf(keys),
  ADMIN_DOCUMENT_ASSETS: adminAssets,
  ADMIN_PASSWORD,
  ANTHROPIC_API_KEY: "test-anthropic-key",
  ANTHROPIC_MODEL: HAIKU_MODEL,
  CF_ACCESS_AUD: AUDIENCE,
  CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
  CHAT_LIMITER: limiter,
  CHAT_ROOM: rooms,
  CLOUDFLARE_ACCOUNT_ID: "test-account-id",
  DB: d1.database,
  NEW_CONV_LIMITER: limiter,
});

const answerLiveOf = (env: HelpLiveWorkerEnv<string>, request: Request) =>
  Effect.gen(function* answerLiveRequest() {
    const response = yield* answerHelpLiveRequest(request, env);

    if (response === null) {
      return null;
    }

    const body = yield* Effect.promise(() => response.text());

    return { body, headers: response.headers, status: response.status };
  });

const handoffRequestOf = (url: string): Request =>
  new Request(url, {
    body: JSON.stringify({ conversationId: "conv-handoff" }),
    headers: {
      "content-type": "application/json",
      origin: "https://hypertask.ai",
    },
    method: "POST",
  });

describe("live Help worker runtime", () => {
  it.effect(
    "returns null and keeps the static site when the live bindings are unbound",
    () =>
      Effect.gen(function* unboundFallback() {
        const d1 = fakeD1(() => []);
        const { limiter } = limiterOf(true);

        const request = handoffRequestOf(
          `${SITE}${sitePath("/api/chat/handoff")}`
        );

        const staticRedirect = new Request(`${SITE}${sitePath("/en")}`);
        const withoutEnv = yield* answerHelpSite(staticRedirect);

        const withPartialEnv = yield* answerHelpSite(
          new Request(`${SITE}${sitePath("/en")}`),
          { DB: d1.database }
        );

        const missingDatabaseEnv: HelpLiveWorkerEnv = {
          ANTHROPIC_API_KEY: "test-anthropic-key",
          ANTHROPIC_MODEL: HAIKU_MODEL,
          CF_ACCESS_AUD: AUDIENCE,
          CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
          CHAT_LIMITER: limiter,
          CLOUDFLARE_ACCOUNT_ID: "test-account-id",
          NEW_CONV_LIMITER: limiter,
        };

        expect(yield* answerHelpLiveRequest(request)).toBeNull();
        expect(yield* answerHelpLiveRequest(request, {})).toBeNull();
        expect(
          yield* answerHelpLiveRequest(request, { DB: d1.database })
        ).toBeNull();
        expect(Option.isNone(resolveHelpLiveEnv({ DB: d1.database }))).toBe(
          true
        );
        expect(Option.isNone(resolveHelpLiveEnv(missingDatabaseEnv))).toBe(
          true
        );
        expect(withoutEnv?.status).toBe(302);
        expect(withPartialEnv?.status).toBe(302);
        expect(withPartialEnv?.headers.get("location")).toBe(
          withoutEnv?.headers.get("location")
        );
      })
  );

  it("refuses any AnswerModel other than claude-haiku-5-5", () => {
    const d1 = fakeD1(() => []);
    const { limiter } = limiterOf(true);

    const env: HelpLiveWorkerEnv = {
      ANTHROPIC_API_KEY: "test-anthropic-key",
      ANTHROPIC_MODEL: "claude-sonnet-4-5",
      CF_ACCESS_AUD: AUDIENCE,
      CF_ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      CHAT_LIMITER: limiter,
      CLOUDFLARE_ACCOUNT_ID: "test-account-id",
      DB: d1.database,
      NEW_CONV_LIMITER: limiter,
    };

    expect(() => resolveHelpLiveEnv(env)).toThrow(/claude-haiku-5-5/u);
  });

  it.effect(
    "routes chat, handoff, and Access-protected admin routes through the live stack",
    () =>
      Effect.gen(function* liveRoutes() {
        const keys = yield* makeSigningKeys;
        const d1 = fakeD1(d1ReplyOf);
        const limiter = limiterOf(true);
        const roomCapture: RoomCapture = { names: [], requests: [] };

        const env = liveEnvOf(
          keys,
          d1,
          limiter.limiter,
          roomNamespaceOf(roomCapture)
        );

        const chat = yield* answerLiveOf(
          env,
          new Request(`${SITE}/api/chat/message`, {
            body: JSON.stringify({
              conversationId: "conv-human",
              message: "Hi",
            }),
            headers: {
              "cf-connecting-ip": "203.0.113.7",
              "content-type": "application/json",
              origin: "https://hypertask.ai",
            },
            method: "POST",
          })
        );

        expect(chat?.status).toBe(200);
        expect(chat?.headers.get("access-control-allow-origin")).toBe(
          "https://hypertask.ai"
        );
        expect(chat?.body).toContain('"status":"human"');
        expect(chat?.body).toContain('"conversationId":"conv-human"');
        expect(roomCapture.names).toEqual(["conv-human"]);
        expect(roomCapture.requests).toHaveLength(1);
        expect(limiter.calls).toContain("203.0.113.7");

        const handoff = yield* answerLiveOf(
          env,
          handoffRequestOf(`${SITE}/api/chat/handoff`)
        );

        expect(handoff?.status).toBe(200);
        expect(handoff?.headers.get("access-control-allow-origin")).toBe(
          "https://hypertask.ai"
        );
        expect(handoff?.body).toContain('"status":"handoff_requested"');

        const deniedPage = yield* answerLiveOf(
          env,
          new Request(`${SITE}/admin`, { method: "GET" })
        );

        expect(deniedPage?.status).toBe(302);
        expect(deniedPage?.headers.get("location")).toBe(
          `${ORIGIN}/cdn-cgi/access/login/help.hypertask.ai?redirect_url=%2Fadmin`
        );

        const token = yield* signJwt(keys, {
          aud: AUDIENCE,
          exp: TOKEN_EXP,
          iss: ORIGIN,
        });

        const allowedPage = yield* answerLiveOf(
          env,
          new Request(`${SITE}/admin`, {
            headers: { "cf-access-jwt-assertion": token },
            method: "GET",
          })
        );

        expect(allowedPage?.status).toBe(200);
        expect(allowedPage?.headers.get("content-type")).toBe(
          "text/html; charset=UTF-8"
        );
        expect(allowedPage?.headers.get("x-robots-tag")).toBe(
          "noindex, nofollow"
        );
        expect(allowedPage?.body).toContain("Admin - Chat Support");
        expect(allowedPage?.body).toContain("Ada Lovelace");

        const deniedAdminApi = yield* answerLiveOf(
          env,
          new Request(`${SITE}/admin/api/conversations`, { method: "GET" })
        );

        expect(deniedAdminApi?.status).toBe(401);
        expect(deniedAdminApi?.body).toBe(UNAUTHORIZED_BODY);

        const allowedAdminApi = yield* answerLiveOf(
          env,
          new Request(`${SITE}/admin/api/conversations`, {
            headers: { "cf-access-jwt-assertion": token },
            method: "GET",
          })
        );

        expect(allowedAdminApi?.status).toBe(200);
        expect(allowedAdminApi?.headers.get("content-type")).toBe(
          "application/json"
        );
        expect(allowedAdminApi?.body).toContain('"id":"conv-admin-1"');
        expect(ADMIN_PASSWORD).not.toBe("");
      })
  );

  it.effect("strips the published base path for the live API routes", () =>
    Effect.gen(function* basePathRouting() {
      const keys = yield* makeSigningKeys;
      const d1 = fakeD1(d1ReplyOf);
      const limiter = limiterOf(true);
      const roomCapture: RoomCapture = { names: [], requests: [] };

      const env = liveEnvOf(
        keys,
        d1,
        limiter.limiter,
        roomNamespaceOf(roomCapture)
      );

      const root = yield* answerLiveOf(
        env,
        handoffRequestOf(`${SITE}/api/chat/handoff`)
      );

      const published = yield* answerLiveOf(
        env,
        handoffRequestOf(`${SITE}${sitePath("/api/chat/handoff")}`)
      );

      expect(root?.status).toBe(200);
      expect(published?.status).toBe(200);
      expect(published?.body).toBe(root?.body);
      expect(published?.headers.get("access-control-allow-origin")).toBe(
        root?.headers.get("access-control-allow-origin")
      );
    })
  );
});

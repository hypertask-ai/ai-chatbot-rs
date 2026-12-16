// @effect-diagnostics unstableApiUsage:off -- Live Help runtime wires Access JWKS fetching over Effect HttpClient.

import {
  ChatClock,
  ChatRoomClock,
  CustomerAlerts,
  HandoffEmail,
} from "@rat-stack/core";
import { AdminConversationStore } from "@rat-stack/core/admin-conversation-store";
import { ChatConversationStore } from "@rat-stack/core/chat-conversation-store";
import { ChatMessageStore } from "@rat-stack/core/chat-message-store";
import { Clock, Effect, Layer, Option, Predicate, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { FetchHttpClient, HttpClient } from "effect/http";
import type { DocumentAssets } from "foldkit/experimental/server";

import { sitePath } from "../site-base-path.js";
import { createHttpJwksFetcher } from "./access-jwt.js";
import type { AccessLoginOptions, JwksFetcher } from "./access-jwt.js";
import * as HelpD1 from "./help-d1-bridge.js";
import type { CloudflareD1Database } from "./help-d1-bridge.js";
import * as LiveAdapters from "./help-live-adapters.js";
import type {
  CloudflareDurableObjectNamespace,
  CloudflareRateLimiter,
  HelpLiveRuntimeConfig,
  HelpLiveRuntimeEnv,
} from "./help-live-adapters.js";
import * as LiveRouter from "./help-live-router.js";
import { recordedHelpArticleRows } from "./recorded-help-articles.js";

export interface HelpLiveWorkerEnv<RoomId = unknown> {
  readonly ACCESS_FETCH_JWKS?: JwksFetcher | undefined;
  readonly ADMIN_DOCUMENT_ASSETS?: DocumentAssets | undefined;
  readonly ADMIN_PASSWORD?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
  readonly ANTHROPIC_MODEL?: string | undefined;
  readonly CF_ACCESS_AUD?: string | undefined;
  readonly CF_ACCESS_TEAM_DOMAIN?: string | undefined;
  readonly CHAT_LIMITER?: CloudflareRateLimiter | undefined;
  readonly CHAT_ROOM?: CloudflareDurableObjectNamespace<RoomId> | undefined;
  readonly CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  readonly DB?: CloudflareD1Database | undefined;
  readonly EVAL_INGEST_SECRET?: string | undefined;
  readonly NEW_CONV_LIMITER?: CloudflareRateLimiter | undefined;
  readonly RESEND_API_KEY?: string | undefined;
  readonly TELEGRAM_BOT_TOKEN?: string | undefined;
  readonly TELEGRAM_CHAT_ID?: string | undefined;
}

export interface HelpLiveResolvedEnv<RoomId = unknown> {
  readonly accessAudience: string;
  readonly accessFetchJwks: JwksFetcher | undefined;
  readonly accessTeamDomain: string;
  readonly assets: DocumentAssets | undefined;
  readonly config: HelpLiveRuntimeConfig;
  readonly database: CloudflareD1Database;
  readonly runtimeEnv: HelpLiveRuntimeEnv<RoomId>;
}

const rateLimiterSchema = Schema.declare<CloudflareRateLimiter>(
  (value): value is CloudflareRateLimiter =>
    Predicate.isObject(value) &&
    Predicate.hasProperty(value, "limit") &&
    Predicate.isFunction(value.limit)
);

const d1DatabaseSchema = Schema.declare<CloudflareD1Database>(
  (value): value is CloudflareD1Database =>
    Predicate.isObject(value) &&
    Predicate.hasProperty(value, "prepare") &&
    Predicate.isFunction(value.prepare)
);

const helpBindingsSchema = Schema.Struct({
  CF_ACCESS_AUD: Schema.String,
  CF_ACCESS_TEAM_DOMAIN: Schema.String,
  CHAT_LIMITER: rateLimiterSchema,
  DB: d1DatabaseSchema,
  NEW_CONV_LIMITER: rateLimiterSchema,
});

const decodeHelpBindings = Schema.decodeUnknownOption(helpBindingsSchema);

const nonEmpty = (value: string | undefined): Option.Option<string> =>
  Option.fromUndefinedOr(value).pipe(
    Option.filter((text) => text.trim() !== "")
  );

export const resolveHelpLiveEnv = <RoomId = unknown>(
  env?: HelpLiveWorkerEnv<RoomId>
): Option.Option<HelpLiveResolvedEnv<RoomId>> => {
  if (env === undefined) {
    return Option.none();
  }

  const bindings = decodeHelpBindings(env);

  if (Option.isNone(bindings)) {
    return Option.none();
  }

  const apiKey = nonEmpty(env.ANTHROPIC_API_KEY);
  const model = nonEmpty(env.ANTHROPIC_MODEL);
  const accountId = nonEmpty(env.CLOUDFLARE_ACCOUNT_ID);
  const audience = nonEmpty(env.CF_ACCESS_AUD);
  const teamDomain = nonEmpty(env.CF_ACCESS_TEAM_DOMAIN);

  if (
    Option.isNone(apiKey) ||
    Option.isNone(model) ||
    Option.isNone(accountId) ||
    Option.isNone(audience) ||
    Option.isNone(teamDomain)
  ) {
    return Option.none();
  }

  const runtimeEnv: HelpLiveRuntimeEnv<RoomId> = {
    ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    ANTHROPIC_API_KEY: apiKey.value,
    ANTHROPIC_MODEL: model.value,
    CHAT_LIMITER: bindings.value.CHAT_LIMITER,
    CHAT_ROOM: env.CHAT_ROOM,
    CLOUDFLARE_ACCOUNT_ID: accountId.value,
    EVAL_INGEST_SECRET: env.EVAL_INGEST_SECRET,
    NEW_CONV_LIMITER: bindings.value.NEW_CONV_LIMITER,
    RESEND_API_KEY: env.RESEND_API_KEY,
    TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: env.TELEGRAM_CHAT_ID,
  };

  const config = LiveAdapters.helpLiveRuntimeConfigOf(runtimeEnv);

  return Option.some({
    accessAudience: audience.value,
    accessFetchJwks: env.ACCESS_FETCH_JWKS,
    accessTeamDomain: teamDomain.value,
    assets: env.ADMIN_DOCUMENT_ASSETS,
    config,
    database: bindings.value.DB,
    runtimeEnv,
  });
};

const defaultHelpClock = {
  now: Clock.currentTimeMillis.pipe(
    Effect.map((millis) => Math.floor(millis / 1000))
  ),
};

const adminDocumentAssets = (
  assets: DocumentAssets | undefined
): DocumentAssets =>
  assets ?? {
    entryScript: sitePath("/assets/admin.js"),
    modulePreloads: [],
    stylesheets: [sitePath("/assets/admin.css")],
  };

const adminArticles = recordedHelpArticleRows.map((article) => ({
  category: article.category ?? "",
  slug: article.slug,
  title: article.title,
}));

const liveJwksFetcher: JwksFetcher = (teamOrigin) =>
  Effect.gen(function* fetchLiveJwks() {
    const client = yield* HttpClient.HttpClient;

    return yield* createHttpJwksFetcher(client)(teamOrigin);
  }).pipe(Effect.provide(FetchHttpClient.layer));

const answerResolvedRequest = <RoomId>(
  request: Request,
  resolved: HelpLiveResolvedEnv<RoomId>
): Effect.Effect<Response | null> =>
  Effect.gen(function* answerLiveResolvedRequest() {
    const stores = HelpD1.createD1HelpStores(resolved.database);

    const runtimeLayer = LiveAdapters.makeLiveHelpRuntimeLayers(
      resolved.runtimeEnv
    );

    const chatServices = Layer.mergeAll(
      Layer.succeed(ChatClock, defaultHelpClock),
      Layer.succeed(ChatRoomClock, defaultHelpClock),
      SecureRandom.layerWebCrypto,
      runtimeLayer,
      stores.chatConversationLayer,
      stores.chatMessageLayer,
      stores.firstAnswerCacheLayer
    );

    const servicesLayer = Layer.mergeAll(chatServices, stores.adminStore);

    return yield* Effect.gen(function* routeLiveRequest() {
      const alerts = yield* CustomerAlerts;
      const conversations = yield* ChatConversationStore;
      const email = yield* HandoffEmail;
      const messages = yield* ChatMessageStore;
      const store = yield* AdminConversationStore;

      const access: AccessLoginOptions = {
        audience: resolved.accessAudience,
        fetchJwks: resolved.accessFetchJwks ?? liveJwksFetcher,
        teamDomain: resolved.accessTeamDomain,
      };

      const router = LiveRouter.makeHelpLiveRouter({
        access,
        adminPassword: resolved.config.ADMIN_PASSWORD ?? "",
        articles: adminArticles,
        assets: adminDocumentAssets(resolved.assets),
        chatServices,
        clock: defaultHelpClock,
        handoff: {
          alerts,
          clock: defaultHelpClock,
          conversations,
          email,
          messages,
        },
        store,
        theme: "dark",
      });

      return yield* router
        .answer(request)
        .pipe(Effect.ensuring(router.dispose));
    }).pipe(Effect.provide(servicesLayer));
  });

export const answerHelpLiveRequest = <RoomId = unknown>(
  request: Request,
  env?: HelpLiveWorkerEnv<RoomId>
): Effect.Effect<Response | null> =>
  Effect.gen(function* answerHelpLiveRuntime() {
    const resolved = resolveHelpLiveEnv(env);

    if (Option.isNone(resolved)) {
      return null;
    }

    return yield* answerResolvedRequest(request, resolved.value);
  });

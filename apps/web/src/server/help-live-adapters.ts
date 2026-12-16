// @effect-diagnostics unstableApiUsage:off -- Live Help adapters use Effect HttpClient.
import {
  ChatAnswerCleanup,
  ChatArticleContext,
  ChatCitations,
  ChatConfig,
  ChatRateLimits,
  ChatRoom,
  HAIKU_MODEL,
  HandoffEmail,
  chatRoomLayer,
  plainTextOf,
  rankHelpArticles,
} from "@rat-stack/core";
import type {
  AnswerModel,
  ChatAnswerCleanupOperations,
  ChatArticleContextOperations,
  ChatCitation,
  ChatCitationsOperations,
  ChatRateLimitAnswer,
  ChatRateLimitOperations,
  ChatRoomNamespaceOperations,
  ChatRoomOperations,
  CustomerAlerts,
  HandoffEmailMessage,
  HandoffEmailOperations,
  HelpSearchArticleValue,
} from "@rat-stack/core";
import { AnthropicConfig, answerModelLayer } from "@rat-stack/haiku";
import { TelegramConfig, telegramAlertsLayer } from "@rat-stack/telegram";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { recordedHelpArticleRows } from "./recorded-help-articles.js";

const SITE_ORIGIN = "https://help.hypertask.ai";

const HELP_ARTICLE_PREFIX = "/help";

const ARTICLE_CONTEXT_PREFACE =
  "AVAILABLE ARTICLES (ONLY link to these - do NOT invent other URLs):\n";

const NO_ARTICLES_CONTEXT = `AVAILABLE ARTICLES: None found.
Do not invent a link. Do not retract or correct an earlier answer that already cited a retrieved article. Offer to keep helping.`;

const MAX_ARTICLE_CONTEXT_CHARS = 8000;

const MAX_ARTICLE_BODY_CHARS = 1200;

const MIN_CITED_TITLE_LENGTH = 12;

const HELP_SLUG_PATTERN = /\/help\/(?<slug>[a-z0-9-]+)/giu;

const RESEND_EMAILS_URL = "https://api.resend.com/emails";

const ANSWER_MARKERS: readonly RegExp[] = [
  /\[HANDOFF\]/giu,
  /\[PROFILE_ACCOUNT:[^\]]*\]/giu,
  /\[PROFILE_EMAIL:[^\]]*\]/giu,
  /\[PROFILE_NAME:[^\]]*\]/giu,
];

export interface CloudflareRateLimitOptions {
  readonly key: string;
}

export interface CloudflareRateLimitAnswer {
  readonly success: boolean;
}

export interface CloudflareRateLimiter {
  readonly limit: (
    options: CloudflareRateLimitOptions
  ) => Promise<CloudflareRateLimitAnswer>;
}

export interface CloudflareRateLimitBindings {
  readonly CHAT_LIMITER: CloudflareRateLimiter;
  readonly NEW_CONV_LIMITER: CloudflareRateLimiter;
}

export interface CloudflareDurableObjectStub {
  readonly fetch: (request: Request) => Promise<Response>;
}

export interface CloudflareDurableObjectNamespace<RoomId> {
  readonly get: (id: RoomId) => CloudflareDurableObjectStub;
  readonly idFromName: (name: string) => RoomId;
}

export interface ResendHandoffEmailOptions {
  readonly apiKey?: string | undefined;
  readonly client: HttpClient.HttpClient;
}

export interface HelpLiveRuntimeEnv<RoomId> {
  readonly ADMIN_PASSWORD?: string | undefined;
  readonly ANTHROPIC_API_KEY?: string | undefined;
  readonly ANTHROPIC_MODEL?: string | undefined;
  readonly CHAT_LIMITER: CloudflareRateLimiter;
  readonly CHAT_ROOM?: CloudflareDurableObjectNamespace<RoomId> | undefined;
  readonly CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  readonly EVAL_INGEST_SECRET?: string | undefined;
  readonly NEW_CONV_LIMITER: CloudflareRateLimiter;
  readonly RESEND_API_KEY?: string | undefined;
  readonly TELEGRAM_BOT_TOKEN?: string | undefined;
  readonly TELEGRAM_CHAT_ID?: string | undefined;
}

export const helpLiveRuntimeEnvSchema = Schema.Struct({
  ADMIN_PASSWORD: Schema.optional(Schema.String),
  ANTHROPIC_API_KEY: Schema.String,
  ANTHROPIC_MODEL: Schema.Literal(HAIKU_MODEL),
  CLOUDFLARE_ACCOUNT_ID: Schema.String,
  EVAL_INGEST_SECRET: Schema.optional(Schema.String),
  RESEND_API_KEY: Schema.optional(Schema.String),
  TELEGRAM_BOT_TOKEN: Schema.optional(Schema.String),
  TELEGRAM_CHAT_ID: Schema.optional(Schema.String),
});

export type HelpLiveRuntimeConfig = typeof helpLiveRuntimeEnvSchema.Type;

export type HelpLiveRuntimeServices =
  | AnswerModel
  | ChatAnswerCleanup
  | ChatArticleContext
  | ChatCitations
  | ChatConfig
  | ChatRateLimits
  | ChatRoom
  | CustomerAlerts
  | HandoffEmail;

const helpArticleUrl = (slug: string): string =>
  `${SITE_ORIGIN}${HELP_ARTICLE_PREFIX}/${slug}`;

const recordedSearchArticles: readonly HelpSearchArticleValue[] =
  recordedHelpArticleRows.map((article) => ({
    content: article.content,
    id: article.id,
    slug: article.slug,
    title: article.title,
    url: article.url,
  }));

const plainArticleBody = (content: string): string =>
  plainTextOf(content, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_ARTICLE_BODY_CHARS);

const articleContextBlock = (article: HelpSearchArticleValue): string =>
  [
    "---",
    `Title: ${article.title}`,
    `Slug: ${article.slug}`,
    `URL: ${helpArticleUrl(article.slug)}`,
    plainArticleBody(article.content),
    "---",
  ].join("\n");

export const helpArticleContextFor = (question: string): string => {
  const ranked = rankHelpArticles(recordedSearchArticles, question);

  if (ranked.length === 0) {
    return NO_ARTICLES_CONTEXT;
  }

  const blocks: string[] = [];
  let used = 0;

  for (const article of ranked) {
    const block = articleContextBlock(article);

    if (used + block.length > MAX_ARTICLE_CONTEXT_CHARS) {
      break;
    }

    blocks.push(block);
    used += block.length + 1;
  }

  return `${ARTICLE_CONTEXT_PREFACE}${blocks.join("\n")}`;
};

const helpSources: readonly ChatCitation[] = recordedSearchArticles.map(
  (article) => ({
    slug: article.slug,
    title: article.title,
    url: helpArticleUrl(article.slug),
  })
);

export const helpSourcesFor = (answer: string): readonly ChatCitation[] => {
  const bySlug = new Map(helpSources.map((source) => [source.slug, source]));

  const sources: ChatCitation[] = [];
  const seen = new Set<string>();

  const add = (slug: string): void => {
    if (slug === "" || seen.has(slug)) {
      return;
    }

    seen.add(slug);
    const known = bySlug.get(slug);

    sources.push(
      known ?? {
        slug,
        title: slug,
        url: helpArticleUrl(slug),
      }
    );
  };

  for (const match of answer.matchAll(HELP_SLUG_PATTERN)) {
    const slug = match.groups?.slug;

    if (slug !== undefined) {
      add(slug);
    }
  }

  const lower = answer.toLowerCase();
  const titled: { readonly index: number; readonly slug: string }[] = [];

  for (const source of helpSources) {
    const title = source.title.trim();

    if (title.length < MIN_CITED_TITLE_LENGTH || seen.has(source.slug)) {
      continue;
    }

    const index = lower.indexOf(title.toLowerCase());

    if (index !== -1) {
      titled.push({ index, slug: source.slug });
    }
  }

  const ordered = titled.toSorted((left, right) => left.index - right.index);

  for (const item of ordered) {
    add(item.slug);
  }

  return sources;
};

export const recordedArticleContextLayer = Layer.succeed(ChatArticleContext, {
  forQuestion: (question) => Effect.succeed(helpArticleContextFor(question)),
} satisfies ChatArticleContextOperations);

export const recordedArticleCitationsLayer = Layer.succeed(ChatCitations, {
  sourcesFor: (answer) => Effect.succeed(helpSourcesFor(answer)),
} satisfies ChatCitationsOperations);

export const cleanHelpAnswerMarkers = (text: string): string => {
  let cleaned = text;

  for (const marker of ANSWER_MARKERS) {
    cleaned = cleaned.replaceAll(marker, "");
  }

  return cleaned
    .replaceAll(/[ \t]{2,}/gu, " ")
    .replaceAll(/[ \t]+\n/gu, "\n")
    .trim();
};

export const helpAnswerCleanupLayer = Layer.succeed(ChatAnswerCleanup, {
  clean: ({ text }) => Effect.succeed(cleanHelpAnswerMarkers(text)),
} satisfies ChatAnswerCleanupOperations);

const cloudflareLimitOf = (
  limiter: CloudflareRateLimiter,
  key: string
): Effect.Effect<ChatRateLimitAnswer> =>
  Effect.promise(() => limiter.limit({ key })).pipe(
    Effect.catchCause(() => Effect.succeed({ success: false }))
  );

export const cloudflareRateLimitsLayer = (
  bindings: CloudflareRateLimitBindings
): Layer.Layer<ChatRateLimits> =>
  Layer.succeed(ChatRateLimits, {
    limitChat: (key) => cloudflareLimitOf(bindings.CHAT_LIMITER, key),
    limitNewConversation: (key) =>
      cloudflareLimitOf(bindings.NEW_CONV_LIMITER, key),
  } satisfies ChatRateLimitOperations);

const roomUnavailableAnswer = (): Response =>
  Response.json({ recipients: 0, success: false });

const chatRoomNamespace = <RoomId>(
  namespace: CloudflareDurableObjectNamespace<RoomId>
): ChatRoomNamespaceOperations => ({
  room: (name) => {
    const id = namespace.idFromName(name);
    const stub = namespace.get(id);

    return {
      fetch: (request) =>
        Effect.promise(() => stub.fetch(request)).pipe(
          Effect.catchCause(() => Effect.succeed(roomUnavailableAnswer()))
        ),
    };
  },
});

const silentChatRoom: ChatRoomOperations = {
  visitorMessage: () => Effect.void,
};

export const durableChatRoomLayer = <RoomId>(
  namespace?: CloudflareDurableObjectNamespace<RoomId>
): Layer.Layer<ChatRoom> =>
  namespace === undefined
    ? Layer.succeed(ChatRoom, silentChatRoom)
    : chatRoomLayer(chatRoomNamespace(namespace));

const filledApiKey = (apiKey: string | undefined): Option.Option<string> =>
  Option.fromUndefinedOr(apiKey).pipe(Option.filter((value) => value !== ""));

export const resendHandoffEmailOperations = (
  options: ResendHandoffEmailOptions
): HandoffEmailOperations => {
  const apiKey = filledApiKey(options.apiKey);

  return {
    deliver: (message: HandoffEmailMessage) =>
      Effect.gen(function* deliverResendEmail() {
        if (Option.isNone(apiKey)) {
          return false;
        }

        const request = HttpClientRequest.post(RESEND_EMAILS_URL).pipe(
          HttpClientRequest.setHeaders({
            authorization: `Bearer ${apiKey.value}`,
            "content-type": "application/json",
          }),
          HttpClientRequest.bodyText(
            JSON.stringify({
              from: message.from,
              reply_to: message.replyTo,
              subject: message.subject,
              text: message.text,
              to: message.to,
            }),
            "application/json"
          )
        );

        const accepted = yield* options.client.execute(request).pipe(
          Effect.map(
            (response) => response.status >= 200 && response.status <= 299
          ),
          Effect.catchCause(() => Effect.succeed(false))
        );

        return accepted;
      }),
  };
};

export const requireHelpLiveModel = (
  model: string | undefined
): typeof HAIKU_MODEL => {
  if (model !== HAIKU_MODEL) {
    throw new TypeError(
      `The live Help runtime refuses ANTHROPIC_MODEL "${model ?? "unset"}". Help chat answers only with ${HAIKU_MODEL} and never falls back. Fix: set ANTHROPIC_MODEL to ${HAIKU_MODEL}.`
    );
  }

  return HAIKU_MODEL;
};

export const helpLiveRuntimeConfigOf = <RoomId>(
  env: HelpLiveRuntimeEnv<RoomId>
): HelpLiveRuntimeConfig => {
  const decoded = Schema.decodeUnknownOption(helpLiveRuntimeEnvSchema)(env);

  if (Option.isSome(decoded)) {
    return decoded.value;
  }

  requireHelpLiveModel(env.ANTHROPIC_MODEL);

  throw new TypeError(
    `The live Help runtime config is incomplete. ANTHROPIC_API_KEY and CLOUDFLARE_ACCOUNT_ID must be set. Fix: set both on the Worker and set ANTHROPIC_MODEL to ${HAIKU_MODEL}.`
  );
};

export const makeLiveHelpRuntimeLayers = <RoomId>(
  env: HelpLiveRuntimeEnv<RoomId>
): Layer.Layer<HelpLiveRuntimeServices> => {
  const config = helpLiveRuntimeConfigOf(env);

  const remoteLayers = Layer.mergeAll(
    answerModelLayer,
    telegramAlertsLayer,
    Layer.effect(
      HandoffEmail,
      Effect.gen(function* buildResendHandoffEmail() {
        const client = yield* HttpClient.HttpClient;

        return resendHandoffEmailOperations({
          apiKey: config.RESEND_API_KEY,
          client,
        });
      })
    )
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        AnthropicConfig.configLayer({
          accountId: Redacted.make(config.CLOUDFLARE_ACCOUNT_ID),
          apiKey: Redacted.make(config.ANTHROPIC_API_KEY),
        }),
        TelegramConfig.configLayer({
          botToken: Option.fromUndefinedOr(config.TELEGRAM_BOT_TOKEN).pipe(
            Option.filter((value) => value !== ""),
            Option.map((value) => Redacted.make(value))
          ),
          chatId: Option.fromUndefinedOr(config.TELEGRAM_CHAT_ID).pipe(
            Option.filter((value) => value !== "")
          ),
        }),
        FetchHttpClient.layer
      )
    )
  );

  return Layer.mergeAll(
    remoteLayers,
    ChatConfig.configLayer({
      adminPassword: config.ADMIN_PASSWORD ?? "",
      evalIngestSecret: config.EVAL_INGEST_SECRET ?? "",
    }),
    cloudflareRateLimitsLayer({
      CHAT_LIMITER: env.CHAT_LIMITER,
      NEW_CONV_LIMITER: env.NEW_CONV_LIMITER,
    }),
    recordedArticleContextLayer,
    recordedArticleCitationsLayer,
    helpAnswerCleanupLayer,
    env.CHAT_ROOM === undefined
      ? durableChatRoomLayer()
      : durableChatRoomLayer(env.CHAT_ROOM)
  );
};

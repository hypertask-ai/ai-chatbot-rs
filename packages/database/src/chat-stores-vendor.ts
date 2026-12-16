import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import { RESPONSE_CACHE_TTL_SECONDS } from "@rat-stack/core";
import { VISITOR_SESSIONS_LIMIT } from "@rat-stack/core/chat-conversation-store";
import type { ChatMessage } from "@rat-stack/core/chat-message-store";
import * as RuntimeContext from "alchemy/RuntimeContext";
import { and, asc, desc, eq, gt, isNotNull, ne, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";

import {
  chatConversationLayer,
  chatMessageLayer,
  firstAnswerCacheLayer,
  queryFailure,
} from "./chat-stores.js";
import { ChatResponseCache, Conversations, Messages } from "./schema/d1.js";
import type { DatabaseVendorResource } from "./vendor.js";

const conversationColumns = {
  archived: Conversations.archived,
  created_at: Conversations.createdAt,
  has_hypertask_account: Conversations.hasHypertaskAccount,
  id: Conversations.id,
  is_eval: Conversations.isEval,
  profile_completed: Conversations.profileCompleted,
  status: Conversations.status,
  updated_at: Conversations.updatedAt,
  visitor_email: Conversations.visitorEmail,
  visitor_id: Conversations.visitorId,
  visitor_name: Conversations.visitorName,
};

const messageColumns = {
  cache_creation_input_tokens: Messages.cacheCreationInputTokens,
  cache_read_input_tokens: Messages.cacheReadInputTokens,
  content: Messages.content,
  conversation_id: Messages.conversationId,
  created_at: Messages.createdAt,
  id: Messages.id,
  input_tokens: Messages.inputTokens,
  model: Messages.model,
  output_tokens: Messages.outputTokens,
  role: Messages.role,
};

const messageValues = (message: ChatMessage) => ({
  cacheCreationInputTokens: message.usage?.cache_creation_input_tokens ?? null,
  cacheReadInputTokens: message.usage?.cache_read_input_tokens ?? null,
  content: message.content,
  conversationId: message.conversationId,
  createdAt: message.createdAt,
  id: message.id,
  inputTokens: message.usage?.input_tokens ?? null,
  model: message.model ?? null,
  outputTokens: message.usage?.output_tokens ?? null,
  role: message.role,
});

export const ChatConversationStoreLayer = (vendor: DatabaseVendorResource) =>
  Layer.unwrap(
    Match.value(vendor).pipe(
      Match.tags({
        D1: (d1) =>
          Effect.gen(function* buildD1ChatConversationStoreLayer() {
            const client = yield* Cloudflare.D1.QueryDatabase(d1.database);

            const db = yield* Drizzle.D1(client);

            return chatConversationLayer(
              Effect.succeed({
                create: (seed) =>
                  db
                    .insert(Conversations)
                    .values({
                      archived: seed.archived ? 1 : 0,
                      createdAt: seed.createdAt,
                      hasHypertaskAccount: seed.hasAccount,
                      id: seed.id,
                      isEval: seed.isEval ? 1 : 0,
                      profileCompleted: seed.profileCompleted ? 1 : 0,
                      status: seed.status,
                      updatedAt: seed.updatedAt,
                      visitorEmail: seed.email ?? null,
                      visitorId: seed.visitorId ?? "",
                      visitorName: seed.name ?? null,
                      visitorSecretHash: seed.visitorSecretHash ?? null,
                    })
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("createChatConversation")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                findReturningCustomer: (query) =>
                  db
                    .select({
                      has_hypertask_account: Conversations.hasHypertaskAccount,
                      visitor_name: Conversations.visitorName,
                    })
                    .from(Conversations)
                    .where(
                      and(
                        eq(Conversations.visitorEmail, query.email),
                        ne(Conversations.id, query.excludeId),
                        isNotNull(Conversations.visitorName),
                        eq(Conversations.isEval, 0)
                      )
                    )
                    .orderBy(desc(Conversations.updatedAt))
                    .limit(1)
                    .pipe(
                      Effect.mapError(queryFailure("findReturningCustomer")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                listRecentForVisitor: (query) =>
                  db
                    .select(conversationColumns)
                    .from(Conversations)
                    .where(
                      query.secretHash === undefined
                        ? eq(Conversations.visitorId, query.visitorId)
                        : and(
                            eq(Conversations.visitorId, query.visitorId),
                            eq(
                              Conversations.visitorSecretHash,
                              query.secretHash
                            )
                          )
                    )
                    .orderBy(desc(Conversations.updatedAt))
                    .limit(VISITOR_SESSIONS_LIMIT)
                    .pipe(
                      Effect.mapError(
                        queryFailure("listRecentVisitorSessions")
                      ),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                read: (id) =>
                  db
                    .select(conversationColumns)
                    .from(Conversations)
                    .where(eq(Conversations.id, id))
                    .limit(1)
                    .pipe(
                      Effect.mapError(queryFailure("readChatConversation")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                readAsVisitor: (query) =>
                  db
                    .select(conversationColumns)
                    .from(Conversations)
                    .where(
                      and(
                        eq(Conversations.id, query.id),
                        eq(Conversations.visitorSecretHash, query.secretHash)
                      )
                    )
                    .limit(1)
                    .pipe(
                      Effect.mapError(
                        queryFailure("readChatConversationAsVisitor")
                      ),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                saveProfile: (change) =>
                  db
                    .update(Conversations)
                    .set({
                      hasHypertaskAccount:
                        change.hasAccount ?? sql`has_hypertask_account`,
                      profileCompleted: change.markProfileCompleted
                        ? 1
                        : sql`profile_completed`,
                      updatedAt: change.at,
                      visitorEmail: change.email ?? sql`visitor_email`,
                      visitorName: change.name ?? sql`visitor_name`,
                    })
                    .where(eq(Conversations.id, change.id))
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("saveChatProfile")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                setHandoffRequested: (change) =>
                  db
                    .update(Conversations)
                    .set({
                      status: "handoff_requested",
                      updatedAt: change.at,
                    })
                    .where(eq(Conversations.id, change.id))
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("setChatHandoffRequested")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                touch: (change) =>
                  db
                    .update(Conversations)
                    .set({ updatedAt: change.at })
                    .where(eq(Conversations.id, change.id))
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("touchChatConversation")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                updateHandoffEmail: (change) =>
                  db
                    .update(Conversations)
                    .set({
                      status: "handoff_requested",
                      updatedAt: change.at,
                      visitorEmail: change.email,
                    })
                    .where(
                      and(
                        eq(Conversations.id, change.id),
                        eq(Conversations.visitorSecretHash, change.secretHash)
                      )
                    )
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("updateChatHandoffEmail")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                visitorOwnsSecret: (query) =>
                  db
                    .select({ id: Conversations.id })
                    .from(Conversations)
                    .where(
                      and(
                        eq(Conversations.visitorId, query.visitorId),
                        eq(Conversations.visitorSecretHash, query.secretHash)
                      )
                    )
                    .limit(1)
                    .pipe(
                      Effect.mapError(queryFailure("visitorOwnsSecret")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
              })
            );
          }),
        HyperdrivePostgres: () =>
          Effect.die(
            "Chat conversations have no Postgres adapter yet. Fix: provide the D1 vendor, or add the Postgres tables and adapter before choosing that vendor."
          ),
      }),
      Match.exhaustive
    )
  );

export const ChatMessageStoreLayer = (vendor: DatabaseVendorResource) =>
  Layer.unwrap(
    Match.value(vendor).pipe(
      Match.tags({
        D1: (d1) =>
          Effect.gen(function* buildD1ChatMessageStoreLayer() {
            const client = yield* Cloudflare.D1.QueryDatabase(d1.database);

            const db = yield* Drizzle.D1(client);

            return chatMessageLayer(
              Effect.succeed({
                append: (messages) =>
                  db
                    .insert(Messages)
                    .values(messages.map((message) => messageValues(message)))
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("appendChatMessages")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                list: (conversationId) =>
                  db
                    .select(messageColumns)
                    .from(Messages)
                    .where(eq(Messages.conversationId, conversationId))
                    .orderBy(asc(Messages.createdAt))
                    .pipe(
                      Effect.mapError(queryFailure("listChatMessages")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
              })
            );
          }),
        HyperdrivePostgres: () =>
          Effect.die(
            "Chat messages have no Postgres adapter yet. Fix: provide the D1 vendor, or add the Postgres tables and adapter before choosing that vendor."
          ),
      }),
      Match.exhaustive
    )
  );

export const FirstAnswerCacheLayer = (vendor: DatabaseVendorResource) =>
  Layer.unwrap(
    Match.value(vendor).pipe(
      Match.tags({
        D1: (d1) =>
          Effect.gen(function* buildD1FirstAnswerCacheLayer() {
            const client = yield* Cloudflare.D1.QueryDatabase(d1.database);

            const db = yield* Drizzle.D1(client);

            return firstAnswerCacheLayer(
              Effect.succeed({
                lookup: (cacheKey) =>
                  db
                    .select({ response: ChatResponseCache.response })
                    .from(ChatResponseCache)
                    .where(
                      and(
                        eq(ChatResponseCache.cacheKey, cacheKey),
                        gt(
                          ChatResponseCache.expiresAt,
                          sql<number>`(unixepoch())`
                        )
                      )
                    )
                    .limit(1)
                    .pipe(
                      Effect.mapError(queryFailure("readFirstAnswerCache")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
                save: (cacheKey, response) =>
                  db
                    .insert(ChatResponseCache)
                    .values({
                      cacheKey,
                      expiresAt: sql<number>`(unixepoch() + ${RESPONSE_CACHE_TTL_SECONDS})`,
                      response,
                    })
                    .onConflictDoUpdate({
                      set: {
                        createdAt: sql<number>`(unixepoch())`,
                        expiresAt: sql<number>`(unixepoch() + ${RESPONSE_CACHE_TTL_SECONDS})`,
                        response,
                      },
                      target: ChatResponseCache.cacheKey,
                    })
                    .pipe(
                      Effect.asVoid,
                      Effect.mapError(queryFailure("writeFirstAnswerCache")),
                      Effect.provide(RuntimeContext.RuntimeContext.phantom)
                    ),
              })
            );
          }),
        HyperdrivePostgres: () =>
          Effect.die(
            "The first answer cache has no Postgres adapter yet. Fix: provide the D1 vendor, or add the Postgres table and adapter before choosing that vendor."
          ),
      }),
      Match.exhaustive
    )
  );

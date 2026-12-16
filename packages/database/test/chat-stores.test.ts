import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { FirstAnswerCache, RESPONSE_CACHE_TTL_SECONDS } from "@rat-stack/core";
import type { FirstAnswerCacheOperations } from "@rat-stack/core";
import {
  ChatConversationStore,
  VISITOR_SESSIONS_LIMIT,
} from "@rat-stack/core/chat-conversation-store";
import type {
  ChatConversationOperations,
  ChatConversationSeed,
} from "@rat-stack/core/chat-conversation-store";
import { ChatMessageStore } from "@rat-stack/core/chat-message-store";
import type {
  ChatMessage,
  ChatMessageOperations,
} from "@rat-stack/core/chat-message-store";
import { and, asc, desc, eq, gt, isNotNull, ne, sql } from "drizzle-orm";
import { drizzle as drizzleSqlite } from "drizzle-orm/sql-js";
import {
  Cause,
  Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Schema,
} from "effect";
import initSqlJs from "sql.js";

import {
  chatConversationLayer,
  chatMessageLayer,
  firstAnswerCacheLayer,
  queryFailure,
} from "../src/chat-stores.js";
import type {
  ChatConversationQueries,
  ChatMessageQueries,
  FirstAnswerCacheQueries,
} from "../src/chat-stores.js";
import { databaseMigrationDirectory } from "../src/migrations.js";
import { DatabaseError } from "../src/model.js";
import type { DatabaseOperation } from "../src/model.js";
import {
  ChatResponseCache,
  Conversations,
  Messages,
} from "../src/schema/d1.js";

type TestDatabase = ReturnType<typeof drizzleSqlite>;

interface TestConversationSeed {
  readonly account?: string;
  readonly archived?: number;
  readonly createdAt?: number;
  readonly email?: string | null;
  readonly id: string;
  readonly isEval?: number;
  readonly name?: string | null;
  readonly profileCompleted?: number;
  readonly secretHash?: string | null;
  readonly status?: string;
  readonly updatedAt?: number;
  readonly visitorId?: string;
}

interface ChatStores {
  readonly cache: FirstAnswerCacheOperations;
  readonly conversations: ChatConversationOperations;
  readonly messages: ChatMessageOperations;
}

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

const messageValuesOf = (message: ChatMessage) => ({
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

const queryRows = (
  operation: DatabaseOperation,
  run: () => Promise<readonly unknown[]>
) => Effect.tryPromise({ catch: queryFailure(operation), try: run });

const queryWrite = (operation: DatabaseOperation, run: () => Promise<void>) =>
  Effect.tryPromise({ catch: queryFailure(operation), try: run });

const seedConversation = (db: TestDatabase, seed: TestConversationSeed) =>
  queryWrite("createChatConversation", () =>
    db.insert(Conversations).values({
      archived: seed.archived ?? 0,
      createdAt: seed.createdAt ?? 100,
      hasHypertaskAccount: seed.account ?? "unknown",
      id: seed.id,
      isEval: seed.isEval ?? 0,
      profileCompleted: seed.profileCompleted ?? 0,
      status: seed.status ?? "bot",
      updatedAt: seed.updatedAt ?? 100,
      visitorEmail: seed.email ?? null,
      visitorId: seed.visitorId ?? "visitor-1",
      visitorName: seed.name ?? null,
      visitorSecretHash: seed.secretHash ?? null,
    })
  );

const seedCacheRow = (
  db: TestDatabase,
  cacheKey: string,
  response: string,
  expiresAt: number
) =>
  queryWrite("writeFirstAnswerCache", () =>
    db.insert(ChatResponseCache).values({
      cacheKey,
      expiresAt,
      response,
    })
  );

const conversationQueriesOf = (db: TestDatabase): ChatConversationQueries => ({
  create: (seed) =>
    queryWrite("createChatConversation", () =>
      db.insert(Conversations).values({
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
    ),
  findReturningCustomer: (query) =>
    queryRows("findReturningCustomer", () =>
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
    ),
  listRecentForVisitor: (query) =>
    queryRows("listRecentVisitorSessions", () =>
      db
        .select(conversationColumns)
        .from(Conversations)
        .where(
          query.secretHash === undefined
            ? eq(Conversations.visitorId, query.visitorId)
            : and(
                eq(Conversations.visitorId, query.visitorId),
                eq(Conversations.visitorSecretHash, query.secretHash)
              )
        )
        .orderBy(desc(Conversations.updatedAt))
        .limit(VISITOR_SESSIONS_LIMIT)
    ),
  read: (id) =>
    queryRows("readChatConversation", () =>
      db
        .select(conversationColumns)
        .from(Conversations)
        .where(eq(Conversations.id, id))
        .limit(1)
    ),
  readAsVisitor: (query) =>
    queryRows("readChatConversationAsVisitor", () =>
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
    ),
  saveProfile: (change) =>
    queryWrite("saveChatProfile", () =>
      db
        .update(Conversations)
        .set({
          hasHypertaskAccount: change.hasAccount ?? sql`has_hypertask_account`,
          profileCompleted: change.markProfileCompleted
            ? 1
            : sql`profile_completed`,
          updatedAt: change.at,
          visitorEmail: change.email ?? sql`visitor_email`,
          visitorName: change.name ?? sql`visitor_name`,
        })
        .where(eq(Conversations.id, change.id))
    ),
  setHandoffRequested: (change) =>
    queryWrite("setChatHandoffRequested", () =>
      db
        .update(Conversations)
        .set({
          status: "handoff_requested",
          updatedAt: change.at,
        })
        .where(eq(Conversations.id, change.id))
    ),
  touch: (change) =>
    queryWrite("touchChatConversation", () =>
      db
        .update(Conversations)
        .set({ updatedAt: change.at })
        .where(eq(Conversations.id, change.id))
    ),
  updateHandoffEmail: (change) =>
    queryWrite("updateChatHandoffEmail", () =>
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
    ),
  visitorOwnsSecret: (query) =>
    queryRows("visitorOwnsSecret", () =>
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
    ),
});

const messageQueriesOf = (db: TestDatabase): ChatMessageQueries => ({
  append: (messages) =>
    queryWrite("appendChatMessages", () =>
      db
        .insert(Messages)
        .values(messages.map((message) => messageValuesOf(message)))
    ),
  list: (conversationId) =>
    queryRows("listChatMessages", () =>
      db
        .select(messageColumns)
        .from(Messages)
        .where(eq(Messages.conversationId, conversationId))
        .orderBy(asc(Messages.createdAt))
    ),
});

const cacheQueriesOf = (db: TestDatabase): FirstAnswerCacheQueries => ({
  lookup: (cacheKey) =>
    queryRows("readFirstAnswerCache", () =>
      db
        .select({ response: ChatResponseCache.response })
        .from(ChatResponseCache)
        .where(
          and(
            eq(ChatResponseCache.cacheKey, cacheKey),
            gt(ChatResponseCache.expiresAt, sql<number>`(unixepoch())`)
          )
        )
        .limit(1)
    ),
  save: (cacheKey, response) =>
    queryWrite("writeFirstAnswerCache", () =>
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
    ),
});

const withStores = <A, E>(
  use: (db: TestDatabase, stores: ChatStores) => Effect.Effect<A, E>
) =>
  Effect.gen(function* prepareChatStores() {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const SQL = yield* Effect.promise(() => initSqlJs());

    const database = yield* Effect.acquireRelease(
      Effect.sync(() => new SQL.Database()),
      (connection) =>
        Effect.sync(() => {
          connection.close();
        })
    );

    const migrationRoot = databaseMigrationDirectory("d1");

    const migrationDirectories = (yield* fileSystem.readDirectory(
      migrationRoot
    )).toSorted();

    for (const directory of migrationDirectories) {
      const migration = yield* fileSystem.readFileString(
        path.resolve(migrationRoot, directory, "migration.sql")
      );

      yield* Effect.sync(() => database.exec(migration));
    }

    const db = drizzleSqlite(database);

    const context = yield* Layer.build(
      Layer.mergeAll(
        chatConversationLayer(Effect.succeed(conversationQueriesOf(db))),
        chatMessageLayer(Effect.succeed(messageQueriesOf(db))),
        firstAnswerCacheLayer(Effect.succeed(cacheQueriesOf(db)))
      )
    );

    const stores: ChatStores = {
      cache: Context.get(context, FirstAnswerCache),
      conversations: Context.get(context, ChatConversationStore),
      messages: Context.get(context, ChatMessageStore),
    };

    return yield* use(db, stores);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const unusedConversationQueries: ChatConversationQueries = {
  create: () => Effect.void,
  findReturningCustomer: () => Effect.succeed([]),
  listRecentForVisitor: () => Effect.succeed([]),
  read: () => Effect.succeed([]),
  readAsVisitor: () => Effect.succeed([]),
  saveProfile: () => Effect.void,
  setHandoffRequested: () => Effect.void,
  touch: () => Effect.void,
  updateHandoffEmail: () => Effect.void,
  visitorOwnsSecret: () => Effect.succeed([]),
};

describe("chat stores over a local D1 database", () => {
  it.effect(
    "creates, reads, lists and checks ownership of visitor conversations",
    () =>
      withStores((_db, stores) =>
        Effect.gen(function* conversationLifecycle() {
          const seed: ChatConversationSeed = {
            archived: false,
            createdAt: 100,
            email: "ada@example.com",
            hasAccount: "paid",
            id: "conv-1",
            isEval: false,
            name: "Ada",
            profileCompleted: true,
            status: "bot",
            updatedAt: 200,
            visitorId: "visitor-1",
            visitorSecretHash: "hash-1",
          };

          const second: ChatConversationSeed = {
            archived: true,
            createdAt: 150,
            email: undefined,
            hasAccount: "unknown",
            id: "conv-2",
            isEval: true,
            name: undefined,
            profileCompleted: false,
            status: "handoff_requested",
            updatedAt: 300,
            visitorId: "visitor-1",
            visitorSecretHash: "hash-2",
          };

          yield* stores.conversations.create(seed);
          yield* stores.conversations.create(second);

          const first = yield* stores.conversations.read("conv-1");

          expect(first).toEqual({
            archived: false,
            createdAt: 100,
            email: "ada@example.com",
            hasAccount: "paid",
            id: "conv-1",
            isEval: false,
            name: "Ada",
            profileCompleted: true,
            status: "bot",
            updatedAt: 200,
            visitorId: "visitor-1",
          });
          expect(
            yield* stores.conversations.read("conv-missing")
          ).toBeUndefined();

          const owned = yield* stores.conversations.readAsVisitor({
            id: "conv-1",
            secretHash: "hash-1",
          });

          expect(owned).toEqual(first);
          expect(
            yield* stores.conversations.readAsVisitor({
              id: "conv-1",
              secretHash: "wrong-hash",
            })
          ).toBeUndefined();
          expect(
            yield* stores.conversations.visitorOwnsSecret({
              secretHash: "hash-1",
              visitorId: "visitor-1",
            })
          ).toBe(true);
          expect(
            yield* stores.conversations.visitorOwnsSecret({
              secretHash: "hash-1",
              visitorId: "visitor-2",
            })
          ).toBe(false);

          const allRecent = yield* stores.conversations.listRecentForVisitor({
            secretHash: undefined,
            visitorId: "visitor-1",
          });

          expect(allRecent.map((conversation) => conversation.id)).toEqual([
            "conv-2",
            "conv-1",
          ]);

          const scopedRecent = yield* stores.conversations.listRecentForVisitor(
            {
              secretHash: "hash-1",
              visitorId: "visitor-1",
            }
          );

          expect(scopedRecent.map((conversation) => conversation.id)).toEqual([
            "conv-1",
          ]);
        })
      )
  );

  it.effect(
    "finds a returning customer and saves profile, handoff and touch changes",
    () =>
      withStores((db, stores) =>
        Effect.gen(function* conversationUpdates() {
          yield* seedConversation(db, {
            account: "free",
            createdAt: 100,
            email: "ada@example.com",
            id: "conv-old",
            name: "Ada Older",
            updatedAt: 100,
            visitorId: "visitor-old",
          });
          yield* seedConversation(db, {
            account: "paid",
            createdAt: 100,
            email: "ada@example.com",
            id: "conv-newest",
            name: "Ada Newest",
            updatedAt: 300,
            visitorId: "visitor-newest",
          });
          yield* seedConversation(db, {
            account: "paid",
            createdAt: 100,
            email: "ada@example.com",
            id: "conv-eval",
            isEval: 1,
            name: "Ada Eval",
            updatedAt: 400,
            visitorId: "visitor-eval",
          });
          yield* seedConversation(db, {
            createdAt: 100,
            email: "ada@example.com",
            id: "conv-unnamed",
            updatedAt: 500,
            visitorId: "visitor-unnamed",
          });

          const newest = yield* stores.conversations.findReturningCustomer({
            email: "ada@example.com",
            excludeId: "conv-old",
          });

          expect(newest).toEqual({
            hasAccount: "paid",
            name: "Ada Newest",
          });

          const older = yield* stores.conversations.findReturningCustomer({
            email: "ada@example.com",
            excludeId: "conv-newest",
          });

          expect(older).toEqual({
            hasAccount: "free",
            name: "Ada Older",
          });
          expect(
            yield* stores.conversations.findReturningCustomer({
              email: "nobody@example.com",
              excludeId: "conv-old",
            })
          ).toBeUndefined();

          yield* stores.conversations.create({
            archived: false,
            createdAt: 50,
            email: undefined,
            hasAccount: "unknown",
            id: "conv-profile",
            isEval: false,
            name: undefined,
            profileCompleted: false,
            status: "bot",
            updatedAt: 50,
            visitorId: "visitor-profile",
            visitorSecretHash: "hash-profile",
          });

          yield* stores.conversations.saveProfile({
            at: 600,
            email: "ada@example.com",
            hasAccount: undefined,
            id: "conv-profile",
            markProfileCompleted: false,
            name: undefined,
          });

          const emailOnly = yield* stores.conversations.read("conv-profile");

          expect(emailOnly).toMatchObject({
            email: "ada@example.com",
            hasAccount: "unknown",
            name: undefined,
            profileCompleted: false,
            updatedAt: 600,
          });

          yield* stores.conversations.saveProfile({
            at: 700,
            email: undefined,
            hasAccount: "paid",
            id: "conv-profile",
            markProfileCompleted: true,
            name: "Ada",
          });

          const completed = yield* stores.conversations.read("conv-profile");

          expect(completed).toMatchObject({
            email: "ada@example.com",
            hasAccount: "paid",
            name: "Ada",
            profileCompleted: true,
            updatedAt: 700,
          });

          yield* stores.conversations.setHandoffRequested({
            at: 800,
            id: "conv-profile",
          });

          const handoff = yield* stores.conversations.read("conv-profile");

          expect(handoff).toMatchObject({
            status: "handoff_requested",
            updatedAt: 800,
          });

          yield* stores.conversations.touch({
            at: 900,
            id: "conv-profile",
          });

          const touched = yield* stores.conversations.read("conv-profile");

          expect(touched).toMatchObject({
            status: "handoff_requested",
            updatedAt: 900,
          });
        })
      )
  );

  it.effect(
    "saves a handoff email once and refuses a repeat inside the window",
    () =>
      withStores((db, stores) =>
        Effect.gen(function* handoffEmail() {
          yield* seedConversation(db, {
            account: "paid",
            createdAt: 100,
            email: null,
            id: "conv-handoff",
            name: "Ada",
            profileCompleted: 1,
            secretHash: "hash-1",
            updatedAt: 100,
            visitorId: "visitor-handoff",
          });

          expect(
            yield* stores.conversations.requestHandoffEmail({
              at: 200,
              email: "first@example.com",
              id: "conv-handoff",
              repeatWindowSeconds: 60,
              secretHash: "wrong-hash",
            })
          ).toBe("not_found");

          expect(
            yield* stores.conversations.requestHandoffEmail({
              at: 200,
              email: "first@example.com",
              id: "conv-handoff",
              repeatWindowSeconds: 60,
              secretHash: "hash-1",
            })
          ).toBe("saved");

          expect(
            yield* stores.conversations.read("conv-handoff")
          ).toMatchObject({
            email: "first@example.com",
            status: "handoff_requested",
            updatedAt: 200,
          });

          expect(
            yield* stores.conversations.requestHandoffEmail({
              at: 230,
              email: "second@example.com",
              id: "conv-handoff",
              repeatWindowSeconds: 60,
              secretHash: "hash-1",
            })
          ).toBe("too_soon");

          expect(
            yield* stores.conversations.read("conv-handoff")
          ).toMatchObject({
            email: "first@example.com",
            updatedAt: 200,
          });

          expect(
            yield* stores.conversations.requestHandoffEmail({
              at: 260,
              email: "second@example.com",
              id: "conv-handoff",
              repeatWindowSeconds: 60,
              secretHash: "hash-1",
            })
          ).toBe("saved");

          expect(
            yield* stores.conversations.read("conv-handoff")
          ).toMatchObject({
            email: "second@example.com",
            status: "handoff_requested",
            updatedAt: 260,
          });

          expect(
            yield* stores.conversations.requestHandoffEmail({
              at: 300,
              email: "second@example.com",
              id: "conv-missing",
              repeatWindowSeconds: 60,
              secretHash: "hash-1",
            })
          ).toBe("not_found");
        })
      )
  );

  it.effect("appends and lists messages with their token usage", () =>
    withStores((db, stores) =>
      Effect.gen(function* chatMessages() {
        yield* seedConversation(db, {
          createdAt: 1,
          id: "conv-messages",
          updatedAt: 1,
          visitorId: "visitor-messages",
        });

        yield* stores.messages.append([
          {
            content: "Second asked",
            conversationId: "conv-messages",
            createdAt: 20,
            id: "msg-user-2",
            role: "user",
          },
          {
            content: "First answer",
            conversationId: "conv-messages",
            createdAt: 10,
            id: "msg-bot-1",
            model: "claude-haiku-5-5",
            role: "bot",
            usage: {
              cache_creation_input_tokens: 5,
              cache_read_input_tokens: 2,
              input_tokens: 100,
              output_tokens: 40,
            },
          },
        ]);

        yield* stores.messages.append([]);

        yield* stores.messages.append([
          {
            content: "On it",
            conversationId: "conv-messages",
            createdAt: 30,
            id: "msg-admin-1",
            role: "admin",
          },
        ]);

        expect(yield* stores.messages.list("conv-messages")).toEqual([
          {
            content: "First answer",
            conversationId: "conv-messages",
            createdAt: 10,
            id: "msg-bot-1",
            model: "claude-haiku-5-5",
            role: "bot",
            usage: {
              cache_creation_input_tokens: 5,
              cache_read_input_tokens: 2,
              input_tokens: 100,
              output_tokens: 40,
            },
          },
          {
            content: "Second asked",
            conversationId: "conv-messages",
            createdAt: 20,
            id: "msg-user-2",
            role: "user",
          },
          {
            content: "On it",
            conversationId: "conv-messages",
            createdAt: 30,
            id: "msg-admin-1",
            role: "admin",
          },
        ]);
        expect(yield* stores.messages.list("conv-missing")).toEqual([]);
      })
    )
  );

  it.effect(
    "caches a first answer, overwrites it and ignores expired or blank keys",
    () =>
      withStores((db, stores) =>
        Effect.gen(function* firstAnswerCache() {
          expect(
            yield* stores.cache.lookup("  How much is Pro? ")
          ).toBeUndefined();

          yield* stores.cache.save("  How much is Pro? ", "Pro is $16.");

          expect(yield* stores.cache.lookup("how much is pro")).toBe(
            "Pro is $16."
          );

          yield* stores.cache.save("How much is PRO", "Pro is $17.");

          expect(yield* stores.cache.lookup("how much is pro")).toBe(
            "Pro is $17."
          );

          yield* seedCacheRow(db, "expired", "Stale", 1);

          expect(yield* stores.cache.lookup("expired")).toBeUndefined();

          yield* stores.cache.save("expired", "Fresh");

          expect(yield* stores.cache.lookup("expired")).toBe("Fresh");

          yield* stores.cache.save("   ", "Ignored");

          expect(yield* stores.cache.lookup("   ")).toBeUndefined();
        })
      )
  );

  it.effect("maps malformed rows to DatabaseError with their operation", () =>
    Effect.gen(function* mapMalformedRows() {
      const conversationSource: ChatConversationQueries = {
        ...unusedConversationQueries,
        read: () =>
          Effect.succeed([
            {
              archived: 0,
              created_at: 10,
              has_hypertask_account: "unknown",
              id: "bad",
              is_eval: 0,
              profile_completed: 0,
              status: "bogus",
              updated_at: 10,
              visitor_email: null,
              visitor_id: "visitor-1",
              visitor_name: null,
            },
          ]),
      };

      const conversationContext = yield* Layer.build(
        chatConversationLayer(Effect.succeed(conversationSource))
      );

      const conversations = Context.get(
        conversationContext,
        ChatConversationStore
      );

      const conversationExit = yield* Effect.exit(conversations.read("bad"));

      expect(Exit.isFailure(conversationExit)).toBe(true);

      if (Exit.isFailure(conversationExit)) {
        const error = Cause.squash(conversationExit.cause);

        expect(Schema.is(DatabaseError)(error)).toBe(true);

        if (Schema.is(DatabaseError)(error)) {
          expect(error.operation).toBe("readChatConversation");
        }
      }

      const messageSource: ChatMessageQueries = {
        append: () => Effect.void,
        list: () =>
          Effect.succeed([
            {
              cache_creation_input_tokens: null,
              cache_read_input_tokens: null,
              content: "Broken",
              conversation_id: "conv-1",
              created_at: 10,
              id: "msg-bad",
              input_tokens: null,
              model: null,
              output_tokens: null,
              role: "bogus",
            },
          ]),
      };

      const messageContext = yield* Layer.build(
        chatMessageLayer(Effect.succeed(messageSource))
      );

      const messages = Context.get(messageContext, ChatMessageStore);

      const messageExit = yield* Effect.exit(messages.list("conv-1"));

      expect(Exit.isFailure(messageExit)).toBe(true);

      if (Exit.isFailure(messageExit)) {
        const error = Cause.squash(messageExit.cause);

        expect(Schema.is(DatabaseError)(error)).toBe(true);

        if (Schema.is(DatabaseError)(error)) {
          expect(error.operation).toBe("listChatMessages");
        }
      }

      const cacheSource: FirstAnswerCacheQueries = {
        lookup: () => Effect.succeed([{ response: 42 }]),
        save: () => Effect.void,
      };

      const cacheContext = yield* Layer.build(
        firstAnswerCacheLayer(Effect.succeed(cacheSource))
      );

      const cache = Context.get(cacheContext, FirstAnswerCache);

      const cacheExit = yield* Effect.exit(cache.lookup("broken"));

      expect(Exit.isFailure(cacheExit)).toBe(true);

      if (Exit.isFailure(cacheExit)) {
        const error = Cause.squash(cacheExit.cause);

        expect(Schema.is(DatabaseError)(error)).toBe(true);

        if (Schema.is(DatabaseError)(error)) {
          expect(error.operation).toBe("readFirstAnswerCache");
        }
      }
    }).pipe(Effect.scoped)
  );
});

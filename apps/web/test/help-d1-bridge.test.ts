import { describe, expect, it } from "@effect/vitest";
import { FirstAnswerCache, RESPONSE_CACHE_TTL_SECONDS } from "@rat-stack/core";
import { AdminConversationStore } from "@rat-stack/core/admin-conversation-store";
import { ChatConversationStore } from "@rat-stack/core/chat-conversation-store";
import { ChatMessageStore } from "@rat-stack/core/chat-message-store";
import { Effect, Layer, Option } from "effect";

import { createD1HelpStores } from "../src/server/help-d1-bridge.js";
import type {
  CloudflareD1Database,
  CloudflareD1PreparedStatement,
  SqlParam,
} from "../src/server/help-d1-bridge.js";

interface CapturedQuery {
  readonly params: readonly SqlParam[];
  readonly sql: string;
}

interface FakeD1 {
  readonly database: CloudflareD1Database;
  readonly queries: readonly CapturedQuery[];
}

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

const d1LayersOf = (database: CloudflareD1Database) => {
  const stores = createD1HelpStores(database);

  return Layer.mergeAll(
    stores.adminStore,
    stores.chatConversationLayer,
    stores.chatMessageLayer,
    stores.firstAnswerCacheLayer
  );
};

const conversationBaseRow = {
  archived: 0,
  created_at: 100,
  has_hypertask_account: "paid",
  id: "conv-1",
  is_eval: 0,
  profile_completed: 1,
  status: "bot",
  updated_at: 200,
  visitor_email: "ada@example.com",
  visitor_id: "visitor-1",
  visitor_name: "Ada",
};

const botMessageRow = {
  cache_creation_input_tokens: 5,
  cache_read_input_tokens: 2,
  content: "First answer",
  conversation_id: "conv-messages",
  created_at: 10,
  id: "msg-bot-1",
  input_tokens: 100,
  model: "claude-haiku-5-5",
  output_tokens: 40,
  role: "bot",
};

const userMessageRow = {
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  content: "Second asked",
  conversation_id: "conv-messages",
  created_at: 20,
  id: "msg-user-2",
  input_tokens: null,
  model: null,
  output_tokens: null,
  role: "user",
};

const usageDayRow = {
  cache_creation_input_tokens: 30_000,
  cache_creation_input_tokens_over_100k: 30_000,
  cache_read_input_tokens: 10_000,
  cache_read_input_tokens_over_100k: 0,
  day: "1970-01-02",
  input_tokens: 101_000,
  input_tokens_over_100k: 100_000,
  messages: 2,
  model: "claude-haiku-5-5",
  output_tokens: 3000,
  output_tokens_over_100k: 2000,
};

describe("Cloudflare Worker D1 Help bridge", () => {
  it.effect(
    "creates, reads, lists and updates visitor conversations through D1",
    () => {
      const d1 = fakeD1((sql, params) => {
        const [first, second] = params;

        if (sql.includes("INSERT INTO conversations")) {
          return [];
        }

        if (sql.includes("SELECT has_hypertask_account, visitor_name")) {
          return [{ has_hypertask_account: "paid", visitor_name: "Ada" }];
        }

        if (sql.includes("SELECT id")) {
          return second === "hash-1" ? [{ id: "conv-1" }] : [];
        }

        if (
          sql.includes("SELECT archived, created_at") &&
          sql.includes("WHERE id = ? AND visitor_secret_hash = ?")
        ) {
          if (first === "conv-recent" && second === "hash-1") {
            return [
              {
                ...conversationBaseRow,
                id: "conv-recent",
                status: "handoff_requested",
                updated_at: 190,
              },
            ];
          }

          if (first === "conv-1" && second === "hash-1") {
            return [conversationBaseRow];
          }

          return [];
        }

        if (
          sql.includes("SELECT archived, created_at") &&
          sql.includes("WHERE visitor_id = ? AND visitor_secret_hash = ?")
        ) {
          return [conversationBaseRow];
        }

        if (
          sql.includes("SELECT archived, created_at") &&
          sql.includes("WHERE id = ?")
        ) {
          return first === "conv-1" ? [conversationBaseRow] : [];
        }

        if (
          sql.includes("SELECT archived, created_at") &&
          sql.includes("WHERE visitor_id = ?")
        ) {
          return [
            conversationBaseRow,
            {
              ...conversationBaseRow,
              id: "conv-0",
              updated_at: 150,
            },
          ];
        }

        return [];
      });

      return Effect.gen(function* exerciseConversations() {
        const conversations = yield* ChatConversationStore;

        yield* conversations.create({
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
        });

        const created = d1.queries.at(-1);

        expect(created?.sql).toContain("INSERT INTO conversations");
        expect(created?.params).toEqual([
          0,
          100,
          "paid",
          "conv-1",
          0,
          1,
          "bot",
          200,
          "ada@example.com",
          "visitor-1",
          "Ada",
          "hash-1",
        ]);

        const loaded = yield* conversations.read("conv-1");

        expect(loaded).toEqual({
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
        expect(yield* conversations.read("conv-missing")).toBeUndefined();

        const owned = yield* conversations.readAsVisitor({
          id: "conv-1",
          secretHash: "hash-1",
        });

        expect(owned).toEqual(loaded);
        expect(
          yield* conversations.readAsVisitor({
            id: "conv-1",
            secretHash: "wrong-hash",
          })
        ).toBeUndefined();

        const visitorRead = d1.queries.at(-1);

        expect(visitorRead?.sql).toContain("visitor_secret_hash = ?");
        expect(visitorRead?.params).toEqual(["conv-1", "wrong-hash"]);

        expect(
          yield* conversations.findReturningCustomer({
            email: "ada@example.com",
            excludeId: "conv-1",
          })
        ).toEqual({ hasAccount: "paid", name: "Ada" });
        expect(d1.queries.at(-1)?.params).toEqual([
          "ada@example.com",
          "conv-1",
        ]);

        const allRecent = yield* conversations.listRecentForVisitor({
          secretHash: undefined,
          visitorId: "visitor-1",
        });

        expect(allRecent.map((conversation) => conversation.id)).toEqual([
          "conv-1",
          "conv-0",
        ]);

        const allRecentQuery = d1.queries.at(-1);

        expect(allRecentQuery?.params).toEqual(["visitor-1", 20]);
        expect(allRecentQuery?.sql).not.toContain("visitor_secret_hash = ?");

        const scopedRecent = yield* conversations.listRecentForVisitor({
          secretHash: "hash-1",
          visitorId: "visitor-1",
        });

        expect(scopedRecent.map((conversation) => conversation.id)).toEqual([
          "conv-1",
        ]);
        expect(d1.queries.at(-1)?.params).toEqual(["visitor-1", "hash-1", 20]);

        yield* conversations.saveProfile({
          at: 600,
          email: "new@example.com",
          hasAccount: undefined,
          id: "conv-1",
          markProfileCompleted: false,
          name: undefined,
        });

        const profileQuery = d1.queries.at(-1);

        expect(profileQuery?.sql).toContain(
          "COALESCE(?, has_hypertask_account)"
        );
        expect(profileQuery?.params).toEqual([
          null,
          0,
          600,
          "new@example.com",
          null,
          "conv-1",
        ]);

        yield* conversations.setHandoffRequested({ at: 800, id: "conv-1" });

        expect(d1.queries.at(-1)?.params).toEqual([
          "handoff_requested",
          800,
          "conv-1",
        ]);

        yield* conversations.touch({ at: 900, id: "conv-1" });

        expect(d1.queries.at(-1)?.params).toEqual([900, "conv-1"]);

        expect(
          yield* conversations.requestHandoffEmail({
            at: 200,
            email: "first@example.com",
            id: "conv-1",
            repeatWindowSeconds: 60,
            secretHash: "hash-1",
          })
        ).toBe("saved");

        const handoffEmailQuery = d1.queries.at(-1);

        expect(handoffEmailQuery?.sql).toContain("visitor_email = ?");
        expect(handoffEmailQuery?.params).toEqual([
          "handoff_requested",
          200,
          "first@example.com",
          "conv-1",
          "hash-1",
        ]);

        const beforeTooSoon = d1.queries.length;

        expect(
          yield* conversations.requestHandoffEmail({
            at: 200,
            email: "second@example.com",
            id: "conv-recent",
            repeatWindowSeconds: 60,
            secretHash: "hash-1",
          })
        ).toBe("too_soon");

        expect(d1.queries.length).toBe(beforeTooSoon + 1);
        expect(d1.queries.at(-1)?.params).toEqual(["conv-recent", "hash-1"]);

        expect(
          yield* conversations.visitorOwnsSecret({
            secretHash: "hash-1",
            visitorId: "visitor-1",
          })
        ).toBe(true);
        expect(
          yield* conversations.visitorOwnsSecret({
            secretHash: "wrong-hash",
            visitorId: "visitor-1",
          })
        ).toBe(false);
      }).pipe(Effect.provide(d1LayersOf(d1.database)));
    }
  );

  it.effect("appends and lists chat messages through D1", () => {
    const d1 = fakeD1((sql, params) => {
      const [first] = params;

      if (sql.includes("INSERT INTO messages")) {
        return [];
      }

      if (sql.includes("SELECT cache_creation_input_tokens")) {
        return first === "conv-messages" ? [botMessageRow, userMessageRow] : [];
      }

      return [];
    });

    return Effect.gen(function* exerciseMessages() {
      const messages = yield* ChatMessageStore;

      yield* messages.append([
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
      ]);

      const appendQuery = d1.queries.at(-1);

      expect(appendQuery?.sql).toContain("INSERT INTO messages");
      expect(appendQuery?.sql).toContain(
        "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      expect(appendQuery?.params).toEqual([
        5,
        2,
        "First answer",
        "conv-messages",
        10,
        "msg-bot-1",
        100,
        "claude-haiku-5-5",
        40,
        "bot",
        null,
        null,
        "Second asked",
        "conv-messages",
        20,
        "msg-user-2",
        null,
        null,
        null,
        "user",
      ]);

      const beforeEmptyAppend = d1.queries.length;

      yield* messages.append([]);

      expect(d1.queries.length).toBe(beforeEmptyAppend);

      expect(yield* messages.list("conv-messages")).toEqual([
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
      ]);
      expect(yield* messages.list("conv-missing")).toEqual([]);
      expect(d1.queries.at(-1)?.params).toEqual(["conv-missing"]);
    }).pipe(Effect.provide(d1LayersOf(d1.database)));
  });

  it.effect("looks up and saves first answers in the D1 cache", () => {
    const d1 = fakeD1((sql, params) => {
      const [cacheKey] = params;

      if (sql.includes("INSERT INTO chat_response_cache")) {
        return [];
      }

      if (sql.includes("SELECT response")) {
        return cacheKey === "how much is pro"
          ? [{ response: "Pro is $16." }]
          : [];
      }

      return [];
    });

    return Effect.gen(function* exerciseCache() {
      const cache = yield* FirstAnswerCache;

      expect(yield* cache.lookup("  How much is Pro? ")).toBe("Pro is $16.");

      const lookupQuery = d1.queries.at(-1);

      expect(lookupQuery?.sql).toContain("expires_at > unixepoch()");
      expect(lookupQuery?.params).toEqual(["how much is pro"]);
      expect(yield* cache.lookup("expired")).toBeUndefined();

      yield* cache.save("How much is PRO", "Pro is $17.");

      const saveQuery = d1.queries.at(-1);

      expect(saveQuery?.sql).toContain("ON CONFLICT (cache_key) DO UPDATE");
      expect(saveQuery?.params).toEqual([
        "how much is pro",
        RESPONSE_CACHE_TTL_SECONDS,
        "Pro is $17.",
        RESPONSE_CACHE_TTL_SECONDS,
        "Pro is $17.",
      ]);

      const beforeBlank = d1.queries.length;

      expect(yield* cache.lookup("   ")).toBeUndefined();

      yield* cache.save("   ", "Ignored");

      expect(d1.queries.length).toBe(beforeBlank);
    }).pipe(Effect.provide(d1LayersOf(d1.database)));
  });

  it.effect(
    "serves admin inbox, customer, messages, writes and usage over D1",
    () => {
      const d1 = fakeD1((sql, params) => {
        const [first] = params;

        if (sql.includes("INSERT INTO messages")) {
          return [];
        }

        if (sql.includes("AS first_message")) {
          return [
            {
              ...conversationBaseRow,
              first_message: "My invoices are late",
              message_count: 3,
            },
          ];
        }

        if (sql.includes("AS last_message")) {
          return [
            {
              ...conversationBaseRow,
              last_message: "I can help",
              last_message_role: "admin",
              last_message_time: 5200,
              message_count: 3,
            },
          ];
        }

        if (sql.includes("SELECT cache_creation_input_tokens")) {
          return first === "conv-1" ? [botMessageRow, userMessageRow] : [];
        }

        if (sql.includes("SELECT archived, created_at")) {
          return first === "conv-1" ? [conversationBaseRow] : [];
        }

        if (sql.includes("AS day")) {
          return [usageDayRow];
        }

        return [];
      });

      return Effect.gen(function* exerciseAdmin() {
        const admin = yield* AdminConversationStore;

        yield* admin.appendMessage({
          content: "I can help",
          conversationId: "conv-1",
          id: "msg-admin-1",
        });

        const appendQuery = d1.queries.at(-1);

        expect(appendQuery?.sql).toContain("INSERT INTO messages");
        expect(appendQuery?.params).toEqual([
          "I can help",
          "conv-1",
          "msg-admin-1",
          "admin",
        ]);

        yield* admin.archiveMany({ at: 700, ids: ["conv-1", "conv-two"] });

        const archiveQuery = d1.queries.at(-1);

        expect(archiveQuery?.sql).toContain("WHERE id IN (?, ?)");
        expect(archiveQuery?.params).toEqual([1, 700, "conv-1", "conv-two"]);

        const beforeEmptyArchive = d1.queries.length;

        yield* admin.archiveMany({ at: 700, ids: [] });

        expect(d1.queries.length).toBe(beforeEmptyArchive);

        expect(yield* admin.listCustomer("ada@example.com")).toEqual([
          {
            archived: 0,
            created_at: 100,
            first_message: "My invoices are late",
            has_hypertask_account: "paid",
            id: "conv-1",
            is_eval: 0,
            message_count: 3,
            profile_completed: 1,
            status: "bot",
            updated_at: 200,
            visitor_email: "ada@example.com",
            visitor_id: "visitor-1",
            visitor_name: "Ada",
          },
        ]);
        expect(d1.queries.at(-1)?.params).toEqual(["ada@example.com"]);

        expect(yield* admin.listInbox({ archived: false })).toEqual([
          {
            archived: 0,
            created_at: 100,
            has_hypertask_account: "paid",
            id: "conv-1",
            is_eval: 0,
            last_message: "I can help",
            last_message_role: "admin",
            last_message_time: 5200,
            message_count: 3,
            profile_completed: 1,
            status: "bot",
            updated_at: 200,
            visitor_email: "ada@example.com",
            visitor_id: "visitor-1",
            visitor_name: "Ada",
          },
        ]);
        expect(d1.queries.at(-1)?.params).toEqual([0, 50]);

        yield* admin.listInbox({ archived: true });

        expect(d1.queries.at(-1)?.params).toEqual([1, 50]);

        expect(yield* admin.listMessages("conv-1")).toEqual([
          botMessageRow,
          userMessageRow,
        ]);
        expect(d1.queries.at(-1)?.params).toEqual(["conv-1"]);

        expect(
          Option.getOrUndefined(yield* admin.readConversation("conv-1"))
        ).toEqual({
          archived: 0,
          created_at: 100,
          has_hypertask_account: "paid",
          id: "conv-1",
          is_eval: 0,
          profile_completed: 1,
          status: "bot",
          updated_at: 200,
          visitor_email: "ada@example.com",
          visitor_id: "visitor-1",
          visitor_name: "Ada",
        });

        const missing = yield* admin.readConversation("conv-missing");

        expect(Option.isNone(missing)).toBe(true);

        yield* admin.setArchived({ archived: true, at: 800, id: "conv-1" });

        expect(d1.queries.at(-1)?.params).toEqual([1, 800, "conv-1"]);

        yield* admin.setStatus({
          at: 810,
          id: "conv-1",
          status: "human",
        });

        const statusQuery = d1.queries.at(-1);

        expect(statusQuery?.sql).toContain("SET status = ?, updated_at = ?");
        expect(statusQuery?.params).toEqual(["human", 810, "conv-1"]);

        yield* admin.setUpdatedAt({ at: 820, id: "conv-1" });

        expect(d1.queries.at(-1)?.params).toEqual([820, "conv-1"]);

        expect(yield* admin.usageRows(50_000)).toEqual([usageDayRow]);

        const usageQuery = d1.queries.at(-1);

        expect(usageQuery?.sql).toContain("AS input_tokens_over_100k");
        expect(usageQuery?.params).toEqual([50_000]);
      }).pipe(Effect.provide(d1LayersOf(d1.database)));
    }
  );
});

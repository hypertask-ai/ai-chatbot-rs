import { RESPONSE_CACHE_TTL_SECONDS } from "@rat-stack/core";
import type { FirstAnswerCache } from "@rat-stack/core";
import type { AdminConversationStore } from "@rat-stack/core/admin-conversation-store";
import { VISITOR_SESSIONS_LIMIT } from "@rat-stack/core/chat-conversation-store";
import type { ChatConversationStore } from "@rat-stack/core/chat-conversation-store";
import type { ChatMessageStore } from "@rat-stack/core/chat-message-store";
import {
  adminConversationLayer,
  chatConversationLayer,
  chatMessageLayer,
  firstAnswerCacheLayer,
  queryFailure,
} from "@rat-stack/database";
import type {
  AdminConversationQueries,
  ChatConversationQueries,
  ChatMessageQueries,
  DatabaseOperation,
  FirstAnswerCacheQueries,
} from "@rat-stack/database";
import { Effect } from "effect";
import type { Layer } from "effect";

export type SqlParam = string | number | null;

export interface CloudflareD1Result {
  readonly results: readonly unknown[];
}

export interface CloudflareD1PreparedStatement {
  readonly all: () => Promise<CloudflareD1Result>;
  readonly bind: (
    ...values: readonly SqlParam[]
  ) => CloudflareD1PreparedStatement;
  readonly run: () => Promise<CloudflareD1Result>;
}

export interface CloudflareD1Database {
  readonly prepare: (query: string) => CloudflareD1PreparedStatement;
}

export interface D1HelpStores {
  readonly adminStore: Layer.Layer<AdminConversationStore>;
  readonly chatConversationLayer: Layer.Layer<ChatConversationStore>;
  readonly chatMessageLayer: Layer.Layer<ChatMessageStore>;
  readonly firstAnswerCacheLayer: Layer.Layer<FirstAnswerCache>;
}

const CONVERSATION_COLUMNS =
  "archived, created_at, has_hypertask_account, id, is_eval, profile_completed, status, updated_at, visitor_email, visitor_id, visitor_name";

const MESSAGE_COLUMNS =
  "cache_creation_input_tokens, cache_read_input_tokens, content, conversation_id, created_at, id, input_tokens, model, output_tokens, role";

const ADMIN_INBOX_LIMIT = 50;

const PROMPT_TIER_TOKENS = 100_000;

const PROMPT_OVER_TIER = `COALESCE(input_tokens, 0) + COALESCE(cache_creation_input_tokens, 0) + COALESCE(cache_read_input_tokens, 0) > ${PROMPT_TIER_TOKENS}`;

const selectRows = (
  database: CloudflareD1Database,
  operation: DatabaseOperation,
  query: string,
  values: readonly SqlParam[]
) =>
  Effect.tryPromise({
    catch: queryFailure(operation),
    try: () =>
      database
        .prepare(query)
        .bind(...values)
        .all(),
  }).pipe(Effect.map((result) => result.results));

const runQuery = (
  database: CloudflareD1Database,
  operation: DatabaseOperation,
  query: string,
  values: readonly SqlParam[]
) =>
  Effect.tryPromise({
    catch: queryFailure(operation),
    try: () =>
      database
        .prepare(query)
        .bind(...values)
        .run(),
  }).pipe(Effect.asVoid);

const conversationQueriesOf = (
  database: CloudflareD1Database
): ChatConversationQueries => ({
  create: (seed) =>
    runQuery(
      database,
      "createChatConversation",
      `INSERT INTO conversations (archived, created_at, has_hypertask_account, id, is_eval, profile_completed, status, updated_at, visitor_email, visitor_id, visitor_name, visitor_secret_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        seed.archived ? 1 : 0,
        seed.createdAt,
        seed.hasAccount,
        seed.id,
        seed.isEval ? 1 : 0,
        seed.profileCompleted ? 1 : 0,
        seed.status,
        seed.updatedAt,
        seed.email ?? null,
        seed.visitorId ?? "",
        seed.name ?? null,
        seed.visitorSecretHash ?? null,
      ]
    ),
  findReturningCustomer: (query) =>
    selectRows(
      database,
      "findReturningCustomer",
      `SELECT has_hypertask_account, visitor_name
       FROM conversations
       WHERE visitor_email = ? AND id <> ? AND visitor_name IS NOT NULL AND is_eval = 0
       ORDER BY updated_at DESC
       LIMIT 1`,
      [query.email, query.excludeId]
    ),
  listRecentForVisitor: (query) =>
    query.secretHash === undefined
      ? selectRows(
          database,
          "listRecentVisitorSessions",
          `SELECT ${CONVERSATION_COLUMNS}
           FROM conversations
           WHERE visitor_id = ?
           ORDER BY updated_at DESC
           LIMIT ?`,
          [query.visitorId, VISITOR_SESSIONS_LIMIT]
        )
      : selectRows(
          database,
          "listRecentVisitorSessions",
          `SELECT ${CONVERSATION_COLUMNS}
           FROM conversations
           WHERE visitor_id = ? AND visitor_secret_hash = ?
           ORDER BY updated_at DESC
           LIMIT ?`,
          [query.visitorId, query.secretHash, VISITOR_SESSIONS_LIMIT]
        ),
  read: (id) =>
    selectRows(
      database,
      "readChatConversation",
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE id = ?
       LIMIT 1`,
      [id]
    ),
  readAsVisitor: (query) =>
    selectRows(
      database,
      "readChatConversationAsVisitor",
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE id = ? AND visitor_secret_hash = ?
       LIMIT 1`,
      [query.id, query.secretHash]
    ),
  saveProfile: (change) =>
    runQuery(
      database,
      "saveChatProfile",
      `UPDATE conversations
       SET has_hypertask_account = COALESCE(?, has_hypertask_account),
           profile_completed = CASE WHEN ? THEN 1 ELSE profile_completed END,
           updated_at = ?,
           visitor_email = COALESCE(?, visitor_email),
           visitor_name = COALESCE(?, visitor_name)
       WHERE id = ?`,
      [
        change.hasAccount ?? null,
        change.markProfileCompleted ? 1 : 0,
        change.at,
        change.email ?? null,
        change.name ?? null,
        change.id,
      ]
    ),
  setHandoffRequested: (change) =>
    runQuery(
      database,
      "setChatHandoffRequested",
      `UPDATE conversations
       SET status = ?, updated_at = ?
       WHERE id = ?`,
      ["handoff_requested", change.at, change.id]
    ),
  touch: (change) =>
    runQuery(
      database,
      "touchChatConversation",
      `UPDATE conversations
       SET updated_at = ?
       WHERE id = ?`,
      [change.at, change.id]
    ),
  updateHandoffEmail: (change) =>
    runQuery(
      database,
      "updateChatHandoffEmail",
      `UPDATE conversations
       SET status = ?, updated_at = ?, visitor_email = ?
       WHERE id = ? AND visitor_secret_hash = ?`,
      [
        "handoff_requested",
        change.at,
        change.email,
        change.id,
        change.secretHash,
      ]
    ),
  visitorOwnsSecret: (query) =>
    selectRows(
      database,
      "visitorOwnsSecret",
      `SELECT id
       FROM conversations
       WHERE visitor_id = ? AND visitor_secret_hash = ?
       LIMIT 1`,
      [query.visitorId, query.secretHash]
    ),
});

const messageQueriesOf = (
  database: CloudflareD1Database
): ChatMessageQueries => ({
  append: (messages) => {
    if (messages.length === 0) {
      return Effect.void;
    }

    const placeholders = messages
      .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .join(", ");

    const values = messages.flatMap((message) => [
      message.usage?.cache_creation_input_tokens ?? null,
      message.usage?.cache_read_input_tokens ?? null,
      message.content,
      message.conversationId,
      message.createdAt,
      message.id,
      message.usage?.input_tokens ?? null,
      message.model ?? null,
      message.usage?.output_tokens ?? null,
      message.role,
    ]);

    return runQuery(
      database,
      "appendChatMessages",
      `INSERT INTO messages (${MESSAGE_COLUMNS})
       VALUES ${placeholders}`,
      values
    );
  },
  list: (conversationId) =>
    selectRows(
      database,
      "listChatMessages",
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`,
      [conversationId]
    ),
});

const cacheQueriesOf = (
  database: CloudflareD1Database
): FirstAnswerCacheQueries => ({
  lookup: (cacheKey) =>
    selectRows(
      database,
      "readFirstAnswerCache",
      `SELECT response
       FROM chat_response_cache
       WHERE cache_key = ? AND expires_at > unixepoch()
       LIMIT 1`,
      [cacheKey]
    ),
  save: (cacheKey, response) =>
    runQuery(
      database,
      "writeFirstAnswerCache",
      `INSERT INTO chat_response_cache (cache_key, expires_at, response)
       VALUES (?, unixepoch() + ?, ?)
       ON CONFLICT (cache_key) DO UPDATE SET
         created_at = unixepoch(),
         expires_at = unixepoch() + ?,
         response = ?`,
      [
        cacheKey,
        RESPONSE_CACHE_TTL_SECONDS,
        response,
        RESPONSE_CACHE_TTL_SECONDS,
        response,
      ]
    ),
});

const adminConversationQueriesOf = (
  database: CloudflareD1Database
): AdminConversationQueries => ({
  appendMessage: (message) =>
    runQuery(
      database,
      "setAdminMessage",
      `INSERT INTO messages (content, conversation_id, id, role)
       VALUES (?, ?, ?, ?)`,
      [message.content, message.conversationId, message.id, "admin"]
    ),
  archiveMany: (change) => {
    if (change.ids.length === 0) {
      return Effect.void;
    }

    const placeholders = change.ids.map(() => "?").join(", ");

    return runQuery(
      database,
      "archiveAdminConversations",
      `UPDATE conversations
       SET archived = ?, updated_at = ?
       WHERE id IN (${placeholders})`,
      [1, change.at, ...change.ids]
    );
  },
  listCustomer: (email) =>
    selectRows(
      database,
      "listCustomerConversations",
      `SELECT ${CONVERSATION_COLUMNS},
         (SELECT content FROM messages WHERE messages.conversation_id = conversations.id ORDER BY messages.created_at ASC LIMIT 1) AS first_message,
         (SELECT COUNT(*) FROM messages WHERE messages.conversation_id = conversations.id) AS message_count
       FROM conversations
       WHERE visitor_email = ?
       ORDER BY created_at DESC`,
      [email]
    ),
  listInbox: (query) =>
    selectRows(
      database,
      "listAdminConversations",
      `SELECT ${CONVERSATION_COLUMNS},
         (SELECT content FROM messages WHERE messages.conversation_id = conversations.id ORDER BY messages.created_at DESC LIMIT 1) AS last_message,
         (SELECT role FROM messages WHERE messages.conversation_id = conversations.id ORDER BY messages.created_at DESC LIMIT 1) AS last_message_role,
         (SELECT created_at FROM messages WHERE messages.conversation_id = conversations.id ORDER BY messages.created_at DESC LIMIT 1) AS last_message_time,
         (SELECT COUNT(*) FROM messages WHERE messages.conversation_id = conversations.id) AS message_count
       FROM conversations
       WHERE archived = ? AND COALESCE(is_eval, 0) = 0
       ORDER BY CASE WHEN status = 'handoff_requested' THEN 0 ELSE 1 END, updated_at DESC
       LIMIT ?`,
      [query.archived ? 1 : 0, ADMIN_INBOX_LIMIT]
    ),
  listMessages: (conversationId) =>
    selectRows(
      database,
      "listAdminMessages",
      `SELECT ${MESSAGE_COLUMNS}
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`,
      [conversationId]
    ),
  readConversation: (id) =>
    selectRows(
      database,
      "readAdminConversation",
      `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations
       WHERE id = ?
       LIMIT 1`,
      [id]
    ),
  setArchived: (change) =>
    runQuery(
      database,
      "setAdminArchived",
      `UPDATE conversations
       SET archived = ?, updated_at = ?
       WHERE id = ?`,
      [change.archived ? 1 : 0, change.at, change.id]
    ),
  setStatus: (change) =>
    runQuery(
      database,
      "setAdminStatus",
      `UPDATE conversations
       SET status = ?, updated_at = ?
       WHERE id = ?`,
      [change.status, change.at, change.id]
    ),
  setUpdatedAt: (change) =>
    runQuery(
      database,
      "touchAdminConversation",
      `UPDATE conversations
       SET updated_at = ?
       WHERE id = ?`,
      [change.at, change.id]
    ),
  usageRows: (since) =>
    selectRows(
      database,
      "readAdminUsage",
      `SELECT
         SUM(COALESCE(cache_creation_input_tokens, 0)) AS cache_creation_input_tokens,
         SUM(CASE WHEN ${PROMPT_OVER_TIER} THEN COALESCE(cache_creation_input_tokens, 0) ELSE 0 END) AS cache_creation_input_tokens_over_100k,
         SUM(COALESCE(cache_read_input_tokens, 0)) AS cache_read_input_tokens,
         SUM(CASE WHEN ${PROMPT_OVER_TIER} THEN COALESCE(cache_read_input_tokens, 0) ELSE 0 END) AS cache_read_input_tokens_over_100k,
         date(created_at, 'unixepoch') AS day,
         SUM(COALESCE(input_tokens, 0)) AS input_tokens,
         SUM(CASE WHEN ${PROMPT_OVER_TIER} THEN COALESCE(input_tokens, 0) ELSE 0 END) AS input_tokens_over_100k,
         COUNT(*) AS messages,
         COALESCE(model, '') AS model,
         SUM(COALESCE(output_tokens, 0)) AS output_tokens,
         SUM(CASE WHEN ${PROMPT_OVER_TIER} THEN COALESCE(output_tokens, 0) ELSE 0 END) AS output_tokens_over_100k
       FROM messages
       WHERE role = 'bot' AND model IS NOT NULL AND created_at >= ?
       GROUP BY date(created_at, 'unixepoch'), COALESCE(model, '')
       ORDER BY date(created_at, 'unixepoch') ASC`,
      [since]
    ),
});

export const createD1HelpStores = (
  database: CloudflareD1Database
): D1HelpStores => ({
  adminStore: adminConversationLayer(
    Effect.succeed(adminConversationQueriesOf(database))
  ),
  chatConversationLayer: chatConversationLayer(
    Effect.succeed(conversationQueriesOf(database))
  ),
  chatMessageLayer: chatMessageLayer(
    Effect.succeed(messageQueriesOf(database))
  ),
  firstAnswerCacheLayer: firstAnswerCacheLayer(
    Effect.succeed(cacheQueriesOf(database))
  ),
});

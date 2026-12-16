import { DateTime, Effect, Option, Schema } from "effect";

import type { SupportFetchError } from "./support-fetch-error.js";

export { SupportFetchError } from "./support-fetch-error.js";

export const SUPPORT_TOOL_NAMES = [
  "accept_handoff",
  "archive_conversation",
  "check_unresolved",
  "close_conversation",
  "create_article",
  "delete_article",
  "get_article",
  "get_conversation",
  "list_articles",
  "list_conversations",
  "reply_to_conversation",
  "search_articles",
  "update_article",
] as const;

export type SupportToolName = (typeof SUPPORT_TOOL_NAMES)[number];

export type SupportToolKind = "read" | "write";

export interface SupportFetchRequest {
  readonly body?: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
}

export interface SupportFetchResponse {
  readonly json: () => Effect.Effect<unknown, SupportFetchError>;
  readonly ok: boolean;
  readonly status: number;
}

export class SupportToolError extends Schema.TaggedError<
  SupportToolError,
  { readonly brand: unique symbol }
>()("SupportToolError", {
  detail: Schema.String,
  fix: Schema.String,
}) {
  override get message(): string {
    return `${this.detail}. Fix: ${this.fix}`;
  }
}

export type SupportMcpError = SupportFetchError | SupportToolError;

export type SupportFetch = (
  url: string,
  request: SupportFetchRequest
) => Effect.Effect<SupportFetchResponse, SupportFetchError>;

export interface SupportToolConfig {
  readonly accountId: string;
  readonly adminBaseUrl: string;
  readonly adminToken: string;
  readonly apiToken: string;
  readonly databaseId: string;
  readonly fetch: SupportFetch;
  readonly helpSiteUrl: string;
  readonly nowSeconds: () => number;
}

export interface SupportToolInput {
  readonly archived?: boolean | undefined;
  readonly category?: string | undefined;
  readonly content?: string | undefined;
  readonly conversation_id?: string | undefined;
  readonly excerpt?: string | undefined;
  readonly limit?: number | undefined;
  readonly message?: string | undefined;
  readonly query?: string | undefined;
  readonly slug?: string | undefined;
  readonly status?: string | undefined;
  readonly title?: string | undefined;
}

export interface SupportToolText {
  readonly text: string;
  readonly type: "text";
}

export interface SupportToolOutcome {
  readonly content: readonly SupportToolText[];
}

export interface SupportToolDefinition {
  readonly description: string;
  readonly kind: SupportToolKind;
  readonly run: (
    input: SupportToolInput,
    config: SupportToolConfig
  ) => Effect.Effect<SupportToolOutcome, SupportMcpError>;
}

export interface UnresolvedConversation {
  readonly id: string;
  readonly lastAdminReplyTime: number | null;
  readonly lastUserMessage: string;
  readonly lastUserMessageTime: number | null;
  readonly status: string;
  readonly visitorEmail: string;
  readonly visitorName: string;
}

export interface UnresolvedFetchOptions {
  readonly adminToken: string;
  readonly fetch: SupportFetch;
  readonly helpSiteUrl: string;
  readonly nowSeconds: number;
}

interface AdminPostBody {
  readonly content?: string | undefined;
}

interface D1QueryOutcome {
  readonly meta: { readonly changes?: number | undefined } | undefined;
  readonly results: readonly SupportRow[];
}

const D1_API_BASE = "https://api.cloudflare.com/client/v4";

export const UNRESOLVED_STALE_SECONDS = 1800;

const SupportRowSchema = Schema.Struct({
  category: Schema.optional(Schema.NullOr(Schema.String)),
  content: Schema.optional(Schema.NullOr(Schema.String)),
  conversation_id: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.optional(Schema.NullOr(Schema.Finite)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  excerpt: Schema.optional(Schema.NullOr(Schema.String)),
  has_hypertask_account: Schema.optional(Schema.NullOr(Schema.Finite)),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  last_admin_reply_time: Schema.optional(Schema.NullOr(Schema.Finite)),
  last_message: Schema.optional(Schema.NullOr(Schema.String)),
  last_message_role: Schema.optional(Schema.NullOr(Schema.String)),
  last_user_msg: Schema.optional(Schema.NullOr(Schema.String)),
  last_user_msg_time: Schema.optional(Schema.NullOr(Schema.Finite)),
  message_count: Schema.optional(Schema.NullOr(Schema.Finite)),
  role: Schema.optional(Schema.NullOr(Schema.String)),
  slug: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  updated_at: Schema.optional(Schema.NullOr(Schema.Finite)),
  visitor_email: Schema.optional(Schema.NullOr(Schema.String)),
  visitor_name: Schema.optional(Schema.NullOr(Schema.String)),
});

type SupportRow = typeof SupportRowSchema.Type;

type SupportTextKey =
  | "category"
  | "content"
  | "error"
  | "excerpt"
  | "id"
  | "last_message"
  | "last_message_role"
  | "last_user_msg"
  | "role"
  | "slug"
  | "status"
  | "title"
  | "visitor_email"
  | "visitor_name";

type SupportNumberKey =
  | "created_at"
  | "has_hypertask_account"
  | "last_admin_reply_time"
  | "last_user_msg_time"
  | "message_count"
  | "updated_at";

type SupportSqlValue = string | number | null;

const D1QueryResultSchema = Schema.Struct({
  meta: Schema.optional(
    Schema.Struct({ changes: Schema.optional(Schema.Finite) })
  ),
  results: Schema.optional(Schema.Array(SupportRowSchema)),
});

const D1ResponseSchema = Schema.Struct({
  errors: Schema.optional(
    Schema.Array(Schema.Struct({ message: Schema.String }))
  ),
  result: Schema.Array(D1QueryResultSchema),
  success: Schema.Boolean,
});

const decodeD1Response = Schema.decodeUnknownEffect(D1ResponseSchema);

const decodeJsonRow = Schema.decodeUnknownEffect(SupportRowSchema);

const decodeJsonRows = Schema.decodeUnknownEffect(
  Schema.Array(SupportRowSchema)
);

const CONVERSATION_STATUS_FILTERS = [
  "all",
  "bot",
  "closed",
  "handoff_requested",
  "human",
] as const;

const ConversationStatusFilterSchema = Schema.Literals(
  CONVERSATION_STATUS_FILTERS
);

const decodeConversationStatusFilter = Schema.decodeUnknownOption(
  ConversationStatusFilterSchema
);

const decodeFailure = (error: Schema.SchemaError): SupportToolError =>
  new SupportToolError({
    detail: `Invalid support response: ${error.message}`,
    fix: "check that the support endpoint returns the expected JSON shape.",
  });

const textResult = (text: string): SupportToolOutcome => ({
  content: [{ text, type: "text" }],
});

const requireValue = (
  value: string,
  name: string
): Effect.Effect<string, SupportToolError> =>
  value.trim() === ""
    ? Effect.fail(
        new SupportToolError({
          detail: `Missing ${name}`,
          fix: `set ${name} before using the support MCP tools.`,
        })
      )
    : Effect.succeed(value);

export const bearerAuthorization = (
  token: string,
  name: string
): Effect.Effect<string, SupportToolError> =>
  requireValue(token, name).pipe(Effect.map((value) => `Bearer ${value}`));

const textField = (row: SupportRow, key: SupportTextKey): string | undefined =>
  row[key] ?? undefined;

const numberOfField = (
  row: SupportRow,
  key: SupportNumberKey
): number | null | undefined => row[key];

const textOr = (value: string | undefined, fallback: string): string =>
  value !== undefined && value !== "" ? value : fallback;

const formatTimestamp = (epoch: number | null): string => {
  if (epoch === null) {
    return "N/A";
  }

  return `${DateTime.formatIso(DateTime.makeUnsafe(epoch * 1000))
    .replace("T", " ")
    .slice(0, 19)} UTC`;
};

export const unresolvedRowOf = (row: SupportRow): UnresolvedConversation => ({
  id: textField(row, "id") ?? "",
  lastAdminReplyTime: numberOfField(row, "last_admin_reply_time") ?? null,
  lastUserMessage: textField(row, "last_user_msg") ?? "",
  lastUserMessageTime: numberOfField(row, "last_user_msg_time") ?? null,
  status: textField(row, "status") ?? "",
  visitorEmail: textField(row, "visitor_email") ?? "",
  visitorName: textField(row, "visitor_name") ?? "",
});

export const unresolvedNeedsReply = (row: UnresolvedConversation): boolean =>
  row.lastAdminReplyTime === null ||
  (row.lastUserMessageTime ?? 0) > row.lastAdminReplyTime;

export const unresolvedOlderThan = (
  row: UnresolvedConversation,
  thresholdSeconds: number
): boolean =>
  row.lastUserMessageTime !== null &&
  unresolvedNeedsReply(row) &&
  row.lastUserMessageTime < thresholdSeconds;

export const formatUnresolvedConversations = (
  rows: readonly UnresolvedConversation[],
  nowSeconds: number
): string => {
  if (rows.length === 0) {
    return "No unresolved conversations. All clear!";
  }

  const needing = rows.filter(unresolvedNeedsReply).length;

  const text = rows
    .map((row) => {
      const waiting = unresolvedNeedsReply(row);

      const minutes =
        row.lastUserMessageTime === null
          ? "?"
          : Math.round((nowSeconds - row.lastUserMessageTime) / 60);

      const state = waiting ? "!!! NEEDS REPLY" : "replied";

      return `${state} [${row.status.toUpperCase()}] ${textOr(row.visitorName, "Anonymous")} <${textOr(row.visitorEmail, "no email")}>
  ID: ${row.id}
  Last user msg: ${minutes} min ago
  Preview: ${row.lastUserMessage.slice(0, 100)}`;
    })
    .join("\n\n");

  return `${rows.length} open conversation(s), ${needing} need attention:\n\n${text}`;
};

const queryD1 = (
  config: SupportToolConfig,
  sql: string,
  params: readonly SupportSqlValue[] = []
): Effect.Effect<D1QueryOutcome, SupportMcpError> =>
  Effect.gen(function* runQueryD1() {
    const accountId = yield* requireValue(
      config.accountId,
      "CLOUDFLARE_ACCOUNT_ID"
    );

    const databaseId = yield* requireValue(
      config.databaseId,
      "CLOUDFLARE_DATABASE_ID"
    );

    const authorization = yield* bearerAuthorization(
      config.apiToken,
      "CLOUDFLARE_API_TOKEN"
    );

    const response = yield* config.fetch(
      `${D1_API_BASE}/accounts/${accountId}/d1/database/${databaseId}/query`,
      {
        body: JSON.stringify({ params, sql }),
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        method: "POST",
      }
    );

    const payload = yield* response.json();

    const decoded = yield* decodeD1Response(payload).pipe(
      Effect.mapError(decodeFailure)
    );

    if (!decoded.success) {
      const messages = (decoded.errors ?? [])
        .map((error) => error.message)
        .join(", ");

      return yield* new SupportToolError({
        detail: `D1 query failed: ${textOr(messages, "unknown error")}`,
        fix: "check the D1 credentials and SQL.",
      });
    }

    const [first] = decoded.result;

    return { meta: first?.meta, results: first?.results ?? [] };
  });

const adminPost = (
  config: SupportToolConfig,
  path: string,
  body: AdminPostBody = {}
): Effect.Effect<SupportRow, SupportMcpError> =>
  Effect.gen(function* runAdminPost() {
    const authorization = yield* bearerAuthorization(
      config.adminToken,
      "ADMIN_PASSWORD"
    );

    const response = yield* config.fetch(`${config.adminBaseUrl}${path}`, {
      body: JSON.stringify(body),
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    const payload = yield* response.json();

    return yield* decodeJsonRow(payload).pipe(Effect.mapError(decodeFailure));
  });

const listConversations = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runListConversations() {
    const decodedStatus = decodeConversationStatusFilter(input.status ?? "all");

    if (Option.isNone(decodedStatus)) {
      return yield* new SupportToolError({
        detail: `Unknown status ${input.status ?? ""}`,
        fix: `use one of ${CONVERSATION_STATUS_FILTERS.join(", ")}.`,
      });
    }

    const statusValue = decodedStatus.value;

    const archived = input.archived ?? false;

    const limit = input.limit ?? 20;

    const statusFilter = statusValue === "all" ? "" : "AND c.status = ?";

    const params: SupportSqlValue[] = [archived ? 1 : 0];

    if (statusValue !== "all") {
      params.push(statusValue);
    }

    params.push(limit);

    const { results } = yield* queryD1(
      config,
      `SELECT c.*,
      (SELECT content FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message,
      (SELECT COUNT(*) FROM messages WHERE conversation_id = c.id) as message_count,
      (SELECT role FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) as last_message_role
    FROM conversations c
    WHERE c.archived = ? AND COALESCE(c.is_eval, 0) = 0 ${statusFilter}
    ORDER BY
      CASE WHEN c.status = 'handoff_requested' THEN 0 ELSE 1 END,
      c.updated_at DESC
    LIMIT ?`,
      params
    );

    if (results.length === 0) {
      return textResult("No conversations found.");
    }

    const text = results
      .map((row) => {
        const message = textField(row, "last_message") ?? "No messages";

        return `[${(textField(row, "status") ?? "").toUpperCase()}] ${textOr(textField(row, "visitor_name"), "Anonymous")} <${textOr(textField(row, "visitor_email"), "no email")}>
  ID: ${textField(row, "id") ?? ""} | Messages: ${numberOfField(row, "message_count") ?? 0} | Last: ${textField(row, "last_message_role") ?? ""}
  Updated: ${formatTimestamp(numberOfField(row, "updated_at") ?? null)}
  Preview: ${message.slice(0, 100)}`;
      })
      .join("\n\n");

    return textResult(`${results.length} conversation(s):\n\n${text}`);
  });

const getConversation = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runGetConversation() {
    const conversationId = yield* requireValue(
      input.conversation_id ?? "",
      "conversation_id"
    );

    const [conversation, messages] = yield* Effect.all(
      [
        queryD1(config, "SELECT * FROM conversations WHERE id = ?", [
          conversationId,
        ]),
        queryD1(
          config,
          "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at",
          [conversationId]
        ),
      ],
      { concurrency: "unbounded" }
    );

    const [conversationRow] = conversation.results;

    if (conversationRow === undefined) {
      return textResult("Conversation not found.");
    }

    const header = `Visitor: ${textOr(textField(conversationRow, "visitor_name"), "Anonymous")} <${textOr(textField(conversationRow, "visitor_email"), "no email")}>
Account: ${numberOfField(conversationRow, "has_hypertask_account") ?? 0} | Status: ${textField(conversationRow, "status") ?? ""}
Created: ${formatTimestamp(numberOfField(conversationRow, "created_at") ?? null)} | Updated: ${formatTimestamp(numberOfField(conversationRow, "updated_at") ?? null)}
Messages: ${messages.results.length}`;

    const thread = messages.results
      .map(
        (row) =>
          `[${(textField(row, "role") ?? "").toUpperCase()}] ${formatTimestamp(numberOfField(row, "created_at") ?? null)}\n${textField(row, "content") ?? ""}`
      )
      .join("\n\n---\n\n");

    return textResult(`${header}\n\n${"=".repeat(60)}\n\n${thread}`);
  });

const CHECK_UNRESOLVED_SQL = `SELECT c.id, c.visitor_name, c.visitor_email, c.status, c.updated_at,
  (SELECT content FROM messages WHERE conversation_id = c.id AND role = 'user' ORDER BY created_at DESC LIMIT 1) as last_user_msg,
  (SELECT created_at FROM messages WHERE conversation_id = c.id AND role = 'user' ORDER BY created_at DESC LIMIT 1) as last_user_msg_time,
  (SELECT created_at FROM messages WHERE conversation_id = c.id AND role = 'admin' ORDER BY created_at DESC LIMIT 1) as last_admin_reply_time
FROM conversations c
WHERE c.status IN ('handoff_requested', 'human')
  AND c.archived = 0
  AND COALESCE(c.is_eval, 0) = 0
ORDER BY c.updated_at DESC`;

const checkUnresolved = (
  _input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runCheckUnresolved() {
    const { results } = yield* queryD1(config, CHECK_UNRESOLVED_SQL);

    const rows = results.map(unresolvedRowOf);

    return textResult(formatUnresolvedConversations(rows, config.nowSeconds()));
  });

const listArticles = (
  _input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runListArticles() {
    const { results } = yield* queryD1(
      config,
      "SELECT title, slug, excerpt, category FROM articles ORDER BY category, title"
    );

    if (results.length === 0) {
      return textResult("No articles.");
    }

    const text = results
      .map(
        (row) =>
          `[${textField(row, "category") ?? ""}] ${textField(row, "title") ?? ""}\n  /${textField(row, "slug") ?? ""}\n  ${textField(row, "excerpt") ?? ""}`
      )
      .join("\n\n");

    return textResult(`${results.length} article(s):\n\n${text}`);
  });

const getArticle = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runGetArticle() {
    const slug = yield* requireValue(input.slug ?? "", "slug");

    const { results } = yield* queryD1(
      config,
      "SELECT * FROM articles WHERE slug = ?",
      [slug]
    );

    const [article] = results;

    if (article === undefined) {
      return textResult(`Article '${slug}' not found.`);
    }

    return textResult(
      `# ${textField(article, "title") ?? ""}\nURL: ${config.helpSiteUrl}/help/${textField(article, "slug") ?? ""}\nCategory: ${textField(article, "category") ?? ""}\n\n${textField(article, "content") ?? ""}`
    );
  });

const searchArticles = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runSearchArticles() {
    const query = yield* requireValue(input.query ?? "", "query");

    const keywords = query
      .toLowerCase()
      .split(/\s+/u)
      .filter((word) => word.length > 2);

    if (keywords.length === 0) {
      return textResult("Query too short.");
    }

    const conditions = keywords
      .map(() => "(LOWER(title) LIKE ? OR LOWER(content) LIKE ?)")
      .join(" OR ");

    const params = keywords.flatMap((keyword) => [
      `%${keyword}%`,
      `%${keyword}%`,
    ]);

    const { results } = yield* queryD1(
      config,
      `SELECT id, title, slug, excerpt, category FROM articles WHERE ${conditions} LIMIT 10`,
      params
    );

    if (results.length === 0) {
      return textResult("No articles found.");
    }

    const text = results
      .map(
        (row) =>
          `${textField(row, "title") ?? ""}\n  URL: ${config.helpSiteUrl}/help/${textField(row, "slug") ?? ""}\n  ${textOr(textField(row, "excerpt"), "No excerpt")}`
      )
      .join("\n\n");

    return textResult(`${results.length} article(s):\n\n${text}`);
  });

const createArticle = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runCreateArticle() {
    const title = yield* requireValue(input.title ?? "", "title");

    const slug = yield* requireValue(input.slug ?? "", "slug");

    const content = yield* requireValue(input.content ?? "", "content");

    const category = input.category ?? "docs";

    const id = `article-${config.nowSeconds()}`;

    yield* queryD1(
      config,
      "INSERT INTO articles (id, title, slug, content, excerpt, category) VALUES (?, ?, ?, ?, ?, ?)",
      [id, title, slug, content, input.excerpt ?? "", category]
    );

    return textResult(
      `Article created!\n  Title: ${title}\n  URL: ${config.helpSiteUrl}/help/${slug}\n  ID: ${id}`
    );
  });

const updateArticle = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runUpdateArticle() {
    const slug = yield* requireValue(input.slug ?? "", "slug");

    const existing = yield* queryD1(
      config,
      "SELECT id FROM articles WHERE slug = ?",
      [slug]
    );

    if (existing.results.length === 0) {
      return textResult(`Article with slug '${slug}' not found.`);
    }

    const updates: string[] = [];

    const params: SupportSqlValue[] = [];

    if (input.title !== undefined) {
      updates.push("title = ?");

      params.push(input.title);
    }

    if (input.content !== undefined) {
      updates.push("content = ?");

      params.push(input.content);
    }

    if (input.excerpt !== undefined) {
      updates.push("excerpt = ?");

      params.push(input.excerpt);
    }

    if (updates.length === 0) {
      return textResult("No fields to update.");
    }

    const fields = [...updates];

    updates.push("updated_at = unixepoch()");

    params.push(slug);

    yield* queryD1(
      config,
      `UPDATE articles SET ${updates.join(", ")} WHERE slug = ?`,
      params
    );

    return textResult(
      `Article '${slug}' updated. Fields changed: ${fields.join(", ")}`
    );
  });

const deleteArticle = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runDeleteArticle() {
    const slug = yield* requireValue(input.slug ?? "", "slug");

    const result = yield* queryD1(
      config,
      "DELETE FROM articles WHERE slug = ?",
      [slug]
    );

    const changed = result.meta?.changes ?? 0;

    return textResult(
      changed > 0
        ? `Article '${slug}' deleted.`
        : `Article '${slug}' not found.`
    );
  });

const replyToConversation = (
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runReplyToConversation() {
    const conversationId = yield* requireValue(
      input.conversation_id ?? "",
      "conversation_id"
    );

    const message = yield* requireValue(input.message ?? "", "message");

    const result = yield* adminPost(
      config,
      `/api/conversations/${conversationId}/message`,
      { content: message }
    );

    const error = textField(result, "error");

    if (error !== undefined) {
      return textResult(`Error: ${error}`);
    }

    return textResult(`Reply sent (msg ID: ${textField(result, "id") ?? ""}).`);
  });

const conversationWrite = (
  config: SupportToolConfig,
  conversationIdInput: string | undefined,
  action: string,
  successText: string
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runConversationWrite() {
    const conversationId = yield* requireValue(
      conversationIdInput ?? "",
      "conversation_id"
    );

    const result = yield* adminPost(
      config,
      `/api/conversations/${conversationId}/${action}`
    );

    const error = textField(result, "error");

    if (error !== undefined) {
      return textResult(`Error: ${error}`);
    }

    return textResult(successText);
  });

export const SUPPORT_TOOLS = {
  accept_handoff: {
    description:
      "Accept a handoff request, moving the conversation from bot to human mode.",
    kind: "write",
    run: (input, config) =>
      conversationWrite(
        config,
        input.conversation_id,
        "accept",
        "Handoff accepted. Conversation is now in human mode."
      ),
  },
  archive_conversation: {
    description: "Archive a conversation to remove it from the active list.",
    kind: "write",
    run: (input, config) =>
      conversationWrite(
        config,
        input.conversation_id,
        "archive",
        "Conversation archived."
      ),
  },
  check_unresolved: {
    description:
      "Find conversations needing attention: handoff requests waiting, or human conversations with unanswered user messages.",
    kind: "read",
    run: checkUnresolved,
  },
  close_conversation: {
    description: "Close a conversation, marking it as resolved.",
    kind: "write",
    run: (input, config) =>
      conversationWrite(
        config,
        input.conversation_id,
        "close",
        "Conversation closed."
      ),
  },
  create_article: {
    description:
      "Create a new help desk knowledge base article that becomes immediately available for retrieval and on the help centre.",
    kind: "write",
    run: createArticle,
  },
  delete_article: {
    description: "Delete a help desk article by slug.",
    kind: "write",
    run: deleteArticle,
  },
  get_article: {
    description: "Get the full content of a help desk article by slug.",
    kind: "read",
    run: getArticle,
  },
  get_conversation: {
    description:
      "Get full conversation thread with all messages, visitor profile and complete message history.",
    kind: "read",
    run: getConversation,
  },
  list_articles: {
    description:
      "List all help desk articles with title, slug, category, and excerpt.",
    kind: "read",
    run: listArticles,
  },
  list_conversations: {
    description:
      "List help desk conversations, filtered by status and archived state, with the last message preview.",
    kind: "read",
    run: listConversations,
  },
  reply_to_conversation: {
    description:
      "Send a reply as admin to a conversation, delivered to the customer in real time.",
    kind: "write",
    run: replyToConversation,
  },
  search_articles: {
    description: "Search help desk knowledge base articles by keyword.",
    kind: "read",
    run: searchArticles,
  },
  update_article: {
    description:
      "Update an existing help desk article by slug. Only provided fields are updated.",
    kind: "write",
    run: updateArticle,
  },
} as const satisfies Record<SupportToolName, SupportToolDefinition>;

const toolEntries: ReadonlyMap<string, SupportToolDefinition> = new Map(
  Object.entries(SUPPORT_TOOLS)
);

export const dispatchSupportTool = (
  name: string,
  input: SupportToolInput,
  config: SupportToolConfig
): Effect.Effect<SupportToolOutcome, SupportMcpError> =>
  Effect.gen(function* runDispatchSupportTool() {
    const tool = toolEntries.get(name);

    if (tool === undefined) {
      return yield* new SupportToolError({
        detail: `Unknown support MCP tool ${name}`,
        fix: `use one of ${SUPPORT_TOOL_NAMES.join(", ")}.`,
      });
    }

    return yield* tool.run(input, config);
  });

export const fetchUnresolvedConversations = (
  options: UnresolvedFetchOptions
): Effect.Effect<readonly UnresolvedConversation[], SupportMcpError> =>
  Effect.gen(function* runFetchUnresolvedConversations() {
    const authorization = yield* bearerAuthorization(
      options.adminToken,
      "ADMIN_PASSWORD"
    );

    const response = yield* options.fetch(
      `${options.helpSiteUrl}/admin/api/conversations?archived=false`,
      {
        headers: { Authorization: authorization },
        method: "GET",
      }
    );

    const payload = yield* response.json();

    const rows = (yield* decodeJsonRows(payload).pipe(
      Effect.mapError(decodeFailure)
    )).map(unresolvedRowOf);

    const threshold = options.nowSeconds - UNRESOLVED_STALE_SECONDS;

    return rows.filter((row) => unresolvedOlderThan(row, threshold));
  });

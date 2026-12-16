import { FirstAnswerCache, normalizeQuestion } from "@rat-stack/core";
import type { FirstAnswerCacheOperations } from "@rat-stack/core";
import {
  ChatConversationSchema,
  ChatConversationStore,
  ReturningCustomerSchema,
} from "@rat-stack/core/chat-conversation-store";
import type {
  ChatConversation,
  ChatConversationSeed,
  ChatConversationTouch,
  ChatHandoffChange,
  ChatHandoffEmailChange,
  ChatProfileChange,
  RecentVisitorSessionsQuery,
  ReturningCustomer,
  ReturningCustomerQuery,
  VisitorConversationQuery,
  VisitorSecretQuery,
} from "@rat-stack/core/chat-conversation-store";
import {
  ChatMessageSchema,
  ChatMessageStore,
} from "@rat-stack/core/chat-message-store";
import type { ChatMessage } from "@rat-stack/core/chat-message-store";
import { Effect, Layer, Option, Schema } from "effect";

import { DatabaseError } from "./model.js";
import type { DatabaseOperation } from "./model.js";

export const queryFailure =
  (operation: DatabaseOperation) =>
  (cause: unknown): DatabaseError =>
    new DatabaseError({ cause, operation });

const ChatConversationRowSchema = Schema.Struct({
  archived: Schema.NullOr(Schema.Finite),
  created_at: Schema.NullOr(Schema.Finite),
  has_hypertask_account: Schema.NullOr(Schema.String),
  id: Schema.String,
  is_eval: Schema.NullOr(Schema.Finite),
  profile_completed: Schema.NullOr(Schema.Finite),
  status: Schema.NullOr(Schema.String),
  updated_at: Schema.NullOr(Schema.Finite),
  visitor_email: Schema.NullOr(Schema.String),
  visitor_id: Schema.String,
  visitor_name: Schema.NullOr(Schema.String),
});

type ChatConversationRow = typeof ChatConversationRowSchema.Type;

const ReturningCustomerRowSchema = Schema.Struct({
  has_hypertask_account: Schema.NullOr(Schema.String),
  visitor_name: Schema.String,
});

type ReturningCustomerRow = typeof ReturningCustomerRowSchema.Type;

const ChatMessageRowSchema = Schema.Struct({
  cache_creation_input_tokens: Schema.NullOr(Schema.Finite),
  cache_read_input_tokens: Schema.NullOr(Schema.Finite),
  content: Schema.String,
  conversation_id: Schema.String,
  created_at: Schema.NullOr(Schema.Finite),
  id: Schema.String,
  input_tokens: Schema.NullOr(Schema.Finite),
  model: Schema.NullOr(Schema.String),
  output_tokens: Schema.NullOr(Schema.Finite),
  role: Schema.String,
});

type ChatMessageRow = typeof ChatMessageRowSchema.Type;

const FirstAnswerCacheRowSchema = Schema.Struct({
  response: Schema.String,
});

const accountValue = (value: string | null): string => value ?? "unknown";

const statusValue = (value: string | null): string => value ?? "bot";

const conversationCandidate = (row: ChatConversationRow) => ({
  archived: (row.archived ?? 0) !== 0,
  createdAt: row.created_at ?? 0,
  email: row.visitor_email ?? undefined,
  hasAccount: accountValue(row.has_hypertask_account),
  id: row.id,
  isEval: (row.is_eval ?? 0) !== 0,
  name: row.visitor_name ?? undefined,
  profileCompleted: (row.profile_completed ?? 0) !== 0,
  status: statusValue(row.status),
  updatedAt: row.updated_at ?? 0,
  visitorId: row.visitor_id,
});

const returningCustomerCandidate = (row: ReturningCustomerRow) => ({
  hasAccount: accountValue(row.has_hypertask_account),
  name: row.visitor_name,
});

const tokenUsageOf = (row: ChatMessageRow) => {
  if (
    row.cache_creation_input_tokens === null &&
    row.cache_read_input_tokens === null &&
    row.input_tokens === null &&
    row.output_tokens === null
  ) {
    return null;
  }

  return {
    cache_creation_input_tokens: row.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: row.cache_read_input_tokens ?? 0,
    input_tokens: row.input_tokens ?? 0,
    output_tokens: row.output_tokens ?? 0,
  };
};

const messageCandidate = (row: ChatMessageRow) => {
  const usage = tokenUsageOf(row);

  const base = {
    content: row.content,
    conversationId: row.conversation_id,
    createdAt: row.created_at ?? 0,
    id: row.id,
    role: row.role,
  };

  const withModel = row.model === null ? base : { ...base, model: row.model };

  return usage === null ? withModel : { ...withModel, usage };
};

const decodeConversations = (
  rows: readonly unknown[],
  operation: DatabaseOperation
) =>
  Effect.gen(function* decodeChatConversations() {
    const conversations: ChatConversation[] = [];

    for (const row of rows) {
      const raw = yield* Schema.decodeUnknownEffect(ChatConversationRowSchema)(
        row
      ).pipe(Effect.mapError(queryFailure(operation)));

      const conversation = yield* Schema.decodeUnknownEffect(
        ChatConversationSchema
      )(conversationCandidate(raw)).pipe(
        Effect.mapError(queryFailure(operation))
      );

      conversations.push(conversation);
    }

    return conversations;
  });

const decodeConversation = (
  rows: readonly unknown[],
  operation: DatabaseOperation
) =>
  Effect.gen(function* decodeChatConversation() {
    const [row] = rows;

    if (row === undefined) {
      return Option.none<ChatConversation>();
    }

    const raw = yield* Schema.decodeUnknownEffect(ChatConversationRowSchema)(
      row
    ).pipe(Effect.mapError(queryFailure(operation)));

    const conversation = yield* Schema.decodeUnknownEffect(
      ChatConversationSchema
    )(conversationCandidate(raw)).pipe(
      Effect.mapError(queryFailure(operation))
    );

    return Option.some(conversation);
  });

const decodeReturningCustomer = (
  rows: readonly unknown[],
  operation: DatabaseOperation
) =>
  Effect.gen(function* decodeReturningCustomerRow() {
    const [row] = rows;

    if (row === undefined) {
      return Option.none<ReturningCustomer>();
    }

    const raw = yield* Schema.decodeUnknownEffect(ReturningCustomerRowSchema)(
      row
    ).pipe(Effect.mapError(queryFailure(operation)));

    const returning = yield* Schema.decodeUnknownEffect(
      ReturningCustomerSchema
    )(returningCustomerCandidate(raw)).pipe(
      Effect.mapError(queryFailure(operation))
    );

    return Option.some(returning);
  });

const decodeMessages = (
  rows: readonly unknown[],
  operation: DatabaseOperation
) =>
  Effect.gen(function* decodeChatMessages() {
    const messages: ChatMessage[] = [];

    for (const row of rows) {
      const raw = yield* Schema.decodeUnknownEffect(ChatMessageRowSchema)(
        row
      ).pipe(Effect.mapError(queryFailure(operation)));

      const message = yield* Schema.decodeUnknownEffect(ChatMessageSchema)(
        messageCandidate(raw)
      ).pipe(Effect.mapError(queryFailure(operation)));

      messages.push(message);
    }

    return messages;
  });

const decodeCachedAnswer = (
  rows: readonly unknown[],
  operation: DatabaseOperation
) =>
  Effect.gen(function* decodeFirstAnswerCacheRow() {
    const [row] = rows;

    if (row === undefined) {
      return Option.none<string>();
    }

    const cached = yield* Schema.decodeUnknownEffect(FirstAnswerCacheRowSchema)(
      row
    ).pipe(Effect.mapError(queryFailure(operation)));

    return Option.some(cached.response);
  });

export interface ChatConversationQueries {
  readonly create: (
    seed: ChatConversationSeed
  ) => Effect.Effect<void, DatabaseError>;
  readonly findReturningCustomer: (
    query: ReturningCustomerQuery
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
  readonly listRecentForVisitor: (
    query: RecentVisitorSessionsQuery
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
  readonly read: (
    id: string
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
  readonly readAsVisitor: (
    query: VisitorConversationQuery
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
  readonly saveProfile: (
    change: ChatProfileChange
  ) => Effect.Effect<void, DatabaseError>;
  readonly setHandoffRequested: (
    change: ChatHandoffChange
  ) => Effect.Effect<void, DatabaseError>;
  readonly touch: (
    change: ChatConversationTouch
  ) => Effect.Effect<void, DatabaseError>;
  readonly updateHandoffEmail: (
    change: ChatHandoffEmailChange
  ) => Effect.Effect<void, DatabaseError>;
  readonly visitorOwnsSecret: (
    query: VisitorSecretQuery
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
}

export interface ChatMessageQueries {
  readonly append: (
    messages: readonly ChatMessage[]
  ) => Effect.Effect<void, DatabaseError>;
  readonly list: (
    conversationId: string
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
}

export interface FirstAnswerCacheQueries {
  readonly lookup: (
    cacheKey: string
  ) => Effect.Effect<readonly unknown[], DatabaseError>;
  readonly save: (
    cacheKey: string,
    response: string
  ) => Effect.Effect<void, DatabaseError>;
}

export const chatConversationLayer = <E, R>(
  queries: Effect.Effect<ChatConversationQueries, E, R>
) =>
  Layer.effect(
    ChatConversationStore,
    Effect.gen(function* buildChatConversationStore() {
      const source = yield* queries;

      return ChatConversationStore.of({
        create: (seed) =>
          source
            .create(seed)
            .pipe(
              Effect.mapError(queryFailure("createChatConversation")),
              Effect.orDie
            ),
        findReturningCustomer: (query) =>
          Effect.gen(function* findReturningCustomer() {
            const rows = yield* source
              .findReturningCustomer(query)
              .pipe(Effect.mapError(queryFailure("findReturningCustomer")));

            const found = yield* decodeReturningCustomer(
              rows,
              "findReturningCustomer"
            );

            return Option.getOrUndefined(found);
          }).pipe(Effect.orDie),
        listRecentForVisitor: (query) =>
          Effect.gen(function* listRecentConversations() {
            const rows = yield* source
              .listRecentForVisitor(query)
              .pipe(Effect.mapError(queryFailure("listRecentVisitorSessions")));

            return yield* decodeConversations(
              rows,
              "listRecentVisitorSessions"
            );
          }).pipe(Effect.orDie),
        read: (id) =>
          Effect.gen(function* readChatConversation() {
            const rows = yield* source
              .read(id)
              .pipe(Effect.mapError(queryFailure("readChatConversation")));

            const found = yield* decodeConversation(
              rows,
              "readChatConversation"
            );

            return Option.getOrUndefined(found);
          }).pipe(Effect.orDie),
        readAsVisitor: (query) =>
          Effect.gen(function* readChatConversationAsVisitor() {
            const rows = yield* source
              .readAsVisitor(query)
              .pipe(
                Effect.mapError(queryFailure("readChatConversationAsVisitor"))
              );

            const found = yield* decodeConversation(
              rows,
              "readChatConversationAsVisitor"
            );

            return Option.getOrUndefined(found);
          }).pipe(Effect.orDie),
        requestHandoffEmail: (change) =>
          Effect.gen(function* requestChatHandoffEmail() {
            const rows = yield* source
              .readAsVisitor({
                id: change.id,
                secretHash: change.secretHash,
              })
              .pipe(Effect.mapError(queryFailure("requestChatHandoffEmail")));

            const found = yield* decodeConversation(
              rows,
              "requestChatHandoffEmail"
            );

            if (Option.isNone(found)) {
              return "not_found" as const;
            }

            const conversation = found.value;

            if (
              conversation.status === "handoff_requested" &&
              conversation.updatedAt > change.at - change.repeatWindowSeconds
            ) {
              return "too_soon" as const;
            }

            yield* source
              .updateHandoffEmail(change)
              .pipe(Effect.mapError(queryFailure("requestChatHandoffEmail")));

            return "saved" as const;
          }).pipe(Effect.orDie),
        saveProfile: (change) =>
          source
            .saveProfile(change)
            .pipe(
              Effect.mapError(queryFailure("saveChatProfile")),
              Effect.orDie
            ),
        setHandoffRequested: (change) =>
          source
            .setHandoffRequested(change)
            .pipe(
              Effect.mapError(queryFailure("setChatHandoffRequested")),
              Effect.orDie
            ),
        touch: (change) =>
          source
            .touch(change)
            .pipe(
              Effect.mapError(queryFailure("touchChatConversation")),
              Effect.orDie
            ),
        visitorOwnsSecret: (query) =>
          Effect.gen(function* checkVisitorOwnsSecret() {
            const rows = yield* source
              .visitorOwnsSecret(query)
              .pipe(Effect.mapError(queryFailure("visitorOwnsSecret")));

            return rows.length > 0;
          }).pipe(Effect.orDie),
      });
    })
  );

export const chatMessageLayer = <E, R>(
  queries: Effect.Effect<ChatMessageQueries, E, R>
) =>
  Layer.effect(
    ChatMessageStore,
    Effect.gen(function* buildChatMessageStore() {
      const source = yield* queries;

      return ChatMessageStore.of({
        append: (messages) =>
          messages.length === 0
            ? Effect.void
            : source
                .append(messages)
                .pipe(
                  Effect.mapError(queryFailure("appendChatMessages")),
                  Effect.orDie
                ),
        list: (conversationId) =>
          Effect.gen(function* listStoredChatMessages() {
            const rows = yield* source
              .list(conversationId)
              .pipe(Effect.mapError(queryFailure("listChatMessages")));

            return yield* decodeMessages(rows, "listChatMessages");
          }).pipe(Effect.orDie),
      });
    })
  );

export const firstAnswerCacheLayer = <E, R>(
  queries: Effect.Effect<FirstAnswerCacheQueries, E, R>
) =>
  Layer.effect(
    FirstAnswerCache,
    Effect.gen(function* buildFirstAnswerCache() {
      const source = yield* queries;

      const operations: FirstAnswerCacheOperations = {
        lookup: (question) =>
          Effect.gen(function* lookupFirstAnswer() {
            const cacheKey = normalizeQuestion(question);

            if (cacheKey === "") {
              return Option.none<string>();
            }

            const rows = yield* source
              .lookup(cacheKey)
              .pipe(Effect.mapError(queryFailure("readFirstAnswerCache")));

            return yield* decodeCachedAnswer(rows, "readFirstAnswerCache");
          }).pipe(Effect.map(Option.getOrUndefined), Effect.orDie),
        save: (question, response) =>
          Effect.gen(function* saveFirstAnswer() {
            const cacheKey = normalizeQuestion(question);

            if (cacheKey === "") {
              return;
            }

            yield* source
              .save(cacheKey, response)
              .pipe(Effect.mapError(queryFailure("writeFirstAnswerCache")));
          }).pipe(Effect.orDie),
      };

      return FirstAnswerCache.of(operations);
    })
  );

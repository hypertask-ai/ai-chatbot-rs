// @effect-diagnostics unstableApiUsage:off -- Admin dashboard commands use Effect HttpClient.
import { Effect, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { Command } from "foldkit";

import { sitePath } from "../../site-base-path.js";
import { Message } from "./message.js";
import { Theme } from "./model.js";

const SentReply = Schema.Struct({ id: Schema.String });

const readSentReply = HttpClientResponse.schemaBodyJson(SentReply);

const adminApiPath = (path: string): string => sitePath(`/admin/api${path}`);

const conversationPath = (id: string, action: string): string =>
  adminApiPath(`/conversations/${encodeURIComponent(id)}/${action}`);

const postChange = (path: string) =>
  Effect.gen(function* postAdminChange() {
    const request = HttpClientRequest.post(path);

    const response = yield* HttpClient.execute(request);

    return response.status >= 200 && response.status <= 299;
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.orElseSucceed(() => false)
  );

export const AcceptHandoff = Command.define("AcceptHandoff", {
  args: { id: Schema.String },
  execute: ({ id }) =>
    postChange(conversationPath(id, "accept")).pipe(
      Effect.as(Message.ConversationSynced())
    ),
  messages: [Message.ConversationSynced],
});

export const ArchiveConversation = Command.define("ArchiveConversation", {
  args: { id: Schema.String },
  execute: ({ id }) =>
    postChange(conversationPath(id, "archive")).pipe(
      Effect.as(Message.ConversationSynced())
    ),
  messages: [Message.ConversationSynced],
});

export const PersistSound = Command.define("PersistSound", {
  args: { enabled: Schema.Boolean },
  execute: ({ enabled }) =>
    Effect.sync(() => {
      try {
        window.localStorage.setItem("adminSoundEnabled", String(enabled));
      } catch {
        return Message.SoundPersisted();
      }

      return Message.SoundPersisted();
    }),
  messages: [Message.SoundPersisted],
});

export const PersistTheme = Command.define("PersistTheme", {
  args: { theme: Theme },
  execute: ({ theme }) =>
    Effect.sync(() => {
      try {
        window.localStorage.setItem("adminTheme", theme);
      } catch {
        return Message.ThemePersisted();
      }

      return Message.ThemePersisted();
    }),
  messages: [Message.ThemePersisted],
});

export const ResolveConversation = Command.define("ResolveConversation", {
  args: { id: Schema.String },
  execute: ({ id }) =>
    postChange(conversationPath(id, "close")).pipe(
      Effect.as(Message.ConversationSynced())
    ),
  messages: [Message.ConversationSynced],
});

export const SendReply = Command.define("SendReply", {
  args: { content: Schema.String, conversationId: Schema.String },
  execute: ({ content, conversationId }) =>
    Effect.gen(function* sendAdminReply() {
      const request = HttpClientRequest.post(
        conversationPath(conversationId, "message")
      ).pipe(
        HttpClientRequest.setHeaders({ "content-type": "application/json" }),
        HttpClientRequest.bodyText(
          JSON.stringify({ content }),
          "application/json"
        )
      );

      const response = yield* HttpClient.execute(request);
      const sent = yield* readSentReply(response);

      return Message.ReplySaved({
        content,
        conversationId,
        id: sent.id,
      });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.match({
        onFailure: () => Message.ReplyFailed({ content, conversationId }),
        onSuccess: (message) => message,
      })
    ),
  messages: [Message.ReplySaved, Message.ReplyFailed],
});

export const TakeOverConversation = Command.define("TakeOverConversation", {
  args: { id: Schema.String },
  execute: ({ id }) =>
    postChange(conversationPath(id, "takeover")).pipe(
      Effect.as(Message.ConversationSynced())
    ),
  messages: [Message.ConversationSynced],
});

export const UnarchiveConversation = Command.define("UnarchiveConversation", {
  args: { id: Schema.String },
  execute: ({ id }) =>
    postChange(conversationPath(id, "unarchive")).pipe(
      Effect.as(Message.ConversationSynced())
    ),
  messages: [Message.ConversationSynced],
});

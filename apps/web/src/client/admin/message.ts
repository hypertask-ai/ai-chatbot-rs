import { Schema } from "effect";
import { defineMessageUnion } from "foldkit/message";

import { MobileView, StatusFilter } from "./model.js";

export const Message = defineMessageUnion({
  AcceptedHandoff: {},
  ArchivedTabSelected: { archived: Schema.Boolean },
  ArticleLinkChosen: { slug: Schema.String },
  ArticleQueryChanged: { value: Schema.String },
  ArticleSearchClosed: {},
  ArticleSearchOpened: {},
  ChangelogClosed: {},
  ChangelogOpened: {},
  ConversationArchived: {},
  ConversationReopened: {},
  ConversationResolved: {},
  ConversationSelected: { id: Schema.String },
  ConversationSynced: {},
  ConversationTakenOver: {},
  ConversationUnarchived: {},
  CustomerHistoryClosed: {},
  CustomerHistoryOpened: {
    email: Schema.String,
    name: Schema.String,
  },
  EvalVisibilityToggled: {},
  HistoryThreadSelected: { id: Schema.String },
  MobileViewChanged: { view: MobileView },
  ReplyDraftChanged: { value: Schema.String },
  ReplyFailed: {
    content: Schema.String,
    conversationId: Schema.String,
  },
  ReplySaved: {
    content: Schema.String,
    conversationId: Schema.String,
    id: Schema.String,
  },
  ReplySubmitted: {},
  SearchChanged: { value: Schema.String },
  SoundPersisted: {},
  SoundToggled: {},
  StatusFilterChanged: { status: StatusFilter },
  ThemePersisted: {},
  ThemeToggled: {},
});

export type AppMessage = typeof Message.Type;

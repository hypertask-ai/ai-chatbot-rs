import { Option } from "effect";
import type { Update } from "foldkit";

import {
  AcceptHandoff,
  ArchiveConversation,
  PersistSound,
  PersistTheme,
  ResolveConversation,
  SendReply,
  TakeOverConversation,
  UnarchiveConversation,
} from "./command.js";
import { Message } from "./message.js";
import type { AppMessage } from "./message.js";
import { articleUrlOf, customerThreadsOf } from "./model.js";
import type {
  AdminConversationValue,
  AdminMessageValue,
  AppModel,
  ArticleSearchValue,
  ConversationDetailValue,
} from "./model.js";

type UpdateReturn = Update.Return<AppModel, AppMessage>;

const activeDetailOf = (model: AppModel): ConversationDetailValue | null =>
  Option.getOrNull(model.thread);

const replaceConversation = (
  model: AppModel,
  id: string,
  change: (conversation: AdminConversationValue) => AdminConversationValue
): AppModel => ({
  ...model,
  conversations: model.conversations.map((conversation) =>
    conversation.id === id ? change(conversation) : conversation
  ),
  thread: Option.match(model.thread, {
    onNone: () => Option.none(),
    onSome: (detail) =>
      Option.some(
        detail.conversation.id === id
          ? {
              conversation: change(detail.conversation),
              messages: detail.messages,
            }
          : detail
      ),
  }),
});

const selectedModel = (model: AppModel, id: string): AppModel => {
  const conversation = model.conversations.find(
    (candidate) => candidate.id === id
  );

  if (conversation === undefined) {
    return model;
  }

  const messages: readonly AdminMessageValue[] = Option.match(model.thread, {
    onNone: () => [],
    onSome: (detail) => (detail.conversation.id === id ? detail.messages : []),
  });

  return {
    ...model,
    mobileView: "chat",
    thread: Option.some({ conversation, messages }),
  };
};

const emptyArticleSearch = (): ArticleSearchValue => ({
  open: false,
  query: "",
  selectedIndex: 0,
});

const articleLinkWith = (
  draft: string,
  article: { readonly slug: string; readonly title: string }
): string => {
  const link = `[${article.title}](${articleUrlOf(article.slug)})`;

  return draft === "" || draft.endsWith(" ")
    ? `${draft}${link} `
    : `${draft} ${link} `;
};

export const update = (model: AppModel, message: AppMessage): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    AcceptedHandoff: () => {
      const detail = activeDetailOf(model);

      if (
        detail === null ||
        detail.conversation.status !== "handoff_requested"
      ) {
        return { model };
      }

      const { id } = detail.conversation;

      const next = replaceConversation(model, id, (conversation) => ({
        ...conversation,
        status: "human",
      }));

      return { commands: [AcceptHandoff({ id })], model: next };
    },
    ArchivedTabSelected: ({ archived }) => ({
      model: {
        ...model,
        mobileView: "list",
        showArchived: archived,
        thread: Option.none(),
      },
    }),
    ArticleLinkChosen: ({ slug }) => {
      const article = model.articleLibrary.find(
        (candidate) => candidate.slug === slug
      );

      if (article === undefined) {
        return { model };
      }

      return {
        model: {
          ...model,
          articleSearch: emptyArticleSearch(),
          replyDraft: articleLinkWith(model.replyDraft, article),
        },
      };
    },
    ArticleQueryChanged: ({ value }) => ({
      model: {
        ...model,
        articleSearch: {
          ...model.articleSearch,
          query: value,
          selectedIndex: 0,
        },
      },
    }),
    ArticleSearchClosed: () => ({
      model: { ...model, articleSearch: emptyArticleSearch() },
    }),
    ArticleSearchOpened: () => ({
      model: {
        ...model,
        articleSearch: { ...model.articleSearch, open: true },
      },
    }),
    ChangelogClosed: () => ({
      model: { ...model, screen: "dashboard" },
    }),
    ChangelogOpened: () => ({
      model: { ...model, screen: "changelog" },
    }),
    ConversationArchived: () => {
      const detail = activeDetailOf(model);

      if (detail === null || detail.conversation.archived) {
        return { model };
      }

      const { id } = detail.conversation;

      const next = replaceConversation(model, id, (conversation) => ({
        ...conversation,
        archived: true,
      }));

      return {
        commands: [ArchiveConversation({ id })],
        model: {
          ...next,
          mobileView: "list",
          thread: Option.none(),
        },
      };
    },
    ConversationReopened: () => {
      const detail = activeDetailOf(model);

      if (detail === null || detail.conversation.status !== "closed") {
        return { model };
      }

      return {
        model: replaceConversation(
          model,
          detail.conversation.id,
          (conversation) => ({ ...conversation, status: "bot" })
        ),
      };
    },
    ConversationResolved: () => {
      const detail = activeDetailOf(model);

      if (detail === null || detail.conversation.status === "closed") {
        return { model };
      }

      const { id } = detail.conversation;

      const next = replaceConversation(model, id, (conversation) => ({
        ...conversation,
        status: "closed",
      }));

      return { commands: [ResolveConversation({ id })], model: next };
    },
    ConversationSelected: ({ id }) => ({ model: selectedModel(model, id) }),
    ConversationSynced: () => ({ model }),
    ConversationTakenOver: () => {
      const detail = activeDetailOf(model);

      if (detail === null || detail.conversation.status !== "bot") {
        return { model };
      }

      const { id } = detail.conversation;

      const next = replaceConversation(model, id, (conversation) => ({
        ...conversation,
        status: "human",
      }));

      return { commands: [TakeOverConversation({ id })], model: next };
    },
    ConversationUnarchived: () => {
      const detail = activeDetailOf(model);

      if (detail === null || !detail.conversation.archived) {
        return { model };
      }

      const { id } = detail.conversation;

      const next = replaceConversation(model, id, (conversation) => ({
        ...conversation,
        archived: false,
      }));

      return {
        commands: [UnarchiveConversation({ id })],
        model: {
          ...next,
          mobileView: "list",
          thread: Option.none(),
        },
      };
    },
    CustomerHistoryClosed: () => ({
      model: { ...model, customerHistory: Option.none() },
    }),
    CustomerHistoryOpened: ({ email, name }) => ({
      model: {
        ...model,
        customerHistory: Option.some({
          email,
          name,
          threads: customerThreadsOf(model.conversations, email),
        }),
      },
    }),
    EvalVisibilityToggled: () => ({
      model: { ...model, showEval: !model.showEval },
    }),
    HistoryThreadSelected: ({ id }) => ({
      model: {
        ...selectedModel(model, id),
        customerHistory: Option.none(),
      },
    }),
    MobileViewChanged: ({ view }) => ({
      model: { ...model, mobileView: view },
    }),
    ReplyDraftChanged: ({ value }) => ({
      model: { ...model, replyDraft: value },
    }),
    ReplyFailed: ({ content, conversationId }) => {
      const detail = activeDetailOf(model);

      if (
        detail === null ||
        detail.conversation.id !== conversationId ||
        model.replyDraft !== ""
      ) {
        return { model };
      }

      return { model: { ...model, replyDraft: content } };
    },
    ReplySaved: ({ content, conversationId, id }) => {
      const detail = activeDetailOf(model);

      if (detail === null || detail.conversation.id !== conversationId) {
        return { model };
      }

      if (detail.messages.some((entry) => entry.id === id)) {
        return { model };
      }

      const entry: AdminMessageValue = { content, id, role: "admin" };

      return {
        model: {
          ...model,
          thread: Option.some({
            conversation: detail.conversation,
            messages: [...detail.messages, entry],
          }),
        },
      };
    },
    ReplySubmitted: () => {
      const detail = activeDetailOf(model);
      const content = model.replyDraft.trim();

      if (detail === null || content === "") {
        return { model };
      }

      return {
        commands: [
          SendReply({ content, conversationId: detail.conversation.id }),
        ],
        model: {
          ...model,
          articleSearch: emptyArticleSearch(),
          replyDraft: "",
        },
      };
    },
    SearchChanged: ({ value }) => ({
      model: { ...model, search: value },
    }),
    SoundPersisted: () => ({ model }),
    SoundToggled: () => {
      const enabled = !model.soundEnabled;

      return {
        commands: [PersistSound({ enabled })],
        model: { ...model, soundEnabled: enabled },
      };
    },
    StatusFilterChanged: ({ status }) => ({
      model: { ...model, statusFilter: status },
    }),
    ThemePersisted: () => ({ model }),
    ThemeToggled: () => {
      const theme = model.theme === "dark" ? "light" : "dark";

      return {
        commands: [PersistTheme({ theme })],
        model: { ...model, theme },
      };
    },
  });

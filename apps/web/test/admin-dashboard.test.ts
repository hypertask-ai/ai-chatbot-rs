import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import { expect as sceneExpect, given, scene, selector } from "foldkit/scene";

import { Message } from "../src/client/admin/message.js";
import {
  articleResultsOf,
  initialModel,
  visibleConversations,
} from "../src/client/admin/model.js";
import type {
  AdminConversationValue,
  AdminFlags,
  AppModel,
  ArticleReferenceValue,
} from "../src/client/admin/model.js";
import { update } from "../src/client/admin/update.js";
import { view } from "../src/features/admin/index.js";

const baseConversation: AdminConversationValue = {
  account: "unknown",
  archived: false,
  hasNewMessage: false,
  id: "conv-base",
  isEval: false,
  lastMessage: "Hello",
  messageCount: 1,
  status: "bot",
  updatedAt: 1_700_000_000,
  visitorEmail: Option.none(),
  visitorId: "visitor-00000000",
  visitorName: Option.none(),
};

const handoffConversation: AdminConversationValue = {
  ...baseConversation,
  account: "paid",
  hasNewMessage: true,
  id: "conv-handoff",
  lastMessage: "I need a human",
  status: "handoff_requested",
  updatedAt: 1_700_000_200,
  visitorEmail: Option.some("ada@example.com"),
  visitorId: "visitor-ada-lovelace",
  visitorName: Option.some("Ada Lovelace"),
};

const botConversation: AdminConversationValue = {
  ...baseConversation,
  account: "free",
  hasNewMessage: true,
  id: "conv-bot",
  lastMessage: "How do I export tasks?",
  updatedAt: 1_700_000_100,
  visitorEmail: Option.none(),
  visitorId: "visitor-grace-hopper",
  visitorName: Option.some("Grace Hopper"),
};

const archivedConversation: AdminConversationValue = {
  ...baseConversation,
  archived: true,
  id: "conv-archived",
  lastMessage: "Old question",
  status: "closed",
  updatedAt: 1_699_000_000,
  visitorName: Option.some("Archived User"),
};

const evalConversation: AdminConversationValue = {
  ...baseConversation,
  id: "conv-eval",
  isEval: true,
  lastMessage: "eval traffic",
  updatedAt: 1_700_000_300,
  visitorName: Option.some("Eval User"),
};

const articles: readonly ArticleReferenceValue[] = [
  {
    category: "Agents",
    slug: "docs-connect-an-agent",
    title: "Connect an Agent",
  },
  {
    category: "Boards",
    slug: "docs-features-board-settings",
    title: "Board Settings",
  },
];

const flags: AdminFlags = {
  articles,
  conversations: [
    handoffConversation,
    botConversation,
    archivedConversation,
    evalConversation,
  ],
  theme: "dark",
};

const baseModel = initialModel(flags);

const selectedModel = update(
  baseModel,
  Message.ConversationSelected({
    id: "conv-handoff",
  })
).model;

const activeModel: AppModel = {
  ...baseModel,
  mobileView: "chat",
  thread: Option.some({
    conversation: handoffConversation,
    messages: [
      { content: "I need a human", id: "m-user-1", role: "user" },
      { content: "Connecting you with a person.", id: "m-bot-1", role: "bot" },
      { content: "Hi Ada", id: "m-admin-1", role: "admin" },
    ],
  }),
};

const idsOfVisible = (model: AppModel): readonly string[] =>
  visibleConversations(model).map((conversation) => conversation.id);

describe("admin dashboard conversations", () => {
  it("filters conversations by search and status", () => {
    expect(idsOfVisible(baseModel)).toEqual(["conv-handoff", "conv-bot"]);

    const searched = update(
      baseModel,
      Message.SearchChanged({
        value: "export",
      })
    ).model;

    expect(idsOfVisible(searched)).toEqual(["conv-bot"]);

    const handoffOnly = update(
      baseModel,
      Message.StatusFilterChanged({
        status: "handoff_requested",
      })
    ).model;

    expect(idsOfVisible(handoffOnly)).toEqual(["conv-handoff"]);
  });

  it("keeps archived and eval traffic behind their toggles", () => {
    const archived = update(
      baseModel,
      Message.ArchivedTabSelected({
        archived: true,
      })
    ).model;

    expect(idsOfVisible(archived)).toEqual(["conv-archived"]);

    const evalShown = update(baseModel, Message.EvalVisibilityToggled()).model;

    expect(idsOfVisible(evalShown)).toEqual([
      "conv-handoff",
      "conv-eval",
      "conv-bot",
    ]);
  });

  it("selects a conversation and opens its thread on mobile", () => {
    expect(selectedModel.mobileView).toBe("chat");

    const detail = Option.getOrNull(selectedModel.thread);

    expect(detail?.conversation.id).toBe("conv-handoff");
    expect(detail?.messages).toEqual([]);
  });

  it("sends a reply and appends it when saved", () => {
    const drafted = update(
      selectedModel,
      Message.ReplyDraftChanged({
        value: "Hi Ada",
      })
    ).model;

    const submitted = update(drafted, Message.ReplySubmitted());

    expect(submitted.model.replyDraft).toBe("");
    expect(submitted.model.articleSearch).toEqual({
      open: false,
      query: "",
      selectedIndex: 0,
    });
    expect(submitted.commands ?? []).toHaveLength(1);

    const saved = update(
      submitted.model,
      Message.ReplySaved({
        content: "Hi Ada",
        conversationId: "conv-handoff",
        id: "m-admin-1",
      })
    ).model;

    const detail = Option.getOrNull(saved.thread);

    expect(detail?.messages).toEqual([
      { content: "Hi Ada", id: "m-admin-1", role: "admin" },
    ]);
  });

  it("resolves a conversation and reopens it", () => {
    const resolved = update(selectedModel, Message.ConversationResolved());
    const closedDetail = Option.getOrNull(resolved.model.thread);

    expect(closedDetail?.conversation.status).toBe("closed");
    expect(resolved.commands ?? []).toHaveLength(1);

    const reopened = update(
      resolved.model,
      Message.ConversationReopened()
    ).model;

    const reopenedDetail = Option.getOrNull(reopened.thread);

    expect(reopenedDetail?.conversation.status).toBe("bot");
  });

  it("searches articles and inserts the chosen link into the reply", () => {
    const opened = update(selectedModel, Message.ArticleSearchOpened()).model;

    expect(opened.articleSearch.open).toBe(true);

    const queried = update(
      opened,
      Message.ArticleQueryChanged({
        value: "agent",
      })
    ).model;

    expect(articleResultsOf(queried).map((article) => article.slug)).toEqual([
      "docs-connect-an-agent",
    ]);

    const chosen = update(
      queried,
      Message.ArticleLinkChosen({
        slug: "docs-connect-an-agent",
      })
    ).model;

    expect(chosen.replyDraft).toBe(
      "[Connect an Agent](https://help.hypertask.ai/help/docs-connect-an-agent) "
    );
    expect(chosen.articleSearch.open).toBe(false);
  });

  it("toggles the theme and alert sound with persistence commands", () => {
    const light = update(baseModel, Message.ThemeToggled());

    expect(light.model.theme).toBe("light");
    expect(light.commands ?? []).toHaveLength(1);

    const sound = update(baseModel, Message.SoundToggled());

    expect(sound.model.soundEnabled).toBe(true);
    expect(sound.commands ?? []).toHaveLength(1);
  });
});

describe("admin dashboard view", () => {
  it("renders the sidebar, filters, badges and empty thread", () => {
    scene(
      { update, view },
      given(baseModel),
      sceneExpect(selector("#handoffBadge")).toHaveText("1"),
      sceneExpect(selector("#unreadBadge")).toHaveText("1"),
      sceneExpect(selector("#inboxTab")).toHaveText("Inbox"),
      sceneExpect(selector("#archivedTab")).toHaveText("Archived"),
      sceneExpect(selector("#searchInput")).toExist(),
      sceneExpect(selector("#filter-handoff_requested")).toHaveText("Handoff"),
      sceneExpect(selector("#conversations")).toContainText("Ada Lovelace"),
      sceneExpect(selector("#emptyState")).toHaveText("Select a conversation")
    );
  });

  it("renders an active thread with profile, messages, actions and composer", () => {
    scene(
      { update, view },
      given(activeModel),
      sceneExpect(selector("#main")).toContainText(
        "Conversation with Ada Lovelace"
      ),
      sceneExpect(selector("#customerHistoryOpen")).toHaveText("Ada Lovelace"),
      sceneExpect(selector("#messages")).toContainText("I need a human"),
      sceneExpect(selector("#messages")).toContainText("Hi Ada"),
      sceneExpect(selector("#acceptButton")).toHaveText("Accept"),
      sceneExpect(selector("#archiveButton")).toHaveText("Archive"),
      sceneExpect(selector("#closeButton")).toHaveText("Close"),
      sceneExpect(selector("#adminInput")).toExist(),
      sceneExpect(selector("#sendReply")).toHaveText("Send")
    );
  });

  it("renders the article search panel", () => {
    const articleOpenModel: AppModel = {
      ...activeModel,
      articleSearch: {
        open: true,
        query: "agent",
        selectedIndex: 0,
      },
    };

    scene(
      { update, view },
      given(articleOpenModel),
      sceneExpect(selector("#articlePanel")).toContainText("Link Article"),
      sceneExpect(selector("#articleSearchInput")).toHaveValue("agent"),
      sceneExpect(selector("#articlePanel")).toContainText("Connect an Agent")
    );
  });

  it("renders the customer history modal", () => {
    const historyModel = update(
      activeModel,
      Message.CustomerHistoryOpened({
        email: "ada@example.com",
        name: "Ada Lovelace",
      })
    ).model;

    scene(
      { update, view },
      given(historyModel),
      sceneExpect(selector("#customerHistoryModal")).toExist(),
      sceneExpect(selector("#modalTitle")).toHaveText(
        "Conversation History: Ada Lovelace"
      ),
      sceneExpect(selector("#modalBody")).toContainText("ada@example.com"),
      sceneExpect(selector("#modalBody")).toContainText("1 message")
    );
  });

  it("renders the light theme and sound toggle state", () => {
    const lightModel = update(activeModel, Message.ThemeToggled()).model;
    const soundModel = update(lightModel, Message.SoundToggled()).model;

    scene(
      { update, view },
      given(soundModel),
      sceneExpect(selector("#adminShell")).toHaveAttr("data-theme", "light"),
      sceneExpect(selector("#themeToggle")).toHaveText("Dark mode"),
      sceneExpect(selector("#soundToggle")).toHaveText("Sound On")
    );
  });

  it("renders the changelog screen", () => {
    const changelogModel = update(baseModel, Message.ChangelogOpened()).model;

    scene(
      { update, view },
      given(changelogModel),
      sceneExpect(selector("#changelogScreen")).toContainText("Changelog"),
      sceneExpect(selector("#changelogBack")).toHaveText("Back to Admin")
    );
  });
});

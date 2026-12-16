import { Option, Schema } from "effect";

export const ConversationStatus = Schema.Literals([
  "bot",
  "handoff_requested",
  "human",
  "closed",
]);

export type ConversationStatusValue = typeof ConversationStatus.Type;

export const AccountType = Schema.Literals(["unknown", "none", "free", "paid"]);

export type AccountTypeValue = typeof AccountType.Type;

export const Theme = Schema.Literals(["dark", "light"]);

export type ThemeValue = typeof Theme.Type;

export const MobileView = Schema.Literals(["list", "chat"]);

export type MobileViewValue = typeof MobileView.Type;

export const Screen = Schema.Literals(["dashboard", "changelog"]);

export type ScreenValue = typeof Screen.Type;

export const StatusFilter = Schema.Literals([
  "all",
  "bot",
  "handoff_requested",
  "human",
  "closed",
]);

export type StatusFilterValue = typeof StatusFilter.Type;

export const AdminConversation = Schema.Struct({
  account: AccountType,
  archived: Schema.Boolean,
  hasNewMessage: Schema.Boolean,
  id: Schema.String,
  isEval: Schema.Boolean,
  lastMessage: Schema.String,
  messageCount: Schema.Finite,
  status: ConversationStatus,
  updatedAt: Schema.Finite,
  visitorEmail: Schema.Option(Schema.String),
  visitorId: Schema.String,
  visitorName: Schema.Option(Schema.String),
});

export type AdminConversationValue = typeof AdminConversation.Type;

export const AdminMessage = Schema.Struct({
  content: Schema.String,
  id: Schema.String,
  role: Schema.Literals(["admin", "bot", "user"]),
});

export type AdminMessageValue = typeof AdminMessage.Type;

export const ConversationDetail = Schema.Struct({
  conversation: AdminConversation,
  messages: Schema.Array(AdminMessage),
});

export type ConversationDetailValue = typeof ConversationDetail.Type;

export const ArticleReference = Schema.Struct({
  category: Schema.String,
  slug: Schema.String,
  title: Schema.String,
});

export type ArticleReferenceValue = typeof ArticleReference.Type;

export const ArticleSearch = Schema.Struct({
  open: Schema.Boolean,
  query: Schema.String,
  selectedIndex: Schema.Finite,
});

export type ArticleSearchValue = typeof ArticleSearch.Type;

export const CustomerThread = Schema.Struct({
  archived: Schema.Boolean,
  createdAt: Schema.Finite,
  id: Schema.String,
  messageCount: Schema.Finite,
  preview: Schema.String,
  status: ConversationStatus,
});

export type CustomerThreadValue = typeof CustomerThread.Type;

export const CustomerHistory = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  threads: Schema.Array(CustomerThread),
});

export type CustomerHistoryValue = typeof CustomerHistory.Type;

export const Flags = Schema.Struct({
  articles: Schema.Array(ArticleReference),
  conversations: Schema.Array(AdminConversation),
  theme: Theme,
});

export type AdminFlags = typeof Flags.Type;

export const Model = Schema.Struct({
  articleLibrary: Schema.Array(ArticleReference),
  articleSearch: ArticleSearch,
  conversations: Schema.Array(AdminConversation),
  customerHistory: Schema.Option(CustomerHistory),
  mobileView: MobileView,
  replyDraft: Schema.String,
  screen: Screen,
  search: Schema.String,
  showArchived: Schema.Boolean,
  showEval: Schema.Boolean,
  soundEnabled: Schema.Boolean,
  statusFilter: StatusFilter,
  theme: Theme,
  thread: Schema.Option(ConversationDetail),
});

export type AppModel = typeof Model.Type;

export const initialModel = (flags: AdminFlags): AppModel => ({
  articleLibrary: flags.articles,
  articleSearch: { open: false, query: "", selectedIndex: 0 },
  conversations: flags.conversations,
  customerHistory: Option.none(),
  mobileView: "list",
  replyDraft: "",
  screen: "dashboard",
  search: "",
  showArchived: false,
  showEval: false,
  soundEnabled: false,
  statusFilter: "all",
  theme: flags.theme,
  thread: Option.none(),
});

const fallbackName = (conversation: AdminConversationValue): string => {
  const shortId = conversation.visitorId.slice(0, 8);

  return shortId === "" ? "Visitor" : shortId;
};

export const displayNameOf = (conversation: AdminConversationValue): string =>
  Option.match(conversation.visitorName, {
    onNone: () => fallbackName(conversation),
    onSome: (name) => (name === "" ? fallbackName(conversation) : name),
  });

export const emailOf = (
  conversation: AdminConversationValue
): Option.Option<string> =>
  Option.match(conversation.visitorEmail, {
    onNone: () => Option.none(),
    onSome: (email) => (email === "" ? Option.none() : Option.some(email)),
  });

const searchTextOf = (conversation: AdminConversationValue): string =>
  [
    displayNameOf(conversation),
    conversation.lastMessage,
    conversation.visitorId,
    Option.getOrElse(conversation.visitorEmail, () => ""),
  ]
    .join(" ")
    .toLowerCase();

const statusRank = (status: ConversationStatusValue): number =>
  status === "handoff_requested" ? 0 : 1;

const compareConversations = (
  left: AdminConversationValue,
  right: AdminConversationValue
): number => {
  const byStatus = statusRank(left.status) - statusRank(right.status);

  return byStatus === 0 ? right.updatedAt - left.updatedAt : byStatus;
};

export const visibleConversations = (
  model: AppModel
): readonly AdminConversationValue[] => {
  const query = model.search.trim().toLowerCase();

  const matched = model.conversations.filter(
    (conversation) =>
      conversation.archived === model.showArchived &&
      (model.showEval || !conversation.isEval) &&
      (model.statusFilter === "all" ||
        conversation.status === model.statusFilter) &&
      (query === "" || searchTextOf(conversation).includes(query))
  );

  return matched.toSorted(compareConversations);
};

export const handoffCountOf = (model: AppModel): number =>
  model.conversations.filter(
    (conversation) =>
      conversation.status === "handoff_requested" && !conversation.archived
  ).length;

export const unreadCountOf = (model: AppModel): number =>
  model.conversations.filter(
    (conversation) =>
      conversation.hasNewMessage &&
      !conversation.archived &&
      conversation.status !== "handoff_requested"
  ).length;

export const articleResultsOf = (
  model: AppModel
): readonly ArticleReferenceValue[] => {
  const query = model.articleSearch.query.trim().toLowerCase();

  const matched = model.articleLibrary.filter(
    (article) =>
      query === "" ||
      article.title.toLowerCase().includes(query) ||
      article.category.toLowerCase().includes(query) ||
      article.slug.toLowerCase().includes(query)
  );

  return query === "" ? matched.slice(0, 8) : matched;
};

export const articleUrlOf = (slug: string): string =>
  `https://help.hypertask.ai/help/${slug}`;

export const customerThreadsOf = (
  conversations: readonly AdminConversationValue[],
  email: string
): readonly CustomerThreadValue[] =>
  conversations
    .flatMap((conversation) =>
      Option.getOrNull(conversation.visitorEmail) === email
        ? [
            {
              archived: conversation.archived,
              createdAt: conversation.updatedAt,
              id: conversation.id,
              messageCount: conversation.messageCount,
              preview: conversation.lastMessage,
              status: conversation.status,
            },
          ]
        : []
    )
    .toSorted((left, right) => right.createdAt - left.createdAt);

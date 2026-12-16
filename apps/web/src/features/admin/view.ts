import { Option } from "effect";
import type { Document, Html, HtmlBuilder } from "foldkit/html";

import { Message } from "../../client/admin/message.js";
import type { AppMessage } from "../../client/admin/message.js";
import {
  articleResultsOf,
  displayNameOf,
  emailOf,
  handoffCountOf,
  unreadCountOf,
  visibleConversations,
} from "../../client/admin/model.js";
import type {
  AccountTypeValue,
  AdminConversationValue,
  AdminMessageValue,
  AppModel,
  ArticleReferenceValue,
  ConversationDetailValue,
  ConversationStatusValue,
  CustomerHistoryValue,
  CustomerThreadValue,
  StatusFilterValue,
} from "../../client/admin/model.js";
import { classes, shellClassName, styleClass, styles } from "./styles.js";

interface StatusFilterOption {
  readonly label: string;
  readonly status: StatusFilterValue;
}

const timestampFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "UTC",
});

const statusFilters: readonly StatusFilterOption[] = [
  { label: "All", status: "all" },
  { label: "Bot", status: "bot" },
  { label: "Handoff", status: "handoff_requested" },
  { label: "Human", status: "human" },
  { label: "Closed", status: "closed" },
];

const changelogItems: readonly string[] = [
  "Admin dashboard: filter conversations, link help articles and view customer history.",
  "Handoff alerts: green badge, sound toggle and browser notifications.",
  "Chat answers come from Claude Haiku 5.5 through the Cloudflare AI Gateway.",
  "Dark and light themes follow the admin toggle.",
];

const formatTimestamp = (seconds: number): string =>
  timestampFormatter.format(seconds * 1000);

const statusLabelOf = (status: ConversationStatusValue): string => {
  if (status === "handoff_requested") {
    return "Handoff Requested";
  }

  if (status === "human") {
    return "With Agent";
  }

  if (status === "closed") {
    return "Closed";
  }

  return "Bot";
};

const statusStyleOf = (status: ConversationStatusValue) => {
  if (status === "handoff_requested") {
    return styles.statusHandoff;
  }

  if (status === "human") {
    return styles.statusHuman;
  }

  if (status === "closed") {
    return styles.statusClosed;
  }

  return styles.statusBot;
};

const accountLabelOf = (account: AccountTypeValue): string => {
  if (account === "none") {
    return "No Account";
  }

  if (account === "free") {
    return "Free Plan";
  }

  if (account === "paid") {
    return "Paid Plan";
  }

  return "Unknown";
};

const accountStyleOf = (account: AccountTypeValue) => {
  if (account === "none") {
    return styles.accountNone;
  }

  if (account === "free") {
    return styles.accountFree;
  }

  if (account === "paid") {
    return styles.accountPaid;
  }

  return styles.accountUnknown;
};

const activeConversationIdOf = (model: AppModel): string | null =>
  Option.match(model.thread, {
    onNone: () => null,
    onSome: (detail) => detail.conversation.id,
  });

const countBadgeView = (
  id: string,
  count: number,
  className: string,
  h: HtmlBuilder<AppMessage>
): Html => h.span([h.Id(id), h.Class(className)], [String(count)]);

const changelogButtonView = (h: HtmlBuilder<AppMessage>): Html =>
  h.button(
    [
      h.Id("changelogButton"),
      h.Type("button"),
      h.Title("Changelog"),
      h.AriaLabel("Changelog"),
      h.OnClick(Message.ChangelogOpened()),
      h.Class(classes("control-button", styleClass(styles.controlButton))),
    ],
    ["Changelog"]
  );

const soundToggleView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.button(
    [
      h.Id("soundToggle"),
      h.Type("button"),
      h.AriaLabel(
        model.soundEnabled ? "Turn alert sound off" : "Turn alert sound on"
      ),
      h.OnClick(Message.SoundToggled()),
      h.Class(
        classes(
          "sound-toggle",
          styleClass(styles.controlButton),
          model.soundEnabled ? styleClass(styles.controlButtonActive) : null,
          model.soundEnabled ? "enabled" : null
        )
      ),
    ],
    [model.soundEnabled ? "Sound On" : "Sound Off"]
  );

const themeToggleView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html => {
  const label = model.theme === "dark" ? "Light mode" : "Dark mode";

  return h.button(
    [
      h.Id("themeToggle"),
      h.Type("button"),
      h.AriaLabel(label),
      h.OnClick(Message.ThemeToggled()),
      h.Class(classes("theme-toggle", styleClass(styles.controlButton))),
    ],
    [label]
  );
};

const sidebarHeaderView = (
  model: AppModel,
  h: HtmlBuilder<AppMessage>
): Html => {
  const handoffCount = handoffCountOf(model);
  const unreadCount = unreadCountOf(model);

  return h.div(
    [h.Class(styleClass(styles.sidebarHeader))],
    [
      h.h1(
        [h.Class(styleClass(styles.sidebarTitle))],
        [
          "Conversations",
          ...(handoffCount > 0
            ? [
                countBadgeView(
                  "handoffBadge",
                  handoffCount,
                  classes(
                    "notification-badge",
                    "handoff",
                    styleClass(styles.badge, styles.badgeHandoff)
                  ),
                  h
                ),
              ]
            : []),
          ...(unreadCount > 0
            ? [
                countBadgeView(
                  "unreadBadge",
                  unreadCount,
                  classes(
                    "notification-badge",
                    "unread",
                    styleClass(styles.badge, styles.badgeUnread)
                  ),
                  h
                ),
              ]
            : []),
        ]
      ),
      h.div(
        [h.Class(styleClass(styles.headerControls))],
        [
          changelogButtonView(h),
          soundToggleView(model, h),
          themeToggleView(model, h),
        ]
      ),
    ]
  );
};

const archiveTabClass = (active: boolean): string =>
  classes(
    "archive-tab",
    styleClass(styles.tab),
    active ? styleClass(styles.tabActive) : null,
    active ? "active" : null
  );

const archiveTabsView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [h.Class(styleClass(styles.tabs))],
    [
      h.button(
        [
          h.Id("inboxTab"),
          h.Type("button"),
          h.OnClick(Message.ArchivedTabSelected({ archived: false })),
          h.Class(archiveTabClass(!model.showArchived)),
        ],
        ["Inbox"]
      ),
      h.button(
        [
          h.Id("archivedTab"),
          h.Type("button"),
          h.OnClick(Message.ArchivedTabSelected({ archived: true })),
          h.Class(archiveTabClass(model.showArchived)),
        ],
        ["Archived"]
      ),
    ]
  );

const searchInputView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [h.Class(styleClass(styles.filters))],
    [
      h.input([
        h.Id("searchInput"),
        h.Type("search"),
        h.Placeholder("Search conversations..."),
        h.Value(model.search),
        h.OnInput((value) => Message.SearchChanged({ value })),
        h.Class(styleClass(styles.searchInput)),
      ]),
    ]
  );

const statusFilterButtonView = (
  model: AppModel,
  option: StatusFilterOption,
  h: HtmlBuilder<AppMessage>
): Html => {
  const active = model.statusFilter === option.status;

  return h.button(
    [
      h.Id(`filter-${option.status}`),
      h.Type("button"),
      h.OnClick(Message.StatusFilterChanged({ status: option.status })),
      h.Class(
        classes(
          "filter-button",
          styleClass(styles.filterButton),
          active ? styleClass(styles.filterActive) : null,
          active ? "active" : null
        )
      ),
    ],
    [option.label]
  );
};

const evalToggleView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.button(
    [
      h.Id("evalToggle"),
      h.Type("button"),
      h.OnClick(Message.EvalVisibilityToggled()),
      h.Class(
        classes(
          "filter-button",
          styleClass(styles.filterButton),
          model.showEval ? styleClass(styles.filterActive) : null,
          model.showEval ? "active" : null
        )
      ),
    ],
    [model.showEval ? "Hide eval" : "Show eval"]
  );

const filtersView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [h.Class(styleClass(styles.filters))],
    [
      ...statusFilters.map((option) =>
        statusFilterButtonView(model, option, h)
      ),
      evalToggleView(model, h),
    ]
  );

const statusBadgeView = (
  status: ConversationStatusValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.span(
    [
      h.Class(
        classes(
          "conv-status",
          status,
          styleClass(styles.conversationStatus, statusStyleOf(status))
        )
      ),
    ],
    [statusLabelOf(status)]
  );

const conversationStateStyle = (
  active: boolean,
  handoff: boolean
): string | null => {
  if (active) {
    return styleClass(styles.conversationItemActive);
  }

  if (handoff) {
    return styleClass(styles.conversationItemHandoff);
  }

  return null;
};

const conversationItemView = (
  model: AppModel,
  conversation: AdminConversationValue,
  h: HtmlBuilder<AppMessage>
): Html => {
  const active = activeConversationIdOf(model) === conversation.id;
  const handoff = conversation.status === "handoff_requested";

  return h.button(
    [
      h.Id(`conversation-${conversation.id}`),
      h.Key(conversation.id),
      h.Type("button"),
      h.DataAttribute("conv-id", conversation.id),
      h.OnClick(Message.ConversationSelected({ id: conversation.id })),
      h.Class(
        classes(
          "conv-item",
          styleClass(styles.conversationItem),
          conversationStateStyle(active, handoff),
          active ? "active" : null,
          handoff ? "handoff" : null
        )
      ),
    ],
    [
      h.div(
        [h.Class(styleClass(styles.conversationMeta))],
        [
          h.div(
            [h.Class(styleClass(styles.conversationName))],
            [
              h.span([], [displayNameOf(conversation)]),
              statusBadgeView(conversation.status, h),
              ...(conversation.hasNewMessage && !active
                ? [
                    h.span(
                      [
                        h.Class(
                          classes(
                            "unread-dot",
                            styleClass(styles.badge, styles.badgeUnread)
                          )
                        ),
                      ],
                      ["New"]
                    ),
                  ]
                : []),
            ]
          ),
          h.span(
            [h.Class(styleClass(styles.conversationTime))],
            [formatTimestamp(conversation.updatedAt)]
          ),
        ]
      ),
      h.div(
        [h.Class(styleClass(styles.conversationPreview))],
        [
          conversation.lastMessage === ""
            ? "No messages"
            : conversation.lastMessage,
        ]
      ),
    ]
  );
};

const conversationListView = (
  model: AppModel,
  h: HtmlBuilder<AppMessage>
): Html => {
  const conversations = visibleConversations(model);

  const children =
    conversations.length === 0
      ? [
          h.div(
            [
              h.Class(
                classes("conversations-empty", styleClass(styles.emptyState))
              ),
            ],
            ["No conversations"]
          ),
        ]
      : conversations.map((conversation) =>
          conversationItemView(model, conversation, h)
        );

  return h.div(
    [
      h.Id("conversations"),
      h.Class(classes("conversations", styleClass(styles.conversations))),
    ],
    children
  );
};

const sidebarView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [
      h.Id("sidebar"),
      h.Class(
        classes(
          "sidebar",
          styleClass(styles.sidebar),
          model.mobileView === "chat"
            ? styleClass(styles.sidebarHiddenMobile)
            : null
        )
      ),
    ],
    [
      sidebarHeaderView(model, h),
      archiveTabsView(model, h),
      searchInputView(model, h),
      filtersView(model, h),
      conversationListView(model, h),
    ]
  );

const profileNameView = (
  conversation: AdminConversationValue,
  h: HtmlBuilder<AppMessage>
): Html => {
  const name = Option.getOrNull(conversation.visitorName);
  const email = Option.getOrNull(emailOf(conversation));

  if (name === null || name === "") {
    return h.span(
      [h.Class(styleClass(styles.notCollected))],
      ["Not collected"]
    );
  }

  if (email !== null) {
    return h.button(
      [
        h.Id("customerHistoryOpen"),
        h.Type("button"),
        h.OnClick(Message.CustomerHistoryOpened({ email, name })),
        h.Class(classes("clickable-name", styleClass(styles.customerName))),
      ],
      [name]
    );
  }

  return h.span([h.Class(styleClass(styles.profileValue))], [name]);
};

const profileEmailView = (
  conversation: AdminConversationValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  Option.match(emailOf(conversation), {
    onNone: () =>
      h.span([h.Class(styleClass(styles.notCollected))], ["Not collected"]),
    onSome: (email) => h.a([h.Href(`mailto:${email}`)], [email]),
  });

const profileAccountView = (
  conversation: AdminConversationValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.span(
    [
      h.Class(
        classes(
          "account-badge",
          styleClass(styles.accountBadge, accountStyleOf(conversation.account))
        )
      ),
    ],
    [accountLabelOf(conversation.account)]
  );

const profileRowView = (
  label: string,
  value: Html,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.div(
    [h.Class(styleClass(styles.profileRow))],
    [
      h.span([h.Class(styleClass(styles.profileLabel))], [label]),
      h.div([h.Class(styleClass(styles.profileValue))], [value]),
    ]
  );

const profileCardView = (
  conversation: AdminConversationValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.div(
    [h.Class(styleClass(styles.profileCard))],
    [
      h.div([h.Class(styleClass(styles.profileHeader))], ["Customer Profile"]),
      profileRowView("Name:", profileNameView(conversation, h), h),
      profileRowView("Email:", profileEmailView(conversation, h), h),
      profileRowView("Account:", profileAccountView(conversation, h), h),
    ]
  );

const messageStyleOf = (role: AdminMessageValue["role"]) => {
  if (role === "admin") {
    return styles.messageAdmin;
  }

  if (role === "user") {
    return styles.messageUser;
  }

  return styles.messageBot;
};

const messageView = (
  entry: AdminMessageValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.div(
    [
      h.Key(entry.id),
      h.Class(
        classes(
          "message",
          entry.role,
          styleClass(styles.message, messageStyleOf(entry.role))
        )
      ),
    ],
    [entry.content]
  );

const messagesView = (
  detail: ConversationDetailValue,
  h: HtmlBuilder<AppMessage>
): Html => {
  const children =
    detail.messages.length === 0
      ? [h.div([h.Class(styleClass(styles.emptyState))], ["No messages yet"])]
      : detail.messages.map((entry) => messageView(entry, h));

  return h.div(
    [
      h.Id("messages"),
      h.Class(classes("messages", styleClass(styles.messages))),
    ],
    children
  );
};

const articleItemView = (
  article: ArticleReferenceValue,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.button(
    [
      h.Key(article.slug),
      h.Type("button"),
      h.OnClick(Message.ArticleLinkChosen({ slug: article.slug })),
      h.Class(classes("mention-item", styleClass(styles.articleButton))),
    ],
    [
      h.div([h.Class(styleClass(styles.articleTitle))], [article.title]),
      h.div(
        [h.Class(styleClass(styles.articleCategory))],
        [article.category === "" ? "Uncategorized" : article.category]
      ),
    ]
  );

const articlePanelView = (
  model: AppModel,
  h: HtmlBuilder<AppMessage>
): Html => {
  const results = articleResultsOf(model);

  const resultChildren =
    results.length === 0
      ? [
          h.div(
            [h.Class(styleClass(styles.articlePanelEmpty))],
            ["No articles found"]
          ),
        ]
      : results.map((article) => articleItemView(article, h));

  return h.div(
    [
      h.Id("articlePanel"),
      h.Class(classes("mention-dropdown", styleClass(styles.articlePanel))),
    ],
    [
      h.div(
        [h.Class(styleClass(styles.articlePanelHeader))],
        [
          "Link Article",
          h.button(
            [
              h.Id("closeArticleSearch"),
              h.Type("button"),
              h.OnClick(Message.ArticleSearchClosed()),
              h.Class(styleClass(styles.controlButton)),
            ],
            ["Close"]
          ),
        ]
      ),
      h.div(
        [h.Class(styleClass(styles.filters))],
        [
          h.input([
            h.Id("articleSearchInput"),
            h.Type("search"),
            h.Placeholder("Search articles..."),
            h.Value(model.articleSearch.query),
            h.OnInput((value) => Message.ArticleQueryChanged({ value })),
            h.Class(styleClass(styles.searchInput)),
          ]),
        ]
      ),
      ...resultChildren,
    ]
  );
};

const composerView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [h.Class(styleClass(styles.inputArea))],
    [
      h.div(
        [h.Class(styleClass(styles.inputWrapper))],
        [
          ...(model.articleSearch.open ? [articlePanelView(model, h)] : []),
          h.input([
            h.Id("adminInput"),
            h.Type("text"),
            h.Placeholder("Type a reply... (@ to link articles)"),
            h.Value(model.replyDraft),
            h.Autocomplete("off"),
            h.OnInput((value) => Message.ReplyDraftChanged({ value })),
            h.OnKeyDownSelfPreventDefault((key, modifiers) =>
              key === "Enter" && !modifiers.shiftKey
                ? Option.some(Message.ReplySubmitted())
                : Option.none()
            ),
            h.Class(classes("input-field", styleClass(styles.inputField))),
          ]),
        ]
      ),
      h.button(
        [
          h.Id("linkArticleButton"),
          h.Type("button"),
          h.Title("Link article"),
          h.AriaLabel("Link article"),
          h.OnClick(Message.ArticleSearchOpened()),
          h.Class(styleClass(styles.controlButton)),
        ],
        ["@"]
      ),
      h.button(
        [
          h.Id("sendReply"),
          h.Type("button"),
          h.OnClick(Message.ReplySubmitted()),
          h.Class(classes("reply-button", styleClass(styles.replyButton))),
        ],
        ["Send"]
      ),
    ]
  );

const actionButtonView = (
  id: string,
  label: string,
  action: AppMessage,
  accentClass: string,
  h: HtmlBuilder<AppMessage>
): Html =>
  h.button(
    [
      h.Id(id),
      h.Type("button"),
      h.OnClick(action),
      h.Class(
        classes("action-button", styleClass(styles.actionButton), accentClass)
      ),
    ],
    [label]
  );

const threadActionViews = (
  detail: ConversationDetailValue,
  h: HtmlBuilder<AppMessage>
): readonly Html[] => {
  const { conversation } = detail;

  return [
    ...(conversation.status === "bot"
      ? [
          actionButtonView(
            "takeOverButton",
            "Take Over",
            Message.ConversationTakenOver(),
            styleClass(styles.buttonTakeover),
            h
          ),
        ]
      : []),
    ...(conversation.status === "handoff_requested"
      ? [
          actionButtonView(
            "acceptButton",
            "Accept",
            Message.AcceptedHandoff(),
            styleClass(styles.buttonAccept),
            h
          ),
        ]
      : []),
    ...(conversation.archived
      ? [
          actionButtonView(
            "unarchiveButton",
            "Unarchive",
            Message.ConversationUnarchived(),
            styleClass(styles.buttonUnarchive),
            h
          ),
        ]
      : [
          actionButtonView(
            "archiveButton",
            "Archive",
            Message.ConversationArchived(),
            styleClass(styles.buttonArchive),
            h
          ),
        ]),
    ...(conversation.status === "closed"
      ? [
          actionButtonView(
            "reopenButton",
            "Reopen",
            Message.ConversationReopened(),
            styleClass(styles.buttonClose),
            h
          ),
        ]
      : [
          actionButtonView(
            "closeButton",
            "Close",
            Message.ConversationResolved(),
            styleClass(styles.buttonClose),
            h
          ),
        ]),
  ];
};

const threadHeaderView = (
  detail: ConversationDetailValue,
  h: HtmlBuilder<AppMessage>
): Html => {
  const name = displayNameOf(detail.conversation);

  return h.div(
    [h.Class(styleClass(styles.mainHeader))],
    [
      h.button(
        [
          h.Id("backButton"),
          h.Type("button"),
          h.OnClick(Message.MobileViewChanged({ view: "list" })),
          h.Class(classes("mobile-back-btn", styleClass(styles.backButton))),
        ],
        ["Back"]
      ),
      h.h2(
        [h.Class(classes("main-title", styleClass(styles.mainTitle)))],
        [`Conversation with ${name}`]
      ),
      h.div(
        [h.Class(styleClass(styles.actions))],
        threadActionViews(detail, h)
      ),
    ]
  );
};

const threadView = (
  model: AppModel,
  detail: ConversationDetailValue,
  h: HtmlBuilder<AppMessage>
): readonly Html[] => [
  threadHeaderView(detail, h),
  profileCardView(detail.conversation, h),
  messagesView(detail, h),
  composerView(model, h),
];

const emptyThreadView = (h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [
      h.Id("emptyState"),
      h.Class(classes("empty-state", styleClass(styles.emptyState))),
    ],
    ["Select a conversation"]
  );

const mainView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [
      h.Id("main"),
      h.Class(
        classes(
          "main",
          styleClass(styles.main),
          model.mobileView === "chat" ? styleClass(styles.mainMobileOpen) : null
        )
      ),
    ],
    Option.match(model.thread, {
      onNone: () => [emptyThreadView(h)],
      onSome: (detail) => threadView(model, detail, h),
    })
  );

const historyThreadMeta = (
  thread: CustomerThreadValue,
  current: boolean
): string => {
  const count = `${thread.messageCount} ${thread.messageCount === 1 ? "message" : "messages"}`;
  const archived = thread.archived ? " - Archived" : "";
  const viewing = current ? " - Currently viewing" : "";

  return `${count}${archived}${viewing}`;
};

const historyThreadView = (
  currentId: string | null,
  thread: CustomerThreadValue,
  h: HtmlBuilder<AppMessage>
): Html => {
  const current = thread.id === currentId;

  return h.button(
    [
      h.Key(thread.id),
      h.Type("button"),
      h.OnClick(Message.HistoryThreadSelected({ id: thread.id })),
      h.Class(
        classes(
          "thread-item",
          styleClass(styles.threadItem),
          current ? styleClass(styles.threadItemCurrent) : null,
          current ? "current" : null
        )
      ),
    ],
    [
      h.div(
        [h.Class(styleClass(styles.conversationMeta))],
        [
          h.span(
            [h.Class(styleClass(styles.threadDate))],
            [formatTimestamp(thread.createdAt)]
          ),
          h.span(
            [
              h.Class(
                classes(
                  styleClass(styles.threadStatus, statusStyleOf(thread.status))
                )
              ),
            ],
            [statusLabelOf(thread.status)]
          ),
        ]
      ),
      h.div(
        [h.Class(styleClass(styles.threadPreview))],
        [thread.preview === "" ? "No messages" : thread.preview]
      ),
      h.div(
        [h.Class(styleClass(styles.threadMeta))],
        [historyThreadMeta(thread, current)]
      ),
    ]
  );
};

const historyModalView = (
  history: CustomerHistoryValue,
  currentId: string | null,
  h: HtmlBuilder<AppMessage>
): Html => {
  const threadChildren =
    history.threads.length === 0
      ? [
          h.div(
            [h.Class(styleClass(styles.emptyState))],
            ["No conversation history found for this customer."]
          ),
        ]
      : history.threads.map((thread) =>
          historyThreadView(currentId, thread, h)
        );

  return h.div(
    [h.Id("customerHistoryModal"), h.Class(styleClass(styles.modalOverlay))],
    [
      h.div(
        [h.Class(styleClass(styles.modal))],
        [
          h.div(
            [h.Class(styleClass(styles.modalHeader))],
            [
              h.h3(
                [h.Id("modalTitle")],
                [`Conversation History: ${history.name}`]
              ),
              h.button(
                [
                  h.Id("closeCustomerHistory"),
                  h.Type("button"),
                  h.AriaLabel("Close"),
                  h.OnClick(Message.CustomerHistoryClosed()),
                  h.Class(styleClass(styles.modalClose)),
                ],
                ["\u00D7"]
              ),
            ]
          ),
          h.div(
            [h.Id("modalBody"), h.Class(styleClass(styles.modalBody))],
            [
              h.div(
                [h.Class(styleClass(styles.customerInfo))],
                [
                  h.div(
                    [h.Class(styleClass(styles.customerInfoRow))],
                    [h.strong([], ["Email: "]), history.email]
                  ),
                  h.div(
                    [h.Class(styleClass(styles.customerInfoRow))],
                    [
                      h.strong([], ["Total Conversations: "]),
                      String(history.threads.length),
                    ]
                  ),
                ]
              ),
              h.div([h.Class(styleClass(styles.threadList))], threadChildren),
            ]
          ),
        ]
      ),
    ]
  );
};

const dashboardView = (model: AppModel, h: HtmlBuilder<AppMessage>): Html => {
  const history = Option.getOrNull(model.customerHistory);

  return h.div(
    [
      h.Id("adminShell"),
      h.Class(shellClassName(model.theme === "light")),
      h.DataAttribute("theme", model.theme),
    ],
    [
      sidebarView(model, h),
      mainView(model, h),
      ...(history === null
        ? []
        : [historyModalView(history, activeConversationIdOf(model), h)]),
    ]
  );
};

const changelogView = (h: HtmlBuilder<AppMessage>): Html =>
  h.div(
    [
      h.Id("changelogScreen"),
      h.Class(classes("changelog-main", styleClass(styles.changelogMain))),
    ],
    [
      h.header(
        [h.Class(styleClass(styles.changelogHeader))],
        [
          h.h1([h.Class(styleClass(styles.changelogTitle))], ["Changelog"]),
          h.button(
            [
              h.Id("changelogBack"),
              h.Type("button"),
              h.OnClick(Message.ChangelogClosed()),
              h.Class(styleClass(styles.controlButton)),
            ],
            ["Back to Admin"]
          ),
        ]
      ),
      h.div(
        [h.Class(styleClass(styles.changelogBody))],
        [
          h.div(
            [h.Class(styleClass(styles.changelogHeading))],
            ["Recent changes"]
          ),
          h.ul(
            [h.Class(styleClass(styles.changelogList))],
            changelogItems.map((item) =>
              h.li(
                [h.Key(item), h.Class(styleClass(styles.changelogItem))],
                [item]
              )
            )
          ),
        ]
      ),
    ]
  );

export const view = (
  model: AppModel,
  h: HtmlBuilder<AppMessage>
): Document => ({
  body:
    model.screen === "changelog" ? changelogView(h) : dashboardView(model, h),
  title:
    model.screen === "changelog" ? "Changelog - Admin" : "Admin - Chat Support",
});

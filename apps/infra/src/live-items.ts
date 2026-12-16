export const liveHelpInventory = {
  host: "help.hypertask.ai",
  zone: {
    action: "adopt",
    name: "hypertask.ai",
    retain: true,
  },
  database: {
    action: "adopt",
    binding: "DB",
    id: "9bf0408b-4e56-433d-9cfc-e6ea41ae7089",
    name: "chatbot-db",
    retain: true,
  },
  durableObject: {
    action: "adopt",
    binding: "CHAT_ROOM",
    className: "ChatRoom",
    retain: true,
  },
  rateLimiters: [
    {
      action: "adopt",
      binding: "CHAT_LIMITER",
      namespaceId: 1001,
      retain: true,
      simple: {
        limit: 30,
        period: 60,
      },
    },
    {
      action: "adopt",
      binding: "NEW_CONV_LIMITER",
      namespaceId: 1002,
      retain: true,
      simple: {
        limit: 3,
        period: 60,
      },
    },
  ],
  bindings: [
    {
      action: "adopt",
      binding: "AI",
      kind: "ai",
      retain: true,
    },
    {
      action: "adopt",
      binding: "CF_VERSION_METADATA",
      kind: "version_metadata",
      retain: true,
    },
  ],
  vars: {
    ANTHROPIC_MODEL: "claude-haiku-5-5",
    CF_ACCESS_TEAM_DOMAIN: "hypertask.cloudflareaccess.com",
    CF_ACCESS_AUD:
      "109c9ce1cf370d36ff342e797f3b0257379f8eaa65942567ae4ca087e877dc92",
  },
  secretNames: [
    "ANTHROPIC_API_KEY",
    "RESEND_API_KEY",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "EVAL_INGEST_SECRET",
    "ADMIN_PASSWORD",
  ],
} as const;

export type LiveHelpInventory = typeof liveHelpInventory;

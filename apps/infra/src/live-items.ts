export const liveHelpInventory = {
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
  database: {
    action: "adopt",
    binding: "DB",
    id: {
      envName: "HELP_DB_ID",
      surface: "github-var",
    },
    name: "chatbot-db",
    retain: true,
  },
  durableObject: {
    action: "adopt",
    binding: "CHAT_ROOM",
    className: "ChatRoom",
    retain: true,
  },
  host: "help.hypertask.ai",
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
  secretNames: [
    "ANTHROPIC_API_KEY",
    "RESEND_API_KEY",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "EVAL_INGEST_SECRET",
    "ADMIN_PASSWORD",
  ],
  vars: {
    ANTHROPIC_MODEL: "claude-haiku-5-5",
    CF_ACCESS_AUD: {
      envName: "CF_ACCESS_AUD",
      surface: "worker-var",
    },
    CF_ACCESS_TEAM_DOMAIN: "hypertask.cloudflareaccess.com",
  },
  zone: {
    action: "adopt",
    name: "hypertask.ai",
    retain: true,
  },
} as const;

export type LiveHelpInventory = typeof liveHelpInventory;

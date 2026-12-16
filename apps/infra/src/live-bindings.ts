import { liveHelpInventory } from "./live-items.js";

export const helpLiveRequiredEnvKeys = [
  liveHelpInventory.database.id.envName,
  liveHelpInventory.vars.CF_ACCESS_AUD.envName,
  ...liveHelpInventory.secretNames,
];

export interface HelpLiveSecretEntry {
  readonly kind: "secret";
  readonly name: string;
  readonly value: string;
}

export interface HelpLiveVars {
  readonly ADMIN_PASSWORD: HelpLiveSecretEntry;
  readonly ANTHROPIC_API_KEY: HelpLiveSecretEntry;
  readonly ANTHROPIC_MODEL: "claude-haiku-5-5";
  readonly CF_ACCESS_AUD: string;
  readonly CF_ACCESS_TEAM_DOMAIN: "hypertask.cloudflareaccess.com";
  readonly EVAL_INGEST_SECRET: HelpLiveSecretEntry;
  readonly RESEND_API_KEY: HelpLiveSecretEntry;
  readonly TELEGRAM_BOT_TOKEN: HelpLiveSecretEntry;
  readonly TELEGRAM_CHAT_ID: HelpLiveSecretEntry;
}

export interface HelpLiveBindings {
  readonly AI: {
    readonly adopt: true;
    readonly binding: "AI";
    readonly kind: "ai";
    readonly retain: true;
  };
  readonly CF_VERSION_METADATA: {
    readonly adopt: true;
    readonly binding: "CF_VERSION_METADATA";
    readonly kind: "version_metadata";
    readonly retain: true;
  };
  readonly CHAT_LIMITER: {
    readonly adopt: true;
    readonly binding: "CHAT_LIMITER";
    readonly namespaceId: 1001;
    readonly retain: true;
    readonly simple: {
      readonly limit: 30;
      readonly period: 60;
    };
  };
  readonly CHAT_ROOM: {
    readonly adopt: true;
    readonly binding: "CHAT_ROOM";
    readonly className: "ChatRoom";
    readonly retain: true;
  };
  readonly DB: {
    readonly adopt: true;
    readonly binding: "DB";
    readonly databaseId: string;
    readonly name: "chatbot-db";
    readonly retain: true;
  };
  readonly NEW_CONV_LIMITER: {
    readonly adopt: true;
    readonly binding: "NEW_CONV_LIMITER";
    readonly namespaceId: 1002;
    readonly retain: true;
    readonly simple: {
      readonly limit: 3;
      readonly period: 60;
    };
  };
}

export interface HelpLiveStaticPlan {
  readonly missing: readonly string[];
  readonly mode: "static";
}

export interface HelpLiveLivePlan {
  readonly bindings: HelpLiveBindings;
  readonly mode: "live";
  readonly vars: HelpLiveVars;
}

export type HelpLiveBindingsPlan = HelpLiveLivePlan | HelpLiveStaticPlan;

const hasValue = (value: string | undefined): boolean =>
  value !== undefined && value.trim() !== "";

const valueOf = (
  env: Readonly<Record<string, string | undefined>>,
  name: string
): string => env[name] ?? "";

const secretEntryOf = (
  env: Readonly<Record<string, string | undefined>>,
  name: string
): HelpLiveSecretEntry => ({
  kind: "secret",
  name,
  value: valueOf(env, name),
});

export const resolveHelpLiveBindings = (
  env: Readonly<Record<string, string | undefined>>
): HelpLiveBindingsPlan => {
  const missing = helpLiveRequiredEnvKeys.filter(
    (name) => !hasValue(env[name])
  );

  if (missing.length > 0) {
    return {
      missing,
      mode: "static",
    };
  }

  return {
    bindings: {
      AI: {
        adopt: true,
        binding: "AI",
        kind: "ai",
        retain: true,
      },
      CF_VERSION_METADATA: {
        adopt: true,
        binding: "CF_VERSION_METADATA",
        kind: "version_metadata",
        retain: true,
      },
      CHAT_LIMITER: {
        adopt: true,
        binding: "CHAT_LIMITER",
        namespaceId: 1001,
        retain: true,
        simple: {
          limit: 30,
          period: 60,
        },
      },
      CHAT_ROOM: {
        adopt: true,
        binding: "CHAT_ROOM",
        className: "ChatRoom",
        retain: true,
      },
      DB: {
        adopt: true,
        binding: "DB",
        databaseId: valueOf(env, liveHelpInventory.database.id.envName),
        name: "chatbot-db",
        retain: true,
      },
      NEW_CONV_LIMITER: {
        adopt: true,
        binding: "NEW_CONV_LIMITER",
        namespaceId: 1002,
        retain: true,
        simple: {
          limit: 3,
          period: 60,
        },
      },
    },
    mode: "live",
    vars: {
      ADMIN_PASSWORD: secretEntryOf(env, "ADMIN_PASSWORD"),
      ANTHROPIC_API_KEY: secretEntryOf(env, "ANTHROPIC_API_KEY"),
      ANTHROPIC_MODEL: liveHelpInventory.vars.ANTHROPIC_MODEL,
      CF_ACCESS_AUD: valueOf(env, liveHelpInventory.vars.CF_ACCESS_AUD.envName),
      CF_ACCESS_TEAM_DOMAIN: liveHelpInventory.vars.CF_ACCESS_TEAM_DOMAIN,
      EVAL_INGEST_SECRET: secretEntryOf(env, "EVAL_INGEST_SECRET"),
      RESEND_API_KEY: secretEntryOf(env, "RESEND_API_KEY"),
      TELEGRAM_BOT_TOKEN: secretEntryOf(env, "TELEGRAM_BOT_TOKEN"),
      TELEGRAM_CHAT_ID: secretEntryOf(env, "TELEGRAM_CHAT_ID"),
    },
  };
};

export const formatHelpLiveBindingsSummary = (
  plan: HelpLiveBindingsPlan
): string => {
  if (plan.mode === "static") {
    return `static (missing: ${plan.missing.join(", ")})`;
  }

  return "live";
};

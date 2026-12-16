// @effect-diagnostics nodeBuiltinImport:off -- This test reads the publish workflow file from disk.

import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type {
  HelpLiveBindingsPlan,
  HelpLiveLivePlan,
} from "../src/live-bindings.js";
import {
  formatHelpLiveBindingsSummary,
  helpLiveRequiredEnvKeys,
  resolveHelpLiveBindings,
} from "../src/live-bindings.js";
import { liveHelpInventory } from "../src/live-items.js";

const expectedEnvKeys = [
  "HELP_DB_ID",
  "CF_ACCESS_AUD",
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "EVAL_INGEST_SECRET",
  "ADMIN_PASSWORD",
];

const fixtureEnv = {
  ADMIN_PASSWORD: "fixture-admin-password",
  ANTHROPIC_API_KEY: "fixture-anthropic-key",
  CF_ACCESS_AUD: "fixture-access-audience",
  EVAL_INGEST_SECRET: "fixture-eval-secret",
  HELP_DB_ID: "fixture-help-database",
  RESEND_API_KEY: "fixture-resend-key",
  TELEGRAM_BOT_TOKEN: "fixture-telegram-token",
  TELEGRAM_CHAT_ID: "fixture-telegram-chat",
};

const expectLivePlan = (plan: HelpLiveBindingsPlan): HelpLiveLivePlan => {
  if (plan.mode !== "live") {
    throw new Error("expected a live bindings plan");
  }

  return plan;
};

const expectedSecretEntries = [
  { name: "ADMIN_PASSWORD", value: fixtureEnv.ADMIN_PASSWORD },
  { name: "ANTHROPIC_API_KEY", value: fixtureEnv.ANTHROPIC_API_KEY },
  { name: "EVAL_INGEST_SECRET", value: fixtureEnv.EVAL_INGEST_SECRET },
  { name: "RESEND_API_KEY", value: fixtureEnv.RESEND_API_KEY },
  { name: "TELEGRAM_BOT_TOKEN", value: fixtureEnv.TELEGRAM_BOT_TOKEN },
  { name: "TELEGRAM_CHAT_ID", value: fixtureEnv.TELEGRAM_CHAT_ID },
] as const;

it.effect("derives every required env key from the live inventory", () =>
  Effect.sync(() => {
    expect(helpLiveRequiredEnvKeys).toStrictEqual(expectedEnvKeys);
    expect(liveHelpInventory.database.id.envName).toBe("HELP_DB_ID");
    expect(liveHelpInventory.vars.CF_ACCESS_AUD.envName).toBe("CF_ACCESS_AUD");
    expect(liveHelpInventory.secretNames).toHaveLength(6);
  })
);

it.effect("returns a static plan with every missing key for an empty env", () =>
  Effect.sync(() => {
    const plan = resolveHelpLiveBindings({});

    expect(plan).toStrictEqual({
      missing: expectedEnvKeys,
      mode: "static",
    });
    expect(formatHelpLiveBindingsSummary(plan)).toBe(
      `static (missing: ${expectedEnvKeys.join(", ")})`
    );
  })
);

it.effect("returns only the missing keys when the env is partial", () =>
  Effect.sync(() => {
    const plan = resolveHelpLiveBindings({
      CF_ACCESS_AUD: fixtureEnv.CF_ACCESS_AUD,
      HELP_DB_ID: fixtureEnv.HELP_DB_ID,
    });

    expect(plan).toStrictEqual({
      missing: [
        "ANTHROPIC_API_KEY",
        "RESEND_API_KEY",
        "TELEGRAM_BOT_TOKEN",
        "TELEGRAM_CHAT_ID",
        "EVAL_INGEST_SECRET",
        "ADMIN_PASSWORD",
      ],
      mode: "static",
    });
    expect(formatHelpLiveBindingsSummary(plan)).toBe(
      "static (missing: ANTHROPIC_API_KEY, RESEND_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, EVAL_INGEST_SECRET, ADMIN_PASSWORD)"
    );
  })
);

it.effect("treats a blank env value as missing", () =>
  Effect.sync(() => {
    const plan = resolveHelpLiveBindings({
      ...fixtureEnv,
      HELP_DB_ID: "   ",
    });

    expect(plan).toStrictEqual({
      missing: ["HELP_DB_ID"],
      mode: "static",
    });
    expect(formatHelpLiveBindingsSummary(plan)).toBe(
      "static (missing: HELP_DB_ID)"
    );
  })
);

it.effect("returns a live plan with adopted bindings and vars", () =>
  Effect.sync(() => {
    const plan = expectLivePlan(resolveHelpLiveBindings(fixtureEnv));

    expect(plan.bindings.DB).toStrictEqual({
      adopt: true,
      binding: "DB",
      databaseId: fixtureEnv.HELP_DB_ID,
      name: "chatbot-db",
      retain: true,
    });
    expect(plan.bindings.CHAT_ROOM).toStrictEqual({
      adopt: true,
      binding: "CHAT_ROOM",
      className: "ChatRoom",
      retain: true,
    });
    expect(plan.bindings.CHAT_LIMITER).toStrictEqual({
      adopt: true,
      binding: "CHAT_LIMITER",
      namespaceId: 1001,
      retain: true,
      simple: {
        limit: 30,
        period: 60,
      },
    });
    expect(plan.bindings.NEW_CONV_LIMITER).toStrictEqual({
      adopt: true,
      binding: "NEW_CONV_LIMITER",
      namespaceId: 1002,
      retain: true,
      simple: {
        limit: 3,
        period: 60,
      },
    });
    expect(plan.bindings.AI).toStrictEqual({
      adopt: true,
      binding: "AI",
      kind: "ai",
      retain: true,
    });
    expect(plan.bindings.CF_VERSION_METADATA).toStrictEqual({
      adopt: true,
      binding: "CF_VERSION_METADATA",
      kind: "version_metadata",
      retain: true,
    });

    const allBindings = [
      plan.bindings.AI,
      plan.bindings.CF_VERSION_METADATA,
      plan.bindings.CHAT_LIMITER,
      plan.bindings.CHAT_ROOM,
      plan.bindings.DB,
      plan.bindings.NEW_CONV_LIMITER,
    ];

    for (const binding of allBindings) {
      expect(binding.adopt).toBe(true);
      expect(binding.retain).toBe(true);
    }

    expect(plan.vars.ANTHROPIC_MODEL).toBe("claude-haiku-5-5");
    expect(plan.vars.CF_ACCESS_TEAM_DOMAIN).toBe(
      "hypertask.cloudflareaccess.com"
    );
    expect(plan.vars.CF_ACCESS_AUD).toBe(fixtureEnv.CF_ACCESS_AUD);

    for (const entry of expectedSecretEntries) {
      expect(plan.vars[entry.name]).toStrictEqual({
        kind: "secret",
        name: entry.name,
        value: entry.value,
      });
    }
  })
);

it.effect("never includes a secret value or database id in the summary", () =>
  Effect.sync(() => {
    const livePlan = resolveHelpLiveBindings(fixtureEnv);
    const liveSummary = formatHelpLiveBindingsSummary(livePlan);

    expect(liveSummary).toBe("live");

    for (const value of Object.values(fixtureEnv)) {
      expect(liveSummary).not.toContain(value);
    }

    const staticPrior = resolveHelpLiveBindings({
      HELP_DB_ID: fixtureEnv.HELP_DB_ID,
    });

    const staticSummary = formatHelpLiveBindingsSummary(staticPrior);

    for (const value of Object.values(fixtureEnv)) {
      expect(staticSummary).not.toContain(value);
    }
  })
);

it("forwards all eight live env names to the preview Worker deploy step", () => {
  const workflow = readFileSync(
    new URL("../../../.github/workflows/publish-ratstack.yml", import.meta.url),
    "utf-8"
  );

  const deployStart = workflow.indexOf("- name: Deploy the preview Worker");
  const deployEnd = workflow.indexOf("- name:", deployStart + 1);

  const deployStep =
    deployEnd === -1
      ? workflow.slice(deployStart)
      : workflow.slice(deployStart, deployEnd);

  expect(deployStart).toBeGreaterThan(-1);

  for (const name of expectedEnvKeys) {
    const expectedLine = `${name}: \${{ secrets.${name} || vars.${name} }}`;
    expect(deployStep).toContain(expectedLine);
  }

  expect(deployStep).toContain(
    `CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}`
  );
  expect(deployStep).toContain(
    `CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`
  );
  expect(deployStep).toContain("alchemy deploy --stage prod --yes");
});

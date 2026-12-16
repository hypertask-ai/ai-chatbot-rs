import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { liveHelpInventory } from "../src/live-items.js";

const liveDatabaseId = {
  envName: "HELP_DB_ID",
  surface: "github-var",
};

const liveVars = {
  ANTHROPIC_MODEL: "claude-haiku-5-5",
  CF_ACCESS_AUD: {
    envName: "CF_ACCESS_AUD",
    surface: "worker-var",
  },
  CF_ACCESS_TEAM_DOMAIN: "hypertask.cloudflareaccess.com",
};

const liveSecretNames = [
  "ANTHROPIC_API_KEY",
  "RESEND_API_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "EVAL_INGEST_SECRET",
  "ADMIN_PASSWORD",
];

const uuidPattern =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;

const hexResourceIdPattern = /[0-9a-f]{32,}/iu;

it.effect("declares the live help host and shared hypertask zone", () =>
  Effect.sync(() => {
    expect(liveHelpInventory.host).toBe("help.hypertask.ai");
    expect(liveHelpInventory.zone).toStrictEqual({
      action: "adopt",
      name: "hypertask.ai",
      retain: true,
    });
  })
);

it.effect("adopts and retains the live D1 database by its env reference", () =>
  Effect.sync(() => {
    expect(liveHelpInventory.database).toStrictEqual({
      action: "adopt",
      binding: "DB",
      id: liveDatabaseId,
      name: "chatbot-db",
      retain: true,
    });
    expect(liveHelpInventory.database.binding).toBe("DB");
    expect(liveHelpInventory.database.name).toBe("chatbot-db");
    expect(liveHelpInventory.database.id).toStrictEqual(liveDatabaseId);
    expect(liveHelpInventory.database.action).toBe("adopt");
    expect(liveHelpInventory.database.retain).toBe(true);
  })
);

it.effect("declares the live ChatRoom durable object binding", () =>
  Effect.sync(() => {
    expect(liveHelpInventory.durableObject).toStrictEqual({
      action: "adopt",
      binding: "CHAT_ROOM",
      className: "ChatRoom",
      retain: true,
    });
    expect(liveHelpInventory.durableObject.binding).toBe("CHAT_ROOM");
    expect(liveHelpInventory.durableObject.className).toBe("ChatRoom");
    expect(liveHelpInventory.durableObject.action).toBe("adopt");
    expect(liveHelpInventory.durableObject.retain).toBe(true);
  })
);

it.effect(
  "declares both live rate limiters with their namespaces and windows",
  () =>
    Effect.sync(() => {
      expect(liveHelpInventory.rateLimiters).toStrictEqual([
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
      ]);

      for (const limiter of liveHelpInventory.rateLimiters) {
        expect(limiter.action).toBe("adopt");
        expect(limiter.retain).toBe(true);
      }
    })
);

it.effect("declares the live AI and version metadata bindings", () =>
  Effect.sync(() => {
    expect(liveHelpInventory.bindings).toStrictEqual([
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
    ]);

    expect(
      liveHelpInventory.bindings.map((binding) => binding.binding).toSorted()
    ).toStrictEqual(["AI", "CF_VERSION_METADATA"]);

    for (const binding of liveHelpInventory.bindings) {
      expect(binding.action).toBe("adopt");
      expect(binding.retain).toBe(true);
    }
  })
);

it.effect(
  "declares only the three live non-secret vars by value or reference",
  () =>
    Effect.sync(() => {
      expect(liveHelpInventory.vars).toStrictEqual(liveVars);
      expect(Object.keys(liveHelpInventory.vars).toSorted()).toStrictEqual([
        "ANTHROPIC_MODEL",
        "CF_ACCESS_AUD",
        "CF_ACCESS_TEAM_DOMAIN",
      ]);
      expect(liveHelpInventory.vars.ANTHROPIC_MODEL).toBe("claude-haiku-5-5");
      expect(liveHelpInventory.vars.CF_ACCESS_TEAM_DOMAIN).toBe(
        "hypertask.cloudflareaccess.com"
      );
      expect(liveHelpInventory.vars.CF_ACCESS_AUD).toStrictEqual(
        liveVars.CF_ACCESS_AUD
      );
    })
);

it.effect("lists live secret names only and never secret values", () =>
  Effect.sync(() => {
    expect(liveHelpInventory.secretNames).toStrictEqual(liveSecretNames);
    expect(new Set(liveHelpInventory.secretNames).size).toBe(
      liveSecretNames.length
    );

    for (const secretName of liveHelpInventory.secretNames) {
      expect(secretName).toMatch(/^[A-Z][A-Z0-9_]*$/u);
      expect(secretName).not.toContain("=");
      expect(Object.hasOwn(liveHelpInventory.vars, secretName)).toBe(false);
    }

    expect(Object.keys(liveHelpInventory).toSorted()).toStrictEqual([
      "bindings",
      "database",
      "durableObject",
      "host",
      "rateLimiters",
      "secretNames",
      "vars",
      "zone",
    ]);
  })
);

it.effect("embeds no UUID, hex resource id or secret value", () =>
  Effect.sync(() => {
    const serialized = JSON.stringify(liveHelpInventory);
    expect(serialized).not.toMatch(uuidPattern);
    expect(serialized).not.toMatch(hexResourceIdPattern);
    expect(serialized).not.toMatch(
      /(?:api[_-]?key|secret|token|password)\s*[:=]\s*["']?[A-Za-z0-9]/iu
    );

    for (const reference of [
      liveHelpInventory.database.id,
      liveHelpInventory.vars.CF_ACCESS_AUD,
    ]) {
      expect(reference.envName).toMatch(/^[A-Z][A-Z0-9_]*$/u);
      expect(reference.surface).toMatch(/^(?:github|worker)-var$/u);
      expect(reference.envName).not.toMatch(uuidPattern);
      expect(reference.envName).not.toMatch(hexResourceIdPattern);
    }
  })
);

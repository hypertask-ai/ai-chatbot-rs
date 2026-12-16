import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  dispatchSupportTool,
  fetchUnresolvedConversations,
  SUPPORT_TOOL_NAMES,
  SUPPORT_TOOLS,
  unresolvedNeedsReply,
  unresolvedOlderThan,
  unresolvedRowOf,
} from "../src/support-mcp.js";
import type {
  SupportFetch,
  SupportFetchRequest,
  SupportToolConfig,
} from "../src/support-mcp.js";

interface RecordedRequest {
  readonly request: SupportFetchRequest;
  readonly url: string;
}

const mockConfig = (
  payload: unknown,
  token: string = "test-admin-token"
): {
  readonly calls: RecordedRequest[];
  readonly config: SupportToolConfig;
} => {
  const calls: RecordedRequest[] = [];
  const mockFetch: SupportFetch = (url, request) =>
    Effect.sync(() => {
      calls.push({ request, url });
      return {
        json: () => Effect.succeed(payload),
        ok: true,
        status: 200,
      };
    });
  return {
    calls,
    config: {
      accountId: "test-account",
      adminBaseUrl: "https://help.example/admin",
      adminToken: token,
      apiToken: "test-api-token",
      databaseId: "test-database",
      fetch: mockFetch,
      helpSiteUrl: "https://help.example",
      nowSeconds: () => 1_700_000_000,
    },
  };
};

describe("support MCP tools", () => {
  it("registers all 13 tool names", () => {
    expect(SUPPORT_TOOL_NAMES).toHaveLength(13);
    expect([...SUPPORT_TOOL_NAMES]).toEqual(
      [...SUPPORT_TOOL_NAMES].sort((left, right) => left.localeCompare(right))
    );
    for (const name of SUPPORT_TOOL_NAMES) {
      expect(SUPPORT_TOOLS[name]).toBeDefined();
    }
  });

  it.effect("sends the admin bearer token and refuses a missing one", () =>
    Effect.gen(function* sendsBearerToken() {
      const { calls, config } = mockConfig({ id: "msg-1" });
      const outcome = yield* dispatchSupportTool(
        "accept_handoff",
        { conversation_id: "conv-1" },
        config
      );
      expect(outcome.content[0]?.text).toContain("human mode");
      expect(calls[0]?.url).toBe(
        "https://help.example/admin/api/conversations/conv-1/accept"
      );
      expect(calls[0]?.request.method).toBe("POST");
      expect(calls[0]?.request.headers.Authorization).toBe(
        "Bearer test-admin-token"
      );

      const missing = mockConfig({}, "");
      const error = yield* Effect.flip(
        dispatchSupportTool(
          "close_conversation",
          { conversation_id: "conv-1" },
          missing.config
        )
      );
      expect(error.message).toContain("ADMIN_PASSWORD");
      expect(missing.calls).toHaveLength(0);
    })
  );

  it.effect("dispatches read tools through the D1 endpoint", () =>
    Effect.gen(function* dispatchesReadTool() {
      const { calls, config } = mockConfig({
        result: [
          {
            results: [
              {
                category: "billing",
                excerpt: "How billing works",
                slug: "billing",
                title: "Billing",
              },
            ],
          },
        ],
        success: true,
      });
      const outcome = yield* dispatchSupportTool("list_articles", {}, config);
      expect(outcome.content[0]?.text).toContain("1 article(s)");
      expect(outcome.content[0]?.text).toContain("Billing");
      expect(calls[0]?.url).toContain("/d1/database/test-database/query");
      expect(calls[0]?.request.headers.Authorization).toBe(
        "Bearer test-api-token"
      );
    })
  );

  it.effect("dispatches write tools with the reply body", () =>
    Effect.gen(function* dispatchesWriteTool() {
      const { calls, config } = mockConfig({ id: "msg-42" });
      const outcome = yield* dispatchSupportTool(
        "reply_to_conversation",
        { conversation_id: "conv-7", message: "On it" },
        config
      );
      expect(outcome.content[0]?.text).toBe("Reply sent (msg ID: msg-42).");
      expect(calls[0]?.url).toBe(
        "https://help.example/admin/api/conversations/conv-7/message"
      );
      expect(calls[0]?.request.body).toBe(JSON.stringify({ content: "On it" }));
    })
  );

  it("flags unresolved conversations that still need a reply", () => {
    const waiting = unresolvedRowOf({
      id: "conv-1",
      last_admin_reply_time: null,
      last_user_msg: "Hello?",
      last_user_msg_time: 1000,
      status: "handoff_requested",
      visitor_email: "visitor@example.com",
      visitor_name: "Visitor",
    });
    const answered = unresolvedRowOf({
      id: "conv-2",
      last_admin_reply_time: 2000,
      last_user_msg: "Thanks",
      last_user_msg_time: 1500,
      status: "human",
      visitor_email: "",
      visitor_name: "",
    });
    const reopened = unresolvedRowOf({
      id: "conv-3",
      last_admin_reply_time: 1500,
      last_user_msg: "Still broken",
      last_user_msg_time: 2000,
      status: "human",
      visitor_email: "",
      visitor_name: "",
    });
    expect(unresolvedNeedsReply(waiting)).toBe(true);
    expect(unresolvedNeedsReply(answered)).toBe(false);
    expect(unresolvedNeedsReply(reopened)).toBe(true);
    expect(unresolvedOlderThan(waiting, 1500)).toBe(true);
    expect(unresolvedOlderThan(reopened, 1500)).toBe(false);
  });

  it.effect(
    "fetches and filters stale unresolved conversations from the help site",
    () =>
      Effect.gen(function* fetchesUnresolved() {
        const { calls, config } = mockConfig([
          {
            id: "conv-1",
            last_admin_reply_time: null,
            last_user_msg: "Waiting",
            last_user_msg_time: 1000,
            status: "handoff_requested",
            visitor_email: "visitor@example.com",
            visitor_name: "Visitor",
          },
          {
            id: "conv-2",
            last_admin_reply_time: 2000,
            last_user_msg: "Answered",
            last_user_msg_time: 1500,
            status: "human",
            visitor_email: "",
            visitor_name: "",
          },
        ]);
        const rows = yield* fetchUnresolvedConversations({
          adminToken: config.adminToken,
          fetch: config.fetch,
          helpSiteUrl: config.helpSiteUrl,
          nowSeconds: 4000,
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]?.id).toBe("conv-1");
        expect(calls[0]?.url).toBe(
          "https://help.example/admin/api/conversations?archived=false"
        );
        expect(calls[0]?.request.headers.Authorization).toBe(
          "Bearer test-admin-token"
        );
      })
  );
});

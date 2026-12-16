import { expect, it } from "@effect/vitest";
import {
  HANDOFF_EMAIL_REPLY,
  HANDOFF_EMAIL_USER_MESSAGE,
  HANDOFF_REPLY,
  hashVisitorSecret,
  memoryChatConversations,
  memoryChatMessages,
} from "@rat-stack/core";
import type {
  ChatClockValue,
  ChatConversation,
  ChatConversationSeed,
  ChatMessage,
  CustomerAlertOperations,
  HandoffAlert,
  HandoffEmailMessage,
  HandoffEmailOperations,
} from "@rat-stack/core";
import { Effect, Ref, Schema } from "effect";

import {
  answerHelpHandoff,
  helpHandoffWebHandler,
} from "../src/server/help-handoff-routes.js";
import type { HelpHandoffWebHandler } from "../src/server/help-handoff-routes.js";

const CHAT_SECOND = 1_700_000_000;

const PROFILE_PATH = "/api/chat/profile";

const HANDOFF_PATH = "/api/chat/handoff";

const EMAIL_PATH = "/api/chat/handoff-email";

const VISITOR_SECRET = "visitor-test-secret";

const AUTHORIZATION = `Bearer ${VISITOR_SECRET}`;

const conversationSeed = ({
  id,
  ...overrides
}: Partial<ChatConversationSeed> & {
  readonly id: string;
}): ChatConversationSeed => ({
  archived: false,
  createdAt: CHAT_SECOND - 100,
  email: undefined,
  hasAccount: "unknown",
  id,
  isEval: false,
  name: undefined,
  profileCompleted: false,
  status: "bot",
  updatedAt: CHAT_SECOND - 100,
  visitorSecretHash: undefined,
  ...overrides,
});

const conversationRow = (
  overrides: Partial<ChatConversationSeed> & { readonly id: string }
): ChatConversation => {
  const seed = conversationSeed(overrides);

  return {
    archived: seed.archived,
    createdAt: seed.createdAt,
    email: seed.email,
    hasAccount: seed.hasAccount,
    id: seed.id,
    isEval: seed.isEval,
    name: seed.name,
    profileCompleted: seed.profileCompleted,
    status: seed.status,
    updatedAt: seed.updatedAt,
  };
};

const recordingAlerts = () =>
  Effect.gen(function* recordAlerts() {
    const handoffs = yield* Ref.make<readonly HandoffAlert[]>([]);

    return {
      alerts: Ref.get(handoffs),
      operations: {
        handoffRequested: (alert: HandoffAlert) =>
          Ref.update(handoffs, (held) => [...held, alert]).pipe(
            Effect.as(true)
          ),
        newConversation: () => Effect.succeed(true),
        newMessage: () => Effect.succeed(true),
      } satisfies CustomerAlertOperations,
    };
  });

const recordingEmail = (outcome: boolean) =>
  Effect.gen(function* recordEmail() {
    const sent = yield* Ref.make<readonly HandoffEmailMessage[]>([]);

    return {
      deliveries: Ref.get(sent),
      operations: {
        deliver: (message: HandoffEmailMessage) =>
          Ref.update(sent, (held) => [...held, message]).pipe(
            Effect.as(outcome)
          ),
      } satisfies HandoffEmailOperations,
    };
  });

const defaultClock: ChatClockValue = { now: Effect.succeed(CHAT_SECOND) };

const stackOf = (
  seed: readonly ChatConversationSeed[],
  seededMessages: readonly ChatMessage[] = [],
  clock: ChatClockValue = defaultClock
) =>
  Effect.gen(function* buildStack() {
    const conversations = yield* memoryChatConversations(seed);
    const messages = yield* memoryChatMessages(seededMessages);
    const alerts = yield* recordingAlerts();
    const email = yield* recordingEmail(true);

    const web = helpHandoffWebHandler({
      alerts: alerts.operations,
      clock,
      conversations: conversations.operations,
      email: email.operations,
      messages: messages.operations,
    });

    yield* Effect.addFinalizer(() => Effect.promise(web.dispose));

    return { alerts, conversations, email, messages, web };
  });

const decodeBody = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Json)
);

const post = (
  web: HelpHandoffWebHandler,
  path: string,
  body: Schema.Json,
  authorization?: string
) =>
  Effect.gen(function* postRequest() {
    const headers = new Headers({ "content-type": "application/json" });

    if (authorization !== undefined) {
      headers.set("authorization", authorization);
    }

    const response = yield* Effect.promise(() =>
      web.handle(
        new Request(`http://localhost${path}`, {
          body: JSON.stringify(body),
          headers,
          method: "POST",
        })
      )
    );

    const text = yield* Effect.promise(() => response.text());

    return {
      body: text === "" ? undefined : yield* decodeBody(text),
      status: response.status,
    };
  });

const ownedConversation = (
  visitorSecretHash: string,
  overrides: Partial<ChatConversationSeed> = {}
): ChatConversationSeed =>
  conversationSeed({
    email: "ada@example.com",
    id: "c1",
    name: "Ada",
    visitorSecretHash,
    ...overrides,
  });

it.effect("saves a visitor profile that the visitor secret owns", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([
      conversationSeed({ id: "c1", visitorSecretHash }),
    ]);

    const answer = yield* post(
      stack.web,
      PROFILE_PATH,
      { conversationId: "c1", email: " Ada@Example.COM ", name: "Ada" },
      AUTHORIZATION
    );

    expect(answer).toEqual({
      body: {
        autoPopulated: {},
        profile: {
          email: "ada@example.com",
          hasAccount: "unknown",
          name: "Ada",
          profileCompleted: true,
        },
        returningCustomer: false,
        success: true,
      },
      status: 200,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({
        email: "ada@example.com",
        id: "c1",
        name: "Ada",
        profileCompleted: true,
        updatedAt: CHAT_SECOND,
      }),
    ]);
  }).pipe(Effect.scoped)
);

it.effect("fills a returning visitor from an earlier conversation", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([
      conversationSeed({ id: "c1", visitorSecretHash }),
      conversationSeed({
        email: "ada@example.com",
        hasAccount: "paid",
        id: "c2",
        name: "Ada",
        updatedAt: CHAT_SECOND - 200,
      }),
    ]);

    const answer = yield* post(
      stack.web,
      PROFILE_PATH,
      { conversationId: "c1", email: "ada@example.com" },
      AUTHORIZATION
    );

    expect(answer).toEqual({
      body: {
        autoPopulated: { account: "paid", name: "Ada" },
        profile: {
          email: "ada@example.com",
          hasAccount: "paid",
          name: "Ada",
          profileCompleted: true,
        },
        returningCustomer: true,
        success: true,
      },
      status: 200,
    });
  }).pipe(Effect.scoped)
);

it.effect("keeps a profile behind its visitor secret and writes nothing", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([
      conversationSeed({ id: "c1", visitorSecretHash }),
    ]);

    const missing = yield* post(stack.web, PROFILE_PATH, {
      conversationId: "c1",
      name: "Ada",
    });

    const wrong = yield* post(
      stack.web,
      PROFILE_PATH,
      { conversationId: "c1", name: "Ada" },
      "Bearer another-secret"
    );

    expect(missing).toEqual({
      body: { error: "Conversation not found" },
      status: 404,
    });
    expect(wrong).toEqual({
      body: { error: "Conversation not found" },
      status: 404,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({ id: "c1" }),
    ]);
  }).pipe(Effect.scoped)
);

it.effect("refuses profile validation errors before writing", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([
      conversationSeed({ id: "c1", visitorSecretHash }),
    ]);

    const missingId = yield* post(
      stack.web,
      PROFILE_PATH,
      { name: "Ada" },
      AUTHORIZATION
    );

    const invalidAccount = yield* post(
      stack.web,
      PROFILE_PATH,
      { conversationId: "c1", hasAccount: "partner" },
      AUTHORIZATION
    );

    const noFields = yield* post(
      stack.web,
      PROFILE_PATH,
      { conversationId: "c1" },
      AUTHORIZATION
    );

    expect(missingId).toEqual({
      body: { error: "conversationId is required" },
      status: 400,
    });
    expect(invalidAccount).toEqual({
      body: {
        error: "hasAccount must be one of: unknown, none, free, paid",
      },
      status: 400,
    });
    expect(noFields).toEqual({
      body: { error: "No profile fields provided" },
      status: 400,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({ id: "c1" }),
    ]);
  }).pipe(Effect.scoped)
);

it.effect("refuses a handoff until the profile has a name and email", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* stackOf([conversationSeed({ id: "c1", name: "Ada" })]);

    const answer = yield* post(stack.web, HANDOFF_PATH, {
      conversationId: "c1",
    });

    expect(answer).toEqual({
      body: {
        error: "profile_incomplete",
        message:
          "Please provide your information before connecting with our team.",
        missing: ["email"],
        requiresProfile: true,
      },
      status: 400,
    });
    expect(yield* stack.messages.messages).toEqual([]);
    expect(yield* stack.alerts.alerts).toEqual([]);
  }).pipe(Effect.scoped)
);

it.effect("moves a handoff to a person, replies and alerts Telegram", () =>
  Effect.gen(function* runScenario() {
    const stack = yield* stackOf([
      conversationSeed({
        email: "ada@example.com",
        id: "c1",
        name: "Ada",
      }),
    ]);

    const answer = yield* post(stack.web, HANDOFF_PATH, {
      conversationId: "c1",
    });

    expect(answer).toEqual({
      body: { status: "handoff_requested" },
      status: 200,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({
        email: "ada@example.com",
        id: "c1",
        name: "Ada",
        status: "handoff_requested",
        updatedAt: CHAT_SECOND,
      }),
    ]);
    const savedMessages = yield* stack.messages.messages;

    expect(savedMessages).toHaveLength(1);
    expect(savedMessages[0]?.content).toBe(HANDOFF_REPLY);
    expect(savedMessages[0]?.conversationId).toBe("c1");
    expect(savedMessages[0]?.createdAt).toBe(CHAT_SECOND);
    expect(savedMessages[0]?.role).toBe("bot");
    expect(savedMessages[0]?.id.length).toBeGreaterThan(0);
    expect(yield* stack.alerts.alerts).toEqual([
      {
        conversationId: "c1",
        isEval: false,
        visitorEmail: "ada@example.com",
        visitorName: "Ada",
      },
    ]);
  }).pipe(Effect.scoped)
);

it.effect(
  "leaves an email, moves to a person, replies, alerts Telegram and emails the team",
  () =>
    Effect.gen(function* runScenario() {
      const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

      const question: ChatMessage = {
        content: "How do I create a task?",
        conversationId: "c1",
        createdAt: CHAT_SECOND - 50,
        id: "c1:user:question",
        role: "user",
      };

      const stack = yield* stackOf(
        [ownedConversation(visitorSecretHash)],
        [question]
      );

      const answer = yield* post(
        stack.web,
        EMAIL_PATH,
        { conversationId: "c1", email: " Grace@Example.COM " },
        AUTHORIZATION
      );

      expect(answer).toEqual({
        body: { emailed: true, status: "handoff_requested" },
        status: 200,
      });
      expect(yield* stack.conversations.conversations).toEqual([
        conversationRow({
          email: "grace@example.com",
          id: "c1",
          name: "Ada",
          status: "handoff_requested",
          updatedAt: CHAT_SECOND,
        }),
      ]);
      expect(
        (yield* stack.messages.messages).map((message) => [
          message.role,
          message.content,
        ])
      ).toEqual([
        ["user", "How do I create a task?"],
        ["user", HANDOFF_EMAIL_USER_MESSAGE],
        ["bot", HANDOFF_EMAIL_REPLY],
      ]);
      expect(yield* stack.alerts.alerts).toEqual([
        {
          conversationId: "c1",
          isEval: false,
          visitorEmail: "grace@example.com",
          visitorName: "Ada",
        },
      ]);
      expect(yield* stack.email.deliveries).toEqual([
        {
          conversationId: "c1",
          from: "Hypertask Help <help@hypertask.ai>",
          replyTo: "grace@example.com",
          subject: "Help chat: grace@example.com - How do I create a task?",
          text: [
            "Visitor email: grace@example.com",
            "Conversation id: c1",
            "https://help.hypertask.ai/admin#conv=c1",
            "",
            "user: How do I create a task?",
            "",
            `user: ${HANDOFF_EMAIL_USER_MESSAGE}`,
            "",
            `bot: ${HANDOFF_EMAIL_REPLY}`,
          ].join("\n"),
          to: "help@hypertask.ai",
        },
      ]);
    }).pipe(Effect.scoped)
);

it.effect("refuses an invalid handoff email without writing", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([ownedConversation(visitorSecretHash)]);

    const invalidEmail = yield* post(
      stack.web,
      EMAIL_PATH,
      { conversationId: "c1", email: "ada" },
      AUTHORIZATION
    );

    const missingId = yield* post(
      stack.web,
      EMAIL_PATH,
      { email: "ada@example.com" },
      AUTHORIZATION
    );

    expect(invalidEmail).toEqual({
      body: { error: "Invalid conversation or email" },
      status: 400,
    });
    expect(missingId).toEqual({
      body: { error: "Invalid conversation or email" },
      status: 400,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({ email: "ada@example.com", id: "c1", name: "Ada" }),
    ]);
    expect(yield* stack.alerts.alerts).toEqual([]);
    expect(yield* stack.email.deliveries).toEqual([]);
  }).pipe(Effect.scoped)
);

it.effect("refuses a handoff email without a valid visitor token", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([ownedConversation(visitorSecretHash)]);
    const body = { conversationId: "c1", email: "ada@example.com" };

    const missing = yield* post(stack.web, EMAIL_PATH, body);

    const basic = yield* post(stack.web, EMAIL_PATH, body, "Basic abc");

    const tooLong = yield* post(
      stack.web,
      EMAIL_PATH,
      body,
      `Bearer ${"a".repeat(513)}`
    );

    expect(missing).toEqual({
      body: { error: "Unauthorized" },
      status: 401,
    });
    expect(basic).toEqual({
      body: { error: "Unauthorized" },
      status: 401,
    });
    expect(tooLong).toEqual({
      body: { error: "Unauthorized" },
      status: 401,
    });
    expect(yield* stack.alerts.alerts).toEqual([]);
    expect(yield* stack.email.deliveries).toEqual([]);
  }).pipe(Effect.scoped)
);

it.effect("keeps a handoff email behind the secret that owns it", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([ownedConversation(visitorSecretHash)]);

    const answer = yield* post(
      stack.web,
      EMAIL_PATH,
      { conversationId: "c1", email: "grace@example.com" },
      "Bearer another-secret"
    );

    expect(answer).toEqual({
      body: { error: "Conversation not found" },
      status: 404,
    });
    expect(yield* stack.conversations.conversations).toEqual([
      conversationRow({ email: "ada@example.com", id: "c1", name: "Ada" }),
    ]);
    expect(yield* stack.messages.messages).toEqual([]);
    expect(yield* stack.alerts.alerts).toEqual([]);
    expect(yield* stack.email.deliveries).toEqual([]);
  }).pipe(Effect.scoped)
);

it.effect(
  "deduplicates a repeated handoff email inside the 60 second window",
  () =>
    Effect.gen(function* runScenario() {
      const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);
      const now = yield* Ref.make(CHAT_SECOND);

      const stack = yield* stackOf([ownedConversation(visitorSecretHash)], [], {
        now: Ref.get(now),
      });

      const first = yield* post(
        stack.web,
        EMAIL_PATH,
        { conversationId: "c1", email: "ada@example.com" },
        AUTHORIZATION
      );

      yield* Ref.set(now, CHAT_SECOND + 59);

      const repeated = yield* post(
        stack.web,
        EMAIL_PATH,
        { conversationId: "c1", email: "ada@example.com" },
        AUTHORIZATION
      );

      yield* Ref.set(now, CHAT_SECOND + 60);

      const later = yield* post(
        stack.web,
        EMAIL_PATH,
        { conversationId: "c1", email: "grace@example.com" },
        AUTHORIZATION
      );

      expect(first.status).toBe(200);
      expect(repeated).toEqual({
        body: { error: "Please wait before trying again" },
        status: 429,
      });
      expect(later.status).toBe(200);
      expect(yield* stack.alerts.alerts).toHaveLength(2);
      expect(yield* stack.email.deliveries).toHaveLength(2);
      expect(yield* stack.messages.messages).toHaveLength(4);
    }).pipe(Effect.scoped)
);

it.effect("skips the team email on an eval conversation", () =>
  Effect.gen(function* runScenario() {
    const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

    const stack = yield* stackOf([
      ownedConversation(visitorSecretHash, { isEval: true }),
    ]);

    const answer = yield* post(
      stack.web,
      EMAIL_PATH,
      { conversationId: "c1", email: "ada@example.com" },
      AUTHORIZATION
    );

    expect(answer).toEqual({
      body: { emailed: false, status: "handoff_requested" },
      status: 200,
    });
    expect(yield* stack.email.deliveries).toEqual([]);
    expect(yield* stack.alerts.alerts).toEqual([
      {
        conversationId: "c1",
        isEval: true,
        visitorEmail: "ada@example.com",
        visitorName: "Ada",
      },
    ]);
  }).pipe(Effect.scoped)
);

it.effect(
  "answers the profile route through the rewritten path with CORS",
  () =>
    Effect.gen(function* runScenario() {
      const visitorSecretHash = yield* hashVisitorSecret(VISITOR_SECRET);

      const stack = yield* stackOf([
        conversationSeed({ id: "c1", visitorSecretHash }),
      ]);

      const response = yield* answerHelpHandoff(
        stack.web,
        new Request("https://help.hypertask.ai/ratstack/api/chat/profile", {
          body: JSON.stringify({ conversationId: "c1", name: "Ada" }),
          headers: {
            authorization: AUTHORIZATION,
            "content-type": "application/json",
            origin: "https://hypertask.ai",
          },
          method: "POST",
        }),
        PROFILE_PATH
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe(
        "https://hypertask.ai"
      );
      expect(response.headers.get("vary")).toContain("Origin");
    }).pipe(Effect.scoped)
);

import {
  AnswerModel,
  CHAT_STREAM_HEADERS,
  ChatAnswerCleanup,
  ChatArticleContext,
  ChatCitations,
  ChatConfig,
  ChatConversationStore,
  ChatMessageStore,
  ChatRateLimits,
  ChatRequestFacts,
  ChatRoom,
  ChatVisitorAuth,
  CustomerAlerts,
  EVAL_HEADER,
  FirstAnswerCache,
  answerModelFailure,
  chatAnswerFrames,
  chatMessageBodySchema,
  clientKeyOf,
  encodeChatStreamEvent,
  listChatSessions,
  memoryChatConversations,
  memoryChatMessages,
  readChatHistory,
  sendChatMessage,
} from "@rat-stack/core";
import type {
  ChatAnswerCleanupOperations,
  ChatAnswerInput,
  ChatArticleContextOperations,
  ChatCitationsOperations,
  ChatMessageAnswer,
  ChatMessageBody,
  ChatRequestFactsValue,
  ChatRoomOperations,
  ChatStreamEvent,
  ChatVisitorAuthValue,
  CustomerAlertOperations,
  FirstAnswerCacheOperations,
} from "@rat-stack/core";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

export const HELP_CHAT_MESSAGE_PATH = "/api/chat/message";

export const HELP_CHAT_SESSION_PATH = "/api/chat/session";

export const HELP_CHAT_HISTORY_PREFIX = "/api/chat/history/";

export type HelpChatServices =
  | AnswerModel
  | ChatAnswerCleanup
  | ChatArticleContext
  | ChatCitations
  | ChatConfig
  | ChatConversationStore
  | ChatMessageStore
  | ChatRateLimits
  | ChatRoom
  | CustomerAlerts
  | FirstAnswerCache
  | SecureRandom.SecureRandom;

export interface HelpChatRoutes {
  readonly answerHistory: (
    request: Request,
    conversationId: string
  ) => Effect.Effect<Response>;
  readonly answerMessage: (request: Request) => Effect.Effect<Response>;
  readonly answerSession: (request: Request) => Effect.Effect<Response>;
}

const jsonResponse = (body: string, status: number): Response =>
  new Response(body, {
    headers: { "content-type": "application/json" },
    status,
  });

const errorResponse = (error: string, status: number): Response =>
  jsonResponse(JSON.stringify({ error }), status);

const decodeMessageBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(chatMessageBodySchema)
);

const requestBodyOf = (
  request: Request
): Effect.Effect<ChatMessageBody | undefined> =>
  Effect.promise(() => request.text()).pipe(
    Effect.map((text) => Option.getOrUndefined(decodeMessageBody(text)))
  );

const visitorAuthOf = (request: Request): ChatVisitorAuthValue => ({
  authorization: request.headers.get("authorization") ?? undefined,
});

const requestFactsOf = (request: Request): ChatRequestFactsValue => ({
  clientKey: clientKeyOf({
    cfConnectingIp: request.headers.get("cf-connecting-ip") ?? undefined,
    forwardedFor: request.headers.get("x-forwarded-for") ?? undefined,
  }),
  evalToken: request.headers.get(EVAL_HEADER) ?? undefined,
});

const messageFailureStatus = (error: string): number => {
  if (error === "Message or image is required") {
    return 400;
  }

  if (error === "Conversation not found") {
    return 404;
  }

  return 429;
};

const readFailureStatus = (error: string): number =>
  error === "Unauthorized" ? 401 : 403;

const textEncoder = new TextEncoder();

const encodedFrame = (event: ChatStreamEvent): Uint8Array =>
  textEncoder.encode(encodeChatStreamEvent(event));

const streamResponse = (input: ChatAnswerInput) =>
  Effect.gen(function* buildStreamResponse() {
    const body = yield* Stream.toReadableStreamEffect(
      Stream.map(chatAnswerFrames(input), encodedFrame)
    );

    return new Response(body, {
      headers: CHAT_STREAM_HEADERS,
      status: 200,
    });
  });

const answerMessageResponse = (
  answer: ChatMessageAnswer,
  body: ChatMessageBody
) =>
  Effect.gen(function* answerMessageResult() {
    if (answer.status !== "bot") {
      return jsonResponse(JSON.stringify(answer), 200);
    }

    return yield* streamResponse({
      answerMessageId: answer.messageId,
      body,
      conversationId: answer.conversationId,
      visitorMessageId: answer.userMessageId,
      visitorSecret: answer.visitorSecret,
    });
  });

const answerMessageEffect = Effect.fn("helpChatRoutes.answerMessage")(
  function* answerMessageEffect(request: Request) {
    const body = yield* requestBodyOf(request);

    if (body === undefined) {
      return errorResponse("Invalid request body", 400);
    }

    const answered = sendChatMessage
      .handler(body)
      .pipe(
        Effect.provideService(ChatRequestFacts, requestFactsOf(request)),
        Effect.provideService(ChatVisitorAuth, visitorAuthOf(request))
      );

    return yield* answered.pipe(
      Effect.matchEffect({
        onFailure: (failure) =>
          Effect.succeed(
            errorResponse(failure.error, messageFailureStatus(failure.error))
          ),
        onSuccess: (answer) => answerMessageResponse(answer, body),
      })
    );
  }
);

const answerHistoryEffect = Effect.fn("helpChatRoutes.answerHistory")(
  function* answerHistoryEffect(request: Request, conversationId: string) {
    return yield* readChatHistory.handler({ conversationId }).pipe(
      Effect.provideService(ChatVisitorAuth, visitorAuthOf(request)),
      Effect.match({
        onFailure: (failure) =>
          errorResponse(failure.error, readFailureStatus(failure.error)),
        onSuccess: (answer) => jsonResponse(JSON.stringify(answer), 200),
      })
    );
  }
);

const visitorIdOf = (request: Request): string | undefined => {
  const query = new URL(request.url).searchParams.get("visitorId");

  if (query !== null && query !== "") {
    return query;
  }

  const header = request.headers.get("x-visitor-id");

  return header === null || header === "" ? undefined : header;
};

const answerSessionEffect = Effect.fn("helpChatRoutes.answerSession")(
  function* answerSessionEffect(request: Request) {
    const visitorId = visitorIdOf(request);

    if (visitorId === undefined) {
      return errorResponse("visitorId is required", 400);
    }

    return yield* listChatSessions.handler({ visitorId }).pipe(
      Effect.provideService(ChatVisitorAuth, visitorAuthOf(request)),
      Effect.match({
        onFailure: (failure) =>
          errorResponse(failure.error, readFailureStatus(failure.error)),
        onSuccess: (answer) => jsonResponse(JSON.stringify(answer), 200),
      })
    );
  }
);

const unavailableAnswerModel: AnswerModel["Service"] = {
  stream: () =>
    Effect.fail(
      answerModelFailure.AnswerRefused({
        detail: "Answer model is not configured",
        status: 0,
      })
    ),
};

const identityCleanup: ChatAnswerCleanupOperations = {
  clean: ({ text }) => Effect.succeed(text),
};

const emptyArticleContext: ChatArticleContextOperations = {
  forQuestion: () => Effect.succeed(""),
};

const noCitations: ChatCitationsOperations = {
  sourcesFor: () => Effect.succeed([]),
};

const openRateLimits = {
  limitChat: () => Effect.succeed({ success: true }),
  limitNewConversation: () => Effect.succeed({ success: true }),
};

const noRoom: ChatRoomOperations = {
  visitorMessage: () => Effect.void,
};

const silentAlerts: CustomerAlertOperations = {
  handoffRequested: () => Effect.succeed(false),
  newConversation: () => Effect.succeed(false),
  newMessage: () => Effect.succeed(false),
};

const noFirstAnswerCache: FirstAnswerCacheOperations = {
  lookup: () => Effect.undefined,
  save: () => Effect.void,
};

export const defaultHelpChatLayer = Layer.mergeAll(
  SecureRandom.layerWebCrypto,
  ChatConfig.configLayer({ adminPassword: "", evalIngestSecret: "" }),
  Layer.succeed(AnswerModel, unavailableAnswerModel),
  Layer.succeed(ChatAnswerCleanup, identityCleanup),
  Layer.succeed(ChatArticleContext, emptyArticleContext),
  Layer.succeed(ChatCitations, noCitations),
  Layer.succeed(ChatRateLimits, openRateLimits),
  Layer.succeed(ChatRoom, noRoom),
  Layer.succeed(CustomerAlerts, silentAlerts),
  Layer.succeed(FirstAnswerCache, noFirstAnswerCache),
  Layer.effect(
    ChatConversationStore,
    memoryChatConversations([]).pipe(Effect.map((held) => held.operations))
  ),
  Layer.effect(
    ChatMessageStore,
    memoryChatMessages().pipe(Effect.map((held) => held.operations))
  )
);

export const makeHelpChatRoutes = (
  services: Layer.Layer<HelpChatServices>
): HelpChatRoutes => ({
  answerHistory: (request, conversationId) =>
    answerHistoryEffect(request, conversationId).pipe(Effect.provide(services)),
  answerMessage: (request) =>
    answerMessageEffect(request).pipe(Effect.provide(services)),
  answerSession: (request) =>
    answerSessionEffect(request).pipe(Effect.provide(services)),
});

export const defaultHelpChatRoutes = makeHelpChatRoutes(defaultHelpChatLayer);

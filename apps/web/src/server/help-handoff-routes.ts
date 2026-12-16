import { toHttpApi } from "@rat-stack/capability/http-api";
import { implement } from "@rat-stack/capability/implement";
import {
  ChatClock,
  ChatConversationStore,
  ChatMessageStore,
  ChatVisitorAuth,
  CustomerAlerts,
  HandoffEmail,
  VISITOR_SECRET_MAX_LENGTH,
  hashVisitorSecret,
  leaveHandoffEmail,
  readBearerToken,
  requestHandoff,
  saveVisitorProfile,
} from "@rat-stack/core";
import type {
  ChatClockValue,
  ChatConversationOperations,
  ChatMessageOperations,
  ChatVisitorAuthValue,
  CustomerAlertOperations,
  HandoffEmailOperations,
} from "@rat-stack/core";
import { saveVisitorProfileContract } from "@rat-stack/core/contracts";
import { webCryptoLayer } from "@rat-stack/core/web-crypto";
import * as AlchemyHttp from "alchemy/Http";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter } from "effect/http";
import type { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { withCors } from "./embed-cors.js";

const profilePath = "/api/chat/profile";

const handoffPath = "/api/chat/handoff";

const handoffEmailPath = "/api/chat/handoff-email";

const conversationNotFound = { error: "Conversation not found" } as const;

export const isHelpHandoffRoute = (route: string): boolean =>
  route === profilePath || route === handoffPath || route === handoffEmailPath;

const visitorAuthFromRequest = {
  failure: Schema.Never,
  from: (request: HttpServerRequest.HttpServerRequest) =>
    Effect.succeed<ChatVisitorAuthValue>({
      authorization: request.headers.authorization,
    }),
  tag: ChatVisitorAuth,
};

const guardedSaveVisitorProfile = implement(
  saveVisitorProfileContract,
  (input) =>
    Effect.gen(function* saveVisitorProfileWithSecret() {
      const { conversationId } = input;

      if (conversationId === undefined || conversationId === "") {
        return yield* saveVisitorProfile.handler(input);
      }

      const auth = yield* ChatVisitorAuth;
      const token = readBearerToken(auth.authorization);

      if (token === undefined || token.length > VISITOR_SECRET_MAX_LENGTH) {
        return yield* Effect.fail(conversationNotFound);
      }

      const secretHash = yield* hashVisitorSecret(token);
      const conversations = yield* ChatConversationStore;

      const owned = yield* conversations.readAsVisitor({
        id: conversationId,
        secretHash,
      });

      if (owned === undefined) {
        return yield* Effect.fail(conversationNotFound);
      }

      return yield* saveVisitorProfile.handler(input);
    })
);

export const helpHandoffApi = toHttpApi(
  "help.hypertask.ai",
  [guardedSaveVisitorProfile, requestHandoff, leaveHandoffEmail],
  { provide: [visitorAuthFromRequest] }
);

export interface HelpHandoffDependencies {
  readonly alerts: CustomerAlertOperations;
  readonly clock: ChatClockValue;
  readonly conversations: ChatConversationOperations;
  readonly email: HandoffEmailOperations;
  readonly messages: ChatMessageOperations;
}

const serviceLayer = (dependencies: HelpHandoffDependencies) =>
  Layer.mergeAll(
    Layer.succeed(ChatConversationStore, dependencies.conversations),
    Layer.succeed(ChatMessageStore, dependencies.messages),
    Layer.succeed(CustomerAlerts, dependencies.alerts),
    Layer.succeed(HandoffEmail, dependencies.email),
    Layer.succeed(ChatClock, dependencies.clock),
    webCryptoLayer
  );

export const helpHandoffRoutesLayer = (dependencies: HelpHandoffDependencies) =>
  HttpApiBuilder.layer(helpHandoffApi.api).pipe(
    Layer.provide(helpHandoffApi.layer),
    Layer.provide(serviceLayer(dependencies)),
    Layer.provide(AlchemyHttp.Platform)
  );

export interface HelpHandoffWebHandler {
  readonly dispose: () => Promise<void>;
  readonly handle: (request: Request) => Promise<Response>;
}

export const helpHandoffWebHandler = (
  dependencies: HelpHandoffDependencies
): HelpHandoffWebHandler => {
  const { dispose, handler } = HttpRouter.toWebHandler(
    helpHandoffRoutesLayer(dependencies),
    { disableLogger: true }
  );

  return { dispose, handle: handler };
};

const forwardedHeaders = (request: Request): Headers => {
  const headers = new Headers();
  const authorization = request.headers.get("authorization");
  const contentType = request.headers.get("content-type");

  if (authorization !== null) {
    headers.set("authorization", authorization);
  }

  if (contentType !== null) {
    headers.set("content-type", contentType);
  }

  return headers;
};

export const answerHelpHandoff = (
  web: HelpHandoffWebHandler,
  request: Request,
  route: string
) =>
  Effect.gen(function* answerHelpHandoffRequest() {
    const routed = new URL(request.url);

    routed.pathname = route;

    const body =
      request.method === "POST"
        ? yield* Effect.promise(() => request.text())
        : undefined;

    const headers = forwardedHeaders(request);

    const init: RequestInit =
      body === undefined
        ? { headers, method: request.method }
        : { body, headers, method: request.method };

    const answered = yield* Effect.promise(() =>
      web.handle(new Request(routed, init))
    );

    return withCors(request, answered);
  });

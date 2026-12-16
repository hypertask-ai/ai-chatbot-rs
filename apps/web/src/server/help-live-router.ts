import { unreadOf } from "@rat-stack/core";
import type {
  AdminConversationOperations,
  AdminInboxRowValue,
} from "@rat-stack/core/admin-conversation-store";
import type { AdminClockValue } from "@rat-stack/core/admin-conversations";
import { Effect, Option, Schema } from "effect";
import type { Layer } from "effect";
import { renderDocument, renderToString } from "foldkit/experimental/server";
import type { DocumentAssets } from "foldkit/experimental/server";

import {
  AccountType,
  ConversationStatus,
  Flags,
  initialModel,
} from "../client/admin/index.js";
import type {
  AdminConversationValue,
  AdminFlags,
  ArticleReferenceValue,
  ThemeValue,
} from "../client/admin/index.js";
import { view } from "../features/admin/index.js";
import { stripBasePath } from "../site-base-path.js";
import type { AccessLoginOptions } from "./access-jwt.js";
import { withCors } from "./embed-cors.js";
import {
  createHelpAdminHandler,
  isHelpAdminApiRoute,
} from "./help-admin-routes.js";
import * as HelpChat from "./help-chat-routes.js";
import {
  answerHelpHandoff,
  helpHandoffWebHandler,
  isHelpHandoffRoute,
} from "./help-handoff-routes.js";
import type { HelpHandoffDependencies } from "./help-handoff-routes.js";

export interface HelpLiveRouterOptions {
  readonly access: AccessLoginOptions;
  readonly adminPassword: string;
  readonly articles: readonly ArticleReferenceValue[];
  readonly assets: DocumentAssets;
  readonly chatServices: Layer.Layer<HelpChat.HelpChatServices>;
  readonly clock?: AdminClockValue | undefined;
  readonly handoff: HelpHandoffDependencies;
  readonly store: AdminConversationOperations;
  readonly theme: ThemeValue;
}

export interface HelpLiveRouter {
  readonly answer: (request: Request) => Effect.Effect<Response | null>;
  readonly dispose: Effect.Effect<void>;
}

const routeOf = (pathname: string): string =>
  stripBasePath(pathname) ?? pathname;

const isAdminPageRoute = (route: string): boolean =>
  route === "/admin" || route === "/admin/";

const isOneSegment = (value: string): boolean =>
  value !== "" && !value.includes("/");

const chatHistoryIdOf = (route: string): string | null => {
  if (!route.startsWith(HelpChat.HELP_CHAT_HISTORY_PREFIX)) {
    return null;
  }

  const id = route.slice(HelpChat.HELP_CHAT_HISTORY_PREFIX.length);

  return isOneSegment(id) ? id : null;
};

const accountOf = (value: string | null): AdminConversationValue["account"] =>
  Option.getOrElse(
    Schema.decodeUnknownOption(AccountType)(value),
    (): AdminConversationValue["account"] => "unknown"
  );

const statusOf = (value: string | null): AdminConversationValue["status"] =>
  Option.getOrElse(
    Schema.decodeUnknownOption(ConversationStatus)(value),
    (): AdminConversationValue["status"] => "bot"
  );

const optionalText = (value: string | null): Option.Option<string> =>
  value === null ? Option.none() : Option.some(value);

const conversationOf = (row: AdminInboxRowValue): AdminConversationValue => ({
  account: accountOf(row.has_hypertask_account),
  archived: row.archived !== null && row.archived !== 0,
  hasNewMessage: unreadOf(row, {}),
  id: row.id,
  isEval: row.is_eval !== null && row.is_eval !== 0,
  lastMessage: row.last_message ?? "",
  messageCount: row.message_count,
  status: statusOf(row.status),
  updatedAt: row.updated_at ?? 0,
  visitorEmail: optionalText(row.visitor_email),
  visitorId: row.visitor_id,
  visitorName: optionalText(row.visitor_name),
});

export const makeHelpLiveRouter = (
  options: HelpLiveRouterOptions
): HelpLiveRouter => {
  const chatRoutes = HelpChat.makeHelpChatRoutes(options.chatServices);
  const handoff = helpHandoffWebHandler(options.handoff);

  const admin = createHelpAdminHandler({
    access: options.access,
    adminPassword: options.adminPassword,
    clock: options.clock,
    store: options.store,
  });

  const adminPageAnswer = Effect.fn("helpLiveRouter.adminPage")(
    function* answerAdminPage(request: Request) {
      const gated = yield* admin.answer(request);

      if (gated !== null) {
        return gated;
      }

      const rows = yield* options.store.listInbox({ archived: false });

      const flags: AdminFlags = {
        articles: options.articles,
        conversations: rows.map(conversationOf),
        theme: options.theme,
      };

      const application = yield* renderToString(
        { Flags, init: (value) => ({ model: initialModel(value) }), view },
        { flags, isHydratable: false }
      );

      const html = renderDocument(application, options.assets);

      return new Response(html, {
        headers: {
          "content-type": "text/html; charset=UTF-8",
          "x-robots-tag": "noindex, nofollow",
        },
        status: 200,
      });
    }
  );

  const answer = Effect.fn("helpLiveRouter.answer")(function* answerLiveRequest(
    request: Request
  ) {
    const { pathname } = new URL(request.url);
    const route = routeOf(pathname);
    const { method } = request;

    if (method === "POST" && route === HelpChat.HELP_CHAT_MESSAGE_PATH) {
      const response = yield* chatRoutes.answerMessage(request);

      return withCors(request, response);
    }

    if (method === "GET" && route === HelpChat.HELP_CHAT_SESSION_PATH) {
      const response = yield* chatRoutes.answerSession(request);

      return withCors(request, response);
    }

    const historyId = chatHistoryIdOf(route);

    if (method === "GET" && historyId !== null) {
      const response = yield* chatRoutes.answerHistory(request, historyId);

      return withCors(request, response);
    }

    if (method === "POST" && isHelpHandoffRoute(route)) {
      return yield* answerHelpHandoff(handoff, request, route);
    }

    if (isHelpAdminApiRoute(route)) {
      return yield* admin.answer(request);
    }

    if (method === "GET" && isAdminPageRoute(route)) {
      return yield* adminPageAnswer(request).pipe(
        Effect.catch(() =>
          Effect.succeed(
            new Response("The admin page could not be rendered", {
              headers: { "x-robots-tag": "noindex, nofollow" },
              status: 500,
            })
          )
        )
      );
    }

    return null;
  });

  const dispose = Effect.gen(function* disposeLiveRouter() {
    yield* admin.dispose;
    yield* Effect.promise(() => handoff.dispose());
  });

  return { answer, dispose };
};

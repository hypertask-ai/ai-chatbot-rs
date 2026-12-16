import { toHttpApi } from "@rat-stack/capability/http-api";
import {
  AdminPassword,
  adminFactsOf,
  adminIdentity,
} from "@rat-stack/core/admin-access";
import type { AdminHeaderSource } from "@rat-stack/core/admin-access";
import { AdminConversationStore } from "@rat-stack/core/admin-conversation-store";
import type { AdminConversationOperations } from "@rat-stack/core/admin-conversation-store";
import {
  AdminClock,
  adminConversationCapabilities,
} from "@rat-stack/core/admin-conversations";
import type { AdminClockValue } from "@rat-stack/core/admin-conversations";
import { webCryptoLayer } from "@rat-stack/core/web-crypto";
import * as AlchemyHttp from "alchemy/Http";
import { Clock, Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { stripBasePath } from "../site-base-path.js";
import { accessLoginLayer, accessLoginUrlOf } from "./access-jwt.js";
import type { AccessLoginOptions } from "./access-jwt.js";

export const HELP_ADMIN_API_PREFIX = "/admin/api";

const HELP_ADMIN_PATH = "/admin";

const UNAUTHORIZED_BODY = '{"error":"Unauthorized"}';

export interface HelpAdminHandlerOptions {
  readonly access: AccessLoginOptions;
  readonly adminPassword: string;
  readonly clock?: AdminClockValue | undefined;
  readonly store: AdminConversationOperations;
}

export interface HelpAdminHandler {
  readonly answer: (request: Request) => Effect.Effect<Response | null>;
  readonly dispose: Effect.Effect<void>;
}

const defaultAdminClock: AdminClockValue = {
  now: Clock.currentTimeMillis.pipe(
    Effect.map((millis) => Math.floor(millis / 1000))
  ),
};

const helpAdminApi = toHttpApi(
  "help.hypertask.ai.admin",
  adminConversationCapabilities,
  { prefix: HELP_ADMIN_API_PREFIX }
);

const routeOf = (pathname: string): string =>
  stripBasePath(pathname) ?? pathname;

const adminHeadersOf = (headers: Headers): AdminHeaderSource => ({
  authorization: headers.get("authorization") ?? undefined,
  "cf-access-jwt-assertion":
    headers.get("cf-access-jwt-assertion") ?? undefined,
});

export const isHelpAdminRoute = (route: string): boolean =>
  route === HELP_ADMIN_PATH || route.startsWith(`${HELP_ADMIN_PATH}/`);

export const isHelpAdminApiRoute = (route: string): boolean =>
  route === HELP_ADMIN_API_PREFIX ||
  route.startsWith(`${HELP_ADMIN_API_PREFIX}/`);

const jsonResponse = (status: number, body: string): Response =>
  new Response(body, {
    headers: { "content-type": "application/json" },
    status,
  });

const redirectResponse = (location: string): Response =>
  new Response(null, {
    headers: { location },
    status: 302,
  });

const requestForRoute = (
  request: Request,
  route: string
): Effect.Effect<Request> =>
  Effect.gen(function* rerouteRequest() {
    const url = new URL(request.url);

    if (url.pathname === route) {
      return request;
    }

    url.pathname = route;

    if (request.body === null) {
      return new Request(url, {
        headers: request.headers,
        method: request.method,
      });
    }

    const body = yield* Effect.promise(() => request.text());

    return new Request(url, {
      body,
      headers: request.headers,
      method: request.method,
    });
  });

export const createHelpAdminHandler = (
  options: HelpAdminHandlerOptions
): HelpAdminHandler => {
  const authLayer = Layer.mergeAll(
    Layer.succeed(AdminPassword, options.adminPassword),
    accessLoginLayer(options.access)
  );

  const siteServices = Layer.mergeAll(
    Layer.succeed(AdminClock, options.clock ?? defaultAdminClock),
    Layer.succeed(AdminConversationStore, options.store),
    webCryptoLayer
  );

  const routesLayer = HttpApiBuilder.layer(helpAdminApi.api).pipe(
    Layer.provide(helpAdminApi.layer),
    Layer.provide(siteServices),
    Layer.provide(AlchemyHttp.Platform)
  );

  const served = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });

  const answer = Effect.fn("helpAdmin.answer")(function* answerHelpAdmin(
    request: Request
  ) {
    const { pathname } = new URL(request.url);
    const route = routeOf(pathname);

    if (!isHelpAdminRoute(route)) {
      return null;
    }

    const grant = yield* adminIdentity(
      adminFactsOf(adminHeadersOf(request.headers))
    ).pipe(Effect.provide(authLayer));

    if (Option.isSome(grant)) {
      if (!isHelpAdminApiRoute(route)) {
        return null;
      }

      const routed = yield* requestForRoute(request, route);

      return yield* Effect.promise(() => served.handler(routed));
    }

    if (isHelpAdminApiRoute(route)) {
      return jsonResponse(401, UNAUTHORIZED_BODY);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse(401, UNAUTHORIZED_BODY);
    }

    const loginUrl = accessLoginUrlOf(
      request,
      route,
      options.access.teamDomain
    );

    return loginUrl === undefined
      ? jsonResponse(401, UNAUTHORIZED_BODY)
      : redirectResponse(loginUrl);
  });

  return {
    answer,
    dispose: Effect.promise(() => served.dispose()),
  };
};

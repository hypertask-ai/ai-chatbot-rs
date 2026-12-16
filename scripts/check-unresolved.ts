// @effect-diagnostics unstableApiUsage:off -- This one-shot Node CLI calls the help admin API over Effect HttpClient.
// @effect-diagnostics unstableApiUsage:off -- This Node CLI uses Effect HttpClient to check unresolved conversations.
import { Clock, Console, Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import {
  fetchUnresolvedConversations,
  formatUnresolvedConversations,
  SupportFetchError,
  SupportToolError,
} from "../packages/core/src/support-mcp.ts";
import type {
  SupportFetch,
  SupportFetchRequest,
  SupportFetchResponse,
} from "../packages/core/src/support-mcp.ts";

const envValue = (name: string): Effect.Effect<string, SupportToolError> => {
  const value = process.env[name];
  return value === undefined || value.trim() === ""
    ? Effect.fail(
        new SupportToolError({
          detail: `Missing ${name}`,
          fix: `set ${name} before running scripts/check-unresolved.ts.`,
        })
      )
    : Effect.succeed(value);
};

const executeRequest =
  (client: HttpClient.HttpClient) =>
  (
    url: string,
    request: SupportFetchRequest
  ): Effect.Effect<SupportFetchResponse, SupportFetchError> =>
    Effect.gen(function* sendSupportRequest() {
      const httpRequest =
        request.method === "POST"
          ? HttpClientRequest.post(url, {
              headers: request.headers,
            }).pipe(
              HttpClientRequest.bodyText(request.body ?? "", "application/json")
            )
          : HttpClientRequest.get(url, { headers: request.headers });
      const response = yield* client
        .execute(httpRequest)
        .pipe(
          Effect.mapError(
            (error) => new SupportFetchError({ detail: error.message, url })
          )
        );
      return {
        json: () =>
          response.json.pipe(
            Effect.mapError(
              (error) => new SupportFetchError({ detail: error.message, url })
            )
          ),
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
      };
    });

const program = Effect.gen(function* checkUnresolved() {
  const adminToken = yield* envValue("ADMIN_PASSWORD");
  const helpSiteUrl = yield* envValue("HELP_SITE_URL");
  const client = yield* HttpClient.HttpClient;
  const fetch: SupportFetch = executeRequest(client);
  const nowSeconds = Math.round((yield* Clock.currentTimeMillis) / 1000);
  const rows = yield* fetchUnresolvedConversations({
    adminToken,
    fetch,
    helpSiteUrl,
    nowSeconds,
  });
  yield* Console.log(formatUnresolvedConversations(rows, nowSeconds));
});

await Effect.runPromise(
  program.pipe(
    Effect.catchTags({
      SupportFetchError: (error) =>
        Console.error(`${error.detail} (${error.url})`).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            })
          )
        ),
      SupportToolError: (error) =>
        Console.error(`${error.detail}: ${error.fix}`).pipe(
          Effect.andThen(
            Effect.sync(() => {
              process.exitCode = 1;
            })
          )
        ),
    }),
    Effect.provide(FetchHttpClient.layer)
  )
);

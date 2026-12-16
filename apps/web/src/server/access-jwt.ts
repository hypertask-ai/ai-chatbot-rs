// @effect-diagnostics unstableApiUsage:off -- Cloudflare Access JWKS fetch uses Effect HttpClientRequest.
import { AccessLogin, sameText } from "@rat-stack/core/admin-access";
import { Clock, Effect, Layer, Option, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { HttpClientRequest } from "effect/http";
import type { HttpClient } from "effect/http";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;

const JwtHeader = Schema.Struct({
  alg: Schema.optional(Schema.String),
  kid: Schema.optional(Schema.String),
});

type JwtHeaderValue = typeof JwtHeader.Type;

const JwtAudience = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

const JwtPayload = Schema.Struct({
  aud: Schema.optional(JwtAudience),
  exp: Schema.optional(Schema.Finite),
  iss: Schema.optional(Schema.String),
  nbf: Schema.optional(Schema.Finite),
});

type JwtPayloadValue = typeof JwtPayload.Type;

const AccessJwkSchema = Schema.Struct({
  e: Schema.optional(Schema.String),
  kid: Schema.optional(Schema.String),
  kty: Schema.optional(Schema.String),
  n: Schema.optional(Schema.String),
});

export type AccessJwk = typeof AccessJwkSchema.Type;

export const AccessJwksDocumentSchema = Schema.Struct({
  keys: Schema.Array(AccessJwkSchema),
});

export type AccessJwksDocument = typeof AccessJwksDocumentSchema.Type;

export type JwksFetcher = (
  teamOrigin: string
) => Effect.Effect<AccessJwksDocument>;

export interface AccessJwtVerifier {
  readonly audience: string;
  readonly fetchJwks: JwksFetcher;
  readonly nowSeconds: number;
  readonly teamDomain: string;
}

export interface AccessLoginOptions {
  readonly audience: string;
  readonly fetchJwks: JwksFetcher;
  readonly nowSeconds?: Effect.Effect<number> | undefined;
  readonly teamDomain: string;
}

interface ParsedToken {
  readonly headerSegment: string;
  readonly payloadSegment: string;
  readonly signatureSegment: string;
}

const emptyJwks = (): AccessJwksDocument => ({ keys: [] });

const clockSeconds = Clock.currentTimeMillis.pipe(
  Effect.map((millis) => Math.floor(millis / 1000))
);

const teamOriginOf = (teamDomain: string): string | undefined => {
  const trimmed = teamDomain.trim().replace(/\/+$/u, "");

  if (trimmed === "") {
    return undefined;
  }

  const withScheme = /^https?:\/\//iu.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);

    const valid =
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.search === "" &&
      parsed.hash === "" &&
      parsed.pathname === "/";

    return valid ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
};

const decodeBase64UrlText = (segment: string): string | undefined => {
  if (!BASE64URL_PATTERN.test(segment)) {
    return undefined;
  }

  return Result.getOrUndefined(Base64Url.decodeString(segment));
};

const decodeBase64UrlBytes = (segment: string): Uint8Array | undefined => {
  if (!BASE64URL_PATTERN.test(segment)) {
    return undefined;
  }

  return Result.getOrUndefined(Base64Url.decode(segment));
};

const decodeHeader = (segment: string): Option.Option<JwtHeaderValue> => {
  const text = decodeBase64UrlText(segment);

  return text === undefined
    ? Option.none()
    : Schema.decodeUnknownOption(Schema.fromJsonString(JwtHeader))(text);
};

const decodePayload = (segment: string): Option.Option<JwtPayloadValue> => {
  const text = decodeBase64UrlText(segment);

  return text === undefined
    ? Option.none()
    : Schema.decodeUnknownOption(Schema.fromJsonString(JwtPayload))(text);
};

const splitToken = (token: string): ParsedToken | undefined => {
  const [headerSegment, payloadSegment, signatureSegment, ...rest] =
    token.split(".");

  if (
    headerSegment === undefined ||
    payloadSegment === undefined ||
    signatureSegment === undefined ||
    rest.length > 0
  ) {
    return undefined;
  }

  return { headerSegment, payloadSegment, signatureSegment };
};

const audienceMatches = (
  audience: JwtPayloadValue["aud"],
  expected: string
): boolean =>
  audience === expected ||
  (Array.isArray(audience) && audience.includes(expected));

const claimsAllow = (
  payload: JwtPayloadValue,
  origin: string,
  audience: string,
  nowSeconds: number
): boolean => {
  if (payload.iss !== origin) {
    return false;
  }

  if (payload.exp === undefined || payload.exp <= nowSeconds) {
    return false;
  }

  if (payload.nbf !== undefined && payload.nbf > nowSeconds) {
    return false;
  }

  return audienceMatches(payload.aud, audience);
};

const signedInput = (parsed: ParsedToken): string =>
  `${parsed.headerSegment}.${parsed.payloadSegment}`;

const verifyToken = (
  token: string,
  verifier: AccessJwtVerifier,
  origin: string
) =>
  Effect.gen(function* verifyAccessToken() {
    const parsed = splitToken(token);

    if (parsed === undefined) {
      return false;
    }

    const header = decodeHeader(parsed.headerSegment);

    if (Option.isNone(header)) {
      return false;
    }

    const { alg, kid } = header.value;

    if (alg !== "RS256" || kid === undefined || kid === "") {
      return false;
    }

    const payload = decodePayload(parsed.payloadSegment);

    if (Option.isNone(payload)) {
      return false;
    }

    if (
      !claimsAllow(
        payload.value,
        origin,
        verifier.audience,
        verifier.nowSeconds
      )
    ) {
      return false;
    }

    const signature = decodeBase64UrlBytes(parsed.signatureSegment);

    if (signature === undefined) {
      return false;
    }

    const document = yield* verifier.fetchJwks(origin);

    const jwk = document.keys.find(
      (candidate) => candidate.kid === kid && candidate.kty === "RSA"
    );

    if (jwk === undefined || jwk.e === undefined || jwk.n === undefined) {
      return false;
    }

    const keyData = {
      alg: "RS256",
      e: jwk.e,
      kty: "RSA",
      n: jwk.n,
    } satisfies JsonWebKey;

    const key = yield* Effect.promise(() =>
      crypto.subtle.importKey(
        "jwk",
        keyData,
        { hash: "SHA-256", name: "RSASSA-PKCS1-v1_5" },
        false,
        ["verify"]
      )
    );

    return yield* Effect.promise(() =>
      crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        new Uint8Array(signature),
        new TextEncoder().encode(signedInput(parsed))
      )
    );
  });

export const verifyAccessJwt = (
  token: string | undefined,
  verifier: AccessJwtVerifier
): Effect.Effect<boolean> => {
  if (token === undefined || token === "") {
    return Effect.succeed(false);
  }

  const origin = teamOriginOf(verifier.teamDomain);

  if (origin === undefined || verifier.audience.trim() === "") {
    return Effect.succeed(false);
  }

  return verifyToken(token, verifier, origin).pipe(
    Effect.catchCause(() => Effect.succeed(false))
  );
};

export const accessLoginUrlOf = (
  request: Request,
  route: string,
  teamDomain: string
): string | undefined => {
  const origin = teamOriginOf(teamDomain);

  if (origin === undefined) {
    return undefined;
  }

  const { hostname } = new URL(request.url);

  return `${origin}/cdn-cgi/access/login/${hostname}?redirect_url=${encodeURIComponent(route)}`;
};

export const accessLoginLayer = (options: AccessLoginOptions) =>
  Layer.succeed(AccessLogin, {
    verify: (token) =>
      (options.nowSeconds ?? clockSeconds).pipe(
        Effect.flatMap((nowSeconds) =>
          verifyAccessJwt(token, {
            audience: options.audience,
            fetchJwks: options.fetchJwks,
            nowSeconds,
            teamDomain: options.teamDomain,
          })
        )
      ),
  });

export const isAdminBearer = (
  authorization: string | undefined,
  password: string
): boolean => password !== "" && sameText(authorization, `Bearer ${password}`);

export const createHttpJwksFetcher =
  (client: HttpClient.HttpClient): JwksFetcher =>
  (teamOrigin) =>
    Effect.gen(function* fetchRemoteJwks() {
      const request = HttpClientRequest.get(
        `${teamOrigin}/cdn-cgi/access/certs`
      );

      const response = yield* client.execute(request);

      if (response.status < 200 || response.status > 299) {
        return emptyJwks();
      }

      const body = yield* response.text;

      const decoded = Schema.decodeUnknownOption(
        Schema.fromJsonString(AccessJwksDocumentSchema)
      )(body);

      return Option.getOrElse(decoded, emptyJwks);
    }).pipe(Effect.catchCause(() => Effect.succeed(emptyJwks())));

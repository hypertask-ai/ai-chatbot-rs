import * as ChatRoomCore from "@rat-stack/core";
import { Effect, Option, Predicate, Schema } from "effect";

export const ChatRoomRoleSchema = Schema.Literals(["admin", "visitor"]);

export type ChatRoomRole = typeof ChatRoomRoleSchema.Type;

export const ChatRoomBroadcastPayloadSchema = Schema.Struct({
  content: Schema.String,
  id: Schema.String,
  role: Schema.Literals(["admin", "user"]),
  timestamp: Schema.optional(Schema.Natural),
});

export type ChatRoomBroadcastPayload =
  typeof ChatRoomBroadcastPayloadSchema.Type;

export interface ChatRoomSocketEvent {
  readonly data?: string;
}

export interface ChatRoomSocket {
  readonly accept: () => void;
  readonly addEventListener: (
    type: "close" | "error" | "message",
    listener: (event: ChatRoomSocketEvent) => void
  ) => void;
  readonly close: (code: number, reason: string) => void;
  readonly send: (frame: string) => void;
}

export interface ChatRoomSocketPair {
  readonly client: ChatRoomSocket;
  readonly server: ChatRoomSocket;
}

export type ChatRoomPairFactory = () => ChatRoomSocketPair;

export type ChatRoomUpgradeResponseFactory = (
  client: ChatRoomSocket
) => Response;

export interface ChatRoomHandlerOptions {
  readonly pairFactory?: ChatRoomPairFactory;
  readonly upgradeResponseFactory?: ChatRoomUpgradeResponseFactory;
}

export interface ChatRoomHandler {
  readonly fetch: (request: Request) => Effect.Effect<Response>;
  readonly tick: Effect.Effect<void>;
}

interface CloudflareWebSocketPair {
  readonly 0: ChatRoomSocket;
  readonly 1: ChatRoomSocket;
}

type CloudflareWebSocketPairConstructor = new () => CloudflareWebSocketPair;

const WebSocketPairConstructorSchema =
  Schema.declare<CloudflareWebSocketPairConstructor>(
    (value): value is CloudflareWebSocketPairConstructor =>
      Predicate.isFunction(value)
  );

const cloudflarePairFactory: ChatRoomPairFactory = () => {
  const Pair = Schema.decodeUnknownOption(WebSocketPairConstructorSchema)(
    Object.getOwnPropertyDescriptor(globalThis, "WebSocketPair")?.value
  );

  if (Option.isNone(Pair)) {
    throw new Error("WebSocketPair is unavailable in this runtime.");
  }

  const pair = new Pair.value();
  const { 0: client, 1: server } = pair;

  return { client, server };
};

const decodeBroadcastPayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(ChatRoomBroadcastPayloadSchema)
);

const decodeRole = Schema.decodeUnknownOption(ChatRoomRoleSchema);

const runRoomEffect = <A>(effect: Effect.Effect<A>): A =>
  Effect.runSync(effect);

const jsonResponse = (body: string, status: number): Response =>
  new Response(body, {
    headers: { "content-type": "application/json" },
    status,
  });

const errorResponse = (error: string, status: number): Response =>
  jsonResponse(JSON.stringify({ error }), status);

const notFound = (): Response => new Response("404 Not Found", { status: 404 });

const methodNotAllowed = (allow: string): Response => {
  const headers = new Headers();

  headers.set("allow", allow);

  return new Response("405 Method Not Allowed", { headers, status: 405 });
};

const upgradeResponse = (client: ChatRoomSocket): Response => {
  const init: ResponseInit & { readonly webSocket: ChatRoomSocket } = {
    status: 101,
    webSocket: client,
  };

  return new Response(null, init);
};

export const createChatRoomHandler = (
  options?: ChatRoomHandlerOptions
): Effect.Effect<ChatRoomHandler> =>
  Effect.gen(function* createChatRoomHandlerRuntime() {
    const room = yield* ChatRoomCore.makeChatRoom;
    const pairFactory = options?.pairFactory ?? cloudflarePairFactory;

    const buildUpgradeResponse =
      options?.upgradeResponseFactory ?? upgradeResponse;

    let nextSession = 0;

    const handleBroadcast = (request: Request) =>
      Effect.gen(function* handleBroadcastFrame() {
        const body = yield* Effect.promise(() => request.text());
        const decoded = decodeBroadcastPayload(body);

        if (Option.isNone(decoded)) {
          return errorResponse("Invalid broadcast payload", 400);
        }

        const recipients = yield* room.broadcast(body);

        return ChatRoomCore.broadcastAnswerResponse(recipients);
      });

    const handleUpgrade = (request: Request, url: URL) =>
      Effect.gen(function* handleUpgradeSocket() {
        const requestedRole = url.searchParams.get("role");

        const role = decodeRole(
          requestedRole === null || requestedRole === ""
            ? "visitor"
            : requestedRole
        );

        if (Option.isNone(role)) {
          return errorResponse("Invalid role", 400);
        }

        const upgradeHeader = request.headers.get("upgrade") ?? "";

        if (upgradeHeader.toLowerCase() !== "websocket") {
          return errorResponse("WebSocket upgrade required", 400);
        }

        nextSession += 1;

        const sessionId = `${role.value}-${nextSession}`;
        const { client, server } = pairFactory();

        server.accept();
        server.addEventListener("message", (event) => {
          const { data } = event;

          if (data === "ping") {
            server.send("pong");
          } else if (data !== undefined) {
            runRoomEffect(room.receive(sessionId, data));
          }
        });
        server.addEventListener("close", () => {
          runRoomEffect(room.disconnect(sessionId));
        });
        server.addEventListener("error", () => {
          runRoomEffect(room.disconnect(sessionId));
        });

        yield* room.connect(sessionId, {
          close: (code, reason) => {
            server.close(code, reason);
          },
          send: (frame) => {
            server.send(frame);
          },
        });

        return buildUpgradeResponse(client);
      });

    const fetch = (request: Request) =>
      Effect.gen(function* answerChatRoomRequest() {
        const url = new URL(request.url);

        if (url.pathname === "/broadcast") {
          if (request.method !== "POST") {
            return methodNotAllowed("POST");
          }

          return yield* handleBroadcast(request);
        }

        if (url.pathname === "/ws") {
          if (request.method !== "GET") {
            return methodNotAllowed("GET");
          }

          return yield* handleUpgrade(request, url);
        }

        if (url.pathname === "/health") {
          if (request.method !== "GET") {
            return methodNotAllowed("GET");
          }

          const health = yield* room.health;

          return ChatRoomCore.healthAnswerResponse(health);
        }

        return notFound();
      });

    return {
      fetch,
      tick: room.tick,
    };
  });

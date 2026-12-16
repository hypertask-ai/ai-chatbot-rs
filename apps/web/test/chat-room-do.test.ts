import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { createChatRoomHandler } from "../src/server/chat-room-do.js";
import type {
  ChatRoomSocket,
  ChatRoomSocketEvent,
} from "../src/server/chat-room-do.js";

interface ClosedFrame {
  readonly code: number;
  readonly reason: string;
}

interface FakeSocket {
  readonly accepted: () => boolean;
  readonly closed: readonly ClosedFrame[];
  readonly emitClose: () => void;
  readonly emitMessage: (data: string) => void;
  readonly frames: readonly string[];
  readonly socket: ChatRoomSocket;
}

const fakeSocket = (): FakeSocket => {
  const listeners = new Map<
    string,
    readonly ((event: ChatRoomSocketEvent) => void)[]
  >();

  const frames: string[] = [];
  const closed: ClosedFrame[] = [];
  let accepted = false;

  const socket: ChatRoomSocket = {
    accept: () => {
      accepted = true;
    },
    addEventListener: (type, listener) => {
      const existing = listeners.get(type) ?? [];

      listeners.set(type, [...existing, listener]);
    },
    close: (code, reason) => {
      closed.push({ code, reason });
    },
    send: (frame) => {
      frames.push(frame);
    },
  };

  const emit = (type: string, event: ChatRoomSocketEvent) => {
    for (const listener of listeners.get(type) ?? []) {
      listener(event);
    }
  };

  return {
    accepted: () => accepted,
    closed,
    emitClose: () => {
      emit("close", {});
    },
    emitMessage: (data) => {
      emit("message", { data });
    },
    frames,
    socket,
  };
};

const socketAt = (
  sockets: readonly FakeSocket[],
  index: number
): FakeSocket => {
  const socket = sockets[index];

  if (socket === undefined) {
    throw new Error(`No socket at ${index}`);
  }

  return socket;
};

const harness = Effect.gen(function* createHarness() {
  const sockets: FakeSocket[] = [];

  const handler = yield* createChatRoomHandler({
    pairFactory: () => {
      const fake = fakeSocket();

      sockets.push(fake);

      return { client: fake.socket, server: fake.socket };
    },
    upgradeResponseFactory: () => {
      const response = new Response(null);

      Object.defineProperty(response, "status", { value: 101 });

      return response;
    },
  });

  const connect = (role: string) =>
    handler.fetch(
      new Request(`http://internal/ws?role=${role}`, {
        headers: { upgrade: "websocket" },
      })
    );

  return { connect, handler, sockets };
});

const broadcastRequest = (body: string): Request =>
  new Request("http://internal/broadcast", { body, method: "POST" });

const userFrame = (content: string, id: string, timestamp: number): string =>
  JSON.stringify({ content, id, role: "user", timestamp });

describe("chat room durable object handler", () => {
  it.effect(
    "delivers broadcast frames in order to every socket and drops closed sockets",
    () =>
      Effect.gen(function* deliverOrderedFrames() {
        const { connect, handler, sockets } = yield* harness;

        const firstResponse = yield* connect("visitor");

        expect(firstResponse.status).toBe(101);

        const secondResponse = yield* connect("admin");

        expect(secondResponse.status).toBe(101);

        const first = socketAt(sockets, 0);
        const second = socketAt(sockets, 1);

        expect(first.accepted()).toBe(true);
        expect(second.accepted()).toBe(true);

        const firstFrame = userFrame("first", "m-1", 1000);
        const secondFrame = userFrame("second", "m-2", 2000);

        const firstBroadcast = yield* handler.fetch(
          broadcastRequest(firstFrame)
        );

        const secondBroadcast = yield* handler.fetch(
          broadcastRequest(secondFrame)
        );

        expect(firstBroadcast.status).toBe(200);
        expect(secondBroadcast.status).toBe(200);
        expect(yield* Effect.promise(() => firstBroadcast.text())).toBe(
          '{"recipients":2,"success":true}'
        );
        expect(first.frames).toEqual([firstFrame, secondFrame]);
        expect(second.frames).toEqual([firstFrame, secondFrame]);

        first.emitClose();

        const thirdFrame = userFrame("third", "m-3", 3000);

        const thirdBroadcast = yield* handler.fetch(
          broadcastRequest(thirdFrame)
        );

        expect(yield* Effect.promise(() => thirdBroadcast.text())).toBe(
          '{"recipients":1,"success":true}'
        );
        expect(first.frames).toEqual([firstFrame, secondFrame]);
        expect(second.frames).toEqual([firstFrame, secondFrame, thirdFrame]);
      })
  );

  it.effect("rejects malformed broadcast payloads with 400", () =>
    Effect.gen(function* rejectMalformedPayloads() {
      const { connect, handler, sockets } = yield* harness;

      yield* connect("visitor");

      const socket = socketAt(sockets, 0);

      const malformed = [
        "not json",
        JSON.stringify({ content: "hi", id: "m-1" }),
        JSON.stringify({ content: "hi", id: "m-1", role: "bot" }),
        JSON.stringify({
          content: "hi",
          id: "m-1",
          role: "user",
          timestamp: -1,
        }),
      ];

      for (const body of malformed) {
        const response = yield* handler.fetch(broadcastRequest(body));

        expect(response.status, body).toBe(400);
      }

      expect(socket.frames).toEqual([]);
    })
  );

  it.effect("answers ping frames with pong and keeps a pong socket alive", () =>
    Effect.gen(function* answerPingFrames() {
      const { connect, handler, sockets } = yield* harness;

      yield* connect("visitor");
      const socket = socketAt(sockets, 0);

      socket.emitMessage("ping");

      expect(socket.frames).toEqual(["pong"]);

      yield* handler.tick;

      expect(socket.frames).toHaveLength(2);
      expect(socket.frames.at(1)?.startsWith('{"type":"ping"')).toBe(true);

      socket.emitMessage("pong");

      yield* handler.tick;

      expect(socket.closed).toEqual([]);
    })
  );

  it.effect("answers health with the live connections and queue size", () =>
    Effect.gen(function* answerHealth() {
      const { connect, handler } = yield* harness;

      yield* connect("visitor");
      yield* handler.fetch(broadcastRequest(userFrame("hi", "m-1", 1000)));

      const response = yield* handler.fetch(
        new Request("http://internal/health")
      );

      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.text())).toBe(
        '{"connections":1,"queueSize":1}'
      );
    })
  );

  it.effect("rejects unknown paths, wrong methods and invalid roles", () =>
    Effect.gen(function* rejectUnknownRoutes() {
      const { handler } = yield* harness;

      const missing = yield* handler.fetch(
        new Request("http://internal/missing")
      );

      expect(missing.status).toBe(404);

      const wrongBroadcastMethod = yield* handler.fetch(
        new Request("http://internal/broadcast")
      );

      expect(wrongBroadcastMethod.status).toBe(405);
      expect(wrongBroadcastMethod.headers.get("allow")).toBe("POST");

      const wrongSocketMethod = yield* handler.fetch(
        new Request("http://internal/ws", { method: "POST" })
      );

      expect(wrongSocketMethod.status).toBe(405);
      expect(wrongSocketMethod.headers.get("allow")).toBe("GET");

      const invalidRole = yield* handler.fetch(
        new Request("http://internal/ws?role=owner", {
          headers: { upgrade: "websocket" },
        })
      );

      expect(invalidRole.status).toBe(400);

      const missingUpgrade = yield* handler.fetch(
        new Request("http://internal/ws?role=visitor")
      );

      expect(missingUpgrade.status).toBe(400);
    })
  );
});

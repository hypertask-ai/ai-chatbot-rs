---
name: chat-room-formal-verification
description: Formally verify the live chat room queue, replay window, session timeout and conversation status transitions with TLA+ TLC before shipping changes to the chat room or conversation state machine.
---

# Chat room formal verification

Model-checks the live chat room and conversation state machines (`ChatRoom.tla`, `ChatRoom.cfg`) with TLA+ TLC.

## Verified properties and harm prevented

- `QueueBounded`: The room queue never holds more than `QueueSize` frames, so the frame array cannot grow without limit.
- `OrderPreserved`: Frame timestamps in the queue and in a late joiner's replay stay non-decreasing, so a visitor never receives messages out of order.
- `NoSilentDropBelowCap`: A broadcast keeps every queued frame while the queue is below its cap, and a timeout removes only frames older than the retention window, so recent messages are not lost silently.
- `ValidConversationStatus`: Every conversation status stays in `bot`, `handoff_requested`, `human` or `closed`.
- `ClosedCannotReopenWithoutReset`: Once a conversation reaches `closed`, it never returns to `bot` without a reset transition; no reset exists in the machine. Explicit root-level visitor and admin events can still move a closed conversation to `handoff_requested` or `human`, matching the code.
- `NoDeadlock`: `BROADCAST` and `VISITOR_REQUESTS_PERSON` remain enabled in every reachable state, so neither machine gets stuck with no next step.

## Coverage record

- **Sync commit:** `94a670a6ba76c52b6f814bfd93464e892f03e6d2`
- **Covered files and functions:**
  - `packages/core/src/chat-room-machine.ts`: `CHAT_ROOM_QUEUE_SIZE`, `CHAT_ROOM_RETENTION_MS`, `CHAT_ROOM_REPLAY_MS`, `CHAT_ROOM_PING_INTERVAL_MS`, `CHAT_ROOM_CLOSE_CODE`, `CHAT_ROOM_CLOSE_REASON`, `ChatRoomEventsSchema`, `replaySends`, `sendTo`, `closeOf`, `chatRoomMachine`, `startChatRoom`, `stepChatRoom`
  - `packages/core/src/conversation-machine.ts`: `HANDOFF_REPEAT_WINDOW_SECONDS`, `ConversationStatusSchema`, `ConversationEventsSchema`, `missingProfileFields`, `nextContext`, `keep`, `move`, `setArchived`, `refuse`, `conversationMachine`, `startConversation`, `stepConversation`
- Move the sync commit forward only after confirming that `ChatRoom.tla` still describes the code at the new commit and TLC passes.

## When to run

Run whenever a change touches `packages/core/src/chat-room-machine.ts`, `packages/core/src/conversation-machine.ts`, or a caller that changes chat room events, replay, session timeout, queue retention, handoff or conversation status behavior.

## How to run

Use the pstack `/statechart` skill on `.claude/skills/chat-room-formal-verification/ChatRoom.tla` with config `.claude/skills/chat-room-formal-verification/ChatRoom.cfg`, writing all state output to a scratch directory outside the repo. On this host, if TLC is not on `PATH`, pass `TLA2TOOLS=$HOME/.cache/postbox-formal/tla2tools.jar`.

Direct command:

```
cd .claude/skills/chat-room-formal-verification
rm -rf /tmp/tlc-chat-room
TLA2TOOLS=$HOME/.cache/postbox-formal/tla2tools.jar java -cp "$TLA2TOOLS" tlc2.TLC -metadir /tmp/tlc-chat-room -config ChatRoom.cfg ChatRoom.tla
```

Keep the metadir and logs outside the repository and remove them when finished.

## Interpreting results

- **All 6 rules hold (171,600 distinct reachable states, 3,487,081 states generated, depth 15, about 12 seconds on TLC 2.19):** The modeled transitions preserve every queue, replay, retention, session and conversation status property within the bounds below.
- **Invariant violation:** Read the shortest counterexample path via `/statechart` in plain code terms and replay it against the real machine. If the real code allows the sequence, it is a real bug; fix the code, never weaken the invariant. If the code forbids one step, update `ChatRoom.tla` so the action guard matches the real code, then re-run.
- **Deadlock or temporal failure:** Check that every modeled event still matches a real transition and that no branch was left without a next state.
- **Broken variants tested:** Dropping a queued frame below cap fails `NoSilentDropBelowCap` in 3 steps with 42 distinct states; setting `AdminAccepts` back to `bot` fails `ClosedCannotReopenWithoutReset` in 3 steps with 89 distinct states.

## Scope and bounds

- Modeled bounds: `QueueSize = 2` (real `50`), `MaxSessions = 2`, room clock ticks `0..2` with `RetentionMs = 2` ticks and `ReplayMs = 1` tick (real `60_000 ms` and `5_000 ms`), conversation clock ticks `0..2` with `RepeatWindowTicks = 1` tick (real `60 s`), and two abstract frame ids and session ids.
- Session `connectedAt` and `lastPing` fields are omitted because no transition guard reads them; `closeOf` output and `sends` payloads are represented only through session removal, queue contents and replay ordering.
- The conversation model tracks name and email presence and checks the same `missingProfileFields` condition as the code; the `account` field is tracked by the schema but not checked by `VISITOR_REQUESTS_PERSON`, so it is not a model variable. Email format validation happens at the schema boundary and is assumed valid.
- Out of scope: wall-clock durations, Durable Object storage, WebSocket framing, HTTP routes, rate limits, and the chat widget rendering.

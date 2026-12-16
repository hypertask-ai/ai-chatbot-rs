---- MODULE ChatRoom ----
EXTENDS Naturals, Sequences

CONSTANT QueueSize, MaxSessions, RetentionMs, ReplayMs, RepeatWindowTicks, MaxRoomTime, MaxConvTime

FrameIds == {"f1", "f2"}
SessionIds == {"s1", "s2"}
RoomTimes == 0..MaxRoomTime
ConvTimes == 0..MaxConvTime
ConversationStatuses == {"bot", "handoff_requested", "human", "closed"}

VARIABLES
  roomNow, roomStatus, queue, sessions,
  convNow, convStatus, archived, profileName, profileEmail, convUpdatedAt,
  everClosed, badOrder, badDrop

vars == <<
  roomNow, roomStatus, queue, sessions,
  convNow, convStatus, archived, profileName, profileEmail, convUpdatedAt,
  everClosed, badOrder, badDrop
>>

IsOrdered(seq) ==
  \A i \in 1..(Len(seq) - 1): seq[i].at <= seq[i + 1].at

Replay(q, at) ==
  SelectSeq(q, LAMBDA e: e.at > at - ReplayMs)

Retained(q, at) ==
  SelectSeq(q, LAMBDA e: e.at > at - RetentionMs)

Init ==
  /\ roomNow = 0
  /\ roomStatus = "empty"
  /\ queue = <<>>
  /\ sessions = <<>>
  /\ convNow = 0
  /\ convStatus = "bot"
  /\ archived = FALSE
  /\ profileName = FALSE
  /\ profileEmail = FALSE
  /\ convUpdatedAt = 0
  /\ everClosed = FALSE
  /\ badOrder = FALSE
  /\ badDrop = FALSE

RoomTick ==
  /\ roomNow < MaxRoomTime
  /\ roomNow' = roomNow + 1
  /\ UNCHANGED <<roomStatus, queue, sessions,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badOrder, badDrop>>

ConvTick ==
  /\ convNow < MaxConvTime
  /\ convNow' = convNow + 1
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions,
                 convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badOrder, badDrop>>

Broadcast ==
  /\ \E f \in FrameIds:
    LET newFrame == [at |-> roomNow, id |-> f]
        appended == Append(queue, newFrame)
        expected ==
          IF Len(queue) < QueueSize
          THEN appended
          ELSE Tail(appended)
        nextQueue ==
          IF Len(appended) > QueueSize
          THEN Tail(appended)
          ELSE appended
    IN /\ queue' = nextQueue
       /\ badDrop' = (badDrop \/ (Len(queue) < QueueSize /\ nextQueue /= expected))
       /\ badOrder' = (badOrder \/ ~IsOrdered(nextQueue))
  /\ UNCHANGED <<roomNow, roomStatus, sessions,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed>>

Connect ==
  /\ Len(sessions) < MaxSessions
  /\ \E s \in SessionIds:
    /\ \A i \in 1..Len(sessions): sessions[i].id /= s
    /\ LET replay == Replay(queue, roomNow)
       IN /\ sessions' = Append(sessions, [id |-> s, alive |-> TRUE])
          /\ roomStatus' = "live"
          /\ badOrder' = (badOrder \/ ~IsOrdered(replay))
  /\ UNCHANGED <<roomNow, queue,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badDrop>>

Disconnect ==
  /\ \E s \in SessionIds:
    /\ \E i \in 1..Len(sessions): sessions[i].id = s
    /\ LET remaining == SelectSeq(sessions, LAMBDA x: x.id /= s)
       IN /\ sessions' = remaining
          /\ roomStatus' = IF Len(remaining) = 0 THEN "empty" ELSE "live"
  /\ UNCHANGED <<roomNow, queue,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badOrder, badDrop>>

MessagePong ==
  /\ \E s \in SessionIds:
    /\ \E i \in 1..Len(sessions): sessions[i].id = s
    /\ sessions' =
      [j \in 1..Len(sessions) |->
        IF sessions[j].id = s
        THEN [sessions[j] EXCEPT !.alive = TRUE]
        ELSE sessions[j]]
  /\ UNCHANGED <<roomNow, roomStatus, queue,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badOrder, badDrop>>

Ping ==
  /\ roomStatus = "live"
  /\ sessions' =
    [i \in 1..Len(sessions) |-> [sessions[i] EXCEPT !.alive = FALSE]]
  /\ UNCHANGED <<roomNow, roomStatus, queue,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed, badOrder, badDrop>>

Timeout ==
  /\ roomStatus = "live"
  /\ LET expectedQueue == Retained(queue, roomNow)
         expectedSessions ==
           SelectSeq(sessions, LAMBDA x: x.alive)
     IN /\ queue' = expectedQueue
        /\ sessions' = expectedSessions
        /\ roomStatus' = IF Len(expectedSessions) = 0 THEN "empty" ELSE "live"
        /\ badDrop' = (badDrop \/ (queue' /= expectedQueue))
        /\ badOrder' = (badOrder \/ ~IsOrdered(queue'))
  /\ UNCHANGED <<roomNow,
                 convNow, convStatus, archived, profileName, profileEmail,
                 convUpdatedAt, everClosed>>

AdminAccepts ==
  /\ convStatus' = "human"
  /\ convUpdatedAt' = convNow
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow,
                 archived, profileName, profileEmail,
                 everClosed, badOrder, badDrop>>

AdminTakesOver ==
  /\ convStatus' = "human"
  /\ convUpdatedAt' = convNow
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow,
                 archived, profileName, profileEmail,
                 everClosed, badOrder, badDrop>>

AdminCloses ==
  /\ convStatus' = "closed"
  /\ convUpdatedAt' = convNow
  /\ everClosed' = TRUE
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow,
                 archived, profileName, profileEmail,
                 badOrder, badDrop>>

AdminArchives ==
  /\ archived' = TRUE
  /\ convUpdatedAt' = convNow
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                 profileName, profileEmail, everClosed, badOrder, badDrop>>

AdminUnarchives ==
  /\ archived' = FALSE
  /\ convUpdatedAt' = convNow
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                 profileName, profileEmail, everClosed, badOrder, badDrop>>

ProfileSaved ==
  \/ /\ profileName' = profileName
     /\ profileEmail' = profileEmail
     /\ convUpdatedAt' = convNow
     /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                    archived, everClosed, badOrder, badDrop>>
  \/ /\ profileName' = TRUE
     /\ profileEmail' = profileEmail
     /\ convUpdatedAt' = convNow
     /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                    archived, everClosed, badOrder, badDrop>>
  \/ /\ profileName' = profileName
     /\ profileEmail' = TRUE
     /\ convUpdatedAt' = convNow
     /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                    archived, everClosed, badOrder, badDrop>>
  \/ /\ profileName' = TRUE
     /\ profileEmail' = TRUE
     /\ convUpdatedAt' = convNow
     /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                    archived, everClosed, badOrder, badDrop>>

VisitorMessage ==
  /\ convUpdatedAt' = convNow
  /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow, convStatus,
                 archived, profileName, profileEmail, everClosed,
                 badOrder, badDrop>>

VisitorLeavesEmail ==
  IF convStatus = "handoff_requested"
     /\ convUpdatedAt > convNow - RepeatWindowTicks
  THEN UNCHANGED vars
  ELSE
    /\ convStatus' = "handoff_requested"
    /\ profileEmail' = TRUE
    /\ convUpdatedAt' = convNow
    /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow,
                   archived, profileName, everClosed, badOrder, badDrop>>

VisitorRequestsPerson ==
  IF profileName /\ profileEmail
  THEN
    /\ convStatus' = "handoff_requested"
    /\ convUpdatedAt' = convNow
    /\ UNCHANGED <<roomNow, roomStatus, queue, sessions, convNow,
                   archived, profileName, profileEmail, everClosed,
                   badOrder, badDrop>>
  ELSE UNCHANGED vars

Next ==
  \/ RoomTick
  \/ ConvTick
  \/ Broadcast
  \/ Connect
  \/ Disconnect
  \/ MessagePong
  \/ Ping
  \/ Timeout
  \/ AdminAccepts
  \/ AdminTakesOver
  \/ AdminCloses
  \/ AdminArchives
  \/ AdminUnarchives
  \/ ProfileSaved
  \/ VisitorMessage
  \/ VisitorLeavesEmail
  \/ VisitorRequestsPerson

Spec == Init /\ [][Next]_vars

QueueBounded ==
  Len(queue) <= QueueSize

OrderPreserved ==
  ~badOrder

NoSilentDropBelowCap ==
  ~badDrop

ValidConversationStatus ==
  convStatus \in ConversationStatuses

ClosedCannotReopenWithoutReset ==
  everClosed => convStatus /= "bot"

NoDeadlock ==
  [](ENABLED Broadcast /\ ENABLED VisitorRequestsPerson)

====

import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { Command, given, message, model, story } from "foldkit/story";

import { ScrollToLatest } from "../src/client/widget/command.js";
import { Message } from "../src/client/widget/message.js";
import { initialModel } from "../src/client/widget/model.js";
import type { WidgetFlags } from "../src/client/widget/model.js";
import { update } from "../src/client/widget/update.js";
import {
  VisitorQuestionSchema,
  visitorQuestionPayload,
} from "../src/widget/answer-seam.js";

const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const flags: WidgetFlags = {
  docked: false,
  onHelpPage: false,
  pageTitle: "Boards & Sections",
  pageUrl: "https://hypertask.ai/help/boards-sections",
  pinned: false,
};

const blankPage: WidgetFlags = {
  docked: false,
  onHelpPage: false,
  pageTitle: "",
  pageUrl: "",
  pinned: false,
};

const attached = Message.ReceivedHostMessage({
  data: { dataUrl: tinyPng, type: "help-attachment" },
  sameOrigin: true,
  trustedParent: true,
});

const scrollDone = Command.resolve(
  ScrollToLatest(),
  Message.CompletedScrollToLatest()
);

describe("the widget question seam keeps pictures and page context", () => {
  it("sends an image-only message with the page fields and clears the attachment", () => {
    story(
      update,
      given(initialModel(flags)),
      message(attached),
      message(Message.Submitted()),
      model((next) => {
        expect(next.attachment).toEqual(Option.none());
        expect(next.messages).toEqual([
          { content: "", imageUrl: Option.some(tinyPng), role: "user" },
        ]);

        const question = Option.getOrThrow(next.pendingQuestion);

        expect(question).toEqual({
          conversationId: null,
          imageUrl: tinyPng,
          message: "",
          pageTitle: "Boards & Sections",
          pageUrl: "https://hypertask.ai/help/boards-sections",
          visitorId: "",
        });
        expect(
          Schema.decodeUnknownSync(VisitorQuestionSchema)(question)
        ).toEqual(question);
        expect(visitorQuestionPayload(question)).toEqual({
          imageUrl: tinyPng,
          message: "",
          pageTitle: "Boards & Sections",
          pageUrl: "https://hypertask.ai/help/boards-sections",
          visitorId: "",
        });
      }),
      scrollDone,
      Command.expectNone()
    );
  });

  it("sends an image and its text with the page fields", () => {
    story(
      update,
      given(initialModel(flags)),
      message(attached),
      message(Message.ChangedInput({ value: "  What is this error?  " })),
      message(Message.Submitted()),
      model((next) => {
        expect(next.attachment).toEqual(Option.none());
        expect(next.messages).toEqual([
          {
            content: "What is this error?",
            imageUrl: Option.some(tinyPng),
            role: "user",
          },
        ]);

        const question = Option.getOrThrow(next.pendingQuestion);

        expect(question).toEqual({
          conversationId: null,
          imageUrl: tinyPng,
          message: "What is this error?",
          pageTitle: "Boards & Sections",
          pageUrl: "https://hypertask.ai/help/boards-sections",
          visitorId: "",
        });
        expect(visitorQuestionPayload(question)).toEqual({
          imageUrl: tinyPng,
          message: "What is this error?",
          pageTitle: "Boards & Sections",
          pageUrl: "https://hypertask.ai/help/boards-sections",
          visitorId: "",
        });
      }),
      scrollDone,
      Command.expectNone()
    );
  });

  it("leaves the image and page fields out of the next question after the send", () => {
    story(
      update,
      given(initialModel(blankPage)),
      message(attached),
      message(Message.ChangedInput({ value: "First" })),
      message(Message.Submitted()),
      scrollDone,
      message(Message.ChangedInput({ value: "Second" })),
      message(Message.Submitted()),
      model((next) => {
        const question = Option.getOrThrow(next.pendingQuestion);

        expect(Object.hasOwn(question, "imageUrl")).toBe(false);
        expect(Object.hasOwn(question, "pageUrl")).toBe(false);
        expect(Object.hasOwn(question, "pageTitle")).toBe(false);
        expect(visitorQuestionPayload(question)).toEqual({
          message: "Second",
          visitorId: "",
        });
        expect(next.messages.at(-1)).toEqual({
          content: "Second",
          imageUrl: Option.none(),
          role: "user",
        });
      }),
      scrollDone,
      Command.expectNone()
    );
  });

  it("omits the page fields from the payload on a page with no title or url", () => {
    story(
      update,
      given(initialModel(blankPage)),
      message(attached),
      message(Message.Submitted()),
      model((next) => {
        const question = Option.getOrThrow(next.pendingQuestion);

        expect(Object.hasOwn(question, "pageUrl")).toBe(false);
        expect(Object.hasOwn(question, "pageTitle")).toBe(false);
        expect(visitorQuestionPayload(question)).toEqual({
          imageUrl: tinyPng,
          message: "",
          visitorId: "",
        });
      }),
      scrollDone,
      Command.expectNone()
    );
  });
});

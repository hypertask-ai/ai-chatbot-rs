import { Schema } from "effect";

export const VisitorQuestionSchema = Schema.Struct({
  conversationId: Schema.NullOr(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  message: Schema.String,
  pageTitle: Schema.optionalKey(Schema.String),
  pageUrl: Schema.optionalKey(Schema.String),
  visitorId: Schema.String,
});

export type VisitorQuestion = typeof VisitorQuestionSchema.Type;

export interface VisitorQuestionPayload {
  readonly conversationId?: string;
  readonly imageUrl?: string;
  readonly message: string;
  readonly pageTitle?: string;
  readonly pageUrl?: string;
  readonly visitorId: string;
}

export const visitorQuestionPayload = (
  question: VisitorQuestion
): VisitorQuestionPayload => {
  const base: VisitorQuestionPayload = {
    message: question.message,
    visitorId: question.visitorId,
  };

  const addressed =
    question.conversationId === null || question.conversationId === ""
      ? base
      : { ...base, conversationId: question.conversationId };

  const paged =
    question.pageUrl === undefined || question.pageUrl === ""
      ? addressed
      : {
          ...addressed,
          pageTitle: question.pageTitle ?? "",
          pageUrl: question.pageUrl,
        };

  return question.imageUrl === undefined || question.imageUrl === ""
    ? paged
    : { ...paged, imageUrl: question.imageUrl };
};

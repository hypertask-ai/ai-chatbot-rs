import { Schema } from "effect";

export class SupportFetchError extends Schema.TaggedError<
  SupportFetchError,
  { readonly brand: unique symbol }
>()("SupportFetchError", {
  detail: Schema.String,
  url: Schema.String,
}) {
  override get message(): string {
    return `Request to ${this.url} failed: ${this.detail}. Fix: check the URL and credentials.`;
  }
}

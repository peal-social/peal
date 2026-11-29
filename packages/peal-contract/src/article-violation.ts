import { Schema } from "effect";

const termField = Schema.Literals(["categories", "tags"]).annotateKey({
  description: "The field at fault: `categories` or `tags`.",
});

export const ArticleViolationSchema = Schema.Union([
  Schema.TaggedStruct("titleMissing", {}),
  Schema.TaggedStruct("titleTooLong", {
    maximum: Schema.Int.annotateKey({
      description: "The longest title the site takes, in characters.",
    }),
  }),
  Schema.TaggedStruct("bodyMissing", {}),
  Schema.TaggedStruct("bodyInvalid", {}),
  Schema.TaggedStruct("excerptTooLong", {
    maximum: Schema.Int.annotateKey({
      description: "The longest excerpt Peal takes, in characters.",
    }),
  }),
  Schema.TaggedStruct("tooManyTerms", {
    field: termField,
    maximum: Schema.Int.annotateKey({
      description: "The most names the site takes in that field.",
    }),
  }),
  Schema.TaggedStruct("termInvalid", { field: termField }),
  Schema.TaggedStruct("siteTimeInPast", {}),
  // The site cannot publish it at a time itself (Hashnode): send it at
  // the time instead, with siteStatus publish.
  Schema.TaggedStruct("siteStatusNotTaken", {
    status: Schema.Literals(["publish", "draft", "future"]).annotateKey({
      description: "The `siteStatus` the site does not take.",
    }),
  }),
  Schema.TaggedStruct("timeInPast", {}),
  Schema.TaggedStruct("coverNotImage", {}),
  // The workspace's posts wait for an approval, and articles have none
  // yet: someone whose posts go out without one sends it.
  Schema.TaggedStruct("approvalRequired", {}),
]).annotate({
  description:
    "One thing that keeps an article from going out; a refusal lists them all at once. `titleMissing`: the title is blank. `titleTooLong`: longer than the site takes (`maximum`). `bodyMissing`: the body holds no text and no image. `bodyInvalid`: the body holds something the editor's document does not. `excerptTooLong`: longer than `maximum`. `tooManyTerms`: more tags or categories than the site takes (`field`, `maximum`). `termInvalid`: a tag or category name is blank, too long, or one the site does not take. `siteTimeInPast`: with `siteStatus` `future`, the time must be ahead. `siteStatusNotTaken`: the site does not take that `siteStatus` (send it at the time with `publish` instead). `timeInPast`: the time asked for has passed. `coverNotImage`: the cover is not an image. `approvalRequired`: the workspace's posts need an approval, which articles cannot have yet.",
  identifier: "ArticleViolation",
});

export type ArticleViolation = typeof ArticleViolationSchema.Type;

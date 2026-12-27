import { describe, expect, it } from "@effect/vitest";
import {
  maxAltTextLength,
  maxMediaPerPost,
  maxPostParts,
  maxPostTargets,
  maxPostTextLength,
} from "@peal/shared/PostText";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  maxAdChangeTextLength,
  ProposeAdChange,
  RejectAdChange,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import {
  CompleteMediaUploadPayload,
  CreateProfilePayload,
  FinalizeConnectSessionPayload,
  maxProfileMetadataKeyLength,
  maxProfileMetadataKeys,
  maxProfileMetadataValueLength,
  ResignMediaPartsPayload,
  UpsertProfileBody,
  ValidatePostPayload,
} from "../src/PublicRest.api.ts";
import { PostState } from "../src/publishing/Post.aggregate.ts";
import {
  CreatePost,
  maxReviewCommentLength,
  maxReviewerNameLength,
  PostCreated,
  PostReviewed,
  PostUpdated,
  ReviewPost,
  UpdatePost,
} from "../src/publishing/Post.command.ts";
import {
  maxWebhookUrlLength,
  RegisterWebhookEndpoint,
  WebhookEndpointRegistered,
} from "../src/publishing/QueueAndWebhooks.aggregate.ts";
import { RecordReviewDecision } from "../src/reviews/ReviewBatch.aggregate.ts";

const accepts = <S extends Schema.Codec<unknown, unknown>>(
  schema: S,
  input: Schema.Json,
): boolean => Exit.isSuccess(Schema.decodeExit(schema)(input));

const acceptsTagged = <S extends Schema.Codec<unknown, unknown>>(
  schema: S & { readonly name: string },
  input: Readonly<Record<string, Schema.Json>>,
): boolean => accepts(schema, { ...input, _tag: schema.name });

const times = <A>(count: number, make: (index: number) => A): readonly A[] =>
  Array.from({ length: count }, (_, index) => make(index));

const part = (fields: Readonly<Record<string, Schema.Json>> = {}) => ({
  mediaIds: [],
  text: "Synthetic post",
  ...fields,
});

const target = (index: number, fields: Readonly<Record<string, Schema.Json>> = {}) => ({
  platform: "x",
  socialAccountId: `soc_${String(index)}`,
  targetId: `tgt_${String(index)}`,
  ...fields,
});

const post = (fields: Readonly<Record<string, Schema.Json>> = {}) => ({
  idempotencyKey: "idem_limits",
  parts: [part()],
  postId: "post_limits",
  targets: [target(0)],
  workspaceId: "ws_limits",
  ...fields,
});

const longText = "a".repeat(maxPostTextLength + 1);

const oversizedPosts = [
  ["parts", post({ parts: times(maxPostParts + 1, () => part()) })],
  ["accounts", post({ targets: times(maxPostTargets + 1, (index) => target(index)) })],
  ["text", post({ parts: [part({ text: longText })] })],
  [
    "media",
    post({
      parts: [part({ mediaIds: times(maxMediaPerPost + 1, (index) => `med_${String(index)}`) })],
    }),
  ],
  [
    "alt text",
    post({ parts: [part({ altTextByMediaId: { med_0: "a".repeat(maxAltTextLength + 1) } })] }),
  ],
  [
    "alt text entries",
    post({
      parts: [
        part({
          altTextByMediaId: Object.fromEntries(
            times(maxMediaPerPost + 1, (index) => [`med_${String(index)}`, "alt"]),
          ),
        }),
      ],
    }),
  ],
  ["first comment", post({ targets: [target(0, { firstComment: longText })] })],
  [
    "parts written for one account",
    post({ targets: [target(0, { overrideParts: times(maxPostParts + 1, () => part()) })] }),
  ],
  [
    "text written for one account",
    post({ targets: [target(0, { overrideParts: [part({ text: longText })] })] }),
  ],
] as const;

describe("post size limits", () => {
  it("accepts a post at every limit", () => {
    const largest = post({
      parts: times(maxPostParts, (index) =>
        part(
          index === 0
            ? {
                mediaIds: times(maxMediaPerPost, (media) => `med_${String(media)}`),
                text: "a".repeat(maxPostTextLength),
              }
            : {},
        ),
      ),
      targets: times(maxPostTargets, (index) => target(index)),
    });

    expect(acceptsTagged(CreatePost, largest)).toBe(true);
    expect(acceptsTagged(UpdatePost, largest)).toBe(true);
  });

  it.each(oversizedPosts)("refuses too many or too long %s in new writes", (_name, input) => {
    expect(acceptsTagged(CreatePost, input)).toBe(false);
    expect(acceptsTagged(UpdatePost, input)).toBe(false);
  });

  it.each(oversizedPosts)("still loads a post stored with more %s", (_name, input) => {
    expect(acceptsTagged(PostCreated, input)).toBe(true);
    expect(acceptsTagged(PostUpdated, input)).toBe(true);
    expect(
      accepts(PostState, {
        ...input,
        _tag: "Existing",
        approvedByHuman: false,
        round: 0,
        scheduledAt: null,
        status: "draft",
        targets: Object.fromEntries(
          input.targets.map((spec) => [
            spec.targetId,
            {
              failureReason: null,
              liveVerification: "pending",
              permalink: null,
              platformPostId: null,
              spec,
              status: "pending",
            },
          ]),
        ),
        timeZone: null,
      }),
    ).toBe(true);
  });
});

describe("request size limits", () => {
  const validation = (fields: Readonly<Record<string, Schema.Json>>) => ({
    parts: [{ text: "Synthetic post" }],
    targets: [{ platform: "x", targetId: "t" }],
    ...fields,
  });
  const media = { byteSize: 1, contentType: "image/png" };

  it.each([
    ["parts", validation({ parts: times(maxPostParts + 1, () => ({ text: "" })) })],
    [
      "targets",
      validation({ targets: times(maxPostTargets + 1, () => ({ platform: "x", targetId: "t" })) }),
    ],
    ["text", validation({ parts: [{ text: longText }] })],
    [
      "media",
      validation({ parts: [{ media: times(maxMediaPerPost + 1, () => media), text: "" }] }),
    ],
    [
      "alt text",
      validation({
        parts: [{ media: [{ ...media, altText: "a".repeat(maxAltTextLength + 1) }], text: "" }],
      }),
    ],
  ])("refuses to validate a post with too much %s", (_name, input) => {
    expect(accepts(ValidatePostPayload, validation({}))).toBe(true);
    expect(accepts(ValidatePostPayload, input)).toBe(false);
  });

  it("bounds the lists of upload parts and chosen accounts", () => {
    const partNumbers = times(1001, (index) => index + 1);

    expect(accepts(ResignMediaPartsPayload, { partNumbers: partNumbers.slice(1) })).toBe(true);
    expect(accepts(ResignMediaPartsPayload, { partNumbers })).toBe(false);
    expect(
      accepts(CompleteMediaUploadPayload, {
        parts: partNumbers.map((partNumber) => ({ etag: "synthetic", partNumber })),
      }),
    ).toBe(false);
    expect(
      accepts(FinalizeConnectSessionPayload, {
        selectedAccountIds: times(501, (index) => `soc_${String(index)}`),
      }),
    ).toBe(false);
  });

  it("bounds new webhook URLs and still loads longer ones", () => {
    const decodes = <S extends Schema.Codec<unknown, unknown>>(
      schema: S & { readonly name: string },
      url: string,
    ): boolean =>
      Exit.isSuccess(
        Schema.decodeExit(schema)({
          _tag: schema.name,
          endpointId: "whe_limits",
          events: ["post.published"],
          secret: Redacted.make("whsec_synthetic_limits"),
          url,
          workspaceId: "ws_limits",
        }),
      );
    const longUrl = `https://hooks.example.com/${"a".repeat(maxWebhookUrlLength)}`;

    expect(decodes(RegisterWebhookEndpoint, "https://hooks.example.com/a")).toBe(true);
    expect(decodes(RegisterWebhookEndpoint, longUrl)).toBe(false);
    expect(decodes(WebhookEndpointRegistered, longUrl)).toBe(true);
  });
});

describe("review decision limits", () => {
  const decision = {
    comment: "a".repeat(maxReviewCommentLength),
    decision: "approved",
    postId: "post_limits",
    reviewerName: "a".repeat(maxReviewerNameLength),
    revision: 0,
  };
  const inApp = { ...decision, workspaceId: "ws_limits" };
  const byLink = { ...decision, reviewBatchId: "rvb_limits", tokenDigest: null };
  const tooLong = [
    { comment: `${decision.comment}a` },
    { reviewerName: `${decision.reviewerName}a` },
  ];

  it("refuses a name or a comment that is too long, in the app and through a link", () => {
    expect(acceptsTagged(ReviewPost, inApp)).toBe(true);
    expect(acceptsTagged(RecordReviewDecision, byLink)).toBe(true);
    for (const field of tooLong) {
      expect(acceptsTagged(ReviewPost, { ...inApp, ...field })).toBe(false);
      expect(acceptsTagged(RecordReviewDecision, { ...byLink, ...field })).toBe(false);
    }
  });

  it("still reads longer ones that were stored before", () => {
    for (const field of tooLong) {
      expect(acceptsTagged(PostReviewed, { ...inApp, ...field })).toBe(true);
    }
  });
});

describe("profile metadata limits", () => {
  const entries = (count: number, key: string, value: string) =>
    Object.fromEntries(times(count, (index) => [`${String(index).padStart(3, "0")}${key}`, value]));
  const withMetadata = (metadata: Readonly<Record<string, string>>) => [
    accepts(CreateProfilePayload, { displayName: "Client", externalId: "client_1", metadata }),
    accepts(UpsertProfileBody, { displayName: "Client", metadata }),
  ];

  it("accepts metadata at every limit", () => {
    const largest = entries(
      maxProfileMetadataKeys,
      "k".repeat(maxProfileMetadataKeyLength - 3),
      "v".repeat(maxProfileMetadataValueLength),
    );

    expect(withMetadata(largest)).toEqual([true, true]);
  });

  it.each([
    ["too many keys", entries(maxProfileMetadataKeys + 1, "", "v")],
    ["a key that is too long", entries(1, "k".repeat(maxProfileMetadataKeyLength), "v")],
    ["a value that is too long", entries(1, "", "v".repeat(maxProfileMetadataValueLength + 1))],
  ])("refuses %s", (_name, metadata) => {
    expect(withMetadata(metadata)).toEqual([false, false]);
  });
});

describe("limits on what a workspace lists of its ads", () => {
  const proposal = (fields: Readonly<Record<string, Schema.Json>> = {}) => ({
    adAccountId: "ad_limits",
    campaignId: null,
    currentValue: "10",
    estimatedDailySpendDeltaCents: 0,
    field: "daily_budget",
    kind: "updateBudget",
    linkedPostId: null,
    network: "meta",
    proposalId: "prop_limits",
    proposedDailyBudgetCents: 1000,
    proposedValue: "20",
    rationale: "Synthetic reason",
    targetRef: "campaign_1",
    workspaceId: "ws_limits",
    ...fields,
  });
  const text = "a".repeat(maxAdChangeTextLength);

  it("accepts a proposal at the limit and refuses one above it", () => {
    for (const field of ["currentValue", "field", "proposedValue", "rationale", "targetRef"]) {
      expect(acceptsTagged(ProposeAdChange, proposal({ [field]: text }))).toBe(true);
      expect(acceptsTagged(ProposeAdChange, proposal({ [field]: `${text}a` }))).toBe(false);
    }
    const rejection = { proposalId: "prop_limits", workspaceId: "ws_limits" };
    expect(acceptsTagged(RejectAdChange, { ...rejection, reason: text })).toBe(true);
    expect(acceptsTagged(RejectAdChange, { ...rejection, reason: `${text}a` })).toBe(false);
  });
});

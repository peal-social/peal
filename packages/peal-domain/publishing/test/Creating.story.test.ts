import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import { PostCreated, CreatePost } from "../src/Post/CreatePost.command.ts";
import { Details } from "../src/Post/Details.view.ts";
import { EditPost, PostEdited } from "../src/Post/EditPost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import { Abilities } from "../src/Rules/Abilities.query.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import { told } from "./fixtures.ts";

const linkedin = SocialAccountId.make("social-account-linkedin");
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintDropped } from "../src/Duplicates/DropFingerprint.command.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import type { Content } from "../src/Post/Content.ts";
import { NoSocialAccounts, PostScheduled, SchedulePost } from "../src/Post/SchedulePost.command.ts";
import { SendPost } from "../src/Post/SendPost.command.ts";
import { PostUnscheduled, UnschedulePost } from "../src/Post/UnschedulePost.command.ts";
import { Name, NameTaken } from "../src/Saved/Name.aggregate.ts";
import { nameKeyOf } from "../src/Saved/Name.id.ts";
import { DefaultSignatureChosen, Saved } from "../src/Saved/Saved.aggregate.ts";
import type { When } from "../src/Schedule/Schedule.ts";
import { Month } from "../src/Schedule/Schedule.ts";
import { ChangeSignature, SignatureChanged } from "../src/Signature/ChangeSignature.command.ts";
import { SignatureCreated } from "../src/Signature/CreateSignature.command.ts";
import { Signature } from "../src/Signature/Signature.aggregate.ts";
import { SignatureId } from "../src/Signature/Signature.id.ts";
import { signedText, withDefaultSignatures } from "../src/Signature/Signing.ts";
import {
  as,
  at,
  author,
  bluesky,
  granted,
  hello,
  known,
  mastodon,
  paris,
  post,
  postId,
  scheduleAt,
  scheduler,
  story,
  t1,
  text,
  twoTargets,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const saved = Saved.ref(ws);
const instant = (iso: string): When => ({ _tag: "Instant", at: at(iso), timeZone: paris });
const chosen = (scope: string, signatureId: string, body: string) =>
  DefaultSignatureChosen.make({ scope, signatureId, text: body });
const create = (
  over: Partial<{ content: Content; targets: typeof twoTargets; defaultSignatures: boolean }> = {},
) =>
  CreatePost.make({
    postId,
    workspaceId: ws,
    content: over.content ?? hello,
    targets: over.targets ?? twoTargets,
    ...(over.defaultSignatures === undefined ? {} : { defaultSignatures: over.defaultSignatures }),
  });
const viaKey = { _tag: "ApiKey", keyId: "key-synthetic-1" } as const;

describe("a draft with no social account yet", () => {
  it.effect("is written, and refused a time until it names one", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler),
      known(),
      Story.when(create({ targets: [] })),
      Story.then(
        post,
        PostCreated.make({ workspaceId: ws, authorId: author, content: hello, targets: [] }),
      ),
      Story.replied({ status: "Draft" as const, revision: 0, signed: false }),
      granted(),
      Story.when(
        SchedulePost.make({
          postId,
          workspaceId: ws,
          when: instant("2026-11-30T10:00:00Z"),
          queueId: null,
        }),
      ),
      Story.rejected(NoSocialAccounts.make()),
    ),
  );
});

describe("the default signatures, asked for when a post is written", () => {
  it.effect(
    "the post's text takes the workspace's; an account whose platform has its own takes that one instead",
    () =>
      story(
        Story.given(
          saved,
          chosen("workspace", "sig-ws", "The synthetic team"),
          chosen("platform:bluesky", "sig-bs", "On Bluesky"),
        ),
        as(scheduler),
        known(),
        Story.when(create({ defaultSignatures: true })),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: {
              parts: [
                {
                  text: "Hello from a synthetic workspace\n\nThe synthetic team",
                  media: [],
                  delaySeconds: 0,
                  overrides: [
                    {
                      socialAccountId: bluesky,
                      text: "Hello from a synthetic workspace\n\nOn Bluesky",
                    },
                  ],
                },
              ],
            },
            targets: twoTargets,
            signed: true,
          }),
        ),
        Story.replied({ status: "Draft" as const, revision: 0, signed: true }),
      ),
  );

  it.effect(
    "an account's own default wins over its platform's, and signs the text it has of its own",
    () =>
      story(
        Story.given(
          saved,
          chosen("platform:mastodon", "sig-md", "Platform sign-off"),
          chosen(`social-account:${mastodon}`, "sig-own", "Account sign-off"),
        ),
        as(scheduler),
        known(),
        Story.when(
          create({
            content: {
              parts: [
                {
                  text: "Common",
                  media: [],
                  delaySeconds: 0,
                  overrides: [{ socialAccountId: mastodon, text: "Own" }],
                },
              ],
            },
            defaultSignatures: true,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: {
              parts: [
                {
                  text: "Common",
                  media: [],
                  delaySeconds: 0,
                  overrides: [{ socialAccountId: mastodon, text: "Own\n\nAccount sign-off" }],
                },
              ],
            },
            targets: twoTargets,
            signed: true,
          }),
        ),
        Story.replied({ status: "Draft" as const, revision: 0, signed: true }),
      ),
  );

  it.effect(
    "a text that ends with its signature already is left: nothing changed, nothing to check",
    () =>
      story(
        Story.given(saved, chosen("workspace", "sig-ws", "The synthetic team")),
        as(scheduler),
        known(),
        Story.when(
          create({
            content: text("Hi\n\nThe synthetic team"),
            targets: [{ targetId: t1, socialAccountId: mastodon }],
            defaultSignatures: true,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: text("Hi\n\nThe synthetic team"),
            targets: [{ targetId: t1, socialAccountId: mastodon }],
          }),
        ),
        Story.replied({ status: "Draft" as const, revision: 0, signed: false }),
      ),
  );

  it.effect("not asked for, nothing is signed", () =>
    story(
      Story.given(saved, chosen("workspace", "sig-ws", "The synthetic team")),
      as(scheduler),
      known(),
      Story.when(create()),
      Story.then(
        post,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: hello,
          targets: twoTargets,
        }),
      ),
      Story.replied({ status: "Draft" as const, revision: 0, signed: false }),
    ),
  );

  it.effect(
    "a post written and scheduled in one call is signed before it is checked and fingerprinted",
    () => {
      const signed = text("Hello from a synthetic workspace\n\nThe synthetic team");
      return story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(saved, chosen("workspace", "sig-ws", "The synthetic team")),
        as(scheduler),
        granted(),
        known(),
        Story.when(
          SendPost.make({
            postId,
            workspaceId: ws,
            content: hello,
            targets: [{ targetId: t1, socialAccountId: mastodon }],
            when: instant("2026-11-30T10:00:00Z"),
            queueId: null,
            allowDuplicate: false,
            defaultSignatures: true,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: signed,
            targets: [{ targetId: t1, socialAccountId: mastodon }],
            signed: true,
          }),
          PostScheduled.make({
            schedule: scheduleAt("2026-11-30T10:00:00Z"),
            revision: 1,
            slot: null,
            month: Month.make("2026-11"),
            freed: { slot: null, month: null },
            scheduledBy: author,
          }),
        ),
        Story.then(
          Fingerprints.ref(mastodon),
          FingerprintKept.make({
            postId,
            digest: digestOf(signed),
            at: at("2026-11-30T10:00:00Z"),
          }),
        ),
        Story.replied({ status: "Scheduled" as const, revision: 1 }),
      );
    },
  );

  it.effect("a default signature whose text changes is chosen again with its new text", () =>
    story(
      Story.given(
        Signature.ref(SignatureId.make("sig-ws")),
        SignatureCreated.make({
          workspaceId: ws,
          name: "Team",
          text: "Old",
          scope: { _tag: "workspace" },
        }),
      ),
      Story.given(saved, chosen("workspace", "sig-ws", "Old")),
      as(scheduler),
      Story.when(
        ChangeSignature.make({
          signatureId: SignatureId.make("sig-ws"),
          workspaceId: ws,
          isDefault: true,
          name: "Team",
          text: "New",
          scope: { _tag: "workspace" },
        }),
      ),
      Story.then(
        Signature.ref(SignatureId.make("sig-ws")),
        SignatureChanged.make({
          name: "Team",
          text: "New",
          scope: { _tag: "workspace" },
          freedName: null,
        }),
      ),
      Story.then(
        Name.ref(nameKeyOf(ws, "signature", "Team")),
        NameTaken.make({ itemId: "sig-ws" }),
      ),
      Story.then(saved, chosen("workspace", "sig-ws", "New")),
    ),
  );
});

describe("how a post was written and scheduled", () => {
  it.effect("an API key's post says so, and who scheduled it, until it goes back to draft", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler, author, viaKey),
      known(),
      Story.when(create({ targets: [{ targetId: t1, socialAccountId: mastodon }] })),
      Story.then(
        post,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: hello,
          targets: [{ targetId: t1, socialAccountId: mastodon }],
          via: viaKey,
        }),
      ),
      granted(),
      Story.when(
        SchedulePost.make({
          postId,
          workspaceId: ws,
          when: instant("2026-11-30T10:00:00Z"),
          queueId: null,
        }),
      ),
      Story.then(
        post,
        PostScheduled.make({
          schedule: scheduleAt("2026-11-30T10:00:00Z"),
          revision: 1,
          slot: null,
          month: Month.make("2026-11"),
          freed: { slot: null, month: null },
          scheduledBy: author,
          via: viaKey,
        }),
      ),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({ postId, digest: digestOf(hello), at: at("2026-11-30T10:00:00Z") }),
      ),
      Story.view(Details, post, {
        _tag: "Created",
        createdVia: viaKey,
        scheduledBy: author,
        scheduledVia: viaKey,
      }),
      Story.when(UnschedulePost.make({ postId })),
      Story.then(
        post,
        PostUnscheduled.make({ revision: 2, freed: { slot: null, month: Month.make("2026-11") } }),
      ),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
      Story.then(Fingerprints.ref(mastodon), FingerprintDropped.make({ postId })),
      Story.view(
        Details,
        post,
        (state) =>
          state._tag === "Created" &&
          state.scheduledBy === undefined &&
          state.createdVia?._tag === "ApiKey",
      ),
    ),
  );
});

describe("whether a post's links go out shortened", () => {
  it.effect("a post that does not say takes its workspace's default, and keeps it", () =>
    story(
      as(scheduler),
      known({ shortenLinks: true }),
      Story.when(create()),
      Story.then(
        post,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: hello,
          targets: twoTargets,
          shortenLinks: true,
        }),
      ),
      Story.view(Details, post, { _tag: "Created", shortenLinks: true }),
    ),
  );

  it.effect(
    "a post that says no is not shortened, whatever the default; a change that says yes turns it on",
    () =>
      story(
        as(scheduler),
        known({ shortenLinks: true }),
        Story.when(
          CreatePost.make({
            postId,
            workspaceId: ws,
            content: hello,
            targets: twoTargets,
            shortenLinks: false,
          }),
        ),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: hello,
            targets: twoTargets,
          }),
        ),
        Story.when(
          EditPost.make({ postId, content: hello, targets: twoTargets, shortenLinks: true }),
        ),
        Story.then(
          post,
          PostEdited.make({ content: hello, targets: twoTargets, shortenLinks: true }),
        ),
        Story.view(Details, post, { _tag: "Created", shortenLinks: true }),
        Story.when(EditPost.make({ postId, content: hello, targets: twoTargets })),
        Story.then(post, PostEdited.make({ content: hello, targets: twoTargets })),
        Story.view(Details, post, { _tag: "Created", shortenLinks: true }),
      ),
  );
});

describe("what Peal can do on each social account", () => {
  const asking = Story.make(Publishing, {
    layer: PublishingHandlers.pipe(
      Layer.provide(
        Layer.mergeAll(
          Directory.toLayer(
            Effect.succeed({
              lookUp: () =>
                Effect.succeed({
                  socialAccounts: [
                    { socialAccountId: mastodon, platform: "mastodon" as const, login: null },
                    {
                      socialAccountId: linkedin,
                      platform: "linkedin" as const,
                      login: "linkedinProfile" as const,
                    },
                  ],
                  files: [],
                }),
            }),
          ),
          Reach.toLayer(
            Effect.succeed({
              of: ({ platform }) =>
                Effect.succeed({ parts: true, edit: platform === "mastodon", remove: true }),
            }),
          ),
        ),
      ),
      Layer.provide(MemoryPostIndex),
      Layer.provide(told),
    ),
    stub: [Platform, Allowance, Files, Members, Reader, Likes, Responder, Lookups],
  });

  it.effect(
    "parts follow the platform's rules and what the server sends; a LinkedIn profile takes none; unknown accounts are left out",
    () =>
      asking(
        as(["post:read"]),
        Story.query(
          Abilities,
          {
            socialAccountIds: [mastodon, linkedin, SocialAccountId.make("social-account-stranger")],
          },
          {
            accounts: [
              {
                socialAccountId: mastodon,
                platform: "mastodon",
                parts: 24,
                comments: false,
                edit: true,
                remove: true,
              },
              {
                socialAccountId: linkedin,
                platform: "linkedin",
                parts: 0,
                comments: false,
                edit: false,
                remove: true,
              },
            ],
          },
        ),
        Story.call(Directory.lookUp, { workspaceId: ws }),
        Story.returned(Directory.lookUp, {
          socialAccounts: [
            { socialAccountId: mastodon, platform: "mastodon", login: null },
            { socialAccountId: linkedin, platform: "linkedin", login: "linkedinProfile" },
          ],
          files: [],
        }),
        Story.call("mastodon", Reach.of, { platform: "mastodon" }),
        Story.returned("mastodon", Reach.of, { parts: true, edit: true, remove: true }),
        Story.call("linkedin", Reach.of, { platform: "linkedin" }),
        Story.returned("linkedin", Reach.of, { parts: true, edit: false, remove: true }),
      ),
  );
});

describe("signing, as a function", () => {
  it("never signs a text twice, and signs an empty text with the signature alone", () => {
    if (signedText("Hi\n\nBye  ", "Bye") !== "Hi\n\nBye  ") throw new Error("signed twice");
    if (signedText("   ", "Bye") !== "Bye") throw new Error("empty text");
    const none = withDefaultSignatures(
      hello,
      [{ socialAccountId: mastodon, platform: "mastodon" }],
      {
        queue: [],
        tag: [],
        signature: [],
        set: [],
        defaultQueue: null,
        defaultSignatures: [],
      },
    );
    if (none !== hello && JSON.stringify(none) !== JSON.stringify(hello))
      throw new Error("changed without defaults");
  });
});

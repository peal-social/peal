import { Platform } from "peal-domain-social-accounts/Platform";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { CallRefusal, Outcome, PlatformAdapter } from "../Platforms/Adapter.ts";
import { ContentRefused } from "../Platforms/Refusal/ContentRefused.ts";
import { Unavailable } from "../Platforms/Refusal/Unavailable.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";

/**
 * How the fake platform answers the next calls, whatever they are
 * (publish, delete, edit, follow-up): it takes them (`answer`), refuses
 * them (`refuse`: as sent; `unavailable`: it is down), takes them after a
 * wait (`late`), or takes them and its answer never comes back (`lose`):
 * the change is made, and the server cannot know.
 */
export const FakeMode = Schema.Union([
  Schema.TaggedStruct("answer", {}),
  Schema.TaggedStruct("refuse", {}),
  Schema.TaggedStruct("unavailable", {}),
  Schema.TaggedStruct("late", { millis: Schema.Int }),
  Schema.TaggedStruct("lose", {}),
]);
export type FakeMode = typeof FakeMode.Type;

/** A post the fake platform holds: what it was sent, under the call's key, and what became of it. */
export const FakePost = Schema.Struct({
  platformPostId: Schema.String,
  socialAccountId: Schema.String,
  idempotencyKey: Schema.String,
  kind: Schema.Literals(["post", "comment", "repost"]),
  text: Schema.String,
  /** The ids of the files it shows. */
  media: Schema.Array(Schema.String),
  /** Under which post a comment, a repost or a thread's next part is. */
  replyTo: Schema.NullOr(Schema.String),
  removed: Schema.Boolean,
  /** How many times its text was changed: an edit to the same text changes nothing. */
  edits: Schema.Int,
});
export type FakePost = typeof FakePost.Type;

/** How many calls of each kind reached it, taken or not. */
export const FakeCalls = Schema.Struct({
  publish: Schema.Int,
  remove: Schema.Int,
  edit: Schema.Int,
  reply: Schema.Int,
});
export type FakeCalls = typeof FakeCalls.Type;

/** The fake platform's controls and what it holds. */
export class FakePlatform extends Context.Service<
  FakePlatform,
  {
    readonly set: (mode: FakeMode) => Effect.Effect<void>;
    /** Every post it took, in order: a post sent twice shows twice. */
    readonly posts: Effect.Effect<ReadonlyArray<FakePost>>;
    /** How many publish calls reached it, taken or not. */
    readonly calls: Effect.Effect<number>;
    /** How many calls of each kind reached it. */
    readonly callsByKind: Effect.Effect<FakeCalls>;
  }
>()("Peal/SocialAccounts/FakePlatform") {}

const wait = (millis: number) => Effect.sleep(`${millis} millis` as Duration.Input);

/**
 * A platform in memory, on the adapter contract, for tests and the local
 * entry, registered for every platform when `registered`, and otherwise
 * kept out of the registry, which then has no adapter at all: never a real
 * one. It keeps each post under the call's idempotency key, as a platform
 * that keeps one would, so `resume` finds a post it took and answers
 * unknown for one it never saw. A lost answer on a delete or an edit is a
 * defect after the change was made, as a connection cut after the
 * platform acted. Its sign-in takes any identifier as the account's id.
 */
export const fakePlatform = (registered: boolean) =>
  Layer.effectContext(
    Effect.sync(() => {
      let mode: FakeMode = { _tag: "answer" };
      const calls = { publish: 0, remove: 0, edit: 0, reply: 0 };
      const posts: Array<FakePost> = [];
      const take = (post: Omit<FakePost, "platformPostId" | "removed" | "edits">): FakePost => {
        const made: FakePost = { ...post, platformPostId: `fake-${posts.length + 1}`, removed: false, edits: 0 };
        posts.push(made);
        return made;
      };
      const live = (post: FakePost): Outcome => ({
        _tag: "Live",
        platformPostId: post.platformPostId,
        permalink: `https://fake.invalid/${post.platformPostId}`,
      });
      const lost: Outcome = { _tag: "Unknown", reason: "noResponse" };
      /** Runs `act` as the mode says; `onLost` is what a lost answer leaves the caller with. */
      const asMode = <A>(act: () => A, onLost: (made: A) => Effect.Effect<A, CallRefusal>): Effect.Effect<A, CallRefusal> =>
        Effect.gen(function* () {
          switch (mode._tag) {
            case "refuse":
              return yield* new ContentRefused({ code: "fakeRefused" });
            case "unavailable":
              return yield* new Unavailable({ code: "fakeDown" });
            case "late":
              yield* wait(mode.millis);
              return act();
            case "lose":
              return yield* onLost(act());
            case "answer":
              return act();
          }
        });
      const find = (platformPostId: string) => posts.findIndex((post) => post.platformPostId === platformPostId);
      const byKey = (idempotencyKey: string) =>
        Effect.sync(() => {
          const found = posts.find((post) => post.idempotencyKey === idempotencyKey);
          return found === undefined ? lost : live(found);
        });
      const adapterFor = (platform: Platform): PlatformAdapter => ({
        platform,
        capabilities: { server: false, threads: true, maxMedia: 20, lookUp: true },
        signIn: {
          _tag: "Secret",
          connect: ({ identifier }) =>
            Effect.succeed({
              platformAccountId: identifier,
              handle: `@${identifier}`,
              displayName: null,
              avatarUrl: null,
              secret: { accessToken: `synthetic-fake-token-${identifier}`, refreshToken: null },
              lifetime: { _tag: "Lasting" },
              scopes: [],
            }),
        },
        renew: ({ secret }) =>
          Effect.succeed({
            secret: { ...secret, accessToken: `${secret.accessToken}-renewed` },
            lifetime: { _tag: "Lasting" },
            scopes: [],
          }),
        publish: (call) =>
          Effect.suspend(() => {
            calls.publish += 1;
            return asMode<Outcome>(
              () =>
                live(
                  take({
                    socialAccountId: call.grant.socialAccountId,
                    idempotencyKey: call.idempotencyKey,
                    kind: "post",
                    text: call.text,
                    media: call.media.map((file) => file.assetId),
                    replyTo: call.replyTo?.parent ?? null,
                  }),
                ),
              () => Effect.succeed(lost),
            );
          }),
        resume: (call) => byKey(call.idempotencyKey),
        remove: (call) =>
          Effect.suspend(() => {
            calls.remove += 1;
            return asMode(
              () => {
                const index = find(call.platformPostId);
                const post = posts[index];
                if (post === undefined || post.removed) return { alreadyGone: true };
                posts[index] = { ...post, removed: true };
                return { alreadyGone: false };
              },
              () => Effect.die(new Error("the fake platform's answer was lost")),
            );
          }),
        edit: (call) =>
          Effect.suspend(() => {
            calls.edit += 1;
            return asMode(
              () => {
                const index = find(call.platformPostId);
                const post = posts[index];
                if (post !== undefined && !post.removed && post.text !== call.text) {
                  posts[index] = { ...post, text: call.text, edits: post.edits + 1 };
                }
              },
              () => Effect.die(new Error("the fake platform's answer was lost")),
            );
          }),
        reply: (call) =>
          Effect.suspend(() => {
            calls.reply += 1;
            return asMode<Outcome>(
              () =>
                live(
                  take({
                    socialAccountId: call.grant.socialAccountId,
                    idempotencyKey: call.idempotencyKey,
                    kind: call.kind,
                    text: call.text ?? "",
                    media: [],
                    replyTo: call.platformPostId,
                  }),
                ),
              () => Effect.succeed(lost),
            );
          }),
        findReply: (call) => byKey(call.idempotencyKey),
      });
      const every = Platform.literals.map(adapterFor);
      return Context.make(FakePlatform, {
        set: (next) => Effect.sync(() => void (mode = next)),
        posts: Effect.sync(() => [...posts]),
        calls: Effect.sync(() => calls.publish),
        callsByKind: Effect.sync(() => ({ ...calls })),
      }).pipe(
        Context.add(PlatformAdapters, {
          of: (platform) => (registered ? every.find((adapter) => adapter.platform === platform) : undefined),
          platforms: registered ? Platform.literals : [],
        }),
      );
    }),
  );

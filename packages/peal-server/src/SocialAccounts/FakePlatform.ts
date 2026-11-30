import { Platform } from "peal-domain-social-accounts/Platform";
import type { Live, Unknown } from "peal-domain-publishing/Post/Target";
import { BadRequest } from "peal-domain-publishing/Send/BadRequest.rejection";
import { PlatformUnavailable } from "peal-domain-publishing/Send/PlatformUnavailable.rejection";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type PlatformAdapter, PlatformAdapters, type Refusal } from "./PlatformAdapters.ts";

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
  media: Schema.Array(Schema.String),
  /** Under which post a comment or repost is. */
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
 * A platform in memory, for tests and the local entry, registered for
 * every platform when `registered`, and otherwise kept out of the
 * registry, which then has no adapter at all: never a real one. It keeps
 * each post under the call's idempotency key, as a platform that keeps one
 * would, so `resume` finds a post it took and answers unknown for one it
 * never saw. A lost answer on a delete or an edit is a defect after the
 * change was made, as a connection cut after the platform acted.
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
      const live = (post: FakePost): Live | Unknown => ({
        _tag: "Live" as const,
        platformPostId: post.platformPostId,
        permalink: `https://fake.invalid/${post.platformPostId}`,
        keptPrivate: false,
        thumbnailNotSet: false,
      });
      const lost: Live | Unknown = { _tag: "Unknown", reason: "noResponse" };
      /** Runs `act` as the mode says; `onLost` is what a lost answer leaves the caller with. */
      const asMode = <A>(act: () => A, onLost: (made: A) => Effect.Effect<A, Refusal>): Effect.Effect<A, Refusal> =>
        Effect.gen(function* () {
          switch (mode._tag) {
            case "refuse":
              return yield* new BadRequest({ code: "fakeRefused" });
            case "unavailable":
              return yield* new PlatformUnavailable({ code: "fakeDown" });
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
      const adapter: PlatformAdapter = {
        publish: (call) =>
          Effect.suspend(() => {
            calls.publish += 1;
            return asMode<Live | Unknown>(
              () =>
                live(
                  take({
                    socialAccountId: call.socialAccountId,
                    idempotencyKey: call.idempotencyKey,
                    kind: "post",
                    text: call.part.text,
                    media: call.part.media,
                    replyTo: null,
                  }),
                ),
              () => Effect.succeed(lost),
            )
          }),
        resume: (call) =>
          Effect.sync(() => {
            const found = posts.find((post) => post.idempotencyKey === call.idempotencyKey);
            return found === undefined ? lost : live(found);
          }),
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
                  posts[index] = { ...post, text: call.text ?? "", edits: post.edits + 1 };
                }
              },
              () => Effect.die(new Error("the fake platform's answer was lost")),
            );
          }),
        reply: (call) =>
          Effect.suspend(() => {
            calls.reply += 1;
            return asMode<Live | Unknown>(
              () =>
                live(
                  take({
                    socialAccountId: call.socialAccountId,
                    idempotencyKey: call.idempotencyKey,
                    kind: call.kind,
                    text: call.text ?? "",
                    media: [],
                    replyTo: call.platformPostId,
                  }),
                ),
              () => Effect.succeed(lost),
            )
          }),
        replyResume: (call) =>
          Effect.sync(() => {
            const found = posts.find((post) => post.idempotencyKey === call.idempotencyKey);
            return found === undefined ? lost : live(found);
          }),
        renew: (secret) =>
          Effect.succeed({
            secret: { accessToken: `${secret.accessToken}-renewed`, refreshToken: secret.refreshToken },
            lifetime: { _tag: "Lasting" as const },
            scopes: [],
          }),
      };
      const every = Object.fromEntries(Platform.literals.map((platform) => [platform, adapter]));
      return Context.make(FakePlatform, {
        set: (next) => Effect.sync(() => void (mode = next)),
        posts: Effect.sync(() => [...posts]),
        calls: Effect.sync(() => calls.publish),
        callsByKind: Effect.sync(() => ({ ...calls })),
      }).pipe(Context.add(PlatformAdapters, { of: (platform) => (registered ? every[platform] : undefined) }));
    }),
  );

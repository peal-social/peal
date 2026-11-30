import { MemoryGate } from "peal-domain-social-accounts/Gate";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { fakePlatform } from "./SocialAccounts/FakePlatform.ts";
import { TokenCipherLive } from "./SocialAccounts/TokenCipher.ts";
import { MemoryPayments } from "./Billing/MemoryPayments.ts";
import { LocalSigner } from "./Media/LocalSigner.ts";
import { MemoryBucket, MemoryFilesLive } from "./Media/MemoryBucket.ts";
import { MemoryProbe } from "./Media/MemoryProbe.ts";
import { s3Bucket, s3Settings, s3Signer } from "./Media/S3Bucket.ts";

/**
 * What the models reach outside the server, besides its stores, in one
 * process:
 *
 * - billing's payment provider: in memory (the adapter over Stripe is the
 *   next wave's);
 * - social accounts' gate: one call at a time per social account, in this process (the
 *   `SocialAccountGate` cluster entity is not built yet), and the token cipher;
 * - the platform adapters: none of the real ones is ported, so the fake
 *   platform is registered for every platform only when `fake` says so,
 *   and otherwise a platform is unavailable;
 * - media's bucket and signer: memory with the test route as its upload
 *   address, or S3 when `s3` is given; its probe reads PNG headers only.
 */
const outsideWith = (options: { readonly fake: boolean; readonly s3: Option.Option<Parameters<typeof s3Bucket>[0]> }) => {
  const files = Option.match(options.s3, {
    onNone: () => Layer.mergeAll(MemoryBucket, LocalSigner, MemoryProbe).pipe(Layer.provideMerge(MemoryFilesLive)),
    onSome: (settings) =>
      Layer.mergeAll(s3Bucket(settings), s3Signer(settings), MemoryProbe).pipe(Layer.provideMerge(MemoryFilesLive)),
  });
  return Layer.mergeAll(MemoryPayments, MemoryGate, TokenCipherLive, fakePlatform(options.fake), files);
};

/** What the models reach outside the server. */
export type OutsideServices = Layer.Success<ReturnType<typeof outsideWith>>;

/** Everything in memory, with the fake platform: what the tests and the local entry run. */
export const outsideInMemory = (): Layer.Layer<OutsideServices> => outsideWith({ fake: true, s3: Option.none() }).pipe(Layer.orDie);

/**
 * From the server's settings: S3 when `PEAL_S3_ENDPOINT` is set, the fake
 * platform when `PEAL_FAKE_PLATFORM=on` (never on a server that reaches
 * people's accounts).
 */
export const OutsideFromConfig: Layer.Layer<OutsideServices> = Layer.unwrap(
  Effect.gen(function* () {
    const fake = (yield* Config.String("PEAL_FAKE_PLATFORM").pipe(Config.withDefault("off"))) === "on";
    return outsideWith({ fake, s3: yield* s3Settings });
  }),
).pipe(Layer.orDie);

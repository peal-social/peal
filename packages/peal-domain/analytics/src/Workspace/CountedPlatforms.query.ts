import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Counting } from "../Counting.ts";
import { readAnalytics } from "../Permissions.ts";
import { Platform } from "../Platform.ts";

/** The platforms this server reads metrics on, so a screen says which posts will have counts. */
export class CountedPlatforms extends Domain.Query(
  "CountedPlatforms",
  {
    input: {},
    success: Schema.Array(Platform),
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "The platforms this server reads post and account metrics on: a post on another platform gets no counts. Needs analytics:read.",
  },
) {}

export const CountedPlatformsLive = CountedPlatforms.toLayer(
  Effect.gen(function* () {
    const counting = yield* Counting;

    return Effect.fn(function* () {
      yield* memberWith(readAnalytics);
      return yield* counting.platforms;
    });
  }),
);

// Empties the live runs' parent prefix (`PEAL_TEST_S3_PREFIX`, which must be under `tests/`) and
// says what it holds after: run once a live run is over, to check that it left nothing.
//   bun test/Media/empty-live-prefix.ts
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { emptyPrefix, liveSettings } from "./live.ts";

const settings = Option.getOrThrow(liveSettings);
const parent = process.env["PEAL_TEST_S3_PREFIX"] ?? "";
if (!parent.startsWith("tests/") || parent.length < "tests/x/".length)
  throw new Error("PEAL_TEST_S3_PREFIX must name a folder under tests/");
await Effect.runPromise(
  emptyPrefix({ ...settings, prefix: parent }).pipe(
    Effect.tap((left) =>
      Console.info(
        `${parent}: ${left.keys.length} keys and ${left.uploads.length} open uploads left`,
      ),
    ),
  ),
);

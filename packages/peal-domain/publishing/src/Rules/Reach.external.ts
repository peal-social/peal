import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PlatformName } from "./PlatformName.ts";

/**
 * What this server can do on a platform, whatever its rules allow: send a
 * post's later parts (a thread, a first comment), replace a live post's
 * text, delete a live post. Its adapters say it; a platform without one
 * can do none of it.
 */
export const Powers = Schema.Struct({
  parts: Schema.Boolean,
  edit: Schema.Boolean,
  remove: Schema.Boolean,
});
export type Powers = typeof Powers.Type;

/**
 * The server's platforms, as publishing asks what each lets Peal do: what
 * its adapter for the platform has. It only reads, and asks no platform.
 */
export class Reach extends Domain.ExternalSystem(
  "Reach",
  {
    of: { args: { platform: PlatformName }, success: Powers },
  },
  {
    description:
      "What this server can do on a platform: send later parts, edit a live post, delete one.",
  },
) {}

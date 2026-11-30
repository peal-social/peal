import * as Domain from "@alchemy.run/domain";
import { Result } from "./Target.ts";

/**
 * Every target of the post settled, and this is what they add up to. It is
 * recorded again when a retried target settles or a member confirms an
 * unconfirmed one, with the result as it now stands.
 */
export class PostFinished extends Domain.Event("PostFinished", { result: Result }) {}

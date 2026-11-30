import * as Domain from "@alchemy.run/domain";
import { PostState } from "./PostState.ts";

/**
 * Everything a post was, in one event: what stands in for its history once
 * it is no longer refreshed (`Settle`), so the two years it is kept hold
 * one event, not its 77 turns.
 */
export class PostBroughtForward extends Domain.Event("PostBroughtForward", { state: PostState }) {}

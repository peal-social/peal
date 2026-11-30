import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";

/** A post took the slot, with its time, in the decision that gave the post its time. */
export class SlotHeld extends Domain.Event("SlotHeld", { postId: PostId }) {}

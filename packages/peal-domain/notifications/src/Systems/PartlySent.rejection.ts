import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { NoticeId } from "../Notice/Notice.id.ts";

/**
 * The transport took what tells `sent`, then refused the rest, for now or
 * for good. What went out is never sent again: a later try tells only the
 * rest.
 */
export class PartlySent extends Domain.Rejection("PartlySent", { sent: Schema.Array(NoticeId) }) {}

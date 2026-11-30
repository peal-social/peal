import * as Schema from "effect/Schema";

/** A block of text a workspace keeps to end its posts with. */
export const SignatureId = Schema.String.pipe(Schema.brand("SignatureId"));
export type SignatureId = typeof SignatureId.Type;

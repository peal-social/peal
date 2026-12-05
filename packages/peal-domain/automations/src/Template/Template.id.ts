import * as Schema from "effect/Schema";

/** Unique identifier of a reusable automation template (built-in or workspace-owned). */
export const TemplateId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)).pipe(
  Schema.brand("TemplateId"),
);
export type TemplateId = typeof TemplateId.Type;

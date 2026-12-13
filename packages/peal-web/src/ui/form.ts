import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Form, FormFocusInvalid } from "effect/ui/kit";
import { cn } from "#lib/cn";

export { Form, FormFocusInvalid };
export type FormParts = Component.Headless.Parts<typeof Form>;

export const FormRoot = <Msg>(
  h: Html.H<Msg>,
  form: FormParts,
  options: { readonly class?: string | undefined } = {},
) => form.root(h.form.class(cn("flex flex-col gap-4", options.class)));

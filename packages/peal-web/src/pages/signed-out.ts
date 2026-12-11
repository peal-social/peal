import type { Renderer, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { pealMark } from "peal-ui/effect/peal-mark";
import { buttonClasses, uiField, uiInput } from "peal-ui/effect/primitives";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

// The signed-out pages (DESIGN.md, Signed-out pages): one 288px column,
// centred both ways, no card. Peal's 48px mark, the page's h1 32px under it,
// then the page's controls 24px under the title, and the language switch at
// the bottom of the column.

/**
 * The page's h1. When a page swaps its form for a status ("Check your
 * inbox"), it moves focus here, so a screen reader reads the new state.
 */
export const SignedOutHeading = Html.ref("SignedOutHeading", "h1");

const locales = [
  { label: "English", locale: "en" },
  { label: "Français", locale: "fr" },
] as const;

export const signedOutFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    /** The page's path, unlocalized: the language switch links to it. */
    readonly path: string;
    readonly title: string;
    /** One line under the title, such as the second step's "Your account asks for…". */
    readonly subtitle?: string;
  },
  content: View.Content<Msg, R>,
) =>
  h.div
    .attr("data-slot", "signed-out")
    .class("flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10")
    .children(
      h.main.class("flex w-full max-w-72 flex-col items-center").children(
        h.a
          .attrs({ "aria-label": "Peal", href: localizePath("/", options.locale) })
          .class("rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-brand-focus")
          .children(pealMark(h, "size-12")),
        h.h1
          .ref(SignedOutHeading)
          .attr("tabindex", "-1")
          .class("mt-8 text-center text-large font-medium text-foreground outline-none")
          .children(options.title),
        options.subtitle !== undefined &&
          h.p
            .class("mt-2 text-center text-ui leading-copy text-ink-muted")
            .children(options.subtitle),
        h.div.attr("data-slot", "signed-out-content").class("mt-6 w-full").children(content),
        h.div
          .attr("data-slot", "language-switch")
          .class("mt-8 flex items-center justify-center gap-1 text-ui-xs text-ink-tertiary")
          .children(
            ...locales.flatMap(({ label, locale }, index) => [
              index > 0 && h.span.key(`dot-${locale}`).attr("aria-hidden", "true").children("·"),
              h.a
                .key(locale)
                .attrs({
                  "aria-current": options.locale === locale ? "true" : "false",
                  "data-size": "xs",
                  "data-slot": "button",
                  href: localizePath(options.path, locale),
                  hreflang: locale,
                  lang: locale,
                })
                .class(buttonClasses("ghost", "xs", "aria-[current=true]:text-foreground"))
                .children(label),
            ]),
          ),
      ),
    );

/** A line of copy in the column: a status page's text, or a step's explanation. */
export const signedOutText = <Msg>(h: Html.H<Msg>, text: string) =>
  h.p.class("text-center text-ui leading-copy text-ink-muted").children(text);

/** The column's footer, 32px under the last control: "Don't have an account? Sign up". */
export const signedOutFooter = <Msg>(
  h: Html.H<Msg>,
  options: { readonly text?: string; readonly href: string; readonly link: string },
) =>
  h.p
    .attr("data-slot", "signed-out-footer")
    .class("mt-8 text-center text-ui text-ink-muted")
    .children(
      options.text !== undefined && `${options.text} `,
      h.a
        .attr("href", options.href)
        .class(
          "font-medium text-foreground underline-offset-4 hover:underline focus-visible:underline",
        )
        .children(options.link),
    );

type InputOptions<Msg> = Omit<Parameters<typeof uiInput<Msg>>[1], "id" | "size">;

/**
 * A labelled 44px field: its label `mini` at weight 500 in `--ink-muted`
 * 6px above the input, its error under it. The field points at its error
 * and description (`aria-describedby`) and is `aria-invalid` with an error.
 */
export const signedOutField = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    /** The input's `id` and the label's `for`. */
    readonly id: string;
    readonly label: string;
    readonly error?: string | null;
    readonly description?: string;
    /** At the end of the label's line: "Forgot your password?". */
    readonly labelEnd?: View.Input<Msg>;
    /** Where focus goes when the server refuses what the field holds. */
    readonly ref?: Renderer.Ref<HTMLInputElement>;
    readonly input: InputOptions<Msg>;
  },
) =>
  uiField(h, {
    control: (bind) => {
      const input = bind(uiInput(h, { ...options.input, size: "large" }));

      return options.ref === undefined ? input : input.ref(options.ref);
    },
    ...(options.description === undefined ? {} : { description: options.description }),
    error: options.error ?? null,
    id: options.id,
    key: options.key,
    label: options.label,
    ...(options.labelEnd === undefined ? {} : { labelEnd: options.labelEnd }),
    size: "large",
  });

/** The `mini` link at the end of a field's label line. */
export const signedOutLabelLink = <Msg>(
  h: Html.H<Msg>,
  options: { readonly href: string; readonly label: string },
) =>
  h.a
    .attr("href", options.href)
    .class(
      "text-ui-xs text-ink-muted underline-offset-4 hover:text-foreground hover:underline focus-visible:underline",
    )
    .children(options.label);

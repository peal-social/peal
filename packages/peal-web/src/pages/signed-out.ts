import type { Renderer, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { pealMark } from "peal-ui/effect/peal-mark";
import { buttonClasses, uiField, uiInput, uiLinkButton } from "peal-ui/effect/primitives";
import type { Translator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

// The signed-out pages (DESIGN.md, Signed-out pages): one 288px column,
// centred both ways, no card. Peal's 48px mark, the page's h1 32px under it,
// then the page's controls 24px under the title, and the language switch at
// the bottom of the column. A page whose content is a list or a document
// (the OAuth consent's scopes, a contract request, a review link's post)
// takes the settings card's 640px column; a partner's hosted page shows the
// partner's logo or name in the mark's place.

/**
 * The page's h1. When a page swaps its form for a status ("Check your
 * inbox"), it moves focus here, so a screen reader reads the new state.
 */
export const SignedOutHeading = Html.ref("SignedOutHeading", "h1");

/**
 * A page's path with the parts of its address worth keeping across the
 * language switch (`next`, an invitation, a device code); empty and missing
 * values are left out. Never pass a secret: the address is a link.
 */
export const pathWithSearch = (
  path: string,
  search: Readonly<Record<string, string | null | undefined>>,
): string => {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(search)) {
    if (value !== null && value !== undefined && value !== "") {
      params.set(key, value);
    }
  }

  const query = params.toString();

  return query === "" ? path : `${path}?${query}`;
};

/** A partner's look on its hosted pages: a connect link and its callbacks. */
export interface HostedBrand {
  readonly accentColor: string | null;
  readonly logoUrl: string | null;
  readonly name: string;
}

const safeHexColor = /^#[0-9A-Fa-f]{6}$/u;

/** The partner's accent, when it is a six-digit hex colour, and nothing else. */
const accentOf = (brand: HostedBrand | undefined): string | null =>
  brand?.accentColor !== null &&
  brand?.accentColor !== undefined &&
  safeHexColor.test(brand.accentColor)
    ? brand.accentColor
    : null;

const locales = [
  { label: "English", locale: "en" },
  { label: "Français", locale: "fr" },
] as const;

export const signedOutFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: Locale;
    /**
     * The page's path, unlocalized, with what its address keeps
     * (`pathWithSearch`): the language switch links to it.
     */
    readonly path: string;
    readonly title: string;
    /** One line under the title, such as the second step's "Your account asks for…". */
    readonly subtitle?: string;
    /** `document`: the 640px column, for a list or a document wider than a form. */
    readonly width?: "column" | "document";
    /** A partner's hosted page: its logo or name stands where Peal's mark does. */
    readonly brand?: HostedBrand;
  },
  content: View.Content<Msg, R>,
) => {
  const brand = options.brand;
  const accent = accentOf(brand);

  return h.div
    .attr("data-slot", "signed-out")
    .class("flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10")
    .children(
      h.main
        .class(
          Html.classNames(
            "flex w-full flex-col items-center",
            options.width === "document" ? "max-w-160" : "max-w-72",
          ),
        )
        .children(
          accent !== null &&
            h.div
              .attr("aria-hidden", "true")
              .attr("data-slot", "brand-accent")
              .class("mb-4 h-1 w-16 rounded-full")
              .style({ backgroundColor: accent }),
          brand === undefined
            ? h.a
                .attrs({ "aria-label": "Peal", href: localizePath("/", options.locale) })
                .class(
                  "rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-brand-focus",
                )
                .children(pealMark(h, "size-12"))
            : brand.logoUrl !== null
              ? h.img
                  // Its height set before it loads, so nothing under it moves.
                  .attrs({ alt: brand.name, height: "48", src: brand.logoUrl })
                  .class("h-12 max-w-44 object-contain")
              : h.p
                  .class("flex min-h-12 items-center text-large font-medium text-foreground")
                  .children(brand.name),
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
};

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
    /** Attributes `uiInput` doesn't take, such as `autocapitalize`. */
    readonly inputAttrs?: Readonly<Record<string, string>>;
  },
) =>
  uiField(h, {
    // Each form moves focus to a field it marks invalid, and the field's
    // aria-describedby reads the error there: an alert would read it twice.
    announceError: false,
    control: (bind) => {
      const bound = bind(uiInput(h, { ...options.input, size: "large" }));
      const input = options.inputAttrs === undefined ? bound : bound.attrs(options.inputAttrs);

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

/**
 * The page at an address that holds nothing (and at the staff console for
 * anyone else, which must read the same): a status page with the way home.
 */
export const notFoundPage = <Msg>(
  h: Html.H<Msg>,
  options: { readonly locale: Locale; readonly path: string; readonly tr: Translator },
) =>
  signedOutFrame(
    h,
    { locale: options.locale, path: options.path, title: options.tr.t("NotFoundPage.title") },
    h.div.class("flex flex-col gap-6").children(
      signedOutText(h, options.tr.t("NotFoundPage.description")),
      uiLinkButton(h, {
        className: "w-full",
        href: localizePath("/", options.locale),
        size: "xl",
        variant: "brand",
      }).children(options.tr.t("NotFoundPage.home")),
    ),
  );

/**
 * A page that needs a session, opened without one: why, then Sign in, which
 * comes back to it. Nothing failed, so the line is plain text, not an alert.
 */
export const signedOutSignIn = <Msg>(
  h: Html.H<Msg>,
  options: { readonly href: string; readonly text: string; readonly tr: Translator },
) =>
  h.div.class("flex flex-col gap-6").children(
    signedOutText(h, options.text),
    uiLinkButton(h, {
      className: "w-full",
      href: options.href,
      size: "xl",
      variant: "brand",
    }).children(options.tr.t("SignInPage.submit")),
  );

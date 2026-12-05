import { Effect, Option, Queue, Schema, Stream } from "effect";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, Copy } from "lucide";

import { highlightedLineCount } from "../lib/highlighted-code";
import { makeIslandHydrator } from "./astro-client";
import { cx } from "./cx";
import { icon } from "./icon";
import { uiSiteIcon, uiSiteMark } from "./site-icons";
import { highlightedPlainText, uiCodeLines } from "./site-static";
import { CodeBlockContentSchema } from "./site-types";
import type { CodeBlockContent, CodeChoice } from "./site-types";

const CODE_LANGUAGE_STORAGE_KEY = "peal-code-language";
const CODE_LANGUAGE_EVENT = "peal:code-language";

const readStoredLanguage = (): string | undefined => {
  try {
    const value = globalThis.localStorage?.getItem(CODE_LANGUAGE_STORAGE_KEY);

    return value !== null && value !== undefined && value.length > 0
      ? value
      : undefined;
  } catch {
    return undefined;
  }
};

const writeStoredLanguage = (language: string): void => {
  try {
    globalThis.localStorage?.setItem(CODE_LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Storage unavailable in private browsing.
  }

  globalThis.dispatchEvent?.(
    new CustomEvent<string>(CODE_LANGUAGE_EVENT, { detail: language })
  );
};

const CodeBlockModel = Schema.Struct({
  copied: Schema.Boolean,
  language: Schema.String,
});

const CodeBlockMsg = UiSchema.TaggedEnum({
  Copied: {},
  CopyFailed: {},
  CopyRequested: { text: Schema.String },
  CopyReset: {},
  ExternalLanguage: { language: Schema.String },
  SelectLanguage: { language: Schema.String },
});

type CodeBlockMsgType = typeof CodeBlockMsg.Type;

const CopyTextCmd = Command.make(
  "PealCodeBlockCopy",
  { args: { text: Schema.String } },
  ({ text }) =>
    Effect.tryPromise(async () => {
      await globalThis.navigator.clipboard.writeText(text);
    }).pipe(
      Effect.match({
        onFailure: () => CodeBlockMsg.CopyFailed(),
        onSuccess: () => CodeBlockMsg.Copied(),
      })
    )
);

const ResetCopyCmd = Command.make("PealCodeBlockResetCopy", {}, () =>
  Effect.sleep("2 seconds").pipe(Effect.as(CodeBlockMsg.CopyReset()))
);

const PersistLanguageCmd = Command.make(
  "PealCodeBlockPersistLanguage",
  { args: { language: Schema.String } },
  ({ language }) =>
    Effect.sync(() => {
      writeStoredLanguage(language);

      return Component.noop;
    })
);

const LanguageEventSchema = Schema.Struct({ detail: Schema.String });

const decodeLanguageEvent = Schema.decodeUnknownOption(LanguageEventSchema);

const makeLanguageListener =
  (queue: Queue.Enqueue<CodeBlockMsgType>) => (event: Event) => {
    const parsed = decodeLanguageEvent(event);

    if (Option.isSome(parsed)) {
      Queue.offerUnsafe(
        queue,
        CodeBlockMsg.ExternalLanguage({ language: parsed.value.detail })
      );
    }
  };

const codeLanguageStream = Stream.callback<CodeBlockMsgType>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const stored = readStoredLanguage();

      if (stored !== undefined) {
        Queue.offerUnsafe(
          queue,
          CodeBlockMsg.ExternalLanguage({ language: stored })
        );
      }

      const onLanguage = makeLanguageListener(queue);

      globalThis.addEventListener?.(CODE_LANGUAGE_EVENT, onLanguage);

      return () => {
        globalThis.removeEventListener?.(CODE_LANGUAGE_EVENT, onLanguage);
      };
    }),
    (cleanup) => Effect.sync(cleanup)
  )
);

const renderLanguageMark = <Msg>(
  h: Html.H<Msg>,
  sample: CodeChoice,
  className?: string
) => {
  if (sample.mark !== undefined) {
    return uiSiteMark(h, sample.mark, className);
  }

  return sample.icon === undefined
    ? null
    : uiSiteIcon(h, sample.icon, cx("size-4 shrink-0", className));
};

const renderCaption = <Msg>(h: Html.H<Msg>, text: string) =>
  h.span
    .class(
      "text-muted-foreground border-border flex h-9 items-center border-b px-4 font-mono text-xs tracking-[0.04em]"
    )
    .children(text);

export const CodeBlockIsland = Html.component({
  message: CodeBlockMsg,
  model: CodeBlockModel,
  name: "PealCodeBlock",
  props: CodeBlockContentSchema,
}).make({
  init: ({ props }) => ({
    copied: false,
    language: props.samples[0]?.value ?? "",
  }),
  subscriptions: ({ props }) =>
    props.samples.length <= 1
      ? []
      : [
          Subscription.make(
            "peal-code-language-sync",
            "global",
            () => codeLanguageStream
          ),
        ],
  update: {
    Copied: ($) => $.evolve({ copied: true }).run(ResetCopyCmd.make()),
    CopyFailed: ($) => $.model,
    CopyRequested: ($, { text }) => $.run(CopyTextCmd.make({ text })),
    CopyReset: ($) => $.evolve({ copied: false }),
    ExternalLanguage: ($, { language }) =>
      $.props.samples.some((sample) => sample.value === language)
        ? $.evolve({ language })
        : $.model,
    SelectLanguage: ($, { language }) =>
      $.evolve({ language }).run(PersistLanguageCmd.make({ language })),
  },
  view: (h, model) => {
    const content: CodeBlockContent = h.props;
    const { samples } = content;
    const [first] = samples;

    if (first === undefined) {
      return h.div;
    }

    const selected =
      samples.find((sample) => sample.value === model.language) ?? first;

    const several = samples.length > 1;
    const lineNumbers = content.lineNumbers ?? false;

    const minLines = several
      ? Math.max(
          ...samples.map((sample) => highlightedLineCount(sample.highlighted))
        )
      : undefined;

    const copyText = highlightedPlainText(selected.highlighted);

    return h.div
      .attr("data-slot", "code-block")
      .class(
        cx(
          "bg-card border-border surface-highlight @container min-w-0 overflow-hidden rounded-xl border",
          content.className
        )
      )
      .children(
        h.div
          .class(
            "border-border flex min-h-12 items-center justify-between gap-2 border-b px-2 py-2"
          )
          .children(
            several
              ? h.div.class("flex min-w-0 items-center gap-1").children(
                  h.div
                    .attrs({ "aria-label": content.label, role: "tablist" })
                    .class("hidden min-w-0 gap-1 @min-[60rem]:flex")
                    .children(
                      ...samples.map((sample) => {
                        const active = sample.value === selected.value;

                        return h.button
                          .key(sample.value)
                          .attrs(
                            active
                              ? {
                                  "aria-selected": "true",
                                  "data-active": "",
                                  role: "tab",
                                  type: "button",
                                }
                              : {
                                  "aria-selected": "false",
                                  role: "tab",
                                  type: "button",
                                }
                          )
                          .class(
                            "text-muted-foreground hover:text-foreground data-[active]:bg-muted data-[active]:text-foreground focus-visible:ring-ring/50 inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-sm font-medium outline-none focus-visible:ring-3"
                          )
                          .on("click", () =>
                            CodeBlockMsg.SelectLanguage({
                              language: sample.value,
                            })
                          )
                          .children(
                            renderLanguageMark(h, sample),
                            sample.label
                          );
                      })
                    ),
                  h.select
                    .attrs({ "aria-label": content.label })
                    .prop("value", selected.value)
                    .class(
                      "bg-card border-border text-foreground focus-visible:ring-ring/50 h-8 max-w-full rounded-[6px] border px-2.5 text-sm font-medium outline-none focus-visible:ring-3 @min-[60rem]:hidden"
                    )
                    .on("change", ({ value }) =>
                      CodeBlockMsg.SelectLanguage({ language: value })
                    )
                    .children(
                      ...samples.map((sample) =>
                        h.option
                          .key(sample.value)
                          .attr("value", sample.value)
                          .prop("selected", sample.value === selected.value)
                          .children(sample.label)
                      )
                    )
                )
              : h.span
                  .class(
                    "text-muted-foreground flex min-w-0 items-center gap-2 ps-2 font-mono text-xs tracking-[0.04em]"
                  )
                  .children(
                    renderLanguageMark(h, selected, "text-foreground"),
                    h.span
                      .class("truncate")
                      .children(selected.filename ?? selected.label)
                  ),
            h.button
              .attrs({
                "aria-live": "polite",
                type: "button",
              })
              .class(
                "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-sm font-medium outline-none focus-visible:ring-3"
              )
              .on("click", () => CodeBlockMsg.CopyRequested({ text: copyText }))
              .children(
                icon(h, model.copied ? Check : Copy, "size-4 shrink-0"),
                model.copied ? content.copied : content.copy
              )
          ),
        h.div
          .class(
            cx(
              "grid min-w-0",
              content.response === undefined
                ? undefined
                : "@min-[48rem]:grid-cols-2"
            )
          )
          .children(
            h.div
              .attrs(
                several
                  ? { "data-code-panel": selected.value, role: "tabpanel" }
                  : { "data-code-panel": selected.value }
              )
              .class("flex h-full min-w-0 flex-col")
              .children(
                content.response === undefined ||
                  selected.filename === undefined
                  ? null
                  : renderCaption(h, selected.filename),
                h.div
                  .class(
                    "bg-code-background flex min-w-0 flex-1 overflow-x-auto"
                  )
                  .children(
                    h.section
                      .attr("aria-label", selected.filename ?? selected.label)
                      .class("w-full")
                      .children(
                        uiCodeLines(h, {
                          highlighted: selected.highlighted,
                          lineNumbers,
                          minLines,
                        })
                      )
                  )
              ),
            content.response === undefined
              ? null
              : h.div
                  .class(
                    "border-border flex min-w-0 flex-col border-t @min-[48rem]:border-s @min-[48rem]:border-t-0"
                  )
                  .children(
                    content.response.filename === undefined
                      ? null
                      : renderCaption(h, content.response.filename),
                    h.div
                      .class(
                        "bg-code-background flex min-w-0 flex-1 overflow-x-auto"
                      )
                      .children(
                        h.section
                          .attr(
                            "aria-label",
                            content.response.filename ?? content.response.label
                          )
                          .class("w-full")
                          .children(
                            uiCodeLines(h, {
                              highlighted: content.response.highlighted,
                              lineNumbers,
                            })
                          )
                      )
                  )
          )
      );
  },
});

export const hydrateCodeBlock = makeIslandHydrator(CodeBlockIsland);

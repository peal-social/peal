import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Sparkles } from "lucide";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import { uiAlert, uiButton, uiInput } from "peal-ui/effect/primitives";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import {
  AssistantQuotaIndicator,
  usageRefusalReasonOf,
  UsageRefusedReasonSchema,
} from "#assistant/quota-exhausted-dialog.ts";
import {
  acceptedText,
  assistantBlockedBy,
  AssistantToneSchema,
  languageLabel,
  maxAssistantTextLength,
  shortenablePlatforms,
  shortenAction,
  SuggestionSchema,
  taskOf,
  TranslationLanguageSchema,
  writablePlatforms,
  writeAction,
} from "#assistant/suggestion.ts";
import type {
  AssistantAction,
  AssistantTone,
  Platform,
  Suggestion,
  TranslationLanguage,
} from "#assistant/suggestion.ts";
import type { Translator } from "#i18n/translator.ts";

export const AssistantModeSchema = Schema.Literals([
  "rewrite",
  "shorten",
  "translate",
  "hashtags",
  "write",
]);

export type AssistantMode = typeof AssistantModeSchema.Type;

export const AssistantRequestResultSchema = Schema.Union([
  Schema.TaggedStruct("Suggested", { suggestion: SuggestionSchema }),
  Schema.TaggedStruct("Failed", {
    reason: Schema.String,
    usageRefusal: Schema.NullOr(UsageRefusedReasonSchema),
  }),
]);

const decodeSuggestion = Schema.decodeUnknownOption(SuggestionSchema);

/** Calls `POST /api/assistant/suggestions` and decodes a typed suggestion; never mutates composer state directly. */
export const RequestAssistantSuggestionCmd = Command.make(
  "PostComposer/RequestAssistantSuggestion",
  {
    args: Schema.Struct({
      language: TranslationLanguageSchema,
      mode: AssistantModeSchema,
      platform: Schema.NullOr(PlatformName),
      showsMedia: Schema.Boolean,
      text: Schema.String,
      tone: AssistantToneSchema,
      workspaceId: Schema.String,
    }),
  },
  ({ language, mode, platform, showsMedia, text, tone, workspaceId }) =>
    Effect.gen(function* run() {
      const nextSuffix = yield* NewEntitySuffix;
      const suffix = yield* nextSuffix;
      const requestId = `req_${suffix}`;

      const action: AssistantAction =
        mode === "hashtags"
          ? { _tag: "hashtags" }
          : mode === "rewrite"
            ? { _tag: "rewrite", tone }
            : mode === "translate"
              ? { _tag: "translate", language }
              : mode === "shorten"
                ? shortenAction(platform ?? "x", showsMedia)
                : writeAction({ platform, tone }, showsMedia);

      const req = HttpClientRequest.post("/api/assistant/suggestions").pipe(
        HttpClientRequest.setHeader("Peal-Workspace", workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          requestId,
          task: taskOf(action),
          text,
        }),
      );

      return yield* Effect.gen(function* send() {
        const client = yield* HttpClient.HttpClient;
        const response = yield* client.execute(req);
        const raw: unknown = yield* response.json.pipe(Effect.orElseSucceed(() => null));

        if (response.status < 200 || response.status >= 300) {
          const tag =
            typeof raw === "object" && raw !== null && "_tag" in raw && typeof raw._tag === "string"
              ? raw._tag
              : "Unexpected";

          return {
            _tag: "Failed" as const,
            reason: tag,
            usageRefusal: usageRefusalReasonOf(raw),
          };
        }

        const parsed = decodeSuggestion(raw);

        return Option.isSome(parsed)
          ? { _tag: "Suggested" as const, suggestion: parsed.value }
          : { _tag: "Failed" as const, reason: "AnswerRejected", usageRefusal: null };
      }).pipe(
        Effect.scoped,
        Effect.provide(FetchHttpClient.layer),
        Effect.orElseSucceed(() => ({
          _tag: "Failed" as const,
          reason: "Unexpected",
          usageRefusal: null,
        })),
      );
    }),
);

const displayNamesOf = (locale: "en" | "fr"): Intl.DisplayNames | null => {
  try {
    return new Intl.DisplayNames([locale], { type: "language" });
  } catch {
    return null;
  }
};

const anyPlatformValue = "__any__";

/**
 * Renders the Writing Assistant panel.
 * Invariant: Suggestions are ALWAYS previewed and ONLY applied on explicit user click (`onAccept`).
 */
export const renderAssistantPanel = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly busy: boolean;
    readonly error: string | null;
    readonly language: TranslationLanguage;
    readonly locale: "en" | "fr";
    readonly mode: AssistantMode;
    readonly onAccept: Msg;
    readonly onChangeLanguage: (language: TranslationLanguage) => Msg;
    readonly onChangeMode: (mode: AssistantMode) => Msg;
    readonly onChangePlatform: (platform: Platform | null) => Msg;
    readonly onChangeSubject: (subject: string) => Msg;
    readonly onChangeTone: (tone: AssistantTone) => Msg;
    readonly onCloseSelect: (id: string) => Msg;
    readonly onDiscard: Msg;
    readonly onOpenSelect: (id: string) => Msg;
    readonly onRun: Msg;
    readonly openSelect: string | null;
    readonly platform: Platform | null;
    readonly selectedPlatforms: readonly Platform[];
    readonly subject: string;
    readonly suggestion: Suggestion | null;
    readonly text: string;
    readonly tone: AssistantTone;
    readonly tr: Translator;
    readonly workspaceId: string;
  },
) => {
  const { tr } = options;
  const inputText = options.mode === "write" ? options.subject : options.text;
  const blocked = assistantBlockedBy(inputText);
  const names = displayNamesOf(options.locale);
  const shortenChoices = shortenablePlatforms(options.selectedPlatforms);
  const writeChoices = writablePlatforms(options.selectedPlatforms);
  const platformValue =
    options.platform ??
    (options.mode === "shorten" ? (shortenChoices[0] ?? anyPlatformValue) : anyPlatformValue);

  return h.div
    .class("hairline-t flex flex-col gap-2.5 bg-surface-1/60 px-6 py-3 text-ui-xs")
    .children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div
          .class("flex items-center gap-1.5 font-medium text-foreground")
          .children(icon(h, Sparkles, "size-3.5 text-brand"), h.span(tr.t("Assistant.trigger"))),
        h.div.class("flex flex-wrap items-center gap-2").children(
          AssistantQuotaIndicator(h, {
            key: `composer-ai-quota-${options.workspaceId}`,
            props: {
              locale: options.locale,
              meter: "assistantRequests",
              workspaceId: options.workspaceId,
            },
          }),
          h.span.class("text-ink-tertiary").children(tr.t("Assistant.worksOn")),
        ),
      ),
      h.div.class("flex flex-wrap items-center gap-2").children(
        uiSelect(h, {
          ariaLabel: tr.t("Assistant.trigger"),
          items: [
            { label: tr.t("Assistant.rewrite"), value: "rewrite" },
            { label: tr.t("Assistant.shorten"), value: "shorten" },
            { label: tr.t("Assistant.translate"), value: "translate" },
            { label: tr.t("Assistant.hashtags"), value: "hashtags" },
            { label: tr.t("Assistant.writePost"), value: "write" },
          ],
          key: "composer-assistant-mode",
          onChange: (value) => {
            const parsed = Schema.decodeUnknownOption(AssistantModeSchema)(value);

            return options.onChangeMode(Option.getOrElse(parsed, () => "rewrite" as const));
          },
          onClose: () => options.onCloseSelect("assistant-mode"),
          onOpen: () => options.onOpenSelect("assistant-mode"),
          open: options.openSelect === "assistant-mode",
          size: "xs",
          value: options.mode,
          width: "fit",
        }),
        (options.mode === "rewrite" || options.mode === "write") &&
          uiSelect(h, {
            ariaLabel: tr.t("Assistant.writeTone"),
            items: AssistantToneSchema.literals.map((tone) => ({
              label: tr.t("Assistant.tone", { tone }),
              value: tone,
            })),
            key: "composer-assistant-tone",
            onChange: (value) => {
              const parsed = Schema.decodeUnknownOption(AssistantToneSchema)(value);

              return options.onChangeTone(Option.getOrElse(parsed, () => "professional" as const));
            },
            onClose: () => options.onCloseSelect("assistant-tone"),
            onOpen: () => options.onOpenSelect("assistant-tone"),
            open: options.openSelect === "assistant-tone",
            size: "xs",
            value: options.tone,
            width: "fit",
          }),
        options.mode === "translate" &&
          uiSelect(h, {
            ariaLabel: tr.t("Assistant.translate"),
            items: TranslationLanguageSchema.literals.map((lang) => ({
              label: names !== null ? languageLabel(names, options.locale, lang) : lang,
              value: lang,
            })),
            key: "composer-assistant-language",
            onChange: (value) => {
              const parsed = Schema.decodeUnknownOption(TranslationLanguageSchema)(value);

              return options.onChangeLanguage(Option.getOrElse(parsed, () => "en" as const));
            },
            onClose: () => options.onCloseSelect("assistant-language"),
            onOpen: () => options.onOpenSelect("assistant-language"),
            open: options.openSelect === "assistant-language",
            size: "xs",
            value: options.language,
            width: "fit",
          }),
        (options.mode === "shorten" || (options.mode === "write" && writeChoices.length > 0)) &&
          uiSelect(h, {
            ariaLabel: tr.t("Assistant.writeFit"),
            items: [
              ...(options.mode === "write"
                ? [{ label: tr.t("Assistant.anyPlatform"), value: anyPlatformValue }]
                : []),
              ...(options.mode === "shorten" ? shortenChoices : writeChoices).map((platform) => ({
                label: tr.t("Posts.platform", { platform }),
                value: platform,
              })),
            ],
            key: "composer-assistant-platform",
            onChange: (value) => {
              if (value === anyPlatformValue) {
                return options.onChangePlatform(null);
              }

              const parsed = Schema.decodeUnknownOption(PlatformName)(value);

              return options.onChangePlatform(Option.getOrNull(parsed));
            },
            onClose: () => options.onCloseSelect("assistant-platform"),
            onOpen: () => options.onOpenSelect("assistant-platform"),
            open: options.openSelect === "assistant-platform",
            size: "xs",
            value: platformValue,
            width: "fit",
          }),
        uiButton(h, {
          disabled: options.busy || blocked !== null,
          onPress: options.onRun,
          size: "xs",
          variant: "secondary",
        }).children(options.busy ? tr.t("Assistant.writing") : tr.t("Assistant.write")),
      ),
      options.mode === "write" &&
        uiInput(h, {
          ariaLabel: tr.t("Assistant.subject"),
          onUpdate: options.onChangeSubject,
          placeholder: tr.t("Assistant.subjectHint"),
          size: "xs",
          type: "text",
          value: options.subject,
        }),
      blocked === "needsText" &&
        h.p.class("text-ink-tertiary").children(tr.t("Assistant.needsText")),
      blocked === "textTooLong" &&
        h.p
          .class("text-destructive")
          .children(tr.t("Assistant.textTooLong", { maxLength: maxAssistantTextLength })),
      options.error !== null &&
        uiAlert(h, {
          description: options.error,
          variant: "destructive",
        }),
      options.suggestion !== null &&
        h.div.class("hairline rounded-card flex flex-col gap-2 bg-surface-2/60 p-3").children(
          h.p.class("text-ink-tertiary").children(tr.t("Assistant.previewDescription")),
          h.p
            .class("whitespace-pre-wrap text-foreground")
            .children(
              options.suggestion._tag === "text"
                ? options.suggestion.text
                : options.suggestion.hashtags.join(" "),
            ),
          h.div.class("flex items-center justify-end gap-1.5").children(
            uiButton(h, {
              onPress: options.onDiscard,
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Assistant.discard")),
            uiButton(h, {
              onPress: options.onAccept,
              size: "xs",
              variant: "brand",
            }).children(
              options.suggestion._tag === "hashtags"
                ? tr.t("Assistant.acceptHashtags")
                : tr.t("Assistant.accept"),
            ),
          ),
        ),
    );
};

export { acceptedText };

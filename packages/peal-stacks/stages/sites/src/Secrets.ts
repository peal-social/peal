import * as ProtonPass from "@alchemy.run/proton-pass";
import { Stage } from "alchemy/Stage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import type { SiteStage } from "./Settings.ts";

/** A stage's settings that are not secrets, by variable. */
const plain: Readonly<Record<SiteStage, Readonly<Record<string, string>>>> = {
  sandbox: {},
  production: {
    // The docs assistant's model id.
    DOCS_ASSISTANT_MODEL: "claude-haiku-5-5",
  },
};

/**
 * A stage's references into the owner's Proton Pass vault "Peal", by
 * variable. No value here is a secret; a reference names where one is kept.
 */
const references: Readonly<Record<SiteStage, Readonly<Record<string, string>>>> = {
  sandbox: {
    // The blog's own Resend SMTP API key (never the app server's).
    PEAL_BLOG_RESEND_API_KEY: "pass://Peal/Resend blog · sandbox/PEAL_BLOG_RESEND_API_KEY",
  },
  production: {
    // Anthropic's API key for the docs assistant Worker.
    DOCS_ANTHROPIC_API_KEY: "pass://Peal/Docs assistant · production/DOCS_ANTHROPIC_API_KEY",
    // EmDash's encryption key for admin settings (`emdash_enc_v1_…`), given
    // so the blog's encrypted settings stay readable.
    PEAL_BLOG_ENCRYPTION_KEY: "pass://Peal/Blog · production/PEAL_BLOG_ENCRYPTION_KEY",
    PEAL_BLOG_RESEND_API_KEY: "pass://Peal/Resend blog · production/PEAL_BLOG_RESEND_API_KEY",
  },
};

const of = (
  byStage: Readonly<Record<string, Readonly<Record<string, string>>>>,
  stage: string,
): Readonly<Record<string, string>> => byStage[stage] ?? {};

/** The stage's plain settings as a source of `Config`. */
export const PlainSettings = ConfigProvider.layerAdd(
  Effect.gen(function* () {
    const stage = yield* Stage;
    return ConfigProvider.fromEnv({ env: { ...of(plain, stage) } });
  }),
  { asPrimary: true },
);

/**
 * The stage's secrets, which Alchemy's Proton Pass provider resolves
 * through `pass-cli` (signed in with `pass-cli login`) into the stack's
 * config and nowhere else (AGENTS.md). `PEAL_POSTHOG_HOST`, an optional
 * override of PostHog's upstream host, is read from the shell alone.
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences(({ stage }) => ({
  references: of(references, stage),
}));

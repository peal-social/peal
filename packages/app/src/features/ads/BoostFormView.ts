import type { AdNetwork } from "@peal/shared/Ads";
import {
  minorUnitsToInputString,
  pealButton,
  pealCallout,
  pealCard,
  pealInput,
  pealSelect,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Option from "effect/Option";
import type { Html } from "effect/ui/html";
import { boostableTargetsOf, boostBlockerOf } from "../../state/BoostTargets.ts";
import type { SampleAdAccount, SamplePost } from "../../state/WorkspaceData.ts";
import { currencyInputStep } from "./AdAmount.ts";
import type { BoostDraft, BoostDraftField } from "./BoostDraft.ts";
import {
  defaultBoostBudget,
  evaluateBoostDraft,
  maxBoostAge,
  maxBoostDays,
  minBoostAge,
  needsDsaNames,
  parseCountries,
} from "./BoostDraft.ts";

interface BoostFormOptions<M> {
  readonly account: SampleAdAccount | undefined;
  readonly draft: BoostDraft;
  readonly nowMs: number;
  readonly onCancel: M;
  readonly onChange: (field: BoostDraftField, value: string) => M;
  readonly onConnectAdNetwork?: ((network: AdNetwork) => M) | undefined;
  readonly onOpenAccounts: M;
  readonly onSubmit: M;
  readonly post: SamplePost;
  readonly workspaceId: string;
}

const blockerId = "boost-blocker";

/** The form can't help until this is sorted out elsewhere. */
const renderBoostNotice = <M>(
  h: Html.H<M>,
  options: BoostFormOptions<M>,
  {
    action,
    body,
  }: {
    readonly action: { readonly label: string; readonly onPress: M } | null;
    readonly body: string;
  },
) =>
  pealCallout(h, {
    action: [
      action !== null &&
        pealButton(h, {
          children: [action.label],
          onPress: action.onPress,
          size: "sm",
          variant: "primary",
        }),
      pealButton(h, {
        children: ["Cancel"],
        onPress: options.onCancel,
        size: "sm",
        variant: "ghost",
      }),
    ],
    body,
    title: "Boost post",
    tone: "warning",
  });

type BoostErrors = ReturnType<typeof evaluateBoostDraft>["errors"];

/** Only a post that is on both has a choice to make. */
const renderTargetField = <M>(h: Html.H<M>, { draft, onChange, post }: BoostFormOptions<M>) => {
  const targets = boostableTargetsOf(post.publishedMetaTargets);

  return (
    targets.length > 1 &&
    pealSelect(h, {
      id: "boost-target",
      label: "Post to boost",
      onChange: (value) => onChange("socialAccountId", value),
      options: targets.map(({ platform, socialAccountId }) => ({
        label: socialPlatformMeta[platform].label,
        value: socialAccountId,
      })),
      value: draft.socialAccountId || (targets[0]?.socialAccountId ?? ""),
    })
  );
};

const renderSpendFields = <M>(
  h: Html.H<M>,
  { draft, onChange }: BoostFormOptions<M>,
  {
    account,
    errors,
  }: {
    readonly account: SampleAdAccount & { readonly currency: string };
    readonly errors: BoostErrors;
  },
) => [
  pealInput(h, {
    error: errors.dailyBudget,
    ...(account.dailyBudgetCapCents > 0
      ? {
          hint: `Up to ${minorUnitsToInputString(account.dailyBudgetCapCents, account.currency)} ${account.currency}.`,
        }
      : {}),
    id: "boost-daily-budget",
    label: `Daily budget (${account.currency})`,
    min: "0",
    onInput: (value) => onChange("dailyBudget", value),
    step: currencyInputStep(account.currency),
    type: "number",
    value: draft.dailyBudget ?? defaultBoostBudget(account.currency),
  }),
  pealInput(h, {
    error: errors.durationDays,
    id: "boost-duration",
    label: "Days to run",
    max: String(maxBoostDays),
    min: "1",
    onInput: (value) => onChange("durationDays", value),
    type: "number",
    value: draft.durationDays,
  }),
];

const renderAudienceFields = <M>(
  h: Html.H<M>,
  { draft, onChange }: BoostFormOptions<M>,
  errors: BoostErrors,
) => [
  pealInput(h, {
    error: errors.countries,
    hint: "Two-letter codes, such as US, FR.",
    id: "boost-countries",
    label: "Countries",
    onInput: (value) => onChange("countries", value),
    value: draft.countries,
  }),
  h.div.class("grid grid-cols-2 gap-4").children(
    pealInput(h, {
      error: errors.ageMin,
      id: "boost-age-min",
      label: "Youngest age",
      max: String(maxBoostAge),
      min: String(minBoostAge),
      onInput: (value) => onChange("ageMin", value),
      type: "number",
      value: draft.ageMin,
    }),
    pealInput(h, {
      error: errors.ageMax,
      hint: "65 also reaches older people.",
      id: "boost-age-max",
      label: "Oldest age",
      max: String(maxBoostAge),
      min: String(minBoostAge),
      onInput: (value) => onChange("ageMax", value),
      type: "number",
      value: draft.ageMax,
    }),
  ),
];

const renderDsaFields = <M>(
  h: Html.H<M>,
  { draft, onChange }: BoostFormOptions<M>,
  errors: BoostErrors,
) => [
  pealInput(h, {
    error: errors.dsaBeneficiary,
    hint: "The person or business the ad is for.",
    id: "boost-dsa-beneficiary",
    label: "Advertiser",
    onInput: (value) => onChange("dsaBeneficiary", value),
    value: draft.dsaBeneficiary,
  }),
  pealInput(h, {
    error: errors.dsaPayor,
    hint: "The person or business that pays for it.",
    id: "boost-dsa-payor",
    label: "Payer",
    onInput: (value) => onChange("dsaPayor", value),
    value: draft.dsaPayor,
  }),
];

const renderFields = <M>(
  h: Html.H<M>,
  options: BoostFormOptions<M>,
  account: SampleAdAccount & { readonly currency: string },
) => {
  const { draft, post } = options;
  const blocker = boostBlockerOf(post.publishedMetaTargets);
  const { errors, maybePlan } = evaluateBoostDraft(draft, { account, nowMs: options.nowMs, post });

  return h.form
    .attr("novalidate", "")
    .class("space-y-6")
    .on("submit", options.onSubmit, { preventDefault: true })
    .children(
      h.div
        .class("grid grid-cols-1 gap-4 md:grid-cols-2")
        .children(
          renderTargetField(h, options),
          renderSpendFields(h, options, { account, errors }),
          renderAudienceFields(h, options, errors),
          needsDsaNames(parseCountries(draft.countries)) && renderDsaFields(h, options, errors),
        ),
      blocker !== null &&
        h.p
          .attr("id", blockerId)
          .class("text-sm text-gray-600 dark:text-obsidian-300")
          .children(blocker),
      h.div.class("flex flex-wrap items-center justify-end gap-2").children(
        pealButton(h, {
          children: ["Cancel"],
          onPress: options.onCancel,
          size: "sm",
          variant: "ghost",
        }),
        pealButton(h, {
          ...(blocker !== null ? { ariaDescribedBy: blockerId } : {}),
          children: ["Propose boost"],
          disabled: Option.isNone(maybePlan),
          focusableWhenDisabled: true,
          size: "sm",
          type: "submit",
          variant: "primary",
        }),
      ),
    );
};

/** Everything Meta needs to boost a post. It ends in a proposal, never in an ad that runs. */
export const renderBoostForm = <M>(h: Html.H<M>, options: BoostFormOptions<M>) => {
  const { account, onConnectAdNetwork, post } = options;

  if (account === undefined) {
    return renderBoostNotice(h, options, {
      action:
        onConnectAdNetwork === undefined
          ? null
          : { label: "Connect Meta Ads", onPress: onConnectAdNetwork("meta") },
      body: `Connect a Meta Ads account under Accounts before proposing a boost for "${post.title}".`,
    });
  }

  const { currency } = account;
  if (currency === null) {
    return renderBoostNotice(h, options, {
      action: { label: "Go to Accounts", onPress: options.onOpenAccounts },
      body: `Currency unknown. Reconnect this account before proposing a boost for "${post.title}".`,
    });
  }

  return pealCard(h, {
    children: [renderFields(h, options, { ...account, currency })],
    description: `"${post.title}" on ${account.name}. An owner approves it, and the campaign starts paused.`,
    // One key for as long as the form is open, or a reload of the workspace would reset what was typed.
    key: `boost-proposal-form-${options.workspaceId}`,
    title: "Boost post",
  });
};

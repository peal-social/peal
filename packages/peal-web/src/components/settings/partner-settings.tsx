"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useFormatter, useTranslations } from "next-intl";
import type { ListedPartnerKey } from "peal-domain-access/Partner/PartnerKeys.view";
import type { Customer } from "peal-domain-access/Partner/Partnership.view";
import {
  PartnerScope,
  partnerKeyPermissions,
} from "peal-domain-access/Partner/Scope";
import { Button } from "peal-ui/components/button";
import { Checkbox } from "peal-ui/components/checkbox";
import { Label } from "peal-ui/components/label";
import { Textarea } from "peal-ui/components/textarea";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { SubmitEvent } from "react";

import type { Refusal } from "#api/refusals.ts";
import { FormField } from "#components/auth/form-field.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { InTimeZone } from "#components/notices/in-time-zone.tsx";
import { RefusalLine, useRefusalText } from "#components/refusal-line.tsx";
import {
  closePartner,
  openPartner,
  partnerKeysAtom,
  partnershipAtom,
  revokePartnerKey,
  selfServiceAtom,
  updatePartner,
} from "#partner/atoms.ts";
import { issuePartnerKey } from "#partner/issue-key.ts";
import { originsOf, originsText } from "#partner/origins.ts";
import { partnerRefusalKey } from "#partner/refusal.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";

import { CreatedKey } from "./api-keys.tsx";
import { SettingsLoadFailed, SettingsLoading } from "./settings-status.tsx";

const scopes = PartnerScope.literals;

/** A partner key as listed, with its id. */
export type PartnerKeyRow = ListedPartnerKey & { readonly id: string };

/** The keys still in force, newest first. */
export const keysInForce = (
  keys: Readonly<Record<string, ListedPartnerKey>>
): readonly PartnerKeyRow[] =>
  Object.entries(keys)
    .filter(([, key]) => key.revokedAt === null)
    .map(([id, key]) => ({ ...key, id }))
    .toSorted(
      (a, b) =>
        DateTime.toEpochMillis(b.createdAt) -
        DateTime.toEpochMillis(a.createdAt)
    );

/** A refusal's words: the partner's own where it has them, else the `Refusals` catalogue's. */
const usePartnerRefusal = () => {
  const t = useTranslations("WorkspaceSettings.partner.refusals");
  const refusalText = useRefusalText();

  return (exit: Exit.Exit<unknown, unknown>): string => {
    const key = Exit.isFailure(exit) ? partnerRefusalKey(exit.cause) : null;

    return key === null ? refusalText(exit) : t(key);
  };
};

const PartnerError = ({ message }: { readonly message: string | null }) =>
  message === null ? null : (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );

// A workspace without an account: the form that opens one, where the
// server lets its people, or who to ask.
const OpenAccount = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");

  const canOpen = AsyncResult.getOrElse(
    useAtomValue(selfServiceAtom(workspaceId)),
    () => false
  );

  const open = useAtomSet(openPartner, { mode: "promiseExit" });
  const refusal = usePartnerRefusal();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!canOpen || !mayManage) {
    return <p>{t(canOpen ? "askOwner" : "askOperator")}</p>;
  }

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      const exit = await open({ name: name.trim(), workspaceId });
      setError(Exit.isSuccess(exit) ? null : refusal(exit));
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex max-w-sm flex-col gap-4">
      <p>{t("openIntro")}</p>
      <PartnerError message={error} />
      <FormField
        id="partner-name"
        type="text"
        autoComplete="organization"
        label={t("name")}
        hint={t("nameHint")}
        value={name}
        onChange={setName}
      />
      <div>
        <Button
          type="submit"
          disabled={isPending || name.trim() === ""}
          focusableWhenDisabled
        >
          {isPending ? t("opening") : t("open")}
        </Button>
      </div>
    </form>
  );
};

/** What the account shows its customers, as the form edits it. */
export interface PartnerDetails {
  readonly name: string;
  readonly logoUrl: string | null;
  readonly accentColor: string | null;
  readonly returnOrigins: readonly string[];
}

// What the account's customers see, and where hosted pages may send them back.
const AccountForm = ({
  partner,
  workspaceId,
}: {
  readonly partner: PartnerDetails;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");
  const settings = useTranslations("Settings");
  const originsId = useId();
  const update = useAtomSet(updatePartner, { mode: "promiseExit" });
  const refusal = usePartnerRefusal();
  const [name, setName] = useState(partner.name);
  const [logoUrl, setLogoUrl] = useState(partner.logoUrl ?? "");
  const [accentColor, setAccentColor] = useState(partner.accentColor ?? "");
  const [origins, setOrigins] = useState(originsText(partner.returnOrigins));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      const exit = await update({
        accentColor: accentColor.trim() === "" ? null : accentColor.trim(),
        logoUrl: logoUrl.trim() === "" ? null : logoUrl.trim(),
        name: name.trim(),
        returnOrigins: originsOf(origins),
        workspaceId,
      });

      setError(Exit.isSuccess(exit) ? null : refusal(exit));

      if (Exit.isSuccess(exit)) {
        toast.success(t("saved"));
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex max-w-lg flex-col gap-4">
      <PartnerError message={error} />
      <FormField
        id="partner-name"
        type="text"
        autoComplete="organization"
        label={t("name")}
        hint={t("nameHint")}
        value={name}
        onChange={setName}
      />
      <FormField
        id="partner-logo"
        type="text"
        autoComplete="off"
        label={t("logo")}
        hint={t("logoHint")}
        value={logoUrl}
        onChange={setLogoUrl}
      />
      <FormField
        id="partner-accent"
        type="text"
        autoComplete="off"
        label={t("accent")}
        hint={t("accentHint")}
        value={accentColor}
        onChange={setAccentColor}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={originsId}>{t("origins")}</Label>
        <Textarea
          id={originsId}
          rows={3}
          spellCheck={false}
          aria-describedby={`${originsId}-hint`}
          value={origins}
          onChange={(event) => {
            setOrigins(event.target.value);
          }}
        />
        <p id={`${originsId}-hint`} className="text-muted-foreground text-sm">
          {t("originsHint")}
        </p>
      </div>
      <div>
        <Button
          type="submit"
          disabled={isPending || name.trim() === ""}
          focusableWhenDisabled
        >
          {isPending ? settings("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
};

// One thing a new key may do, by its name in the API.
const Choice = ({
  checked,
  disabled,
  label,
  onChange,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly onChange: (checked: boolean) => void;
}) => {
  const id = useId();

  return (
    <div className="flex items-center gap-3">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => {
          onChange(next === true);
        }}
      />
      <Label htmlFor={id}>
        <code className="font-mono text-sm">{label}</code>
      </Label>
    </div>
  );
};

const toggledIn = (
  chosen: ReadonlySet<string>,
  value: string,
  checked: boolean
): ReadonlySet<string> => {
  const next = new Set(chosen);

  if (checked) {
    next.add(value);
  } else {
    next.delete(value);
  }

  return next;
};

// A new key: its name, what it may do with the account's workspaces, and
// what it may do inside each, out of what its maker holds.
const CreateKeyForm = ({
  held,
  onCreated,
  workspaceId,
}: {
  readonly held: readonly string[];
  readonly onCreated: (key: string) => void;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");

  const offered = partnerKeyPermissions.filter((permission) =>
    held.includes(permission)
  );

  const [name, setName] = useState("");

  const [chosenScopes, setChosenScopes] = useState<ReadonlySet<string>>(
    new Set(scopes)
  );

  const [permissions, setPermissions] = useState<ReadonlySet<string>>(
    new Set(offered)
  );

  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isPending, startTransition] = useTransition();
  const refreshKeys = useAtomRefresh(partnerKeysAtom(workspaceId));

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      const issued = await issuePartnerKey(workspaceId, {
        name: name.trim(),
        permissions: offered.filter((permission) =>
          permissions.has(permission)
        ),
        scopes: scopes.filter((scope) => chosenScopes.has(scope)),
      });

      if (issued._tag === "Issued") {
        setRefusal(null);
        setName("");
        refreshKeys();
        onCreated(issued.key);
      } else {
        setRefusal(issued.refusal);
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <RefusalLine refusal={refusal} />
      <div className="max-w-sm">
        <FormField
          id="partner-key-name"
          type="text"
          autoComplete="off"
          label={t("keyName")}
          hint={t("keyNameHint")}
          value={name}
          onChange={setName}
        />
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("scopes")}</legend>
        <p className="text-muted-foreground text-sm">{t("scopesHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {scopes.map((scope) => (
            <Choice
              key={scope}
              checked={chosenScopes.has(scope)}
              disabled={isPending}
              label={scope}
              onChange={(checked) => {
                setChosenScopes((before) => toggledIn(before, scope, checked));
              }}
            />
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">{t("permissions")}</legend>
        <p className="text-muted-foreground text-sm">{t("permissionsHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {offered.map((permission) => (
            <Choice
              key={permission}
              checked={permissions.has(permission)}
              disabled={isPending}
              label={permission}
              onChange={(checked) => {
                setPermissions((before) =>
                  toggledIn(before, permission, checked)
                );
              }}
            />
          ))}
        </div>
      </fieldset>
      <div>
        <Button
          type="submit"
          disabled={isPending || name.trim() === ""}
          focusableWhenDisabled
        >
          {isPending ? t("creatingKey") : t("createKey")}
        </Button>
      </div>
    </form>
  );
};

/** One partner key: its name, how it starts, who made it, what it may do. */
export const KeyRow = ({
  mayManage,
  partnerKey,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly partnerKey: PartnerKeyRow;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");
  const format = useFormatter();
  const revoke = useAtomSet(revokePartnerKey, { mode: "promiseExit" });
  const refusal = usePartnerRefusal();
  const [isRevoking, startRevoke] = useTransition();

  const handleRevoke = () => {
    startRevoke(async () => {
      const exit = await revoke({ keyId: partnerKey.id, workspaceId });

      if (Exit.isSuccess(exit)) {
        toast.success(t("keyRevoked", { name: partnerKey.name }));
      } else {
        toast.error(refusal(exit));
      }
    });
  };

  return (
    <li className="flex flex-wrap items-start gap-4 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-medium">{partnerKey.name}</span>
        <span className="text-muted-foreground font-mono text-sm">
          {t("keyStartsWith", { start: partnerKey.start })}
        </span>
        <span className="text-muted-foreground text-sm">
          {t("keyMadeBy", { name: partnerKey.makerId })}
        </span>
        <span className="text-muted-foreground text-sm">
          {t("keyCreated", {
            created: format.dateTime(DateTime.toDate(partnerKey.createdAt), {
              dateStyle: "medium",
            }),
          })}
        </span>
        <span className="text-muted-foreground font-mono text-xs">
          {[...partnerKey.scopes, ...partnerKey.permissions].join(" ")}
        </span>
      </div>
      {mayManage ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={isRevoking}
          focusableWhenDisabled
          aria-label={t("revokeKey", { name: partnerKey.name })}
          onClick={handleRevoke}
        >
          {isRevoking ? t("revokingKey") : t("revoke")}
        </Button>
      ) : null}
    </li>
  );
};

const Keys = ({
  mayManage,
  workspaceId,
}: {
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");
  const atom = partnerKeysAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => {
      const keys = keysInForce(value?.keys ?? {});

      return keys.length === 0 ? (
        <p className="text-muted-foreground">{t("noKeys")}</p>
      ) : (
        <ul className="divide-y">
          {keys.map((partnerKey) => (
            <KeyRow
              key={partnerKey.id}
              mayManage={mayManage}
              partnerKey={partnerKey}
              workspaceId={workspaceId}
            />
          ))}
        </ul>
      );
    },
  });
};

/** The workspaces the account owns, newest first: each with its name, the partner's own id for it and its id. */
export const CustomersView = ({
  customers,
}: {
  readonly customers: Readonly<Record<string, Customer>>;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");

  const rows = Object.entries(customers).toSorted(
    ([, a], [, b]) =>
      DateTime.toEpochMillis(b.addedAt) - DateTime.toEpochMillis(a.addedAt)
  );

  return rows.length === 0 ? (
    <p className="text-muted-foreground">{t("noWorkspaces")}</p>
  ) : (
    <ul className="divide-y">
      {rows.map(([id, owned]) => (
        <li key={id} className="flex flex-col gap-1 py-3">
          <span className="font-medium">{owned.name}</span>
          <span className="text-muted-foreground text-sm">
            {t("customerLine", { externalId: owned.externalId ?? "none" })}
          </span>
          <span className="text-muted-foreground font-mono text-xs">{id}</span>
        </li>
      ))}
    </ul>
  );
};

// Closing the account, which its keys do not survive.
const CloseAccount = ({ workspaceId }: { readonly workspaceId: string }) => {
  const t = useTranslations("WorkspaceSettings.partner");
  const close = useAtomSet(closePartner, { mode: "promiseExit" });
  const refusal = usePartnerRefusal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleClose = () => {
    startTransition(async () => {
      const exit = await close({ workspaceId });
      setError(Exit.isSuccess(exit) ? null : refusal(exit));
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">{t("closeHint")}</p>
      <PartnerError message={error} />
      <div>
        <Button
          variant="destructive"
          disabled={isPending}
          focusableWhenDisabled
          onClick={handleClose}
        >
          {isPending ? t("closing") : t("close")}
        </Button>
      </div>
    </div>
  );
};

const Section = ({
  children,
  title,
}: {
  readonly children: React.ReactNode;
  readonly title: string;
}) => {
  const id = useId();

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
};

// An account, with everything its people do with it.
const Account = ({
  customers,
  held,
  mayManage,
  partner,
  workspaceId,
}: {
  readonly customers: Readonly<Record<string, Customer>>;
  readonly held: readonly string[];
  readonly mayManage: boolean;
  readonly partner: PartnerDetails;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("WorkspaceSettings.partner");
  const [created, setCreated] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-8">
      <Section title={t("accountTitle")}>
        {mayManage ? (
          <AccountForm partner={partner} workspaceId={workspaceId} />
        ) : (
          <p>{partner.name}</p>
        )}
      </Section>
      <Section title={t("keysTitle")}>
        <p className="text-muted-foreground text-sm">{t("keysHint")}</p>
        {created === null ? null : (
          <CreatedKey
            apiKey={created}
            onDone={() => {
              setCreated(null);
            }}
          />
        )}
        <Keys mayManage={mayManage} workspaceId={workspaceId} />
        {mayManage ? (
          <CreateKeyForm
            held={held}
            workspaceId={workspaceId}
            onCreated={setCreated}
          />
        ) : null}
      </Section>
      <Section title={t("workspacesTitle")}>
        <CustomersView customers={customers} />
      </Section>
      {mayManage ? (
        <Section title={t("closeTitle")}>
          <CloseAccount workspaceId={workspaceId} />
        </Section>
      ) : null}
    </div>
  );
};

const Loaded = ({
  held,
  mayManage,
  workspaceId,
}: {
  readonly held: readonly string[];
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const atom = partnershipAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) =>
      value?._tag === "Open" ? (
        <Account
          key={workspaceId}
          customers={value.customers}
          held={held}
          mayManage={mayManage}
          partner={value}
          workspaceId={workspaceId}
        />
      ) : (
        <OpenAccount mayManage={mayManage} workspaceId={workspaceId} />
      ),
  });
};

/**
 * A workspace's partner account: opening it where the server lets its
 * people, what its customers see of it, where hosted pages send them
 * back, its keys and the workspaces it owns. `held` is what the member
 * holds here, which a key they make never exceeds.
 */
export const PartnerSettings = ({
  held,
  mayManage,
  workspaceId,
}: {
  readonly held: readonly string[];
  readonly mayManage: boolean;
  readonly workspaceId: string;
}) => {
  const hydrated = useHydrated();

  return hydrated ? (
    <InTimeZone timeZone={browserTimeZone()}>
      <Loaded held={held} mayManage={mayManage} workspaceId={workspaceId} />
    </InTimeZone>
  ) : (
    <SettingsLoading />
  );
};

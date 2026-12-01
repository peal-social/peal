"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "peal-ui/components/input-group";
import { Label } from "peal-ui/components/label";
import { useMemo, useState, useTransition } from "react";
import type { ChangeEvent, SubmitEvent } from "react";

import type { Refusal } from "#api/refusals.ts";
import { chooseWorkspace } from "#auth/choose-workspace.ts";
import { FormField } from "#components/auth/form-field.tsx";
import { RefusalLine, refusalOfExit } from "#components/refusal-line.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { useMounted } from "#posts/use-mounted.ts";
import { setupChannelsPath } from "#shell/workspace-path.ts";
import { createWorkspace, newWorkspaceId } from "#workspaces/atoms.ts";
import {
  createRefusalOf,
  slugAvailabilityOf,
  suggestedSlugOf,
} from "#workspaces/new-workspace.ts";
import type { SlugAvailability } from "#workspaces/new-workspace.ts";

// The refusal's tag of a failed creation, which says whether the address
// was taken.
const tagOf = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  const refusal = refusalOfExit(exit);

  return refusal?._tag === "Refused" ? refusal.key : undefined;
};

// Whether `slug` may be asked for: one the web app cannot route is
// refused without asking; any other is the model's to refuse, as nothing
// answers whether a slug is free before the workspace is made.
const useSlugAvailability = (slug: string): SlugAvailability =>
  slugAvailabilityOf(slug, { answer: "unknown", slug });

/**
 * Creates a workspace the user owns, then opens it: its name and its
 * address, both offered (`initialName`, the address from its words) and
 * both the person's to replace. The address follows the name until the
 * person writes one, and is checked as it changes: one another workspace
 * holds, while still the one offered, gets a few random letters at its
 * end, and so does one another workspace took between the check and
 * Create, which is then tried again once (`createRefusalOf`); one the
 * person wrote is said taken under the address. The workspace made
 * becomes the session's active one.
 */
export const CreateWorkspaceForm = ({
  initialName = "",
}: {
  readonly initialName?: string;
}) => {
  const t = useTranslations("AppPage");
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [written, setWritten] = useState<string | null>(null);
  const [error, setError] = useState<Refusal | null>(null);
  // The offered address takes the spare letters once another workspace
  // took its words under Create, until the name changes.
  const [spareNeeded, setSpareNeeded] = useState(false);
  // The address Create was last refused as taken.
  const [refused, setRefused] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  // The few random letters an offered address takes when its words are
  // another workspace's, or a word the web app keeps.
  const spare = useMemo(() => crypto.randomUUID().slice(0, 4), []);
  const create = useAtomSet(createWorkspace, { mode: "promiseExit" });
  // The workspace's id, made once, so trying again makes the same one.
  const workspaceId = useMemo(() => newWorkspaceId(), []);
  const words = suggestedSlugOf(name, null);
  const wordsAvailability = useSlugAvailability(words);

  const wordsUnusable =
    words !== "" &&
    (wordsAvailability === "taken" || wordsAvailability === "invalid");

  const slug = (
    written ??
    (wordsUnusable || spareNeeded ? suggestedSlugOf(name, spare) : words)
  ).trim();

  const checkedAvailability = useSlugAvailability(slug);
  const availability = refused === slug ? "taken" : checkedAvailability;
  const named = name.trim();
  // The address's start, as the browser has Peal open, once hydrated.
  const host = useMounted() ? globalThis.location.host : "";

  const handleName = (value: string) => {
    setName(value);
    setSpareNeeded(false);
  };

  // What to do once Create is refused for `tried`.
  const refusalOf = (code: string | undefined, tried: string) =>
    createRefusalOf({ code, name, spare, tried, written: written !== null });

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    startTransition(async () => {
      let tried = slug;

      // A lost answer is sent again with the same command id, and the same
      // workspace id: it is made once.
      const asked = { name: named, slug: tried, workspaceId };

      let result = await create(
        error?._tag === "Unknown"
          ? { ...asked, commandId: error.commandId }
          : asked
      );

      // The offered address another workspace took: once more, with the
      // spare letters.
      if (Exit.isFailure(result)) {
        const refusal = refusalOf(tagOf(result), tried);

        if (refusal.kind === "retry") {
          setSpareNeeded(true);
          tried = refusal.slug;
          result = await create({ ...asked, slug: tried });
        }
      }

      if (Exit.isSuccess(result)) {
        // The session keeps it active, so `/` opens it next.
        chooseWorkspace(workspaceId);
        setError(null);
        // Its second setup step, connecting its channels: a member who may
        // not connect any is sent on to the workspace's home from there.
        router.push(setupChannelsPath(workspaceId));
        router.refresh();
      } else if (refusalOf(tagOf(result), tried).kind === "form") {
        setError(refusalOfExit(result));
      } else {
        setError(null);
        setRefused(tried);
      }
    });
  };

  const handleAddress = (event: ChangeEvent<HTMLInputElement>) => {
    setWritten(event.target.value);
  };

  // Only what stops the workspace being made is said under the address.
  const problem =
    availability === "taken" || (availability === "invalid" && slug !== "")
      ? t(`address.${availability}`, { slug })
      : null;

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-5"
      data-create-workspace=""
    >
      <RefusalLine refusal={error} />
      <FormField
        id="workspace-name"
        type="text"
        autoComplete="organization"
        label={t("workspaceName")}
        value={name}
        onChange={handleName}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="workspace-address">{t("address.label")}</Label>
        <InputGroup>
          <InputGroupAddon variant="segment">
            <InputGroupText>{`${host}/`}</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            id="workspace-address"
            name="workspace-address"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={slug}
            onChange={handleAddress}
            aria-invalid={problem === null ? undefined : true}
            aria-describedby={
              problem === null ? undefined : "workspace-address-problem"
            }
            required
          />
        </InputGroup>
        {problem === null ? null : (
          <p
            id="workspace-address-problem"
            className="text-destructive text-xs"
          >
            {problem}
          </p>
        )}
      </div>
      <Button
        type="submit"
        disabled={
          isPending ||
          named === "" ||
          !(availability === "free" || availability === "unknown")
        }
        focusableWhenDisabled
      >
        {isPending ? t("creating") : t("create")}
      </Button>
    </form>
  );
};

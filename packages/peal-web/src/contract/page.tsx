import { Option, Schema } from "effect";
import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { Alert, AlertDescription } from "peal-ui/components/alert";

import { currentUserOrNone } from "#auth/session.ts";
import { ContractConfirmation } from "#components/contract/contract-confirmation.tsx";
import { ContractFunction } from "#components/contract/contract-function.tsx";

import type { FunctionKind } from "./form.ts";
import { contractFunctions } from "./functions.ts";

const decodeText = Schema.decodeUnknownOption(Schema.NonEmptyString);

/** The `workspace` of a page's query, when it names one. */
export const workspaceOf = (
  query: Readonly<Record<string, string | string[] | undefined>>
): string | null => decodeText(query["workspace"]).pipe(Option.getOrNull);

/** The `token` of the confirmation page's query, when it holds one. */
export const tokenOf = (
  query: Readonly<Record<string, string | string[] | undefined>>
): string | null => decodeText(query["token"]).pipe(Option.getOrNull);

/**
 * The page of a contract function, for anyone: its title under the words
 * the law gives the function (Code de la consommation L215-1-1 and
 * L221-21), what it does, and its rubrics, prefilled for someone signed
 * in. `workspaceId` is the paying workspace the billing page sent a member
 * here for: their request then goes in their own session, which the
 * billing model judges. Staff acting as someone get the plain form: they
 * end no contract in a member's name. A server that does not bill has no
 * contract to end, and says so.
 */
export const ContractFunctionPage = async ({
  kind,
  workspaceId,
}: {
  readonly kind: FunctionKind;
  readonly workspaceId: string | null;
}) => {
  // Read at request time: the server's settings and the visitor's session.
  await connection();

  const t = await getTranslations("Contract");
  const name = kind === "cancellation" ? "cancel" : "withdraw";
  const functions = await contractFunctions();
  const visitor = await currentUserOrNone();

  const me = visitor.pipe(
    Option.filter(({ impersonatedBy }) => impersonatedBy === null)
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          {t(`${name}.title`)}
        </h1>
        <p className="text-muted-foreground">{t(`${name}.description`)}</p>
      </div>
      {functions.enabled ? (
        <ContractFunction
          kind={kind}
          captchaSiteKey={functions.turnstileSiteKey}
          workspaceId={workspaceId}
          signedIn={Option.match(me, {
            onNone: () => null,
            onSome: ({ user }) => ({ email: user.email, name: user.name }),
          })}
        />
      ) : (
        <Alert>
          <AlertDescription>{t("errors.notEnabled")}</AlertDescription>
        </Alert>
      )}
    </div>
  );
};

/** The page the link emailed to a request's address opens. Nobody signs in for it. */
export const ContractRequestPage = async ({
  token,
}: {
  readonly token: string | null;
}) => {
  await connection();

  const t = await getTranslations("Contract.confirmation");

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <ContractConfirmation token={token} />
    </div>
  );
};

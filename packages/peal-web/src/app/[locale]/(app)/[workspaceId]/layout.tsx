import { Effect, Option } from "effect";
import type { Metadata } from "next";
import { Suspense } from "react";

import { currentUserOrNone } from "#auth/session.ts";
import { contactUrlConfig } from "#billing/terms.ts";
import { AccountMenu } from "#components/account-menu.tsx";
import { PlainFrame } from "#components/app-shell.tsx";
import { KnownWorkspaceShell } from "#components/shell/known-workspace-shell.tsx";
import { SupportLauncher } from "#components/shell/support-launcher.tsx";
import { TwoStepRefusalWatch } from "#components/two-step/refusal-watch.tsx";
import { TwoStepRequiredNotice } from "#components/two-step/required-notice.tsx";
import { TwoStepTurnOnHere } from "#components/two-step/turn-on-here.tsx";
import { accountLanguageOf } from "#i18n/account-language.ts";
import { toAccountLanguage } from "#i18n/to-account-language.ts";
import { docsUrlConfig } from "#shell/docs-url.ts";
import { supportChatConfig } from "#shell/support-chat.ts";
import { membershipOf } from "#workspaces/membership.ts";

// Around every page of a workspace: its frame (the sidebar, the panel's
// header and the bottom bar), or the notice a member whose account lacks
// the two-step verification the workspace requires sees instead of any of
// it. `workspaceId` is the address's segment, the workspace's id: the
// access model's `Members` view, read with the visitor's cookie, says
// whether they are a member and in which role. Each page still decides
// what it shows; someone who is not a member gets the page's own answer,
// in the app's plain frame.
// Each page's title is followed by the workspace's name: "Members · Client
// A", so tabs of several workspaces tell apart.
export const generateMetadata = async ({
  params,
}: LayoutProps<"/[locale]/[workspaceId]">): Promise<Metadata> => {
  const { workspaceId } = await params;
  const me = await currentUserOrNone();

  if (Option.isNone(me)) {
    return {};
  }

  const workspace = await membershipOf(workspaceId, me.value.user.id);

  return Option.match(workspace, {
    onNone: () => ({}),
    onSome: ({ name }) => ({
      title: { default: name, template: `%s · ${name}` },
    }),
  });
};

const WorkspaceLayout = async ({
  children,
  params,
}: LayoutProps<"/[locale]/[workspaceId]">) => {
  const { locale, workspaceId } = await params;
  const me = await currentUserOrNone();

  // A page shown in another language than the account's goes to it first,
  // from the address the proxy hands on, when it is this workspace's.
  await toAccountLanguage(me, locale, [workspaceId]);

  const workspace = Option.isNone(me)
    ? Option.none()
    : await membershipOf(workspaceId, me.value.user.id);

  // No language switcher for someone whose account's language decides the
  // page (`toAccountLanguage`).
  const languageSwitcher = Option.isNone(
    me.pipe(Option.flatMap(accountLanguageOf))
  );

  if (Option.isNone(me) || Option.isNone(workspace)) {
    return (
      <PlainFrame languageSwitcher={languageSwitcher}>{children}</PlainFrame>
    );
  }

  if (workspace.value.twoStepRequired && !me.value.user.twoStepEnabled) {
    return (
      <PlainFrame languageSwitcher={languageSwitcher}>
        <TwoStepRequiredNotice action={<TwoStepTurnOnHere />} />
      </PlainFrame>
    );
  }

  const [contactUrl, docsUrl, supportWebsite] = await Promise.all([
    Effect.runPromise(contactUrlConfig),
    Effect.runPromise(docsUrlConfig),
    Effect.runPromise(supportChatConfig),
  ]);

  const { user } = me.value;

  // The support chat, never while staff act as someone: it would name
  // them as the person they act for. Unsigned: the server signs no
  // identity for it yet.
  const supportChat =
    supportWebsite === null || me.value.impersonatedBy !== null ? null : (
      <SupportLauncher
        locale={locale}
        person={{
          email: user.email,
          emailSignature: undefined,
          name: user.name,
          userId: user.id,
          workspaceId,
        }}
        websiteId={supportWebsite}
      />
    );

  return (
    <KnownWorkspaceShell
      actions={
        <Suspense fallback={null}>
          <AccountMenu
            supportChat={supportChat !== null}
            workspaceSlug={workspaceId}
          />
        </Suspense>
      }
      current={{
        id: workspaceId,
        members: workspace.value.members,
        name: workspace.value.name,
        slug: workspace.value.slug,
      }}
      docsUrl={docsUrl}
      permissions={workspace.value.permissions}
      supportChat={supportChat}
      supportUrl={contactUrl}
      userId={user.id}
    >
      <TwoStepRefusalWatch />
      {children}
    </KnownWorkspaceShell>
  );
};

export default WorkspaceLayout;

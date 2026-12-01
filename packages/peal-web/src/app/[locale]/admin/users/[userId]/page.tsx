import { Effect, Option } from "effect";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { buttonVariants } from "peal-ui/components/button";

import { StaffRefused } from "#api/staff.ts";
import { currentUser } from "#auth/session.ts";
import { Instant } from "#components/staff/instant.tsx";
import { Fact, Section } from "#components/staff/section.tsx";
import { StaffEntriesView } from "#components/staff/staff-entries.tsx";
import { UserActions } from "#components/staff/user-actions.tsx";
import { Link } from "#i18n/navigation.ts";
import { routing } from "#i18n/routing.ts";
import { staffEntries } from "#staff/reads.ts";
import { holdsRole } from "#staff/roles.ts";
import { staffRead } from "#staff/server.ts";
import { userOf } from "#staff/users.ts";

// One account, as staff read it when its person asks for help: who they
// are, how they sign in, two-step verification, a ban, the sessions open,
// the workspaces they are in, and what staff did to it; and what staff do
// to it: ban it or lift the ban, and act as it.
const UserPage = async ({
  params,
}: PageProps<"/[locale]/admin/users/[userId]">) => {
  const { locale, userId } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  const { done, user } = await staffRead((target) =>
    Effect.all({
      done: staffEntries(target, { targetId: userId }, undefined),
      user: userOf(target, userId).pipe(
        Effect.catchIf(
          (failure): failure is StaffRefused =>
            failure instanceof StaffRefused && failure.tag === "UserNotFound",
          () => Effect.succeed(null)
        )
      ),
    })
  );

  if (user === null) {
    notFound();
  }

  const t = await getTranslations("Staff.users");
  const actions = await getTranslations("Staff.accountActions");
  const visitor = await currentUser();
  const self = Option.exists(visitor, (me) => me.user.id === user.userId);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div>
          <Link
            href="/admin/users"
            className={buttonVariants({ size: "sm", variant: "link" })}
          >
            {t("back")}
          </Link>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">
          {user.name ?? user.userId}
        </h1>
        <p className="text-muted-foreground">{user.email ?? ""}</p>
      </div>
      <Section title={t("accountTitle")}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Fact label={t("id")}>
            <code className="font-mono">{user.userId}</code>
          </Fact>
          <Fact label={t("confirmed")}>
            {t("yesNo", { value: String(user.emailVerified) })}
          </Fact>
          <Fact label={t("signInMethods")}>
            {user.signInMethods.join(", ")}
          </Fact>
          <Fact label={t("twoStep")}>
            {t("yesNo", { value: String(user.twoStepEnabled) })}
          </Fact>
          <Fact label={t("sessions")}>{user.openSessions}</Fact>
          <Fact label={t("role")}>{user.role ?? t("noRole")}</Fact>
          {user.createdAt === null ? null : (
            <Fact label={t("created")}>
              <Instant value={user.createdAt} />
            </Fact>
          )}
          {user.banned ? (
            <Fact label={t("banned")}>
              {user.banReason ?? ""}
              {user.banExpiresAt === null ? null : (
                <>
                  {" · "}
                  <Instant value={user.banExpiresAt} />
                </>
              )}
            </Fact>
          ) : null}
        </dl>
      </Section>
      <Section title={actions("title")}>
        <UserActions
          banned={user.banned}
          name={user.name ?? user.email ?? user.userId}
          self={self}
          staff={holdsRole(user.role, "admin")}
          userId={user.userId}
        />
      </Section>
      <Section title={t("workspacesTitle")}>
        {user.workspaces.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noWorkspace")}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {user.workspaces.map((workspace) => (
              <li
                key={workspace.workspaceId}
                className="flex justify-between gap-2 px-4 py-2 text-sm"
              >
                <Link
                  href={`/admin/workspaces/${encodeURIComponent(workspace.workspaceId)}`}
                  className="underline underline-offset-4"
                >
                  {workspace.name}
                </Link>
                <span className="text-muted-foreground">{workspace.role}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("auditTitle")}>
        <StaffEntriesView entries={done.entries} />
      </Section>
    </div>
  );
};

export default UserPage;

import type { Html } from "effect/ui/html";
import type { SessionUser } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { StaffBillingAccountsPage, StaffContractRequestsPage } from "#pages/staff/billing.ts";
import { StaffLegalPage } from "#pages/staff/legal.ts";
import { StaffAuditPage, StaffRateLimitsPage, StaffSystemPage } from "#pages/staff/operations.ts";
import { isStaffUser, staffShell } from "#pages/staff/shell.ts";
import {
  StaffShortLinksPage,
  StaffUsersPage,
  StaffWorkspacesPage,
} from "#pages/staff/workspaces.ts";

// ---------------------------------------------------------------------------
// Unified Staff Console Entry Point (replaces legacy renderStaffPage shell)
// ---------------------------------------------------------------------------

export type StaffSection =
  | { readonly _tag: "System" }
  | {
      readonly _tag: "Workspaces";
      readonly after?: string | undefined;
      readonly workspaceId: string | null;
    }
  | {
      readonly _tag: "Users";
      readonly after?: string | undefined;
      readonly query: string;
      readonly userId?: string | null | undefined;
    }
  | { readonly _tag: "ShortLinks"; readonly code: string | null }
  | { readonly _tag: "BillingAccounts"; readonly customerId?: string | null | undefined }
  | { readonly _tag: "ContractRequests" }
  | {
      readonly _tag: "Audit";
      readonly after?: string | undefined;
      readonly staffId?: string | undefined;
      readonly targetId?: string | undefined;
    }
  | { readonly _tag: "RateLimits" }
  | { readonly _tag: "Legal"; readonly after?: string | undefined };

export const renderStaffConsole = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly onSignOut?: Msg;
    readonly section: StaffSection;
    readonly user: SessionUser | null;
  },
) => {
  const tr = createTranslator(options.locale);

  if (!isStaffUser(options.user)) {
    return plainFrame(
      h,
      { locale: options.locale, path: "/admin", title: tr.t("NotFoundPage.title") },
      h.p.class("text-sm text-muted-foreground").children(tr.t("NotFoundPage.description")),
    );
  }

  const { locale, onSignOut, section, user } = options;
  const signOutOpt = onSignOut === undefined ? {} : { onSignOut };

  switch (section._tag) {
    case "System": {
      return staffShell(
        h,
        { ...signOutOpt, locale, pathname: "/admin", title: tr.t("Staff.nav.system"), user },
        StaffSystemPage(h, { key: "staff-system", props: { locale } }),
      );
    }

    case "Workspaces": {
      return staffShell(
        h,
        {
          ...signOutOpt,
          locale,
          pathname: "/admin/workspaces",
          title: tr.t("Staff.nav.workspaces"),
          user,
        },
        StaffWorkspacesPage(h, {
          key: `staff-workspaces-${section.workspaceId ?? "index"}`,
          props: { initialWorkspaceId: section.workspaceId, locale },
        }),
      );
    }

    case "Users": {
      return staffShell(
        h,
        { ...signOutOpt, locale, pathname: "/admin/users", title: tr.t("Staff.nav.users"), user },
        StaffUsersPage(h, {
          key: `staff-users-${section.userId ?? "index"}-${section.after ?? "0"}`,
          props: {
            ...(section.after === undefined ? {} : { initialAfter: section.after }),
            initialQuery: section.query,
            ...(section.userId === undefined || section.userId === null
              ? {}
              : { initialUserId: section.userId }),
            locale,
          },
        }),
      );
    }

    case "ShortLinks": {
      return staffShell(
        h,
        {
          ...signOutOpt,
          locale,
          pathname: "/admin/short-links",
          title: tr.t("Staff.nav.shortLinks"),
          user,
        },
        StaffShortLinksPage(h, {
          key: `staff-short-links-${section.code ?? "index"}`,
          props: { initialCode: section.code, locale },
        }),
      );
    }

    case "BillingAccounts": {
      return staffShell(
        h,
        {
          ...signOutOpt,
          locale,
          pathname: "/admin/billing-accounts",
          title: tr.t("Staff.nav.billingAccounts"),
          user,
        },
        StaffBillingAccountsPage(h, {
          key: `staff-billing-accounts-${section.customerId ?? "index"}`,
          props: {
            ...(section.customerId === undefined || section.customerId === null
              ? {}
              : { initialCustomerId: section.customerId }),
            locale,
          },
        }),
      );
    }

    case "ContractRequests": {
      return staffShell(
        h,
        {
          ...signOutOpt,
          locale,
          pathname: "/admin/contract-requests",
          title: tr.t("Staff.nav.contractRequests"),
          user,
        },
        StaffContractRequestsPage(h, { key: "staff-contract-requests", props: { locale } }),
      );
    }

    case "Audit": {
      return staffShell(
        h,
        { ...signOutOpt, locale, pathname: "/admin/audit", title: tr.t("Staff.nav.audit"), user },
        StaffAuditPage(h, {
          key: `staff-audit-${section.staffId ?? ""}-${section.targetId ?? ""}`,
          props: {
            ...(section.staffId === undefined ? {} : { initialStaffId: section.staffId }),
            ...(section.targetId === undefined ? {} : { initialTargetId: section.targetId }),
            locale,
          },
        }),
      );
    }

    case "RateLimits": {
      return staffShell(
        h,
        {
          ...signOutOpt,
          locale,
          pathname: "/admin/rate-limits",
          title: tr.t("Staff.nav.rateLimits"),
          user,
        },
        StaffRateLimitsPage(h, { key: "staff-rate-limits", props: { locale } }),
      );
    }

    case "Legal": {
      return staffShell(
        h,
        { ...signOutOpt, locale, pathname: "/admin/legal", title: tr.t("Staff.nav.legal"), user },
        StaffLegalPage(h, { key: "staff-legal", props: { locale } }),
      );
    }
  }
};

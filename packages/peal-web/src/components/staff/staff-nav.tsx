"use client";

import { useTranslations } from "next-intl";

import { Link, usePathname } from "#i18n/navigation.ts";

// What the console reads and does: the server's health, a workspace
// (members, billing, webhooks, free tier), accounts, short links, money
// owed back, the requests to cancel or withdraw left open, the staff's
// audit log, and the API's rate limits.
const sections = [
  { href: "/admin", key: "system" },
  { href: "/admin/workspaces", key: "workspaces" },
  { href: "/admin/users", key: "users" },
  { href: "/admin/short-links", key: "shortLinks" },
  { href: "/admin/billing-accounts", key: "billingAccounts" },
  { href: "/admin/contract-requests", key: "contractRequests" },
  { href: "/admin/audit", key: "audit" },
  { href: "/admin/rate-limits", key: "rateLimits" },
] as const;

// For staff who hold the legal role only: the page answers 404 to others.
const legalSection = { href: "/admin/legal", key: "legal" } as const;

// Whether a section holds the page open: the system its page alone, the
// others with the pages below them.
const isOpen = (href: string, pathname: string): boolean =>
  href === "/admin"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);

// The staff console's sections, the one open marked as current, with the
// legal requests for those who answer them.
export const StaffNav = ({ legal }: { readonly legal: boolean }) => {
  const t = useTranslations("Staff.nav");
  const pathname = usePathname();
  const shown = legal ? [...sections, legalSection] : sections;

  return (
    <nav aria-label={t("label")} className="border-b">
      <ul className="flex flex-wrap gap-6 text-sm">
        {shown.map(({ href, key }) => (
          <li key={key}>
            <Link
              href={href}
              aria-current={isOpen(href, pathname) ? "page" : undefined}
              className="text-muted-foreground hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground -mb-px inline-block border-b-2 border-transparent pb-2"
            >
              {t(key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
};

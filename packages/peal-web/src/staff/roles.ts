/**
 * Whether an account's roles, as Better Auth keeps them (comma-separated,
 * `admin,legal`), hold `role`: `admin` makes staff, `legal` with it an
 * officer who answers authorities' requests.
 */
export const holdsRole = (roles: string | null, role: string): boolean =>
  (roles ?? "").split(",").some((held) => held.trim() === role);

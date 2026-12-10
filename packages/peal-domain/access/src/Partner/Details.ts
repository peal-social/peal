import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

// What a partner's customers see of it on the hosted pages (its name, its
// logo, an accent line) and where those pages may send them back. Each
// value is checked here, never adjusted: a partner chooses another.

export const maxNameLength = 80;
export const maxLogoUrlLength = 2048;
export const maxReturnOrigins = 20;
export const maxExternalIdLength = 255;

/** A partner account's name, as its customers read it: one line, 1 to 80 characters. */
export const PartnerName = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxNameLength),
  Schema.isPattern(/^[^\p{Cc}]*$/u),
);

/** The partner's own id for one of its customers' workspaces: 1 to 255 characters. */
export const ExternalId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxExternalIdLength),
);

/** Which value was refused, and why. */
export const Problem = Schema.Struct({
  field: Schema.Literals(["logoUrl", "accentColor", "returnOrigins", "connectOrigin"]),
  reason: Schema.Literals([
    "malformed",
    "notHttps",
    "lowContrast",
    "credentials",
    "notAnOrigin",
    "tooMany",
  ]),
});
export type Problem = typeof Problem.Type;

/**
 * The least contrast the accent line keeps with every surface it is drawn
 * on: 3:1, WCAG 2's non-text contrast (1.4.11). Peal is light only: the
 * card and the page around it.
 */
export const minAccentContrast = 3;
const surfaces = ["#FFFFFF", "#FAFAF9"] as const;
const hexColour = /^#[0-9A-F]{6}$/u;

const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const luminanceOf = (colour: string): number => {
  const channel = (start: number) => linear(Number.parseInt(colour.slice(start, start + 2), 16));
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};

/** WCAG 2's contrast ratio of two `#RRGGBB` colours, from 1 to 21. */
export const contrastRatio = (first: string, second: string): number => {
  const [lighter = 0, darker = 0] = [luminanceOf(first), luminanceOf(second)].toSorted(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
};

/** The accent colour as kept: `#RRGGBB` in capitals, clearing the contrast on every surface. */
export const accentOf = (input: string): Result.Result<string, Problem> => {
  const colour = input.trim().toUpperCase();
  if (!hexColour.test(colour)) return Result.fail({ field: "accentColor", reason: "malformed" });
  return surfaces.every((surface) => contrastRatio(colour, surface) >= minAccentContrast)
    ? Result.succeed(colour)
    : Result.fail({ field: "accentColor", reason: "lowContrast" });
};

// The hosts that name this machine, where plain HTTP is taken so a partner
// tries the flow against its development server.
const loopback: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const urlOf = (input: string, field: Problem["field"]): Result.Result<URL, Problem> => {
  if (input.length > maxLogoUrlLength || !URL.canParse(input))
    return Result.fail({ field, reason: "malformed" });
  const url = new URL(input);
  if (url.hostname.includes("*")) return Result.fail({ field, reason: "malformed" });
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.has(url.hostname))) {
    return Result.fail({ field, reason: "notHttps" });
  }
  if (url.username !== "" || url.password !== "")
    return Result.fail({ field, reason: "credentials" });
  return Result.succeed(url);
};

/** The logo as kept: an HTTPS address (plain HTTP on this machine), without credentials. */
export const logoOf = (input: string): Result.Result<string, Problem> =>
  Result.map(urlOf(input.trim(), "logoUrl"), (url) => url.href);

/**
 * The origins as kept: each one an HTTPS origin (plain HTTP on this
 * machine), scheme, host and port only, as browsers write them; twenty at
 * most, without repeats. A return address is taken only when its origin
 * is one of these, exactly.
 */
export const originsOf = (
  inputs: ReadonlyArray<string>,
): Result.Result<ReadonlyArray<string>, Problem> => {
  const kept: Array<string> = [];
  for (const input of inputs) {
    const parsed = urlOf(input.trim(), "returnOrigins");
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
    const { pathname, search, hash, origin } = parsed.success;
    if ((pathname !== "/" && pathname !== "") || search !== "" || hash !== "") {
      return Result.fail({ field: "returnOrigins", reason: "notAnOrigin" });
    }
    if (!kept.includes(origin)) kept.push(origin);
  }
  return kept.length > maxReturnOrigins
    ? Result.fail({ field: "returnOrigins", reason: "tooMany" })
    : Result.succeed(kept);
};

/** A partner's custom connect domain origin: an HTTPS origin (or loopback in dev), with no path, query, hash, or credentials. */
export const connectOriginOf = (input: string): Result.Result<string, Problem> => {
  const parsed = urlOf(input.trim(), "connectOrigin");
  if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
  const { pathname, search, hash, origin } = parsed.success;
  if ((pathname !== "/" && pathname !== "") || search !== "" || hash !== "") {
    return Result.fail({ field: "connectOrigin", reason: "notAnOrigin" });
  }
  return Result.succeed(origin);
};

/** Normalized lowercase hostname of a validated connect origin (e.g. `connect.example.com`). */
export const connectHostOf = (origin: string): string => new URL(origin).hostname.toLowerCase();

/** Whether `returnUrl` goes to one of the origins registered, exactly. */
export const allowsReturnTo = (registered: ReadonlyArray<string>, returnUrl: string): boolean =>
  URL.canParse(returnUrl) && registered.includes(new URL(returnUrl).origin);

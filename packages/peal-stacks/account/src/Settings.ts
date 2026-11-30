import { isIPv4, isIPv6 } from "node:net";

import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * What the Account stack makes, all of it public: the domain, the
 * short-link domain, the names of the records and of the owner's policy.
 * The secrets (the owner's address, the uptime server's addresses) are
 * {@link AccountSecrets}, read with `Config`; the account id comes from the
 * Alchemy profile that deploys, never from here.
 */
export interface AccountSettings {
  /** The zone Peal's host names live in (peal.social). */
  readonly domain: string;
  /** The short links' own zone (peal.link). */
  readonly linkDomain: string;
  /** The owner's first name, in the name of the policy that lets them in. */
  readonly ownerName: string;
  /**
   * The addresses on the domain Email Routing forwards to the owner's
   * mailbox, by their local part.
   */
  readonly forwardedLocals: ReadonlyArray<string>;
  /**
   * The uptime server's name and its status page's, first-level labels of
   * the domain (the Ansible project's uptime_hostname and
   * uptime_status_hostname).
   */
  readonly uptime: {
    readonly hostname: string;
    readonly statusHostname: string;
  };
  /**
   * The DID of Peal's Bluesky account, whose handle is the domain itself:
   * the `_atproto` record. Unset, none is made.
   */
  readonly blueskyDid: string | undefined;
  /**
   * What outside services read on the bare domain to check that Peal owns
   * it, by who asked: one TXT record each.
   */
  readonly domainVerifications: Readonly<Record<string, string>>;
  /**
   * How long Cloudflare's edge keeps a resized image of the blog, in
   * seconds: a day. EmDash overwrites a replaced image under the same key,
   * with no hash in its URLs (packages/peal-blog, "Purging an image").
   */
  readonly blogImageEdgeTtl: number;
}

/**
 * The account's settings. Everything here was already public in the Pulumi
 * stack's file; nothing secret belongs here.
 */
export const accountSettings: AccountSettings = {
  domain: "peal.social",
  linkDomain: "peal.link",
  ownerName: "Maxime",
  forwardedLocals: [
    "developers",
    "hello",
    "maxime",
    "notifications",
    "sandbox",
    "security",
  ],
  uptime: { hostname: "uptime", statusHostname: "status" },
  blueskyDid: "did:plc:jttprfxjasemw7ebuk7g4pp4",
  domainVerifications: {
    google:
      "google-site-verification=0gyfRTApb84oQ70oMMZwW_NdQOU15S0fvTqQ8Xl0pOs",
    tiktok:
      "tiktok-developers-site-verification=uaLiK7ir8LCIzfP1Q6gwHzDtMsCn2L8x",
  },
  blogImageEdgeTtl: 86_400,
};

/**
 * What the Account stack reads as secrets: the owner's address, which the
 * owner's policy lets in and Email Routing forwards to, and the uptime
 * server's addresses, kept out of Git.
 */
export interface AccountSecrets {
  readonly ownerEmail: string;
  readonly uptimeIpv4: string;
  readonly uptimeIpv6: string | undefined;
}

const Ipv4Schema = Schema.String.check(
  Schema.makeFilter((address) => isIPv4(address))
);
const Ipv6Schema = Schema.String.check(
  Schema.makeFilter((address) => isIPv6(address))
);

/**
 * The secrets, from the stack's `secrets` providers: `.env` (Git-ignored)
 * or the process environment, which the password manager's command line
 * fills. `PEAL_UPTIME_IPV6` is optional: set it when the uptime server's
 * web server answers on it.
 */
export const readAccountSecrets = Effect.gen(function* () {
  const ownerEmail = yield* Config.NonEmptyString("PEAL_OWNER_EMAIL");
  const uptimeIpv4 = yield* Config.schema(Ipv4Schema, "PEAL_UPTIME_IPV4");
  const uptimeIpv6 = yield* Config.option(
    Config.schema(Ipv6Schema, "PEAL_UPTIME_IPV6")
  );

  return {
    ownerEmail,
    uptimeIpv4,
    uptimeIpv6: Option.getOrUndefined(uptimeIpv6),
  } satisfies AccountSecrets;
});

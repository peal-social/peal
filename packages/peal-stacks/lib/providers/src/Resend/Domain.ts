import * as Resend from "@distilled.cloud/resend";
import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Providers } from "./Providers.ts";

export interface DomainProps {
  /** The domain mail is sent from, such as `peal.social`. Its identity: changing it replaces the domain. */
  readonly name: string;
  /** Where Resend sends from. Fixed at creation: changing it replaces the domain. */
  readonly region?: Resend.CreateDomainRequestRegion;
  /** The Return-Path subdomain, `send` by default. Fixed at creation: changing it replaces the domain. */
  readonly customReturnPath?: string;
  /** Count opens with a tracking pixel. Off unless said. */
  readonly openTracking?: boolean;
  /** Rewrite links to count clicks. Off unless said. */
  readonly clickTracking?: boolean;
  /** `opportunistic` (the default) or `enforced`, which sends nothing without TLS. */
  readonly tls?: Resend.CreateDomainRequestTls;
}

/** A DNS record the domain needs, to declare at its DNS host. */
export interface DnsRecord {
  /** What it is for: `SPF`, `DKIM`, `Receiving`, `Tracking`, `TrackingCAA`. */
  readonly record: string;
  /** Its name, relative to the domain (`resend._domainkey`, `send`). */
  readonly name: string;
  readonly type: string;
  readonly value: string;
  readonly ttl: string;
  /** For an MX record. */
  readonly priority?: number;
  /** Whether Resend found it yet. */
  readonly status: string;
}

export interface DomainAttributes {
  readonly domainId: string;
  readonly name: string;
  readonly region: string;
  /** `not_started`, `pending`, `verified`, `failed`... Sending works once `verified`. */
  readonly status: string;
  /** The records to declare at the domain's DNS host, for the Cloudflare stack. */
  readonly records: ReadonlyArray<DnsRecord>;
  readonly openTracking: boolean;
  readonly clickTracking: boolean;
}

/**
 * A Resend sending domain, through `@distilled.cloud/resend`
 * (`createDomain`, `getDomain`, `updateDomain`, `verifyDomain`,
 * `deleteDomain`, `listDomains`). Its DNS records are outputs: the stack
 * that holds the zone declares them. Each deploy that creates or changes
 * the domain asks Resend to check them while it is not verified (Resend
 * keeps checking for three days after); deploying never waits for DNS.
 *
 * Resend has no labels: a domain of the same name found without state is
 * someone else's until the deploy says `--adopt`.
 *
 * @example Peal's sending domain, tracking off
 * ```typescript
 * const domain = yield* Resend.Domain("Sending", { name: "peal.social", region: "eu-west-1" });
 * // domain.records: SPF (MX and TXT on `send`) and DKIM (TXT on `resend._domainkey`)
 * ```
 */
export type Domain = Resource<"Resend.Domain", DomainProps, DomainAttributes, never, Providers>;
export const Domain = Resource<Domain>("Resend.Domain");

const toAttributes = (domain: Resend.Domain): DomainAttributes => ({
  domainId: domain.id,
  name: domain.name,
  region: domain.region,
  status: domain.status,
  records: domain.records.map((record) => ({
    record: record.record,
    name: record.name,
    type: record.type,
    value: record.value,
    ttl: record.ttl,
    status: record.status,
    ...(record.priority === undefined ? {} : { priority: record.priority }),
  })),
  openTracking: domain.open_tracking ?? false,
  clickTracking: domain.click_tracking ?? false,
});

/** Every domain of the account, all pages. */
const allDomains = Resend.listDomains.items({}).pipe(Stream.runCollect);

const findByName = (name: string) =>
  allDomains.pipe(
    Effect.map((domains) => Array.from(domains).find((domain) => domain.name === name)),
  );

export const DomainProvider = () =>
  Provider.succeed(Domain, {
    stables: ["domainId", "name", "region"],

    list: Effect.fn(function* () {
      const domains = yield* allDomains;
      return yield* Effect.forEach(
        domains,
        (domain) => Resend.getDomain({ domain_id: domain.id }).pipe(Effect.map(toAttributes)),
        { concurrency: 1 },
      );
    }),

    diff: Effect.fn(function* ({ news, olds, output }) {
      if (!isResolved(news)) return undefined;
      if (output !== undefined && news.name !== output.name)
        return { action: "replace", deleteFirst: true } as const;
      if (news.region !== undefined && output !== undefined && news.region !== output.region) {
        return { action: "replace", deleteFirst: true } as const;
      }
      if (olds !== undefined && news.customReturnPath !== olds.customReturnPath) {
        return { action: "replace", deleteFirst: true } as const;
      }
      return undefined;
    }),

    read: Effect.fn(function* ({ olds, output }) {
      if (output !== undefined) {
        return yield* Resend.getDomain({ domain_id: output.domainId }).pipe(
          Effect.map(toAttributes),
          Effect.catchTag("DomainNotFound", () => Effect.undefined),
        );
      }
      // No state: a domain of that name may be ours from a run cut short,
      // or anyone's; Resend cannot tell, so the engine asks for --adopt.
      const found = yield* findByName(olds.name);

      if (found === undefined) return undefined;
      const domain = yield* Resend.getDomain({ domain_id: found.id });

      return Unowned(toAttributes(domain));
    }),

    reconcile: Effect.fn(function* ({ news, olds, output }) {
      const desired = {
        open_tracking: news.openTracking ?? false,
        click_tracking: news.clickTracking ?? false,
        tls: news.tls ?? "opportunistic",
      };

      // Observe: by the id in state, else by name (an adopted domain).
      const byId =
        output === undefined
          ? undefined
          : yield* Resend.getDomain({ domain_id: output.domainId }).pipe(
              Effect.catchTag("DomainNotFound", () => Effect.undefined),
            );
      const existing =
        byId ??
        (yield* findByName(news.name).pipe(
          Effect.flatMap((found) =>
            found === undefined ? Effect.undefined : Resend.getDomain({ domain_id: found.id }),
          ),
        ));

      // Ensure: create it, settings and all.
      const domain =
        existing ??
        (yield* Resend.createDomain({
          name: news.name,
          ...(news.region === undefined ? {} : { region: news.region }),
          ...(news.customReturnPath === undefined
            ? {}
            : { custom_return_path: news.customReturnPath }),
          ...desired,
        }).pipe(Effect.flatMap((created) => Resend.getDomain({ domain_id: created.id }))));

      // Sync: tracking, and TLS, which Resend does not answer back, so it
      // is written with a tracking drift or when the props change it.
      const drifted =
        (domain.open_tracking ?? false) !== desired.open_tracking ||
        (domain.click_tracking ?? false) !== desired.click_tracking ||
        (existing !== undefined && (olds?.tls ?? "opportunistic") !== desired.tls);
      const synced = drifted
        ? yield* Resend.updateDomain({ domain_id: domain.id, ...desired }).pipe(
            Effect.flatMap(() => Resend.getDomain({ domain_id: domain.id })),
          )
        : domain;

      // Ask Resend to check the records again until they pass; DNS is the
      // zone's stack's to declare, so this never waits.
      if (synced.status !== "verified") {
        yield* Resend.verifyDomain({ domain_id: synced.id });
      }

      return toAttributes(synced);
    }),

    delete: Effect.fn(function* ({ output }) {
      yield* Resend.deleteDomain({ domain_id: output.domainId }).pipe(
        Effect.catchTag("DomainNotFound", () => Effect.void),
      );
    }),
  });

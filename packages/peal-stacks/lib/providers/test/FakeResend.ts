import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Answer, Received } from "./FakeApi.ts";

// A field of a request's body, when it is text.
const isText = Schema.is(Schema.String);

interface DomainRow {
  id: string;
  name: string;
  region: string;
  status: string;
  open_tracking: boolean;
  click_tracking: boolean;
  created_at: string;
}

interface KeyRow {
  id: string;
  name: string;
  permission: string;
  domain_id: string | undefined;
}

interface ResendRequestBody {
  readonly name?: string;
  readonly region?: string;
  readonly open_tracking?: boolean;
  readonly click_tracking?: boolean;
  readonly permission?: string;
  readonly domain_id?: string;
}

const notFound = (what: string): Answer => ({
  status: 404,
  body: { statusCode: 404, name: "not_found", message: `${what} not found` },
});

const recordsOf = (domain: DomainRow) => [
  {
    record: "SPF",
    name: "send",
    type: "MX",
    ttl: "Auto",
    status: "not_started",
    value: "feedback-smtp.eu-west-1.amazonses.com",
    priority: 10,
  },
  {
    record: "SPF",
    name: "send",
    type: "TXT",
    ttl: "Auto",
    status: "not_started",
    value: "v=spf1 include:amazonses.com ~all",
  },
  {
    record: "DKIM",
    name: "resend._domainkey",
    type: "TXT",
    ttl: "Auto",
    status: "not_started",
    value: `p=synthetic-dkim-${domain.id}`,
  },
];

const domainBody = (domain: DomainRow) => ({
  object: "domain",
  ...domain,
  capabilities: { sending: "enabled", receiving: "disabled" },
  records: recordsOf(domain),
});

/**
 * Resend's API for domains and API keys, as its reference shows them, in
 * memory: what the provider calls, with Resend's error bodies (`name`).
 */
export const fakeResend = () => {
  const domains = new Map<string, DomainRow>();
  const keys = new Map<string, KeyRow>();
  let next = 0;
  const id = (prefix: string) => `${prefix}-${String(++next).padStart(4, "0")}`;

  const handle = ({ method, path, body }: Received): Answer => {
    const input = (body ?? {}) as ResendRequestBody;
    const route = path.split("?")[0]?.split("/").filter(Boolean) ?? [];
    const [collection, itemId, action] = route;

    if (collection === "domains") {
      if (itemId === undefined && method === "GET") {
        return {
          status: 200,
          body: { object: "list", has_more: false, data: [...domains.values()] },
        };
      }
      if (itemId === undefined && method === "POST") {
        const name = String(input["name"]);
        if ([...domains.values()].some((domain) => domain.name === name)) {
          return {
            status: 403,
            body: {
              statusCode: 403,
              name: "validation_error",
              message: `The ${name} domain has been registered already.`,
            },
          };
        }
        const row: DomainRow = {
          id: id("domain"),
          name,
          region: isText(input["region"]) ? input["region"] : "us-east-1",
          status: "not_started",
          open_tracking: Boolean(input["open_tracking"] ?? false),
          click_tracking: Boolean(input["click_tracking"] ?? false),
          created_at: "2026-11-30T00:00:00.000Z",
        };
        domains.set(row.id, row);
        return { status: 200, body: domainBody(row) };
      }
      const row = itemId === undefined ? undefined : domains.get(itemId);
      if (row === undefined) return notFound("Domain");
      if (action === "verify" && method === "POST") {
        row.status = "pending";
        return { status: 200, body: { object: "domain", id: row.id } };
      }
      if (method === "GET") return { status: 200, body: domainBody(row) };
      if (method === "PATCH") {
        const openTracking = input["open_tracking"];
        if (Predicate.isBoolean(openTracking)) row.open_tracking = openTracking;
        const clickTracking = input["click_tracking"];
        if (Predicate.isBoolean(clickTracking)) row.click_tracking = clickTracking;
        return { status: 200, body: { object: "domain", id: row.id } };
      }
      if (method === "DELETE") {
        domains.delete(row.id);
        return { status: 200, body: { object: "domain", id: row.id, deleted: true } };
      }
    }

    if (collection === "api-keys") {
      if (itemId === undefined && method === "GET") {
        const data = [...keys.values()].map(({ id: keyId, name }) => ({
          id: keyId,
          name,
          created_at: "2026-11-30T00:00:00.000Z",
          last_used_at: null,
        }));
        return { status: 200, body: { object: "list", has_more: false, data } };
      }
      if (itemId === undefined && method === "POST") {
        const row: KeyRow = {
          id: id("key"),
          name: String(input["name"]),
          permission: isText(input["permission"]) ? input["permission"] : "full_access",
          domain_id: isText(input["domain_id"]) ? input["domain_id"] : undefined,
        };
        keys.set(row.id, row);
        return {
          status: 200,
          body: { object: "api_key", id: row.id, token: `re_synthetic_${row.id}` },
        };
      }
      const row = itemId === undefined ? undefined : keys.get(itemId);
      if (row === undefined) return notFound("API key");
      if (method === "PATCH") {
        row.name = String(input["name"]);
        return { status: 200, body: { object: "api_key", id: row.id } };
      }
      if (method === "DELETE") {
        keys.delete(row.id);
        return { status: 200, body: { object: "api_key", id: row.id, deleted: true } };
      }
    }

    return {
      status: 404,
      body: { statusCode: 404, name: "not_found", message: "Route not found" },
    };
  };

  return { handle, domains, keys };
};

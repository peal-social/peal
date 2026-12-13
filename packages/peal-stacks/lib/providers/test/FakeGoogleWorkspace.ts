import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Answer, Handler } from "./FakeApi.ts";

interface StoredForwardingAddress {
  forwardingEmail: string;
  verificationStatus: "accepted" | "pending";
}

interface StoredAutoForwarding {
  enabled: boolean;
  emailAddress?: string;
  disposition?: string;
}

interface StoredLabel {
  id: string;
  name: string;
  type: "user";
  labelListVisibility?: string;
  messageListVisibility?: string;
}

interface StoredFilter {
  id: string;
  criteria?: Schema.JsonObject;
  action?: Schema.JsonObject;
}

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject);
const ok = <T>(body?: T): Answer => ({ status: 200, body });
const notFound = (message: string): Answer => ({
  status: 404,
  body: { error: { code: 404, message, status: "NOT_FOUND" } },
});

const decode = (segment: string) => decodeURIComponent(segment);
const text = (value: Schema.Json | undefined): string | undefined =>
  Predicate.isString(value) ? value : undefined;

/**
 * In-memory fake of Google Admin Directory (user aliases) and Gmail API
 * (forwarding addresses, auto-forwarding, labels, filters).
 */
export const fakeGoogleWorkspace = () => {
  const aliases = new Map<string, Set<string>>();
  const forwardingAddresses = new Map<string, Map<string, StoredForwardingAddress>>();
  const autoForwarding = new Map<string, StoredAutoForwarding>();
  const labels = new Map<string, Map<string, StoredLabel>>();
  const filters = new Map<string, Map<string, StoredFilter>>();
  let nextLabel = 0;
  let nextFilter = 0;

  const userAliases = (userKey: string) => {
    const key = userKey.toLowerCase();
    let set = aliases.get(key);
    if (!set) {
      set = new Set();
      aliases.set(key, set);
    }
    return set;
  };

  const userForwarding = (userId: string) => {
    const key = userId.toLowerCase();
    let map = forwardingAddresses.get(key);
    if (!map) {
      map = new Map();
      forwardingAddresses.set(key, map);
    }
    return map;
  };

  const userLabels = (userId: string) => {
    const key = userId.toLowerCase();
    let map = labels.get(key);
    if (!map) {
      map = new Map();
      labels.set(key, map);
    }
    return map;
  };

  const userFilters = (userId: string) => {
    const key = userId.toLowerCase();
    let map = filters.get(key);
    if (!map) {
      map = new Map();
      filters.set(key, map);
    }
    return map;
  };

  const handle: Handler = ({ method, path, body }) => {
    const pathname = path.split("?")[0] ?? path;
    const payload: Schema.JsonObject = Option.getOrElse(
      decodeObject(body),
      (): Schema.JsonObject => ({}),
    );

    // Admin Directory: /admin/directory/v1/users/{userKey}/aliases[/{alias}]
    const aliasListMatch = /^\/admin\/directory\/v1\/users\/([^/]+)\/aliases$/.exec(pathname);
    if (aliasListMatch) {
      const userKey = decode(aliasListMatch[1]!);
      if (method === "GET") {
        return ok({
          kind: "admin#directory#aliases",
          aliases: [...userAliases(userKey)].map((alias) => ({
            kind: "admin#directory#alias",
            primaryEmail: userKey,
            alias,
          })),
        });
      }
      if (method === "POST") {
        const alias = text(payload["alias"]) ?? "";
        userAliases(userKey).add(alias);
        return ok({ kind: "admin#directory#alias", primaryEmail: userKey, alias });
      }
    }

    const aliasItemMatch = /^\/admin\/directory\/v1\/users\/([^/]+)\/aliases\/([^/]+)$/.exec(
      pathname,
    );
    if (aliasItemMatch && method === "DELETE") {
      const userKey = decode(aliasItemMatch[1]!);
      const alias = decode(aliasItemMatch[2]!);
      const set = userAliases(userKey);
      const found = [...set].find((entry) => entry.toLowerCase() === alias.toLowerCase());
      if (found === undefined) return notFound("Alias not found");
      set.delete(found);
      return ok({});
    }

    // Gmail forwarding addresses
    const fwdListMatch = /^\/gmail\/v1\/users\/([^/]+)\/settings\/forwardingAddresses$/.exec(
      pathname,
    );
    if (fwdListMatch) {
      const userId = decode(fwdListMatch[1]!);
      if (method === "GET") {
        return ok({ forwardingAddresses: [...userForwarding(userId).values()] });
      }
      if (method === "POST") {
        const forwardingEmail = text(payload["forwardingEmail"]) ?? "";
        const entry: StoredForwardingAddress = {
          forwardingEmail,
          verificationStatus: "pending",
        };
        userForwarding(userId).set(forwardingEmail.toLowerCase(), entry);
        return ok(entry);
      }
    }

    const fwdItemMatch =
      /^\/gmail\/v1\/users\/([^/]+)\/settings\/forwardingAddresses\/([^/]+)$/.exec(pathname);
    if (fwdItemMatch) {
      const userId = decode(fwdItemMatch[1]!);
      const email = decode(fwdItemMatch[2]!).toLowerCase();
      const map = userForwarding(userId);
      if (method === "GET") {
        const entry = map.get(email);
        return entry ? ok(entry) : notFound("Forwarding address not found");
      }
      if (method === "DELETE") {
        if (!map.delete(email)) return notFound("Forwarding address not found");
        return ok({});
      }
    }

    // Gmail auto-forwarding
    const autoFwdMatch = /^\/gmail\/v1\/users\/([^/]+)\/settings\/autoForwarding$/.exec(pathname);
    if (autoFwdMatch) {
      const userId = decode(autoFwdMatch[1]!).toLowerCase();
      if (method === "GET") {
        return ok(autoForwarding.get(userId) ?? { enabled: false });
      }
      if (method === "PUT") {
        const emailAddress = text(payload["emailAddress"]);
        const disposition = text(payload["disposition"]);
        const next: StoredAutoForwarding = {
          enabled: Boolean(payload["enabled"]),
          ...(emailAddress === undefined ? {} : { emailAddress }),
          ...(disposition === undefined ? {} : { disposition }),
        };
        autoForwarding.set(userId, next);
        return ok(next);
      }
    }

    // Gmail labels
    const labelListMatch = /^\/gmail\/v1\/users\/([^/]+)\/labels$/.exec(pathname);
    if (labelListMatch) {
      const userId = decode(labelListMatch[1]!);
      if (method === "GET") {
        return ok({ labels: [...userLabels(userId).values()] });
      }
      if (method === "POST") {
        const id = `Label_${++nextLabel}`;
        const labelListVisibility = text(payload["labelListVisibility"]);
        const messageListVisibility = text(payload["messageListVisibility"]);
        const label: StoredLabel = {
          id,
          name: text(payload["name"]) ?? "",
          type: "user",
          ...(labelListVisibility === undefined ? {} : { labelListVisibility }),
          ...(messageListVisibility === undefined ? {} : { messageListVisibility }),
        };
        userLabels(userId).set(id, label);
        return ok(label);
      }
    }

    const labelItemMatch = /^\/gmail\/v1\/users\/([^/]+)\/labels\/([^/]+)$/.exec(pathname);
    if (labelItemMatch) {
      const userId = decode(labelItemMatch[1]!);
      const id = decode(labelItemMatch[2]!);
      const map = userLabels(userId);
      const existing = map.get(id);
      if (method === "GET") {
        return existing ? ok(existing) : notFound("Label not found");
      }
      if (method === "PATCH") {
        if (!existing) return notFound("Label not found");
        const name = text(payload["name"]);
        const labelListVisibility = text(payload["labelListVisibility"]);
        const messageListVisibility = text(payload["messageListVisibility"]);
        const updated: StoredLabel = {
          ...existing,
          ...(name === undefined ? {} : { name }),
          ...(labelListVisibility === undefined ? {} : { labelListVisibility }),
          ...(messageListVisibility === undefined ? {} : { messageListVisibility }),
        };
        map.set(id, updated);
        return ok(updated);
      }
      if (method === "DELETE") {
        if (!map.delete(id)) return notFound("Label not found");
        return ok({});
      }
    }

    // Gmail filters
    const filterListMatch = /^\/gmail\/v1\/users\/([^/]+)\/settings\/filters$/.exec(pathname);
    if (filterListMatch) {
      const userId = decode(filterListMatch[1]!);
      if (method === "GET") {
        return ok({ filter: [...userFilters(userId).values()] });
      }
      if (method === "POST") {
        const id = `Filter_${++nextFilter}`;
        const criteria = Option.getOrUndefined(decodeObject(payload["criteria"]));
        const action = Option.getOrUndefined(decodeObject(payload["action"]));
        const filter: StoredFilter = {
          id,
          ...(criteria === undefined ? {} : { criteria }),
          ...(action === undefined ? {} : { action }),
        };
        userFilters(userId).set(id, filter);
        return ok(filter);
      }
    }

    const filterItemMatch = /^\/gmail\/v1\/users\/([^/]+)\/settings\/filters\/([^/]+)$/.exec(
      pathname,
    );
    if (filterItemMatch) {
      const userId = decode(filterItemMatch[1]!);
      const id = decode(filterItemMatch[2]!);
      const map = userFilters(userId);
      if (method === "GET") {
        const existing = map.get(id);
        return existing ? ok(existing) : notFound("Filter not found");
      }
      if (method === "DELETE") {
        if (!map.delete(id)) return notFound("Filter not found");
        return ok({});
      }
    }

    return { status: 404, body: { error: { code: 404, message: `unmatched ${method} ${path}` } } };
  };

  return {
    aliases,
    forwardingAddresses,
    autoForwarding,
    labels,
    filters,
    acceptForwarding: (userId: string, forwardingEmail: string) => {
      const entry = userForwarding(userId).get(forwardingEmail.toLowerCase());
      if (entry) entry.verificationStatus = "accepted";
    },
    handle,
  };
};

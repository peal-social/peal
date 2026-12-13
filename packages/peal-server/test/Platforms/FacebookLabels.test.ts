import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { facebookInbox } from "../../src/Platforms/Facebook/FacebookInbox.ts";
import { metaHosts } from "../../src/Platforms/Meta/Graph.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";

const json = <T>(body: T, status = 200) => ({ status, body });

const fbGraphOrigin = "https://graph.facebook.test";
const pageId = "fb-page-labels-1";
// 64-bit Messenger PSID (> Number.MAX_SAFE_INTEGER) to verify zero precision loss.
const psid64 = "9007199254740993123";

const pageSecret: Secret = {
  accessToken: "synthetic-page-token",
  refreshToken: null,
  account: { id: pageId, server: null },
  scopes: ["pages_messaging", "pages_manage_metadata"],
};

describe("Facebook Messenger Page custom labels adapter", () => {
  it.effect(
    "lists, creates, deletes Page labels, and lists, assigns, removes conversation labels preserving 64-bit PSIDs",
    () =>
      Effect.gen(function* () {
        const labels = new Map<string, string>([["lbl-1", "VIP"]]);
        const userLabels = new Map<string, Set<string>>([[psid64, new Set(["lbl-1"])]]);
        const seenAssignUsers: Array<unknown> = [];
        const seenRemoveUsers: Array<string | null> = [];

        const http = fakeHttp({
          [fbGraphOrigin]: (req) => {
            if (req.method === "GET" && req.path.endsWith(`/${pageId}/custom_labels`)) {
              return json({
                data: [...labels.entries()].map(([id, page_label_name]) => ({
                  id,
                  page_label_name,
                })),
                paging: {},
              });
            }
            if (req.method === "POST" && req.path.endsWith(`/${pageId}/custom_labels`)) {
              const parsed = Predicate.isObject(req.json)
                ? (req.json as { readonly page_label_name?: string })
                : null;
              const name =
                parsed?.page_label_name ??
                new URLSearchParams(req.text).get("page_label_name") ??
                "";
              const id = `lbl-${labels.size + 1}`;
              labels.set(id, name);
              return json({ id });
            }
            if (req.method === "GET" && req.path.endsWith(`/${psid64}/custom_labels`)) {
              const ids = userLabels.get(psid64) ?? new Set();
              return json({
                data: ids
                  .values()
                  .filter((id) => labels.has(id))
                  .map((id) => ({ id, page_label_name: labels.get(id)! }))
                  .toArray(),
                paging: {},
              });
            }
            if (req.method === "POST" && req.path.endsWith("/lbl-2/label")) {
              const parsed = req.json as { readonly user?: unknown };
              seenAssignUsers.push(parsed?.user);
              const set = userLabels.get(String(parsed?.user)) ?? new Set();
              set.add("lbl-2");
              userLabels.set(String(parsed?.user), set);
              return json({ success: true });
            }
            if (req.method === "DELETE" && req.path.endsWith("/lbl-2/label")) {
              const user = req.query.get("user");
              seenRemoveUsers.push(user);
              if (user !== null) userLabels.get(user)?.delete("lbl-2");
              return json({ success: true });
            }
            if (req.method === "DELETE" && req.path.endsWith("/lbl-2")) {
              labels.delete("lbl-2");
              return json({ success: true });
            }
            return json({ error: { message: `Unexpected ${req.method} ${req.path}` } }, 404);
          },
        });

        const adapter = yield* facebookInbox({
          app: { appId: "app-1", appSecret: Redacted.make("secret-1") },
          hosts: { ...metaHosts, facebookGraph: fbGraphOrigin },
        }).pipe(Effect.provide(http.layer));

        const initial = yield* adapter.labels.listLabels({ secret: pageSecret });
        assert.deepStrictEqual(initial, [{ id: "lbl-1", name: "VIP" }]);

        const created = yield* adapter.labels.createLabel({
          secret: pageSecret,
          name: "Priority Support",
        });
        assert.deepStrictEqual(created, { id: "lbl-2", name: "Priority Support" });

        yield* adapter.labels.assignLabel({
          secret: pageSecret,
          labelId: created.id,
          psid: psid64,
        });
        assert.deepStrictEqual(seenAssignUsers, [psid64]);

        const onConv = yield* adapter.labels.listConversationLabels({
          secret: pageSecret,
          psid: psid64,
        });
        assert.deepStrictEqual(onConv, [
          { id: "lbl-1", name: "VIP" },
          { id: "lbl-2", name: "Priority Support" },
        ]);

        yield* adapter.labels.removeLabel({
          secret: pageSecret,
          labelId: created.id,
          psid: psid64,
        });
        assert.deepStrictEqual(seenRemoveUsers, [psid64]);

        yield* adapter.labels.deleteLabel({ secret: pageSecret, labelId: created.id });
        const remaining = yield* adapter.labels.listLabels({ secret: pageSecret });
        assert.deepStrictEqual(remaining, [{ id: "lbl-1", name: "VIP" }]);
      }),
  );
});

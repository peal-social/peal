import * as Schema from "effect/Schema";
import type { Handler, Incoming, Reply } from "./fakeServers.ts";
import { textOf } from "./fakeText.ts";
import {
  app,
  graphError,
  type MetaParams,
  metaAppSecret,
  paramsOf,
  proofOf,
  tokenOf,
  tokenRefused,
} from "./metaFake.ts";

// Meta's Marketing API as its reference documents it ("Ad Account",
// "Campaign", "Ad Set", "Ad", "Insights", "Facebook Login"), behind
// `PlatformHttp` on the Graph host: Facebook Login's code and long-lived
// exchanges, `/me`, its permissions, ad accounts and Pages, an account's
// campaigns, ad sets and ads (made under `act_<id>`, listed a page at a
// time with `paging.cursors.after`, each updated by `POST /{id}`), and its
// insights by level and day. Ids are the 18-digit kind Meta gives, past
// 2^53, so a number that rounds them shows. Every call checks the token
// and the `appsecret_proof`; answers carry the usage headers the test
// sets. Synthetic data only.

export interface FakeObject {
  readonly id: string;
  readonly kind: "campaign" | "adSet" | "ad";
  readonly account: string;
  readonly name: string;
  status: string;
  readonly params: MetaParams;
}

const kindOfEdge = { campaigns: "campaign", adsets: "adSet", ads: "ad" } as const;

export const fakeMarketing = (options: { readonly declined?: ReadonlyArray<string> } = {}) => {
  const userToken = "synthetic-ads-user-token";
  const accountId = "1234567890";
  const pageId = "1001";
  const instagramId = "17841000";
  const codes = new Set<string>();
  const objects: Array<FakeObject> = [];
  const requests: Array<Incoming> = [];
  // Past 2^53: a number would round them.
  let counter = 120_210_000_000_000_000n;
  let revoked = false;
  let usagePercent: number | null = null;
  let statusReadsFail = false;
  const failures: Array<{ readonly match: (request: Incoming) => boolean; readonly reply: Reply }> =
    [];
  const granted = [
    "ads_read",
    "ads_management",
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_ads",
  ].filter((each) => !(options.declined ?? []).includes(each));
  const insights: Array<Schema.JsonObject> = [];

  const withUsage = (reply: Reply): Reply =>
    usagePercent === null
      ? reply
      : {
          ...reply,
          headers: {
            ...reply.headers,
            "x-business-use-case-usage": JSON.stringify({
              [accountId]: [
                {
                  type: "ads_insights",
                  call_count: usagePercent,
                  total_cputime: 1,
                  total_time: 1,
                  estimated_time_to_regain_access: 0,
                },
              ],
            }),
          },
        };

  /** A page of `items`, from the cursor `after`, `limit` long, with Graph's paging. */
  const paged = (request: Incoming, items: ReadonlyArray<unknown>): Reply => {
    const limit = Number(request.query.get("limit") ?? "25");
    const start = Number(request.query.get("after") ?? "0");
    const data = items.slice(start, start + limit);
    const end = start + data.length;
    return {
      status: 200,
      body: {
        data,
        paging: {
          cursors: { before: String(start), after: String(end) },
          ...(end < items.length ? { next: `https://graph.facebook.test/next?after=${end}` } : {}),
        },
      },
    };
  };

  const handler: Handler = (request) => {
    requests.push(request);
    const path = request.path.replace(/^\/v\d+\.\d+/u, "");
    if (path === "/oauth/access_token") {
      if (
        request.query.get("client_secret") !== metaAppSecret ||
        request.query.get("client_id") !== app.appId
      )
        return graphError(400, 101);
      const code = request.query.get("code");
      if (code !== null) {
        if (!codes.delete(code)) return graphError(400, 100, 36_009);
        return {
          status: 200,
          body: {
            access_token: "synthetic-ads-short-token",
            token_type: "bearer",
            expires_in: 3600,
          },
        };
      }
      return request.query.get("fb_exchange_token") === "synthetic-ads-short-token"
        ? {
            status: 200,
            body: { access_token: userToken, token_type: "bearer", expires_in: 5_184_000 },
          }
        : graphError(400, 190);
    }
    const token = tokenOf(request);
    if (request.query.get("appsecret_proof") !== proofOf(token)) return graphError(400, 100);
    if (revoked || token !== userToken) return tokenRefused;
    const failure = failures.findIndex((each) => each.match(request));
    if (failure !== -1) {
      const [taken] = failures.splice(failure, 1);
      if (taken !== undefined) return taken.reply;
    }
    const params = paramsOf(request);
    const [, node = "", edge] = path.split("/");
    if (node === "me" && edge === undefined)
      return { status: 200, body: { id: "synthetic-ads-user-1" } };
    if (node === "me" && edge === "permissions")
      return {
        status: 200,
        body: { data: granted.map((permission) => ({ permission, status: "granted" })) },
      };
    if (node === "me" && edge === "adaccounts") {
      return paged(request, [
        {
          id: `act_${accountId}`,
          account_id: accountId,
          name: "Synthetic  ads",
          currency: "EUR",
          timezone_name: "Europe/Paris",
          account_status: 1,
          spend_cap: "0",
          amount_spent: "1250",
        },
        { id: "act_2001", account_id: "2001", name: "No zone", currency: "USD", account_status: 2 },
        {
          id: "act_2002",
          account_id: "2002",
          name: "Bad currency",
          currency: "euros",
          account_status: 1,
        },
      ]);
    }
    if (node === "me" && edge === "accounts") {
      return paged(request, [{ id: pageId, instagram_business_account: { id: instagramId } }]);
    }
    if (node === `act_${accountId}` && edge === undefined) {
      return withUsage({
        status: 200,
        body: {
          id: `act_${accountId}`,
          account_id: accountId,
          name: "Synthetic ads",
          currency: "EUR",
          timezone_name: "Europe/Paris",
          account_status: 1,
          spend_cap: "500000",
          amount_spent: "1250",
        },
      });
    }
    if (node === `act_${accountId}` && edge !== undefined && edge in kindOfEdge) {
      const kind = kindOfEdge[edge as keyof typeof kindOfEdge];
      if (request.method === "POST") {
        const name = textOf(params["name"]);
        if (params["status"] !== "PAUSED") return graphError(400, 100);
        if (kind === "campaign" && params["special_ad_categories"] === undefined)
          return graphError(400, 100);
        let parent: MetaParams[string] | null = null;
        if (kind === "adSet") {
          parent = params["campaign_id"];
        } else if (kind === "ad") {
          parent = params["adset_id"];
        }
        if (parent !== null && !objects.some((each) => each.id === textOf(parent)))
          return graphError(400, 100, 1_487_390);
        counter += 1n;
        const id = String(counter);
        objects.push({ id, kind, account: accountId, name, status: "PAUSED", params });
        return { status: 200, body: { id } };
      }
      return withUsage(
        paged(
          request,
          objects
            .values()
            .filter((each) => each.kind === kind)
            .map((each) => ({ id: each.id, name: each.name }))
            .toArray(),
        ),
      );
    }
    if (node === `act_${accountId}` && edge === "insights") {
      const level = request.query.get("level");
      return withUsage(
        paged(
          request,
          insights.filter((row) => (level === "ad" ? "ad_id" in row : "campaign_id" in row)),
        ),
      );
    }
    const object = objects.find((each) => each.id === node);
    if (object !== undefined && edge === undefined) {
      if (request.method === "POST") {
        const status = textOf(params["status"]);
        if (status !== "ACTIVE" && status !== "PAUSED") return graphError(400, 100);
        object.status = status;
        return { status: 200, body: { success: true } };
      }
      if (statusReadsFail)
        return {
          status: 500,
          body: { error: { message: "synthetic", code: 2, is_transient: true } },
        };
      return { status: 200, body: { id: object.id, status: object.status } };
    }
    return graphError(400, 100, 33);
  };

  return {
    handler,
    accountId,
    pageId,
    instagramId,
    userToken,
    objects: () => objects,
    requests: () => requests,
    insights,
    /** What the dialog sends back for a person who said yes: the code the callback brings. */
    approve: (url: string) => {
      const code = `synthetic-ads-code-${codes.size + 1}-${new URL(url).searchParams.get("state") ?? ""}`;
      codes.add(code);
      return code;
    },
    revokeAll: () => void (revoked = true),
    usageAt: (percent: number | null) => void (usagePercent = percent),
    statusReadsFail: (failing: boolean) => void (statusReadsFail = failing),
    /** The next request `match` accepts is answered `reply`, without acting. */
    failNext: (match: (request: Incoming) => boolean, reply: Reply) =>
      void failures.push({ match, reply }),
    /** The status updates (`POST /{id}` with `status`) sent to an object. */
    statusCalls: (id: string) =>
      requests.filter((each) => each.method === "POST" && each.path.endsWith(`/${id}`)).length,
  };
};

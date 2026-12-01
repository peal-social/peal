/**
 * Tries the ported pages against a running web app and server, through
 * the app's own origin as a browser reaches them: signs a made-up person
 * up, makes their workspace and an invitation through the access model's
 * Api at `/api/rpc/access`, issues a key, reads the audit log, opens a live
 * read over a WebSocket, then loads each ported page and one not ported.
 *
 *   bun scripts/smoke.ts http://localhost:3001
 *
 * The server must take the app's origin (`PUBLIC_URL` or
 * `TRUSTED_ORIGINS`) and confirm no address (`AUTH_REQUIRE_EMAIL_VERIFICATION=false`).
 */
import * as Domain from "@alchemy.run/domain";
import { Effect, Layer, Option, Schedule, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { PeriodId } from "peal-domain-billing/Period/Period.id";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";

const app = process.argv[2] ?? "http://localhost:3001";
const run = Date.now().toString(36);
const workspaceId = `ws_smoke${run}`;
let failures = 0;

// `detail`, shown when a check fails, is written as JSON.
const check = (name: string, ok: boolean, detail: string | number = "") => {
  if (!ok) {
    failures += 1;
  }

  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${String(detail)}`}`
  );
};

// Sign up through Better Auth on the app's origin, keeping the cookie.
const signUp = await fetch(`${app}/api/auth/sign-up/email`, {
  body: JSON.stringify({
    email: `smoke-${run}@example.test`,
    name: "Smoke Test",
    password: "synthetic-password-1234",
  }),
  headers: { "content-type": "application/json", origin: app },
  method: "POST",
});

const cookie = (signUp.headers.getSetCookie?.() ?? [])
  .map((line) => line.split(";")[0])
  .join("; ");

check("signs up through /api/auth", signUp.ok && cookie !== "", signUp.status);

const headers = { cookie, origin: app };
const inWorkspace = { ...headers, "peal-workspace": workspaceId };

const access = AccessApi.layerClient.pipe(
  Layer.provide(Domain.protocolHttp(`${app}/api/rpc/access`)),
  Layer.provide(FetchHttpClient.layer)
);

const audit = AuditLogsApi.layerClient.pipe(
  Layer.provide(Domain.protocolHttp(`${app}/api/rpc/audit-logs`)),
  Layer.provide(FetchHttpClient.layer)
);

const made = await Effect.runPromiseExit(
  Effect.gen(function* made() {
    const client = yield* AccessApi.Client;

    yield* client.CreateWorkspace(
      {
        name: "Smoke workspace",
        slug: Slug.make(`smoke-${run}`),
        workspaceId: WorkspaceId.make(workspaceId),
      },
      { consistency: "strong", headers }
    );
    yield* client.Invite(
      {
        invitee: Invitee.plain(
          inviteeSubject(`inv_smoke${run}`),
          `invited-${run}@example.test`
        ),
        invitationId: InvitationId.make(`inv_smoke${run}`),
        role: "editor",
        workspaceId: WorkspaceId.make(workspaceId),
      },
      { consistency: "strong", headers: inWorkspace }
    );

    return yield* client.Members.get(WorkspaceId.make(workspaceId), {
      headers: inWorkspace,
    });
  }).pipe(Effect.provide(access))
);

check(
  "creates a workspace and invites through /api/rpc/access",
  made._tag === "Success" && made.value?.name === "Smoke workspace",
  JSON.stringify(made)
);

const activated = await fetch(`${app}/api/oauth/workspace`, {
  body: JSON.stringify({ workspaceId }),
  headers: { ...headers, "content-type": "application/json" },
  method: "POST",
});

check(
  "makes it the session's active workspace",
  activated.ok,
  activated.status
);

const issued = await fetch(`${app}/api/keys`, {
  body: JSON.stringify({ name: "Smoke", permissions: ["post:read"] }),
  headers: { ...inWorkspace, "content-type": "application/json" },
  method: "POST",
});

check("issues a key through /api/keys", issued.status === 201, issued.status);

// The audit log's projection follows the commands a moment later.
const logged = await Effect.runPromiseExit(
  Effect.gen(function* logged() {
    const client = yield* AuditLogsApi.Client;

    return yield* client.List({}, { headers: inWorkspace }).pipe(
      Effect.filterOrFail((page) => page.entries.length > 0),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 10 })
    );
  }).pipe(Effect.provide(audit))
);

check(
  "reads the audit log through /api/rpc/audit-logs",
  logged._tag === "Success" && logged.value.entries.length > 0,
  JSON.stringify(logged)
);

// A live read over a WebSocket through the app's origin: a socket carries
// no header, so the answer may be a refusal, but it must come from the
// server.
const live = await Effect.runPromiseExit(
  Effect.gen(function* live() {
    const client = yield* AccessApi.Client;

    return yield* client.Members.watch(WorkspaceId.make(workspaceId)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.timeout("10 seconds")
    );
  }).pipe(
    Effect.provide(
      AccessApi.layerClient.pipe(
        Layer.provide(Domain.protocolWebSocket(`${app}/api/rpc/access`)),
        Layer.provide(
          Layer.mergeAll(
            FetchHttpClient.layer,
            Socket.layerWebSocketConstructorGlobal
          )
        )
      )
    )
  )
);

console.log(
  `     the live read answered: ${JSON.stringify(live).slice(0, 300)}`
);

// A draft written through the publishing model, read back, and listed:
// the posts' screens send and read the same.
const postId = `smoke-post-${run}`;

const drafted = await Effect.runPromiseExit(
  Effect.gen(function* drafted() {
    const client = yield* PublishingApi.Client;

    yield* client.CreatePost(
      {
        content: {
          parts: [{ delaySeconds: 0, media: [], text: "A synthetic draft" }],
        },
        postId: PostId.make(postId),
        targets: [
          {
            socialAccountId: SocialAccountId.make(`sa_smoke${run}`),
            targetId: PostTargetId.make(`target-${run}`),
          },
        ],
        workspaceId: WorkspaceId.make(workspaceId),
      },
      { consistency: "strong", headers: inWorkspace }
    );

    const details = yield* client.Details.get(PostId.make(postId), {
      headers: inWorkspace,
    });

    const listed = yield* client.List({}, { headers: inWorkspace }).pipe(
      Effect.filterOrFail((page) => page.entries.length > 0),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 10 })
    );

    return { details, listed: listed.entries.length };
  }).pipe(
    Effect.provide(
      PublishingApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${app}/api/rpc/publishing`)),
        Layer.provide(FetchHttpClient.layer)
      )
    )
  )
);

check(
  "writes, reads and lists a draft through /api/rpc/publishing",
  drafted._tag === "Success" &&
    drafted.value.details?._tag === "Created" &&
    drafted.value.listed > 0,
  JSON.stringify(drafted).slice(0, 300)
);

// A channel connected through the server's connect route, with the fake
// platform's secret sign-in, then read in the social accounts model's
// roster; a file declared in the media model and its signed upload; the
// billing model's standing of the workspace.
const connected = await fetch(
  `${app}/api/v1/social-accounts/connect/bluesky/secret`,
  {
    body: JSON.stringify({
      identifier: `smoke-${run}`,
      secret: "synthetic-app-password",
      workspaceId,
    }),
    headers: { ...inWorkspace, "content-type": "application/json" },
    method: "POST",
  }
);

check(
  "connects a channel through the connect route",
  connected.ok,
  connected.status
);

const accounts = await Effect.runPromiseExit(
  Effect.gen(function* accounts() {
    const client = yield* SocialAccountsApi.Client;

    return yield* client.Roster.get(WorkspaceId.make(workspaceId), {
      headers: inWorkspace,
    }).pipe(
      Effect.filterOrFail(
        (roster) => Object.keys(roster?.accounts ?? {}).length > 0
      ),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 10 })
    );
  }).pipe(
    Effect.provide(
      SocialAccountsApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${app}/api/rpc/social-accounts`)),
        Layer.provide(FetchHttpClient.layer)
      )
    )
  )
);

check(
  "reads the channel in the roster through /api/rpc/social-accounts",
  accounts._tag === "Success" &&
    Object.values(accounts.value?.accounts ?? {}).some(
      (account) => account.handle === `@smoke-${run}`
    ),
  JSON.stringify(accounts).slice(0, 300)
);

// The connect routes as accounts-complete left them: the listing's ways
// in, and a connect link's page read by its token alone.
const ListingSchema = Schema.Struct({
  platforms: Schema.Array(
    Schema.Struct({
      logins: Schema.optionalKey(Schema.Array(Schema.String)),
      platform: Schema.String,
    })
  ),
});

const LinkSchema = Schema.Struct({ url: Schema.String });

const HostedSchema = Schema.Struct({
  status: Schema.String,
  waiting: Schema.optionalKey(Schema.Array(Schema.String)),
});

const answerOf = async <A>(
  response: Response,
  schema: Schema.Codec<A, unknown>
): Promise<A | null> =>
  Option.getOrNull(
    Schema.decodeUnknownOption(schema)(await response.json().catch(() => null))
  );

const listing = await fetch(`${app}/api/v1/social-accounts/connect`, {
  headers: inWorkspace,
});

const ways = await answerOf(listing, ListingSchema);

check(
  "lists each platform's ways in through the connect route",
  listing.ok &&
    (ways?.platforms ?? []).some(
      (each) => each.platform === "linkedin" && (each.logins ?? []).length === 2
    ),
  listing.status
);

const linked = await fetch(`${app}/api/v1/connect-links`, {
  body: JSON.stringify({ hours: 1, platforms: ["mastodon"] }),
  headers: { ...inWorkspace, "content-type": "application/json" },
  method: "POST",
});

const link = await answerOf(linked, LinkSchema);

const token = new URL(link?.url ?? "http://x.invalid/").hash.slice(1);

const hosted = await fetch(`${app}/api/connect-links/hosted`, {
  headers: { "x-connect-link-token": token },
});

const hostedBody = await answerOf(hosted, HostedSchema);

check(
  "reads a connect link's page by its token through /api/connect-links/hosted",
  hosted.ok &&
    hostedBody?.status === "open" &&
    (hostedBody.waiting ?? []).includes("mastodon"),
  `${linked.status} ${hosted.status}`
);

const declared = await Effect.runPromiseExit(
  Effect.gen(function* declared() {
    const client = yield* MediaApi.Client;
    const assetId = MediaAssetId.make(`smoke-${run}`);

    yield* client.CreateUpload(
      {
        assetId,
        byteSize: 1024,
        contentType: "image/png",
        fileName: "smoke.png",
        workspaceId: WorkspaceId.make(workspaceId),
      },
      { consistency: "strong", headers: inWorkspace }
    );

    const target = yield* client.Target({ assetId }, { headers: inWorkspace });

    // The library's index follows the command a moment later.
    const listed = yield* client.List({}, { headers: inWorkspace }).pipe(
      Effect.filterOrFail((page) => page.entries.length > 0),
      Effect.retry({ schedule: Schedule.spaced("500 millis"), times: 10 })
    );

    // A search by name finds it, letter case aside; another kind does not.
    const named = yield* client.List(
      { name: "SMOKE" },
      { headers: inWorkspace }
    );

    const videos = yield* client.List(
      { kind: "video" },
      { headers: inWorkspace }
    );

    return {
      found: named.entries.length > 0 && videos.entries.length === 0,
      listed: listed.entries.length,
      target: target._tag,
    };
  }).pipe(
    Effect.provide(
      MediaApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${app}/api/rpc/media`)),
        Layer.provide(FetchHttpClient.layer)
      )
    )
  )
);

check(
  "finds the file by its name and kind through /api/rpc/media",
  declared._tag === "Success" && declared.value.found,
  JSON.stringify(declared).slice(0, 300)
);

check(
  "declares a file and signs its upload through /api/rpc/media",
  declared._tag === "Success" &&
    declared.value.target === "Single" &&
    declared.value.listed > 0,
  JSON.stringify(declared).slice(0, 300)
);

const standing = await Effect.runPromiseExit(
  Effect.gen(function* standing() {
    const client = yield* BillingApi.Client;

    return yield* client.Standing.get(WorkspaceId.make(workspaceId), {
      headers: inWorkspace,
    });
  }).pipe(
    Effect.provide(
      BillingApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${app}/api/rpc/billing`)),
        Layer.provide(FetchHttpClient.layer)
      )
    )
  )
);

check(
  "reads the workspace's standing through /api/rpc/billing",
  standing._tag === "Success",
  JSON.stringify(standing).slice(0, 300)
);

// Whether the server bills, who pays for the workspace, and its month's
// account-days: what the billing page reads beside the standing.
const billingReads = await Effect.runPromiseExit(
  Effect.gen(function* billingReads() {
    const client = yield* BillingApi.Client;
    const options = { headers: inWorkspace };
    const month = new Date().toISOString().slice(0, 7);

    return {
      days: yield* client.AccountDays.get(
        PeriodId.make(`${workspaceId}.${month}`),
        options
      ),
      payer: yield* client.Billed.get(WorkspaceId.make(workspaceId), options),
      prices: yield* client.Prices({}, options),
    };
  }).pipe(
    Effect.provide(
      BillingApi.layerClient.pipe(
        Layer.provide(Domain.protocolHttp(`${app}/api/rpc/billing`)),
        Layer.provide(FetchHttpClient.layer)
      )
    )
  )
);

check(
  "reads the prices, the payer and the month's account-days through /api/rpc/billing",
  billingReads._tag === "Success",
  JSON.stringify(billingReads).slice(0, 300)
);

const pages = [
  // The session's active workspace opens.
  ["/", 307],
  [`/${workspaceId}/settings`, 200],
  [`/${workspaceId}/settings/members`, 200],
  [`/${workspaceId}/settings/api-keys`, 200],
  [`/${workspaceId}/settings/security`, 200],
  [`/${workspaceId}/settings/short-links`, 200],
  [`/${workspaceId}/settings/audit-log`, 200],
  [`/${workspaceId}/notifications`, 200],
  [`/${workspaceId}/settings/notifications`, 200],
  [`/${workspaceId}/settings/account`, 200],
  [`/${workspaceId}/settings/account/preferences`, 200],
  [`/${workspaceId}/settings/account/security`, 200],
  [`/${workspaceId}/posts`, 200],
  [`/${workspaceId}/posts?status=draft`, 200],
  [`/${workspaceId}/posts?layout=calendar`, 200],
  [`/${workspaceId}/posts/new`, 200],
  [`/${workspaceId}/posts/smoke-post-${run}`, 200],
  [`/${workspaceId}/drafts`, 307],
  [`/${workspaceId}/calendar`, 307],
  [`/${workspaceId}/settings/tags`, 200],
  [`/${workspaceId}/settings/channel-sets`, 200],
  [`/${workspaceId}/settings/queues`, 200],
  [`/${workspaceId}/settings/signatures`, 200],
  [`/${workspaceId}/settings/feeds`, 200],
  [`/${workspaceId}/settings/follow-ups`, 200],
  [`/${workspaceId}/settings/recycling`, 200],
  [`/${workspaceId}/posts/import`, 200],
  ["/review", 200],
  [`/${workspaceId}/settings/webhooks`, 200],
  [`/${workspaceId}/settings/partner`, 200],
  [`/${workspaceId}/blogs`, 200],
  [`/${workspaceId}`, 200],
  [`/${workspaceId}/channels`, 200],
  [`/${workspaceId}/channels/new`, 200],
  [`/${workspaceId}/channels/new/mastodon`, 200],
  [`/${workspaceId}/platforms`, 200],
  [`/${workspaceId}/media`, 200],
  [`/${workspaceId}/billing`, 200],
  ["/connect/mastodon/callback?state=synthetic", 200],
  ["/connect/wordpress-com/callback?state=synthetic", 200],
  ["/connect/link", 200],
  [`/${workspaceId}/channels/new/linkedin`, 200],
  [`/${workspaceId}/channels/new/discord`, 200],
  [`/${workspaceId}/channels/new/wordpress`, 200],
  [`/${workspaceId}/media?q=smoke&kind=image`, 200],
  ["/data-deletion/synthetic-unknown-code", 200],
  // The account's language is English: a French address goes to it.
  [`/fr/${workspaceId}/settings/members`, 307],
  [`/ws_nobody${run}/settings/members`, 404],
  ["/create", 200],
  ["/device", 200],
  ["/oauth/workspace", 200],
  [`/invitations/inv_smoke${run}`, 200],
] as const;

const answers = await Promise.all(
  pages.map(async ([path]) => {
    const response = await fetch(`${app}${path}`, {
      headers: { cookie },
      redirect: "manual",
    });

    return {
      location: response.headers.get("location"),
      status: response.status,
    };
  })
);

for (const [index, [path, status]] of pages.entries()) {
  const answer = answers[index];

  check(
    `${path} answers ${status}`,
    answer?.status === status,
    JSON.stringify(answer)
  );
}

const page = async (path: string): Promise<string> => {
  const response = await fetch(`${app}${path}`, { headers: { cookie } });

  return await response.text();
};

const editor = await page(`/${workspaceId}/editor`);

check("the video editor's page opens", !editor.includes("Not available yet"));

const members = await page(`/${workspaceId}/settings/members`);

check(
  "a workspace's page names it in its title",
  members.includes("Smoke workspace")
);

// The partner account: none yet, and whether this server lets its owner open one.
const partner = await Effect.runPromiseExit(
  Effect.gen(function* partnerRead() {
    const client = yield* AccessApi.Client;

    const selfService = yield* client.SelfService({}, { headers: inWorkspace });

    const account = yield* client.Partnership.get(
      WorkspaceId.make(workspaceId),
      { headers: inWorkspace }
    );

    return { account, selfService };
  }).pipe(Effect.provide(access))
);

check(
  "reads the partner account and its opening through /api/rpc/access",
  partner._tag === "Success" &&
    partner.value.account === null &&
    [true, false].includes(partner.value.selfService.canOpen),
  JSON.stringify(partner)
);

const signedOut = await fetch(`${app}/${workspaceId}/settings/members`, {
  redirect: "manual",
});

check(
  "a signed-out visitor is sent to sign in",
  signedOut.status === 307,
  signedOut.status
);

console.log(
  failures === 0 ? "all checks passed" : `${String(failures)} failed`
);

process.exit(failures === 0 ? 0 : 1);

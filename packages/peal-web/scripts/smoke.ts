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
import { Effect, Layer, Schedule, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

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
        email: `invited-${run}@example.test`,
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

const pages = [
  // The session's active workspace opens.
  ["/", 307],
  [`/${workspaceId}/settings`, 200],
  [`/${workspaceId}/settings/members`, 200],
  [`/${workspaceId}/settings/api-keys`, 200],
  [`/${workspaceId}/settings/security`, 200],
  [`/${workspaceId}/settings/short-links`, 200],
  [`/${workspaceId}/settings/audit-log`, 200],
  [`/${workspaceId}/posts`, 200],
  [`/${workspaceId}/settings/webhooks`, 200],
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

const parked = await page(`/${workspaceId}/posts`);

check(
  "a parked page says it is not available yet",
  parked.includes("Not available yet")
);

const members = await page(`/${workspaceId}/settings/members`);

check(
  "a workspace's page names it in its title",
  members.includes("Smoke workspace")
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

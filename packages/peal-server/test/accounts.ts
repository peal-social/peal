import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { Role } from "peal-domain-shared/Role";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { issueKey } from "../src/Auth/IssueKey.ts";

/** The origin the served app's pages come from, as the server trusts it by default (`PUBLIC_URL`). */
export const origin = "http://localhost:8787";

/** A made-up password for made-up accounts. */
const password = "synthetic-password-for-tests";

/** Someone signed up: their id and their browser's session cookie. */
export interface Person {
  readonly userId: UserId;
  readonly cookie: string;
}

const SignedUp = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });

/**
 * Signs `name` up through Better Auth's own route on the served server, as
 * the web app's form does, and keeps the session cookie it sets.
 */
export const signUp = (name: string) =>
  Effect.gen(function* () {
    const response = yield* HttpClient.execute(
      HttpClientRequest.post("/api/auth/sign-up/email").pipe(
        HttpClientRequest.setHeaders({ origin }),
        HttpClientRequest.bodyJsonUnsafe({ name, email: `${name}@example.test`, password }),
      ),
    );
    const body = yield* response.json;
    if (response.status !== 200)
      return yield* Effect.die(
        new Error(`sign-up answered ${response.status}: ${JSON.stringify(body)}`),
      );
    const { user } = yield* Schema.decodeUnknownEffect(SignedUp)(body);

    return {
      userId: UserId.make(user.id),
      cookie: Cookies.toCookieHeader(response.cookies),
    } satisfies Person;
  }).pipe(Effect.orDie);

/** What a browser sends with its session: the cookie, the page's origin, and the workspace it acts in. */
export const browser = (person: Person, workspaceId?: string) => {
  const headers: Record<string, string> = {};
  headers["cookie"] = person.cookie;
  headers["origin"] = origin;
  if (workspaceId !== undefined) headers[workspaceHeader] = workspaceId;
  return headers;
};

/** A slug made from any id: lower case, other characters as hyphens, 48 at most. */
export const slugOf = (id: string) =>
  Slug.make(
    id
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 48)
      .replace(/-+$/u, "")
      .padEnd(2, "0"),
  );

/** A workspace created by a new person, its owner. */
export const openWorkspace = (workspaceId: string, ownerName = `owner-${workspaceId}`) =>
  Effect.gen(function* () {
    const owner = yield* signUp(ownerName);
    const access = yield* AccessApi.Client;
    yield* access.CreateWorkspace(
      {
        workspaceId: WorkspaceId.make(workspaceId),
        name: `Workspace ${workspaceId}`,
        slug: slugOf(workspaceId),
      },
      { headers: browser(owner), consistency: "strong" },
    );

    return owner;
  }).pipe(Effect.orDie);

/** A new person who joined `workspaceId` in `role`, as an accepted invitation adds them. */
export const join = (workspaceId: string, role: Role, name: string) =>
  Effect.gen(function* () {
    const person = yield* signUp(name);
    const internal = yield* AccessInternalApi.Client;
    yield* internal.AddMember(
      { workspaceId: WorkspaceId.make(workspaceId), userId: person.userId, role },
      { consistency: "strong" },
    );

    return person;
  }).pipe(Effect.orDie);

/** An API key `maker` issues in `workspaceId`, holding `permissions`: its secret, shown this once. */
export const secretOf = (maker: Person, workspaceId: string, permissions: ReadonlyArray<string>) =>
  issueKey(
    { workspaceId: WorkspaceId.make(workspaceId), name: "Test key", permissions, expiresAt: null },
    Headers.fromInput(browser(maker, workspaceId)),
  ).pipe(
    Effect.map(({ key }) => key),
    Effect.orDie,
  );

/** The same, as the header that presents it. */
export const keyOf = (maker: Person, workspaceId: string, permissions: ReadonlyArray<string>) =>
  secretOf(maker, workspaceId, permissions).pipe(
    Effect.map((key) => ({ authorization: `Bearer ${key}` })),
  );

/**
 * Made-up accounts on a served server, over its public routes only: sign a
 * person up as the web app's form does, open their workspace over the
 * access model's Domain protocol, and issue an API key. For the scripts
 * that drive a deployed stack (`drive.ts`, `key.ts`).
 */
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The origin the server trusts cookie requests from by default (`PUBLIC_URL`). */
export const origin = "http://localhost:8787";

/** Someone signed up: their id, and the headers their browser sends in their workspace. */
export interface Owner {
  readonly userId: string;
  readonly headers: Record<string, string>;
}

/** Signs `name` up and keeps the session cookie. */
const signUp = async (url: string, name: string) => {
  const response = await fetch(`${url}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name, email: `${name}@example.test`, password: "synthetic-password-for-scripts" }),
  });
  const body = (await response.json()) as { user?: { id?: string } };
  if (response.status !== 200 || body.user?.id === undefined) {
    throw new Error(`sign-up answered ${response.status}: ${JSON.stringify(body)}`);
  }
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  return { userId: body.user.id, cookie };
};

/** A new person, owner of the new workspace `id`, acting in it from their browser. */
export const openWorkspace = async (url: string, name: string, id: string): Promise<Owner> => {
  const person = await signUp(url, name);
  const headers = { cookie: person.cookie, origin };
  await Effect.runPromise(
    Effect.gen(function* () {
      const access = yield* AccessApi.Client;
      yield* access.CreateWorkspace({ workspaceId: WorkspaceId.make(id) }, { headers, consistency: "strong" });
    }).pipe(
      Effect.provide(
        AccessApi.layerClient.pipe(
          Layer.provide(Domain.protocolHttp(`${url}/rpc/access`)),
          Layer.provide(FetchHttpClient.layer),
        ),
      ),
    ),
  );
  return { userId: person.userId, headers: { ...headers, "peal-workspace": id } };
};

/** An API key `owner` issues in their workspace, holding `permissions`: its secret. */
export const issueKey = async (url: string, owner: Owner, name: string, permissions: ReadonlyArray<string>) => {
  const response = await fetch(`${url}/api/keys`, {
    method: "POST",
    headers: { ...owner.headers, "content-type": "application/json" },
    body: JSON.stringify({ name, permissions }),
  });
  const body = (await response.json()) as { key?: string };
  if (response.status !== 201 || body.key === undefined) {
    throw new Error(`issuing a key answered ${response.status}: ${JSON.stringify({ ...body, key: undefined })}`);
  }
  return body.key;
};

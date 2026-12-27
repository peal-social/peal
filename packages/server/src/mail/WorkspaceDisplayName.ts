import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AuthService } from "../auth/AuthService.ts";
import { UNNAMED_WORKSPACE } from "./UnnamedWorkspace.ts";

/** What the owners call this workspace. When that can't be read, the mail still goes out. */
export const workspaceDisplayName = (
  workspaceId: string,
  fallback: string = UNNAMED_WORKSPACE,
): Effect.Effect<string> =>
  Effect.gen(function* () {
    const maybeAuth = yield* Effect.serviceOption(AuthService);
    const maybePeal = yield* Effect.serviceOption(PealApi.Client);
    if (Option.isNone(maybeAuth) || Option.isNone(maybePeal)) {
      return fallback;
    }

    const headers = yield* maybeAuth.value.internalSystemHeaders("workspace-mail");
    const workspace = yield* maybePeal.value.WorkspaceMembers.get(WorkspaceId.make(workspaceId), {
      headers,
    });
    const name = workspace?.name?.trim() ?? "";

    return name.length > 0 ? name : fallback;
  }).pipe(Effect.orElseSucceed(() => fallback));

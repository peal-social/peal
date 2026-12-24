import { MemberAddress, MemberDirectory, RemoveMember } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PealBetterAuth } from "./EnterpriseAuth.ts";

const decodeRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    input: Schema.Struct({
      userId: Schema.toType(RemoveMember.fields.userId),
      workspaceId: Schema.toType(RemoveMember.fields.workspaceId),
    }),
  }),
);

/**
 * `MemberDirectory` middleware backed by the person's account, since invitations are accepted with
 * the address someone signs in with. If the lookup fails so does the command, so no invitation can
 * outlive the membership.
 */
export const MemberDirectoryLive: Layer.Layer<MemberDirectory> = Layer.effect(
  MemberDirectory,
  Effect.gen(function* () {
    const maybeAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);

    return (effect, options) =>
      Effect.gen(function* () {
        const request = decodeRequest(options.payload);
        if (Option.isNone(request)) {
          return yield* Effect.die("MemberDirectory guards a command that names no member");
        }

        const { userId, workspaceId } = request.value.input;
        const account = Option.isSome(maybeAuth)
          ? yield* maybeAuth.value.emailOf(userId).pipe(Effect.orDie)
          : null;
        const row =
          account === null && Option.isSome(maybeStore)
            ? yield* maybeStore.value.getMembership(workspaceId, userId).pipe(Effect.orDie)
            : null;

        return yield* Effect.provideService(effect, MemberAddress, {
          email: account ?? row?.email ?? null,
        });
      });
  }),
);

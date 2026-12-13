import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import { InvitationMail } from "peal-domain-access/Invitation/InvitationMail.external";
import { AuthHandle } from "./AuthHandle.ts";
import { localeOf } from "./AuthOptions.ts";

/**
 * The access model's invitation emails, through sign-in's mail: in the
 * invitee's language when they have an account, else the inviter's, with
 * the inviter's name, and a link to the web app's page that answers it
 * (`/invitations/<id>`), which asks before it accepts anything.
 */
export const InvitationMailLive = InvitationMail.toLayer(
  Effect.gen(function* () {
    const handle = yield* AuthHandle;

    return {
      send: (invitation) =>
        Effect.gen(function* () {
          const auth = yield* handle.auth;
          const instance = yield* auth.auth;
          const context = yield* Effect.promise(() => instance.$context);
          const inviter = yield* Effect.promise(() =>
            context.internalAdapter.findUserById(invitation.invitedBy),
          );
          const invitee = yield* Effect.promise(() =>
            context.internalAdapter.findUserByEmail(invitation.email),
          );
          const locale = localeOf(invitee?.user ?? inviter ?? {});
          yield* auth.send({
            _tag: "Invitation",
            to: invitation.email,
            locale,
            url: `${auth.settings.publicUrl}${locale === "en" ? "" : `/${locale}`}/invitations/${invitation.invitationId}`,
            inviterName: inviter?.name ?? "",
            workspaceName: invitation.workspaceName,
            role: invitation.role,
          });
        }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped),
    };
  }),
);

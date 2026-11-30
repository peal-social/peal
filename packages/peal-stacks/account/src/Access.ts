import * as Cloudflare from "@alchemy.run/cloudflare";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

import type { AccountSecrets, AccountSettings } from "./Settings.ts";

/**
 * What every environment's Access applications share: the owner's policy,
 * the Bypass policy that opens what outside services call, and the emailed
 * one-time PIN offered beside Google.
 *
 * A provider lets no one in by itself: the policies do, the owner's address
 * alone. No application names its providers (`allowedIdps`), so each offers
 * both.
 */
export const access = (settings: AccountSettings, secrets: AccountSecrets) =>
  Effect.gen(function* () {
    // A policy's name is its identity at Cloudflare: renaming one replaces
    // it, which protect() refuses.
    const owner = yield* Cloudflare.Access.Policy("OwnerOnly", {
      name: `${settings.ownerName} only`,
      decision: "allow",
      include: [{ email: { email: secrets.ownerEmail } }],
    }).pipe(RemovalPolicy.protect());

    // The paths that outside services call, open to everyone on an
    // environment otherwise behind Access. The same policy opens the blog's
    // media files in production, and the web app's error reports and the
    // emails' pictures on the sandbox: narrowing it closes those too.
    const publicCallbacks = yield* Cloudflare.Access.Policy("PublicCallbacks", {
      name: "Public callbacks",
      decision: "bypass",
      include: [{ everyone: {} }],
    }).pipe(RemovalPolicy.protect());

    // A code Cloudflare emails to the address typed, for scripted
    // recordings of the sandbox, as Google refuses automated browsers.
    // Cloudflare holds one per account: the one that exists is adopted.
    const oneTimePin = yield* Cloudflare.Access.IdentityProvider("OneTimePin", {
      name: "One-time PIN",
      type: "onetimepin",
      config: {},
    }).pipe(RemovalPolicy.protect());

    return {
      ownerPolicyId: owner.policyId,
      publicCallbacksPolicyId: publicCallbacks.policyId,
      oneTimePinId: oneTimePin.identityProviderId,
    };
  });

import {
  oauthDeviceAuthorizationClient,
  oauthProviderClient,
} from "@better-auth/oauth-provider/client";
import {
  adminClient,
  inferAdditionalFields,
  twoFactorClient,
} from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// Better Auth's client, for the browser. Without a base URL it calls
// /api/auth on the page's own origin, which the proxy forwards to the
// server, as it does the rest of /api.
export const authClient = createAuthClient({
  plugins: [
    // The language a user keeps on their account, which their emails use.
    inferAdditionalFields({
      user: { locale: { required: false, type: "string" } },
    }),
    adminClient(),
    // Two-step verification. Without a page to send the browser to, a
    // sign-in that needs the second step answers `twoFactorRedirect`, and
    // the sign-in form asks for the code in place, keeping an OAuth
    // authorization's signed query, which a reload would lose.
    twoFactorClient(),
    // During an OAuth authorization, sends the page's signed query with
    // each request (sign-in, workspace picker, consent), so Better Auth
    // resumes it; its answers then redirect the browser onwards.
    oauthProviderClient(),
    // The /device page, where the command line's code is approved.
    oauthDeviceAuthorizationClient(),
  ],
});

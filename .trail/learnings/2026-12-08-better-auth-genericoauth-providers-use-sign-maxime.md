---
title: Better Auth genericOAuth providers use sign-in social and return redirect false
author: Maxime
date: 2026-12-08
branch: t3/fix-google-sign-in-error
id: l-7d7c3e83
scope: repo
status: active
src: agent
touches:
  - packages/peal-server/src/Auth/AuthOptions.ts
  - packages/peal-server/test/SignIn.test.ts
  - packages/peal-web/src/App.ts
  - packages/peal-web/src/auth/errors.ts
  - packages/peal-web/src/auth/service.ts
  - packages/peal-web/src/routes.ts
  - packages/peal-web/test/auth/errors.test.ts
  - packages/peal-web/test/auth/provider-return.test.ts
  - packages/peal-web/test/auth/service.test.ts
  - packages/peal-server/src/Auth/ProviderAdmission.ts
---

## Decided

- Start Google and OIDC sign-in via `POST /api/auth/sign-in/social` with `{ provider, disableRedirect: true }` and pass `invitationId` inside `additionalData: { invitationId }`. Better Auth 1.7 registers `genericOAuth` providers as first-class social providers on `/sign-in/social` and `/callback/:id` (no `/sign-in/oauth2` route exists; calling it 404s).
- Decode the provider start response's `{ url }` independently of `redirect: true`: with `disableRedirect: true`, Better Auth returns `{ url, redirect: false }`, whereas `OAuthRedirectSchema` strictly requires `redirect: true` for email sign-in OAuth continuation.
- Redirect signed-in users arriving back on `/login?from=provider` (without `error`) in `App.ts` via `providerReturnTargetOf`, since `signInReturn` sends successful callbacks back through `/login` to resolve the account's language.

## Watch out

- `lastLoginMethod`'s `customResolveMethod` receives the route template `ctx.path === "/callback/:id"` with the provider ID in `ctx.params.id`, not `/oauth2/callback/<provider>`.
- The `peal-invitation` header only works for `/sign-up/email`; for OAuth sign-ups, `admitProviderUser` reads `invitationId` from `getOAuthState()`, which Better Auth populates from `additionalData`.

## In the code:

- `packages/peal-web/src/auth/service.ts` (`AuthService.signInWithProvider`, `extractProviderRedirectUrl`)
- `packages/peal-web/src/App.ts` (`providerReturnTargetOf`)
- `packages/peal-web/src/routes.ts` (`frSearchKeys` including `invitation`)
- `packages/peal-server/src/Auth/AuthOptions.ts` (`signInMethodOf`, `lastLoginMethod`)
- `packages/peal-server/src/Auth/ProviderAdmission.ts` (`admitProviderUser`)

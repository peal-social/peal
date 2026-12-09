---
title: Mark Google Workspace reserved addresses so Workspace stack skips UserAlias
author: Maxime
date: 2026-12-09
branch: t3/resend-email-receiving
id: l-bfc1ba09
scope: repo
status: active
src: agent
touches:
  - packages/peal-docs/blume.config.ts
  - packages/peal-docs/docs/peal-api/self-hosting/email.mdx
  - packages/peal-docs/docs/peal-api/self-hosting/environment-variables.mdx
  - packages/peal-server/src/Billing/RequestMailLive.ts
  - packages/peal-server/src/Docker/RunnerSettings.ts
  - packages/peal-server/src/Mail/Mailer.ts
  - packages/peal-server/src/Mail/ResendMailer.ts
  - packages/peal-server/src/Mail/SmtpMailer.ts
  - packages/peal-server/src/Notifications/MailerLive.ts
  - packages/peal-server/test/Mail.test.ts
---

## Decided

- Mark Google Workspace reserved system addresses (`abuse`, `postmaster`) with `reserved: true` in the Workspace stack's alias list so it creates only their Gmail label and filter without attempting `Directory.insertUsersAliases`.
- Google Workspace delivers `abuse@` and `postmaster@` natively to the domain's super admin and rejects `UserAlias` creation with `BadRequest: Invalid Input: alias_email`.

## Tried and ruled out

- Adding `abuse` as a normal `UserAlias` entry: `Label-abuse` and `Filter-abuse` succeeded, while `Alias-abuse` failed with `BadRequest: Invalid Input: alias_email` and left a failed state entry to clean up.

## In the code

- `packages/peal-stacks/global/workspace/src/Settings.ts` (`AliasCategory.reserved`)
- `packages/peal-stacks/global/workspace/src/Workspace.ts` (skips `UserAlias` when `reserved` is true)
- `packages/peal-stacks/global/workspace/test/Workspace.test.ts`

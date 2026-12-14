---
title: Require explicit human approval for YouTube writes and disable unattended YouTube comment automations
author: Maxime
date: 2026-12-14
branch: t3/2d284dec
id: l-54a22305
scope: repo
status: active
src: agent
touches:
  - packages/peal-domain/automations/src/Workflow/WorkflowGraph.ts
  - packages/peal-domain/automations/test/Workflows.story.test.ts
  - packages/peal-domain/inbox/src/Comment/Comment.aggregate.ts
  - packages/peal-domain/inbox/src/Comment/ModerateComment.command.ts
  - packages/peal-domain/inbox/src/Comment/ReplyToComment.command.ts
  - packages/peal-domain/inbox/src/Platform.ts
  - packages/peal-domain/inbox/src/Thread/CommentOnPost.command.ts
  - packages/peal-domain/inbox/src/Thread/Thread.aggregate.ts
  - packages/peal-domain/inbox/test/AutomationTriggersAndPlatforms.story.test.ts
  - packages/peal-domain/inbox/test/Engage.story.test.ts
---

## Decided

- Hold every application-initiated (`ApiKey`, `OAuth`/MCP, `PartnerKey`, `Agent`) post targeting YouTube in `PendingApproval` regardless of the workspace's `approvals` setting, and reject application-initiated live YouTube target edits/metadata mutations with `NotChangeable("approvalRequired")`.
- Disable unattended YouTube comment automations (`automationSupport.youtube = "notAllowed"` and exclude `"youtube"` from workflow `commentPlatforms`), and require `memberInPerson` (`Session` only) for `ReplyToComment`, `CommentOnPost`, and `ModerateComment` on YouTube.
- Keep `peal-site` homepage, `/platforms/youtube/`, and EN/FR `privacy.md` aligned with the exact requested Google/YouTube scopes and human-in-the-loop controls.

## Why

- Google OAuth verification for `peal-production` rejected YouTube scopes citing YouTube API Services Developer Policies Sections III.I.15, III.G.1, III.I.2, III.C.3, and III.E.3.d, requiring either removal of YouTube from API/MCP/automations or explicit user approval before every YouTube upload, post, or reply, plus matching homepage and privacy policy disclosures.

## Watch out

- Do not re-enable `automationSupport.youtube` or add `"youtube"` back to `commentPlatforms` in `WorkflowGraph.ts`, and do not allow `approvals === "never"` to bypass human approval on application-initiated YouTube posts.
- Do not advertise `youtubeAnalytics_v2` watch metrics on `peal-site` until `yt-analytics.readonly` is actually requested in `YouTubeAdapter.ts` and verified with Google.

In the code:

- `packages/peal-domain/publishing/src/Post/Placement.ts`
- `packages/peal-domain/publishing/src/Change/Editing.decision.ts`
- `packages/peal-domain/publishing/src/Post/Post.aggregate.ts`
- `packages/peal-domain/inbox/src/Platform.ts`
- `packages/peal-domain/inbox/src/Comment/Comment.aggregate.ts`
- `packages/peal-domain/inbox/src/Thread/Thread.aggregate.ts`
- `packages/peal-domain/automations/src/Workflow/WorkflowGraph.ts`
- `packages/peal-site/src/i18n/messages.ts`
- `packages/peal-site/src/platform-pages.ts`
- `packages/peal-site/src/content/legal/en/privacy.md`
- `packages/peal-site/src/content/legal/fr/privacy.md`

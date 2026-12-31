# 30-Day Sub-Processor Notice Email

**Draft. Do not send it without the owner's go-ahead.** Section 6 of the [Data Processing Agreement](../../site/src/pages/legal/dpa.astro) requires this email, and an updated Annex III, at least 30 days before Peal Cloud moves.

## Before you send it

1. Replace `[EFFECTIVE_DATE — at least 30 days after sending]` everywhere in this file. Count 30 full days from the day the last email goes out.
2. Call +1 408 214 1997 to check that it still reaches PlanetScale. The legal notice shows it, and French law requires a working phone number for a host. The number comes from a PlanetScale guide dated March 2023; their website no longer lists one.
3. Publish the planned change in Annex III on the day you send, because the agreement asks for both. The rest of the legal pages stay as they are until the move. Add this under the current Annex III table:

   > **Planned change on [EFFECTIVE_DATE — at least 30 days after sending]:** PlanetScale, Inc. will host the PostgreSQL database in Frankfurt, Germany (AWS `eu-central-1`), with automatic full-database backups kept for 2 days. Cloudflare, Inc. will run the Peal Cloud servers on Cloudflare Containers in its European Union jurisdiction. They replace Scaleway SAS. PlanetScale is a United States company; transfers rely on the EU Standard Contractual Clauses and the EU–U.S. Data Privacy Framework.

4. Send it to every workspace owner, including owners of Free workspaces. Keep the list of recipients and the sending time.

## The email

**Subject:** Peal Cloud is changing its hosting providers on [EFFECTIVE_DATE — at least 30 days after sending]

**From:** hello@peal.social

**To:** Workspace owners

**Body:**

Hello,

On [EFFECTIVE_DATE — at least 30 days after sending], Peal Cloud will move from Scaleway in Paris to two other providers. This email is the 30-day notice we owe you under section 6 of our Data Processing Agreement. You don't need to do anything.

**What changes**

- PlanetScale, Inc. becomes a new sub-processor. It will host our PostgreSQL 18 database in Frankfurt, Germany (AWS eu-central-1).
- Cloudflare, Inc., which already stores your media and our encrypted backups, will also run the Peal servers. They will run on Cloudflare Containers, restricted to the European Union.
- Scaleway will stop hosting Peal Cloud. We will erase the old database and its backups there within 14 days of the move.

**Where your data is**

Our servers, the database, your media, our backups, and our operational logs (Axiom) will all be in the European Union.

PlanetScale and Cloudflare are US companies. If either has to process personal data outside the European Economic Area, the EU Standard Contractual Clauses and the EU–U.S. Data Privacy Framework apply. As today, Cloudflare's global network carries traffic to and from Peal, and Resend sends our emails from the United States.

**Backups and analytics**

We will have two sets of backups:

- PlanetScale backs up the full database every 12 hours and keeps those backups for 2 days in Frankfurt. They include synced analytics.
- We also export the database every 6 hours, encrypt the export with our own key, and keep it for 5 days in Cloudflare R2 in the EU. These exports leave out synced analytics, as they do now.

We will keep daily YouTube and X post metrics for 27 days instead of 29, so that copies in backups are also gone within 30 days.

**If you have questions or want to object**

Write to legal@peal.social within 30 days of this email. If you object on data protection grounds, we will look for a solution with you. If we can't find one before the move, you can end your subscription without penalty and we will refund the unused part of what you paid.

The Data Processing Agreement lists every sub-processor: https://peal.social/legal/dpa

Maxime Bourmaud
President, Peal
15 rue Paul Verlaine, 85710 La Garnache, France

## On the day of the move

- Merge and publish the updated legal, enterprise, and docs pages, with that day as "Last Update" on the DPA, privacy policy, legal notice, and security page, and in their Markdown versions (`packages/site/src/pages/legal/[slug].md.ts`).
- Keep Scaleway SAS in Annex III and the privacy policy until its disks and backups are erased. The updated pages no longer list it, so add it back for those days or publish them after the erasure.
- Check that no custom backup schedule or protected backup exists in PlanetScale. Either would keep YouTube and X metrics past 30 days.

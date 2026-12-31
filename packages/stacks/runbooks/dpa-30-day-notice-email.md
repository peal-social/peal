# 30-Day Sub-Processor Notice Email

**No external customers?** If nobody outside Peal owns a workspace, there is no one to notify: skip the email and the 30-day wait, and do the move and the merge as soon as staging is ready.

**Draft. Do not send it without the owner's go-ahead.** Section 6 of the [Data Processing Agreement](../../site/src/pages/legal/dpa.astro) requires this email, and an updated Annex III, at least 30 days before Peal Cloud moves.

## Before you send it

1. Replace `[EFFECTIVE_DATE — at least 30 days after sending]` everywhere in this file. Count 30 full days from the day the last email goes out.
2. Check PlanetScale's entry on [dataprivacyframework.gov](https://www.dataprivacyframework.gov/participant/6402) again if you send after its next certification date, November 12, 2027. On December 31, 2026 it showed:
   - `Active` for the EU–U.S. Data Privacy Framework, its UK Extension, and the Swiss–U.S. framework, for data other than HR data
   - the phone number +1 415 390 6648 and the address in the legal notice

3. Publish the planned change in Annex III on the day you send, because the agreement asks for both. The rest of the legal pages stay as they are until the move. Add this under the current Annex III table:

   > **Planned change on [EFFECTIVE_DATE — at least 30 days after sending]:** PlanetScale, Inc. will host the PostgreSQL database in Frankfurt, Germany (AWS `eu-central-1`), with automatic full-database backups (with point-in-time recovery) kept for 2 days and encrypted at rest by PlanetScale. Cloudflare, Inc. will run the Peal Cloud servers on Cloudflare Containers in its European Union jurisdiction. They replace Scaleway SAS, where the old database and its backups will be erased within 48 hours of the move. PlanetScale is a United States company; transfers rely on the EU Standard Contractual Clauses and the EU–U.S. Data Privacy Framework.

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
- Scaleway will stop hosting Peal Cloud. We will delete the synced YouTube and X analytics from the old database on the day of the move, and erase that database and its backups there within 48 hours.

**Where your data is**

Our servers, the database, your media, our backups, and our operational logs (Axiom) will all be in the European Union.

PlanetScale and Cloudflare are US companies. If either has to process personal data outside the European Economic Area, the EU Standard Contractual Clauses and the EU–U.S. Data Privacy Framework apply. As today, Cloudflare's global network carries traffic to and from Peal, and Resend sends our emails from the United States.

**Backups and analytics**

We will have two sets of backups:

- PlanetScale backs up the full database every 12 hours (with point-in-time recovery) and keeps those backups for 2 days in Frankfurt. They include synced analytics. PlanetScale encrypts them at rest.
- We also export the database every 6 hours, encrypt the export with our own `age` key before it leaves our servers, and keep it for 5 days in Cloudflare R2 in the EU. These exports leave out synced analytics, as they do now.

We will keep daily YouTube and X post metrics for 27 days instead of 29, so that copies in backups are also gone within 30 days.

**If you have questions or want to object**

Write to legal@peal.social within 30 days of this email. If you object on data protection grounds, we will look for a solution with you. If we can't find one before the move, you can end your subscription without penalty and we will refund the unused part of what you paid.

The Data Processing Agreement lists every sub-processor: https://peal.social/legal/dpa

Maxime Bourmaud
President, Peal
15 rue Paul Verlaine, 85710 La Garnache, France

## Before the move

- Merge the single-writer branch (Phase 0) into `main`, and `main` into this branch. Then run `bun run docs:generate` here, so that `PEAL_POSTGRES_MAX_CONNECTIONS` appears in `environment-variables.mdx`. Don't merge this branch into `main` yet: that starts a deploy of the website.
- Rehearse the PlanetScale part of [restore-database.md](./restore-database.md#peal-cloud-on-planetscale) once on staging, with both options. It covers point-in-time recovery, restoring Peal's encrypted R2 backup, and deleting unused branches within 24 hours.
- Check that no custom backup schedule or protected backup exists in PlanetScale. Either would keep YouTube and X metrics past 30 days.

## On the day of the move

1. Merge this branch and publish the updated legal, enterprise, and docs pages the same day, once Peal runs on Cloudflare Containers and PlanetScale. Set "Last Update" to that day in each of these places:
   - the DPA, privacy policy, legal notice, and security page in `packages/site/src/pages/legal/`
   - their Markdown versions in `packages/site/src/pages/legal/[slug].md.ts`
   - the Privacy policy entry of `legalHubItems` in `packages/site/src/lib/marketing-data.ts`, the only one of the four with a date there
2. Check that Annex III and the privacy policy still show the temporary Scaleway SAS entry. The updated pages include it.
3. As soon as the data in PlanetScale is checked, delete the synced YouTube and X analytics from the old Scaleway database. Peal must be stopped there, but PostgreSQL has to be running for this.

## Within 48 hours of the move

1. Erase the old Scaleway database volume and every backup or dump on that server. Metrics that were 27 days old at the move are then gone before day 30, and deleted data is gone within the 5 days we promise for backups and the 7 days we promise for YouTube. After this, you can only go back to Scaleway with a new export from PlanetScale.
2. Right after that, remove the Scaleway SAS entry from `dpa.astro`, `privacy-policy.astro`, and the DPA summary in `[slug].md.ts`, set "Last Update" again, and publish.

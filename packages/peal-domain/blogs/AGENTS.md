# peal-domain-blogs

## Domain judgment & invariants

- **Vocabulary:** Peal's piece is an `article`; the remote site's copy is a `post`. Pre-send edits use `EditArticle`, post-send updates use `UpdateArticle`. Removing from the site is unpublishing; `DeleteArticle` removes from Peal only. An article is a sibling of a social post, never one.
- **File hold/release subtlety:** `Release` is the sole handler that re-holds files after a prior release so a late release cannot drop a re-acquired hold; never release files currently held again.
- **No approvals workflow:** Articles refuse with `approvalRequired` where a social post would wait for approval; unpublishing is never refused.
- **Staged update titles:** Keep staged update titles (`stage`/`settle`) aside until the remote site accepts the update.
- **Shared copies to keep aligned until extracted to `peal-domain-shared`:** `Schedule/TimeZone.ts`, `Schedule/WallClock.ts`, `SitePlatform`, refusal rejections, and retry cadence mirror `publishing` / `social-accounts`.
- **Stored reasons and codes are add-only.**

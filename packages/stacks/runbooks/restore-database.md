# Restore PostgreSQL Database

Steps 1 to 11 are for PostgreSQL in Docker: self-hosting, and Peal Cloud until it moves. Once Peal Cloud runs on Cloudflare Containers and PlanetScale, start at [Peal Cloud on PlanetScale](#peal-cloud-on-planetscale), which says when to come back to steps 5 to 9.

**You need:** Docker access to the host, and the owner's go-ahead. Commands use `--context peal-prod-host`. Times are UTC.

## 1. Prove the backup first

This does not touch the live database.

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup list
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup drill --backup <id>
```

To prove it on a network without internet access, follow [Test a backup without internet access](../../site/src/content/docs/self-hosting/operate.mdx#test-a-backup-without-internet-access) with `BACKUP=peal-prod-postgres-backup`, and add `--context peal-prod-host` to each `docker` command.

**Delete the download right after the test**, also when it failed or was cut short. Nothing removes `/work/offline` for you, and it must never stay longer than 5 days after its backup was made: the privacy policy promises that deleted data is gone from backups by then.

## 2. Stop Peal

Note the time.

```sh
docker --context peal-prod-host stop peal-prod-server
```

## 3. Restore beside the damaged database

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup \
  peal-backup restore --backup <id> --into peal_restore
```

If a restore fails mid-way, `peal-backup restore` drops `peal_restore` automatically. If the container was killed mid-restore (`SIGKILL`/OOM), drop any leftover partial database before retrying:

```sh
docker --context peal-prod-host exec peal-prod-postgres psql -X -v ON_ERROR_STOP=1 -U peal -d postgres -c "DROP DATABASE IF EXISTS peal_restore WITH (FORCE);"
```

## 4. Swap the names

Pause the sidecar so nothing is connected.

```sh
docker --context peal-prod-host stop peal-prod-postgres-backup
docker --context peal-prod-host exec -i peal-prod-postgres psql -X -v ON_ERROR_STOP=1 -U peal -d postgres <<'SQL'
ALTER DATABASE peal RENAME TO peal_damaged;
ALTER DATABASE peal_restore RENAME TO peal;
SQL
```

## 5. Hold every scheduled post

The restored data plans every post that was scheduled at the time of the backup. Some of them went out since then, some were deleted, and others were changed. Peal **would publish them all as they were**, so hold them before it starts. Then release those that nobody touched.

`posts.sql` prints the statement that releases each waiting post, with a number at the end that changes when the post does. Put the time you noted in step 2 in it. A post that was due before that time is never printed.

```sh
psql_peal() {
  docker --context peal-prod-host exec -i peal-prod-postgres \
    psql -X -qAt -v ON_ERROR_STOP=1 -U peal -d "$1" -1 -f -
}

cat > posts.sql <<'SQL'
SELECT format('UPDATE peal_scheduled_jobs SET status = %L, last_error = NULL, updated_at = now() WHERE id = %L; -- %s',
    'pending', job.id, md5(concat_ws('|', extract(epoch FROM job.run_at), post.value)))
  FROM peal_scheduled_jobs AS job
  JOIN alchemy_domain_objects AS post
    ON post.object = 'Peal.PostAggregate/' || job.target_ref AND post.key = 'meta'
  WHERE job.kind = 'publishPost' AND job.status = 'pending' AND job.attempts = 0
    AND job.run_at >= '<peal-stopped-at-utc>'::timestamptz;
SQL

cat > hold.sql <<'SQL'
ALTER TABLE peal_scheduled_jobs ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;
UPDATE peal_scheduled_jobs
SET status = CASE WHEN attempts > 0 THEN 'running' ELSE 'failed' END,
    attempts = CASE WHEN attempts > 0 THEN max_attempts ELSE 0 END,
    lease_expires_at = CASE WHEN attempts > 0 THEN now() END,
    next_run_at = NULL,
    last_error = 'Held after a database restore. Check the network before rescheduling.',
    updated_at = now()
WHERE kind = 'publishPost' AND status IN ('pending', 'running');
SQL

psql_peal peal < posts.sql > restored-posts.txt && psql_peal peal < hold.sql
```

If this prints an error, correct it and run it again before you go on. Use `failed`, not `cancelled`: Peal reads a status it does not know as `pending`. A post that was going out during the backup has `attempts` above 0. Peal marks it as failed or unconfirmed when it starts, and sends nothing.

### Release the posts that did not change

`release.txt` gets the posts that still wait in `peal_damaged` too, for the same time and with the same content:

```sh
psql_peal peal_damaged < posts.sql > damaged-posts.txt &&
  grep -Fx -f damaged-posts.txt restored-posts.txt > release.txt
psql_peal peal < release.txt
```

**Release nothing** when `peal_damaged` cannot be read, when the damage put older data back in it, and on a new server. It cannot show what went out or changed, so every post stays held.

### Save the posts that stay held

```sql
SELECT workspace_id, target_ref AS post_id, run_at FROM peal_scheduled_jobs
WHERE kind = 'publishPost' AND last_error LIKE 'Held after a database restore%'
ORDER BY workspace_id, run_at;
```

Peal still shows these posts as scheduled, but it never sends them. You tell each workspace about its own in step 9.

## 6. List what was deleted or withdrawn since the backup

The restore brought back erased workspaces, disconnected accounts, withdrawn X consent, removed members, old roles, and revoked keys, links and invitations. It also brought back posts that people deleted, changed or moved. In Axiom, list the commands on `peal-prod-traces` after the backup time and save the list. The object is in `domain.id`; for members, roles and invitations it is the workspace, and for posts it is the post:

```apl
['peal-prod-traces']
| where _time >= datetime(<backup-started-at-utc>)
| extend _custom = column_ifexists("attributes.custom", dynamic({}))
| extend domain_command = tostring(_custom['domain.command']),
         domain_id = tostring(_custom['domain.id']),
         domain_aggregate = tostring(_custom['domain.aggregate'])
| where domain_command in (
    "EraseWorkspace",
    "DisconnectSocialAccount",
    "DisconnectAdAccount",
    "SetXAnalyticsOptIn",
    "DeleteMediaAsset",
    "ConfigureAdAccountWrites",
    "RemoveMember",
    "ChangeMemberRole",
    "RevokeInvitation",
    "RevokeApiKey",
    "RevokeOAuthConsent",
    "RevokeReviewBatch",
    "RevokeConnectLink",
    "RevokeWebhookEndpoint",
    "CancelPost",
    "UpdatePost",
    "SchedulePost"
  )
| project _time, domain_command, domain_aggregate, domain_id
| order by _time asc
```

This list is not complete. Revoking an API key or an OAuth app in Peal, and changing single sign-on, SCIM or a password, sends no command, so none of it is in the traces. Step 7 finds those in the database.

**Cross out every command that was the damage itself, or that an intruder ran.** You apply the others in step 7 and repeat them in step 9. A crossed-out command would erase the same workspace again, or put an accomplice back as owner. The audit events in step 7 show who ran some of them. If you are not sure about a command, ask someone who was an owner in the backup before you go on, above all for `EraseWorkspace`.

Check deleted user accounts and Meta deletion callbacks in the server logs (`peal-prod-logs`) as well.

## 7. Withdraw that access again, before Peal starts

Once the server is up, every restored key and link works. Run this section on `peal` while it is still stopped.

End every session, agent connection, review link and connect link. People sign in again, agents ask for access again, and workspaces send new links:

```sql
BEGIN;
DELETE FROM "session";
DELETE FROM "verification";
DELETE FROM "oauthAccessToken";
DELETE FROM "oauthRefreshToken";
DELETE FROM "oauthConsent";
UPDATE peal_visitor_tokens SET revoked = true WHERE NOT revoked;
COMMIT;
```

### Compare with the damaged database

`access.sql` prints, for each thing that gives access, the statement that takes it away. `psql_peal` is the function from step 5:

```sh
cat > access.sql <<'SQL'
SELECT regexp_replace(statement, '[\r\n]+', ' ', 'g') FROM (
  SELECT format('UPDATE peal_api_keys SET revoked = true WHERE id = %L;', id) AS statement
    FROM peal_api_keys WHERE NOT revoked
  UNION ALL
  SELECT format('UPDATE peal_webhook_endpoints SET revoked = true WHERE id = %L;', id)
    FROM peal_webhook_endpoints WHERE NOT revoked
  UNION ALL
  SELECT format('DELETE FROM peal_oauth_tokens WHERE account_ref_id = %L;', account_ref_id)
    FROM peal_oauth_tokens
  UNION ALL
  SELECT format('UPDATE peal_oauth_tokens SET x_analytics_opt_in = false WHERE account_ref_id = %L;', account_ref_id)
    FROM peal_oauth_tokens WHERE x_analytics_opt_in
  UNION ALL
  SELECT format('UPDATE peal_ad_account_safety SET enable_writes = false WHERE workspace_id = %L AND ad_account_id = %L;', workspace_id, ad_account_id)
    FROM peal_ad_account_safety WHERE enable_writes
  UNION ALL
  SELECT format('DELETE FROM peal_workspace_memberships WHERE workspace_id = %L AND user_id = %L;', workspace_id, user_id)
    FROM peal_workspace_memberships
  UNION ALL
  SELECT format('DELETE FROM "account" WHERE id = %L;', id)
    FROM "account"
  UNION ALL
  SELECT format('UPDATE "account" SET "password" = NULL WHERE id = %L; -- %s', id, md5("password"))
    FROM "account" WHERE "password" IS NOT NULL
  UNION ALL
  SELECT format('UPDATE "user" SET "emailVerified" = false WHERE id = %L; -- password %s', "userId", md5("password"))
    FROM "account" WHERE "password" IS NOT NULL
  UNION ALL
  SELECT format('UPDATE peal_oauth_apps SET status = %L WHERE id = %L;', 'revoked', id)
    FROM peal_oauth_apps WHERE status <> 'revoked'
  UNION ALL
  SELECT format('UPDATE "oauthClient" SET disabled = true WHERE "clientId" = %L;', "clientId")
    FROM "oauthClient" WHERE disabled IS NOT TRUE
  UNION ALL
  SELECT format('UPDATE peal_enterprise_saml SET enabled = false WHERE workspace_id = %L; -- %s', workspace_id,
      md5(concat_ws('|', domain, domain_verified, entity_id, entry_point, issuer, certificate)))
    FROM peal_enterprise_saml WHERE enabled
  UNION ALL
  SELECT format('DELETE FROM "ssoProvider" WHERE "providerId" = %L; -- %s', "providerId",
      md5(concat_ws('|', "domain", "domainVerified", "issuer", "samlConfig")))
    FROM "ssoProvider"
  UNION ALL
  SELECT format('UPDATE peal_enterprise_scim SET enabled = false WHERE workspace_id = %L; -- %s', workspace_id, md5(token_hash))
    FROM peal_enterprise_scim WHERE enabled
) AS access;
SQL

cat > roles.sql <<'SQL'
SELECT regexp_replace(format('UPDATE peal_workspace_memberships SET role = %L WHERE workspace_id = %L AND user_id = %L;', role, workspace_id, user_id), '[\r\n]+', ' ', 'g')
  FROM peal_workspace_memberships;
SQL
```

Now print both databases and keep the differences. `withdraw.txt` gets the statements that only `peal` prints. `roles.txt` gets the roles in `peal_damaged` that are not the same in `peal`:

```sh
psql_peal peal < access.sql > restored.txt
psql_peal peal_damaged < access.sql > damaged.txt
psql_peal peal < roles.sql > restored-roles.txt
psql_peal peal_damaged < roles.sql > damaged-roles.txt
grep -Fxv -f damaged.txt restored.txt > withdraw.txt
grep -Fxv -f restored-roles.txt damaged-roles.txt > roles.txt
```

If a command on `peal_damaged` prints an error, stop and use "If `peal_damaged` cannot be compared" instead.

### Take out what the damage did

**Do not apply the files yet.** The comparison cannot tell why a row is different. People may have withdrawn that access, or the damage may have deleted or changed the row. If it was the damage, its line deletes the data you are restoring, or gives an intruder's role back.

Count the lines for each table. Many lines for one table usually mean the damage reached it:

```sh
cut -d' ' -f1-3 withdraw.txt roles.txt | sort | uniq -c
```

Then look for the reason for each line, in the step 6 traces and in the audit events of `peal_damaged`:

```sql
SELECT created_at, workspace_id, actor_id, action, target_id FROM peal_audit_events
WHERE created_at >= '<backup-started-at-utc>' AND category IN ('auth', 'keys', 'connections')
ORDER BY created_at;
```

API keys, OAuth apps, single sign-on and SCIM settings are in the audit events. Accounts, webhooks, ad writes, members and roles are in the traces, with members a directory removed over SCIM. Passwords and sign-in accounts are in neither.

| What you find | What to do |
| --- | --- |
| Someone withdrew it, and they were allowed to | Keep the line |
| The damage did it, or an intruder did | Delete the line from the file, and cross its command out in the step 6 list |
| No reason, and the line is in `roles.txt` or starts with `DELETE` | Delete the line, and ask an owner of the workspace before step 8 |
| No reason, and the line is in `withdraw.txt` and starts with `UPDATE` | Keep the line. It only switches access off, and people can set it up again |
| Too many lines to check, or the damage reached the audit events too | Delete both files and use the next section |

A changed password has two lines with the same number at the end: one for `"account"` and one for `"user"`. Keep both or delete both.

If an owner confirms a line you deleted, put it back, and its command in the step 6 list too. When both files are right, apply them:

```sh
cat withdraw.txt roles.txt | psql_peal peal
```

Run the six commands of the comparison again. The files must now hold only the lines you deleted, and in `roles.txt` the members who joined after the backup: they are not in `peal`, so their lines change nothing. Then delete the `.txt` files.

Peal has no password reset. A user whose password you cleared signs up again with the same address and chooses a new one. The link Peal mails them confirms it, and they are back in the same account with the same workspaces. People who sign in with Google, GitHub or single sign-on can go on doing so. If Peal asks them to confirm their address, they open the link it mails them. Single sign-on or SCIM that changed since the backup is now off, so ask the owner to set it up again.

### If `peal_damaged` cannot be compared

Do this when `peal_damaged` cannot be read, when the damage reached too much of it to check, and on a new server, where it is empty. Nothing else records which API keys, OAuth apps, sign-on settings and passwords were withdrawn, so end them all, even if the traces look complete:

```sql
BEGIN;
UPDATE peal_api_keys SET revoked = true;
UPDATE peal_oauth_apps SET status = 'revoked';
UPDATE "oauthClient" SET disabled = true WHERE "clientId" IN (SELECT client_id FROM peal_oauth_apps);
UPDATE peal_enterprise_saml SET enabled = false;
DELETE FROM "ssoProvider";
UPDATE peal_enterprise_scim SET enabled = false;
UPDATE "user" SET "emailVerified" = false WHERE id IN (SELECT "userId" FROM "account" WHERE "password" IS NOT NULL);
UPDATE "account" SET "password" = NULL;
COMMIT;
```

Everyone who had a password signs up again with the same address, as described above. Then apply the commands of step 6 that are not crossed out. Read the audit events if you still can. If you cannot, ask an owner from the backup about each `EraseWorkspace`, `DisconnectSocialAccount`, `DisconnectAdAccount` and `RemoveMember`, because these statements delete rows:

```sql
DELETE FROM peal_oauth_tokens WHERE account_ref_id IN (…) OR workspace_id IN (…);
UPDATE peal_oauth_tokens SET x_analytics_opt_in = false WHERE account_ref_id IN (…);
UPDATE peal_webhook_endpoints SET revoked = true WHERE id IN (…);
UPDATE peal_ad_account_safety SET enable_writes = false WHERE ad_account_id IN (…);
DELETE FROM peal_workspace_memberships WHERE workspace_id IN (…);
```

The traces do not say which member was removed or changed. Ask an owner of each workspace still listed for `RemoveMember` or `ChangeMemberRole`, and of each workspace in `peal_enterprise_scim`, and delete its other memberships until they answer. Save those rows first, so you can put back the members they confirm. If the traces are missing too, do this for every workspace, and ask what else they withdrew.

## 8. Start Peal and the sidecar

```sh
docker --context peal-prod-host start peal-prod-server peal-prod-postgres-backup
```

Check `https://api.peal.social/readyz`, sign in, and open a workspace.

## 9. Repeat the commands and replay billing events

The SQL of step 7 closes access but does not reach the domain log. Repeat in Peal, the same day, every command of step 6 that is not crossed out. **Never repeat a crossed-out command.** It would do the damage again. Start with `RevokeInvitation`: a revoked invitation works again until then, for the person it was sent to.

Repeat `CancelPost` for each held post it names. Do not repeat `UpdatePost` and `SchedulePost`: the traces do not hold the new text or time. Instead, send each workspace the list of its held posts from step 5, and say which ones the traces show as changed. Ask them to check each post on its network, delete it if it is already out or no longer wanted, and otherwise correct it and schedule it again.

If you can read `peal_damaged`, its audit events show what else owners changed. Run the query of step 7 again, leave out what the damage or an intruder did, and tell them what they need to set up again.

Then resend Stripe events created since the backup from the Stripe dashboard.

## 10. Take a new backup

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup once
```

Analytics refill within about 30 minutes.

## 11. Drop the damaged database within 24 hours

It still holds YouTube and X metrics up to 27 days old, and nothing purges them there.

```sql
DROP DATABASE peal_damaged;
```

## New server

Deploy the App stack first (`plan`, then `deploy`), with the same `PEAL_ENCRYPTION_KEY` and `PEAL_BACKUP_ENCRYPTION_KEY`. Then follow steps 1 to 10. In step 4 the empty database takes the name `peal_damaged`; drop it. In step 5 release nothing, so every post stays held. In step 7 there is nothing to compare with, so end all access as described there.

## Without Peal's tools

Download the two parts from R2 and run `age -d` on each with the backup key:

```sh
age -d -o database.dump database.dump.age
age -d -o domain-objects.copy domain-objects.copy.age
pg_restore --no-owner -d <db> database.dump
psql -X -v ON_ERROR_STOP=1 -d <db> -c "\copy alchemy_domain_objects(object,key,value,at) from 'domain-objects.copy'"
```

Then go on with step 5 before you start Peal.

On PlanetScale, or when the backup came from there, use [option B](#option-b-restore-peals-own-encrypted-backup) instead, which adds `--schema=public`.

## Peal Cloud on PlanetScale

The database is `peal-prod` on PlanetScale, PostgreSQL 18 in Frankfurt (`eu-central-1`). Peal runs in an EU Cloudflare Container that the `PealCloud` stack (`packages/stacks/src/cloud.stack.ts`) deploys.

**This procedure hasn't been rehearsed from start to finish.** Do it once on staging before the move.

**You need:** the owner's go-ahead, `pscale` signed in, `psql` 16 or later (and `pg_restore` 18 for option B), Docker, and `age`. For option B you also need the backup key from its offline copy.

| Choose | When | What you get |
| --- | --- | --- |
| **Option A:** PlanetScale's own backups | The damage is less than 2 days old, and PlanetScale works | Any moment from the oldest backup up to 5 minutes ago, with synced analytics |
| **Option B:** Peal's encrypted backup in R2 | PlanetScale lost the backups or can't be used, or you need an older copy, up to 5 days | The state at one of the 6-hourly backups. Analytics sync again |

**The 24-hour rule.** Delete every restored, spare, or damaged branch that Peal doesn't use within 24 hours. Peal only deletes old YouTube and X metrics from the branch it runs on. Metrics can be 27 days old when a backup is made, and the backup can be 2 days old when you restore it. After 24 more hours they reach 30 days, the most we may keep them.

### Stop Peal from writing

There is no switch that pauses the container. `/__peal_ops/kill` stops it, but its alarm starts it again within a minute. `peal_writer` doesn't help either: it only keeps two servers apart on the same database, and a restored branch is another database. So take away its access to the damaged branch:

1. In PlanetScale, open **Settings > Roles** on the damaged branch. Find the role that `PealCloudServerRole` created, click **...**, and choose **Reset credentials**. Don't copy the new password anywhere.
2. Create a role for yourself on the damaged branch. It stops working after a day:

   ```sh
   pscale role create peal-prod main restore-damaged --ttl 24h \
     --inherited-roles postgres,pg_read_all_data,pg_signal_backend
   ```

3. Load its connection URL. It must use port `5432`, the database `postgres`, and `sslmode=verify-full`. Nothing shows while you paste:

   ```sh
   export PGSSLROOTCERT=system
   read -rs DAMAGED_URL
   ```

4. End the sessions that are still open, with the server role's username from the Roles page, without the part after the dot:

   ```sh
   psql "$DAMAGED_URL" -X -v role=<server-role-username> <<'SQL'
   SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = :'role';
   SELECT pg_sleep(10);
   SELECT count(*) AS still_open FROM pg_stat_activity WHERE usename = :'role';
   SQL
   ```

Go on only when `still_open` is 0. Note the time: it is `<peal-stopped-at-utc>` in step 5. `https://api.peal.social/readyz` now answers `503`, and no post goes out.

### Option A: restore with PlanetScale

1. Open **Backups**. Under **Point-in-time recovery**, choose the branch and a time just before the damage. Or pick one of the 12-hourly backups and click **Restore to new branch**. The new branch is always in the same region as the old one, so it stays in Frankfurt.
2. Name it `restore-<yyyy-mm-dd>`, with the same cluster size as production.
3. The restored tables still belong to the old server role. Give them to `postgres`, or Peal can't update its tables when it starts:

   ```sh
   pscale role list peal-prod restore-<yyyy-mm-dd>
   pscale role reassign peal-prod restore-<yyyy-mm-dd> <old-server-role-id> --successor postgres
   ```

Then go on with [Check the restored branch](#check-the-restored-branch).

### Option B: restore Peal's own encrypted backup

The backups are in the R2 bucket `peal-cloud-prod-postgres-backups`. `peal-backup restore` puts a backup in a new database next to `postgres`, but the stack always connects to `postgres`. So use `peal-backup` to test and download the backup, and `pg_restore` to load it.

1. In PlanetScale, create an empty branch in Frankfurt named `restore-<yyyy-mm-dd>`. If PlanetScale can't be used, prepare an empty PostgreSQL 18 database in the European Union instead. Ask the owner first: another provider is a new sub-processor.
2. Create a role on it, and load its connection URL as above:

   ```sh
   pscale role create peal-prod restore-<yyyy-mm-dd> restore-new --ttl 24h --inherited-roles postgres
   read -rs RESTORED_URL
   ```

3. In Cloudflare, create an R2 API token that can only read this bucket. Then set these on your computer. `IMAGE` is the `PEAL_BACKUP_IMAGE` of the running release:

   ```sh
   IMAGE=<peal-backup-image@sha256:digest>
   export S3_ENDPOINT=https://<account-id>.eu.r2.cloudflarestorage.com
   export S3_BUCKET=peal-cloud-prod-postgres-backups
   read -rs S3_ACCESS_KEY_ID && export S3_ACCESS_KEY_ID
   read -rs S3_SECRET_ACCESS_KEY && export S3_SECRET_ACCESS_KEY
   read -rs PEAL_BACKUP_ENCRYPTION_KEY && export PEAL_BACKUP_ENCRYPTION_KEY
   export DATABASE_URL="$RESTORED_URL"
   peal_backup() {
     docker run --rm -v peal-restore:/work -e DATABASE_URL -e PEAL_BACKUP_ENCRYPTION_KEY \
       -e S3_ENDPOINT -e S3_BUCKET -e S3_ACCESS_KEY_ID -e S3_SECRET_ACCESS_KEY "$IMAGE" "$@"
   }
   ```

4. Pick a backup, prove that it's good, and download it. The drill restores it into a temporary PostgreSQL in the container and compares every row count:

   ```sh
   peal_backup list
   peal_backup drill --backup <id>
   peal_backup download --backup <id> --into /work/offline
   mkdir -m 700 restore
   docker run --rm -v peal-restore:/work:ro --entrypoint tar "$IMAGE" -C /work/offline -cf - . | tar -xf - -C restore
   ```

5. In the folder that holds `database.dump.age`, decrypt both parts with the backup key and load them:

   ```sh
   age -d -o database.dump database.dump.age
   age -d -o domain-objects.copy domain-objects.copy.age
   PGSSLMODE=verify-full PGSSLROOTCERT=system pg_restore --schema=public --role=postgres \
     --no-owner --no-privileges --exit-on-error --single-transaction -d "$RESTORED_URL" database.dump
   psql "$RESTORED_URL" -X -v ON_ERROR_STOP=1 \
     -c "\copy public.alchemy_domain_objects (object, key, value, at) from 'domain-objects.copy'" -c "ANALYZE"
   ```

6. Delete the decrypted files, the download, and the R2 token right away, also when something failed:

   ```sh
   rm -r restore
   docker volume rm peal-restore
   unset PEAL_BACKUP_ENCRYPTION_KEY S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY DATABASE_URL
   ```

PlanetScale keeps its own extensions, such as `hypopg`, in schemas named `pscale_*`. `peal-backup` leaves those out with `--exclude-schema=pscale_*`, and `--schema=public` restores only Peal's tables. That's why the same backup loads into a clean PlanetScale branch and into plain PostgreSQL 18. On a server without a role named `postgres`, leave out `--role=postgres`. On one without TLS, leave out both `PGSSL` settings.

### Check the restored branch

For option A, create a role and load its URL now, as in step 2 of option B. Then compare the two branches:

```sh
for url in "$DAMAGED_URL" "$RESTORED_URL"; do
  psql "$url" -X <<'SQL'
SELECT (SELECT count(*) FROM alchemy_domain_objects) AS domain_objects,
       (SELECT count(*) FROM peal_scheduled_jobs) AS jobs,
       (SELECT count(*) FROM peal_workspace_memberships) AS memberships,
       (SELECT count(*) FROM "user") AS users;
SHOW max_connections;
SQL
done
```

Every count must make sense for the time you restored. After option B, `domain_objects` is lower, because synced analytics aren't in the backup.

### Hold posts and withdraw access

Do steps 5, 6, and 7 above before Peal starts. **Without step 5, Peal publishes old posts again.** Use this `psql_peal` instead of the one in step 5. The rest of the commands stay the same, with `peal` for the restored branch and `peal_damaged` for the damaged one:

```sh
psql_peal() {
  case "$1" in
    peal) url="$RESTORED_URL" ;;
    peal_damaged) url="$DAMAGED_URL" ;;
    *) return 1 ;;
  esac
  psql "$url" -X -qAt -v ON_ERROR_STOP=1 -1 -f -
}
```

### Point Peal at the restored branch

1. In PlanetScale, promote the restored branch to production with the same cluster size and replicas as before. Then choose **Set as default branch**. Check in its cluster parameters that `max_connections` is at least 60.
2. In `packages/stacks/src/cloud.stack.ts`, set `branch` of `PealCloudServerRole` to the name of the restored branch:

   ```ts
   branch: "restore-<yyyy-mm-dd>",
   ```

   This makes the stack create a new role on that branch and put its URL in `DATABASE_URL`, with port `5432` and `sslmode=verify-full`. Don't rely on the default branch alone: the stack may still have the old one saved.

3. Plan, read the plan, then deploy. Without `PEAL_CLOUD_CUTOVER_ACTIVE=true`, the deploy removes the routes and Peal goes offline:

   ```sh
   export PEAL_CLOUD_CUTOVER_ACTIVE=true
   bun run --cwd packages/stacks plan:cloud -- --stage prod
   bun run --cwd packages/stacks deploy:cloud -- --stage prod
   ```

   The plan must replace `PealCloudServerRole` and update `PealCloudWorker`. It must not delete or replace the database, a bucket, or a route. Commit the change to `cloud.stack.ts`, or the next deploy goes back to the old branch.

The new `DATABASE_URL` makes the container restart: the old one stops before the new one starts.

### Check Peal

```sh
curl -fsS https://api.peal.social/readyz
psql "$RESTORED_URL" -X -c "SELECT generation, updated_at FROM peal_writer"
```

`readyz` must answer `200`, and `updated_at` must be the time the new container started. Sign in and open a workspace. Then do step 9 above, and take a new backup:

```sh
read -rs PEAL_CLOUD_OPS_TOKEN
curl -fsS -X POST -H @- https://api.peal.social/__peal_ops/backup <<<"x-peal-ops-token: $PEAL_CLOUD_OPS_TOKEN"
```

### Clean up within 24 hours

1. Delete the damaged branch and every other branch Peal doesn't use. Deleting a branch also removes access to its backups.
2. Look at **Backups**. PlanetScale keeps the backup you restored from for longer, so check that none is older than 2 days and that none is protected.
3. Delete the `restore-new` role, with `--successor postgres`, and run `unset DAMAGED_URL RESTORED_URL PEAL_CLOUD_OPS_TOKEN`.
4. If you restored to another server, delete that database once Peal no longer uses it.

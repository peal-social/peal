# Restore PostgreSQL Database

**You need:** Docker access to the host, and the owner's go-ahead. Commands use `--context peal-prod-host`. Times are UTC.

## 1. Prove the backup first

This does not touch the live database.

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup list
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup drill --backup <id>
```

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

## 5. Hold the posts that may already be out

A post published after the backup is due again in the restored data and **would be published twice**. Save the list, then hold them:

```sql
SELECT id, workspace_id, target_ref, run_at, status FROM peal_scheduled_jobs
WHERE kind = 'publishPost' AND status IN ('pending', 'running') AND run_at <= now()
ORDER BY run_at;

UPDATE peal_scheduled_jobs
SET status = 'failed', lease_expires_at = NULL, updated_at = now(),
    last_error = 'Held after a database restore. Check the network before rescheduling.'
WHERE kind = 'publishPost' AND status IN ('pending', 'running') AND run_at <= now();
```

Use `failed`, not `cancelled`: Peal reads a status it does not know as `pending`. Check each post on its network with the workspace before rescheduling it.

## 6. List what was deleted or withdrawn since the backup

The restore brought back erased workspaces, disconnected accounts, withdrawn X consent, removed members, old roles, and revoked keys, links and invitations. In Axiom, list the commands on `peal-prod-traces` after the backup time. The object is in `domain.id`; for members, roles and invitations it is the workspace:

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
    "RevokeWebhookEndpoint"
  )
| project _time, domain_command, domain_aggregate, domain_id
| order by _time asc
```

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

Then apply the list from step 6:

```sql
DELETE FROM peal_oauth_tokens WHERE account_ref_id IN (…) OR workspace_id IN (…);
UPDATE peal_api_keys SET revoked = true WHERE id IN (…);
UPDATE peal_webhook_endpoints SET revoked = true WHERE id IN (…);
UPDATE peal_ad_account_safety SET enable_writes = false WHERE ad_account_id IN (…);
```

If the traces are missing or incomplete, revoke every API key: `UPDATE peal_api_keys SET revoked = true;`.

The traces do not say which member was removed or changed. Run these in both `peal` and `peal_damaged`, and compare:

```sql
SELECT workspace_id, user_id, email, role FROM peal_workspace_memberships ORDER BY 1, 2;
SELECT "userId", md5("password") FROM "account" WHERE "password" IS NOT NULL ORDER BY 1;
SELECT workspace_id, token_prefix, enabled FROM peal_enterprise_scim ORDER BY 1;
```

Make `peal` match for everyone who lost access:

```sql
DELETE FROM peal_workspace_memberships WHERE workspace_id = '…' AND user_id = '…';
UPDATE peal_workspace_memberships SET role = '…' WHERE workspace_id = '…' AND user_id = '…';
UPDATE "account" SET "password" = NULL WHERE "password" IS NOT NULL AND "userId" IN (…);
UPDATE peal_enterprise_scim SET enabled = false WHERE workspace_id IN (…);
```

A user whose password you cleared sets a new one from the reset email. If `peal_damaged` cannot be read, ask an owner of each workspace listed for `RemoveMember` or `ChangeMemberRole`, and delete its other memberships until they answer.

## 8. Start Peal and the sidecar

```sh
docker --context peal-prod-host start peal-prod-server peal-prod-postgres-backup
```

Check `https://api.peal.social/readyz`, sign in, and open a workspace.

## 9. Repeat the commands and replay billing events

The SQL of step 7 closes access but does not reach the domain log. Repeat every command of step 6 in Peal, the same day. Start with `RevokeInvitation`: a revoked invitation works again until then, for the person it was sent to. Then resend Stripe events created since the backup from the Stripe dashboard.

## 10. Take a new backup

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup once
```

Analytics refill within about 30 minutes.

## 11. Drop the damaged database within 24 hours

It still holds YouTube and X metrics up to 29 days old, and nothing purges them there.

```sql
DROP DATABASE peal_damaged;
```

## New server

Deploy the App stack first (`plan`, then `deploy`), with the same `PEAL_ENCRYPTION_KEY` and `PEAL_BACKUP_ENCRYPTION_KEY`. Then follow steps 1 to 10. In step 4 the empty database takes the name `peal_damaged`; drop it.

## Without Peal's tools

Download the two parts from R2 and run `age -d` on each with the backup key:

```sh
age -d -o database.dump database.dump.age
age -d -o domain-objects.copy domain-objects.copy.age
pg_restore --no-owner -d <db> database.dump
psql -X -v ON_ERROR_STOP=1 -d <db> -c "\copy alchemy_domain_objects(object,key,value,at) from 'domain-objects.copy'"
```

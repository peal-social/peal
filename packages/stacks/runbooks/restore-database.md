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

## 6. List deletions made since the backup

The restore brought back erased workspaces, disconnected accounts and withdrawn X consent. In Axiom, list spans on `peal-prod-traces` after the backup time whose `domain.command` is `EraseWorkspace`, `DisconnectSocialAccount`, `DisconnectAdAccount`, `SetXAnalyticsOptIn`, `DeleteMediaAsset`, `RemoveMember`, `RevokeApiKey`, `RevokeOAuthConsent` or `RevokeWebhookEndpoint`. The object is in `domain.id`:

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
    "RemoveMember",
    "RevokeApiKey",
    "RevokeOAuthConsent",
    "RevokeWebhookEndpoint"
  )
| project _time, domain_command, domain_aggregate, domain_id
| order by _time asc
```

Check deleted user accounts and Meta deletion callbacks in the server logs (`peal-prod-logs`) as well.

**Before starting Peal**, delete the restored tokens of every disconnected account and erased workspace, so nothing syncs or publishes for them:

```sql
DELETE FROM peal_oauth_tokens WHERE account_ref_id IN (…) OR workspace_id IN (…);
```

## 7. Start Peal and the sidecar

```sh
docker --context peal-prod-host start peal-prod-server peal-prod-postgres-backup
```

Check `https://api.peal.social/readyz`, sign in, and open a workspace.

## 8. Repeat deletions and replay billing events

Repeat the deletions of step 6 in Peal, the same day. Then resend Stripe events created since the backup from the Stripe dashboard.

## 9. Take a new backup

```sh
docker --context peal-prod-host exec peal-prod-postgres-backup peal-backup once
```

Analytics refill within about 30 minutes.

## 10. Drop the damaged database within 24 hours

It still holds YouTube and X metrics up to 29 days old, and nothing purges them there.

```sql
DROP DATABASE peal_damaged;
```

## New server

Deploy the App stack first (`plan`, then `deploy`), with the same `PEAL_ENCRYPTION_KEY` and `PEAL_BACKUP_ENCRYPTION_KEY`. Then follow steps 1 to 9. In step 4 the empty database takes the name `peal_damaged`; drop it.

## Without Peal's tools

Download the two parts from R2 and run `age -d` on each with the backup key:

```sh
age -d -o database.dump database.dump.age
age -d -o domain-objects.copy domain-objects.copy.age
pg_restore --no-owner -d <db> database.dump
psql -X -v ON_ERROR_STOP=1 -d <db> -c "\copy alchemy_domain_objects(object,key,value,at) from 'domain-objects.copy'"
```

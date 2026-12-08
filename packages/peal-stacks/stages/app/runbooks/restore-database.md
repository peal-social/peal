# Restore the database

A restore brings back the whole Postgres cluster of a stage: Peal's
database and the blog's (`peal_blog`) where the stage runs the blog. The
blog's media stays in its own bucket, which a restore leaves as it is.

pgBackRest restores from the stage's backup repository (`../AGENTS.md`,
"Backups"): to its latest state, which loses at most the last 5 minutes,
or to a time since the oldest full backup kept, three to four weeks back.
Restoring to a time also rewinds everything after it, so prefer the
latest state unless what happened after the time is the damage. Times are
UTC.

Every command runs on the operator's machine against the stage's engine:
`--context peal-production` or `--context peal-sandbox` (the Docker
contexts the Servers stack's SSH targets name; none for a developer's
stage). `<stage>` is `production`, `sandbox` or the developer's stage.

## Before anything

1. **Check the backup restores**, without touching the stage:

   ```sh
   bun scripts/restore-drill.ts <stage> --context <context>
   ```

2. **Name the stage's services**, and keep the list: every step below
   uses their names, and step 7 gives each its count back.

   ```sh
   docker --context <context> service ls \
     --filter label=alchemy::stack=App --filter label=alchemy::stage=<stage> \
     --format '{{.Name}} {{.Replicas}} {{.Labels}}'
   ```

   The label `alchemy::id` names each one: `Postgres`, `PostgresBackups`,
   the Api, the cluster's runners, the web app and the fronts.

3. **See the backups** and the range of time they cover, in the backups
   scheduler's container:

   ```sh
   docker --context <context> exec --user postgres \
     "$(docker --context <context> ps --quiet --filter label=com.docker.swarm.service.name=<PostgresBackups service>)" \
     pgbackrest info
   ```

## Restore

4. **Stop every writer, then Postgres.** The Api, the runners and the web
   app first (`docker service scale <name>=0` for each), then
   `PostgresBackups` and `Postgres` the same way. Wait until `docker
   service ps <Postgres service>` shows no running task.

5. **Restore** into the stopped data volume, from a container of
   Postgres's own image with the scheduler's pgBackRest settings. Write
   them to a file of mode 600 in a folder of its own, as the drill does,
   and delete it after:

   ```sh
   folder="$(mktemp -d)"
   docker --context <context> service inspect <PostgresBackups service> \
     --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' \
     | grep '^PGBACKREST_' > "$folder/pgbackrest.env"
   chmod 600 "$folder/pgbackrest.env"
   image="$(docker --context <context> service inspect <Postgres service> \
     --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}')"
   docker --context <context> run --rm --env-file "$folder/pgbackrest.env" \
     --volume <PostgresData volume>:/var/lib/postgresql "$image" \
     gosu postgres pgbackrest --pg1-path=/var/lib/postgresql/18/docker restore --delta
   rm -rf "$folder"
   ```

   The data volume is the one `docker service inspect <Postgres service>`
   mounts at `/var/lib/postgresql`. On a developer's stage, also mount the
   repository's volume (`PostgresBackupRepository`) at
   `/var/lib/pgbackrest`, as `PostgresBackups` does. To a time instead of
   the latest state, end the command with:

   ```sh
   restore --delta --type=time "--target=2026-12-09 06:00:00+00" --target-action=promote
   ```

6. **Start Postgres** (`docker service scale <Postgres service>=1`), which
   replays the archived log up to the target, then accepts writes. It is
   done when this answers `f`:

   ```sh
   docker --context <context> exec --user postgres \
     "$(docker --context <context> ps --quiet --filter label=com.docker.swarm.service.name=<Postgres service>)" \
     psql --no-psqlrc -At -U peal -d peal -c 'SELECT pg_is_in_recovery()'
   ```

## Before the server starts again

7. **After a restore to a time**, a post that went out after the target
   is due again in the restored database, and would go out twice. Keep
   the Api and the runners stopped until someone has checked, with the
   workspaces that wrote them, each post due between the target and now.

8. **Turn the media sweeps off.** A restored database does not know the
   files uploaded after its restore point, and the sweeps would delete
   them for good. Deploy the stage with `PEAL_MEDIA_SWEEPS=off` in the
   deploy's environment (`PEAL_MEDIA_SWEEPS=off sh scripts/production.sh
   deploy`, `sh scripts/sandbox.sh deploy` likewise), which also gives
   every service the count the stack declares. Keep them off until the
   restore is final and the files uploaded since the restore point are
   dealt with; then hand the media folder to the restored database
   (`peal-server/src/Media/AGENTS.md`: `bun src/Media/ClaimFolder.ts`,
   checked first, then with `--yes`) and deploy again without the setting.

9. **Check from outside**: verify `https://app.peal.social/api/ready`
   returns `204`, `/login` returns `200`, `https://peal.social`, `/blog/`,
   `https://docs.peal.social` answer, and `https://peal.link/0000000` returns
   `404` with `{"code":"not_found"}`. Confirm the uptime monitor's production
   group is green and run `bun scripts/smoke.ts https://app.peal.social` from
   `packages/peal-server`.

10. **Take a full backup**: a restore to a time starts a new timeline,
    which the next backups build on.

    ```sh
    docker --context <context> exec --user postgres \
      "$(docker --context <context> ps --quiet --filter label=com.docker.swarm.service.name=<PostgresBackups service>)" \
      pgbackrest --type=full backup
    ```

## A new server

The stage's secrets are in the App stack's state, and production's have
a copy in Proton Pass (`.env.production`), the backups' passphrase
among them: a lost server loses none of them.

1. Make the new server with the Servers stack (a plan first), of the
   architecture the backups were made on: PostgreSQL restores its files on
   that architecture and no other.
2. Deploy the stage (`sh scripts/production.sh plan`, then `deploy`). Its
   database starts empty.
3. Restore with steps 2 to 10 above.

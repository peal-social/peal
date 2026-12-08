# A failed disk

Production's two SSDs are mirrored by Linux software RAID: `md0` holds
`/boot` and `md1` holds `/`, each on a partition of both disks. Two of the
Telemetry stack's Axiom monitors watch them (`telemetry/src/Monitors.ts`):

- `raid-degraded`, "A RAID array is degraded (production)": an array has
  lost one of its disks and runs on the other alone. It reads
  `peal_host_raid_degraded`, the last report of the last 45 minutes, and
  fires above 0.
- `disk-failing`, "A disk reports that it is failing (production)": a
  disk's SMART status says it is failing, or a prefail attribute is at its
  threshold. It reads `peal_host_disks_failing` the same way, and fires
  above 0.

Each checks every 5 minutes, fires on the first report that crosses, and
alerts the stage's Slack channel and Telegram chat with the monitor's name
and state alone (the Telemetry stack's guide); neither wakes the Claude
Code routine, as a disk is the owner's to handle on the server. The
reports are the server's own timer, `peal-disk-health`, which the Servers
stack's configuration installs (`src/Host/DiskHealth.ts`) and which posts
to the App stack's collector every 15 minutes. Either way the server
still runs, on borrowed time: on production's offer the hosting company
does not replace a disk, so the answer is to move to another server while
this one still serves.

Run every command on the server, as `ops`, through SSH's own tunnel
(`ssh ops@ssh.peal.social`), unless a step says otherwise. Never fail,
remove or add a disk to see what happens: on a mirror whose disks cannot
be replaced, that is the incident.

## Check it reports

Once after the Servers stack's first deploy of production, and after any
change to `src/Host/DiskHealth.ts`, since no alert says when the reports
stop (the monitors stay quiet without data, as they must on the sandbox,
whose cloud server reports neither gauge):

1. The timer is waiting, and the last run succeeded:

   ```sh
   systemctl list-timers 'peal-disk-health*'
   systemctl status peal-disk-health
   ```

2. In Axiom's console, under Query, an MPL query on production's metrics
   dataset, over the last hour, shows a point every 15 minutes for each
   of the three gauges: two arrays, none degraded, no disk failing.

   ```
   `peal-production-metrics`:`peal_host_raid_arrays`
   | align to 15m using last
   ```

   and the same with `peal_host_raid_degraded` and
   `peal_host_disks_failing`. Under Monitors, "A RAID array is degraded
   (production)" and "A disk reports that it is failing (production)"
   are both quiet.
3. The disks' baseline, for the owner's notes: power-on hours,
   reallocated and pending sectors, and the lifetime left:

   ```sh
   sudo smartctl -a /dev/sda
   sudo smartctl -a /dev/sdb
   ```

## When an alert fires

1. **Read the state.** In `/proc/mdstat`, a whole mirror shows `[UU]`; a
   missing member `[U_]`, and a failed one `(F)` after its partition:

   ```sh
   cat /proc/mdstat
   sudo mdadm --detail /dev/md0
   sudo mdadm --detail /dev/md1
   sudo smartctl -a /dev/sda
   sudo smartctl -a /dev/sdb
   lsblk --paths --sort HCTL --output hctl,name,size,model,rev,serial,tran,phy-sec --bytes
   ```

   Keep the outputs for the ticket and the incident's record. The serial
   numbers stay there: no alert or metric carries them.

2. **Take a full backup now**, while the database and the remaining disk
   answer, in the backups' scheduler's task (the App stack's
   `PostgresBackups` service), and check that it is listed:

   ```sh
   task="$(docker ps --quiet --filter label=com.docker.swarm.service.name=$(docker service ls --quiet --filter label=alchemy::id=PostgresBackups | head -n 1) | head -n 1)"
   docker exec --user postgres "$task" pgbackrest backup --type=full
   docker exec --user postgres "$task" pgbackrest info
   ```

   The write-ahead log keeps reaching the bucket every 5 minutes at most
   whatever happens next; this backup makes the restore short.

3. **Open a ticket with the hosting company**, with the outputs of step 1
   and which disk is failing. Expect another server, not a repair, and
   ask what the move costs and how soon a server can be had. Do not reboot
   the server by hand meanwhile: the nightly reboot a kernel update asks
   for is held while an array is degraded (`journalctl --unit
   peal-reboot`: `a reboot is pending, held while md1 is degraded`).

4. **Move to a new server.** A new Dedibox, installed with the
   administrators' keys the Servers stack registers with the project:
   its host name in `src/Settings.ts`, then the Servers stack's
   production stage (the lookup, the tags, the system's configuration),
   the Environment stack's (SSH's connector on the new engine), and the
   App stack's, which restores nothing by itself: run
   `app/scripts/restore-drill.ts` first to prove the backups, then follow
   the App stack's guide for a stage on a new server. Then
   [Check it reports](#check-it-reports) on the new server.

5. **Wipe the old server and give it back.** Once the new one serves and
   has its first backup, erase each disk that still answers from the
   hosting company's rescue system, with its own secure erase (ATA Secure
   Erase: the disk `not frozen` in `hdparm -I`, a temporary password the
   erase clears):

   ```sh
   sudo hdparm -I /dev/sda | grep frozen
   sudo hdparm --user-master u --security-set-pass erase /dev/sda
   sudo hdparm --user-master u --security-erase erase /dev/sda
   ```

   and the same for `/dev/sdb`. Ask the hosting company, in the ticket, to
   destroy a disk that no longer answers, then cancel the server.

6. **After.** In the incident's record: the outputs of step 1, the
   ticket's number and answer, the times of the backup, the move and the
   first backup on the new server, and the new disks' baseline.

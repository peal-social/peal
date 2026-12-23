/** Tables whose rows never enter a backup (schema and sequences still do). */
export const EXCLUDED_TABLE_DATA = [
  "public.peal_analytics_snapshots",
  "public.alchemy_domain_objects", // exported separately, filtered by row
] as const;

/**
 * Synced analytics in the domain log. YouTube and X metrics may live 29 days and no
 * backup retention fits in what is left of 30. Drop them all together: keeping a
 * view while its aggregates restart at event 1 freezes analytics silently.
 */
export const EXCLUDED_DOMAIN_OBJECTS_SQL = `(
  starts_with(object, 'Peal.PostMetricSnapshotAggregate/')
  OR starts_with(object, 'Peal.AdCampaignSnapshotAggregate/')
  OR object ~ '^Peal\\.Workspace(Organic)?AnalyticsView(V[0-9]+)?/'
)`;

export const BACKUP_INTERVAL_HOURS = 6;
export const BACKUP_RETENTION_DAYS = 5;
export const BACKUP_HEALTH_MAX_AGE_HOURS = 13;
export const BACKUP_POLL_INTERVAL_MINUTES = 10;
export const BACKUP_OBJECT_PREFIX = "v1/";

-- W-64a: the rows alert-history retention removes. Used by scripts/host/cabin-alert-history-prune and checked
-- against a real Postgres by AlertHistoryRetentionIntegrationTest. __DAYS__ is replaced with a whole number.
-- Kept however old: each alert key's latest RAISED/RESOLVED row, which says whether that alert is still open.
DELETE FROM alert_history WHERE id IN (
  SELECT id FROM alert_history
  WHERE occurred_at < now() - make_interval(days => __DAYS__)
    AND id NOT IN (
      SELECT DISTINCT ON (alert_key) id FROM alert_history
      WHERE action IN ('RAISED','RESOLVED')
      ORDER BY alert_key, occurred_at DESC, id DESC))

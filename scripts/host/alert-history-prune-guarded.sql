-- W-64a: runs alert-history-prune.sql as one statement that is undone unless it removes exactly the row count the owner
-- typed. __DELETE__ is that file's statement and __CONFIRMED__ the confirmed count.
DO $guard$
DECLARE removed bigint;
BEGIN
  __DELETE__;
  GET DIAGNOSTICS removed = ROW_COUNT;
  IF removed <> __CONFIRMED__ THEN
    RAISE EXCEPTION 'confirmed % rows but the delete matched %; nothing was deleted', __CONFIRMED__, removed;
  END IF;
  RAISE NOTICE 'DELETE %', removed;
END
$guard$

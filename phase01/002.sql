-- Keep the phase 01 primary key. A message number identifies one
-- measurement only in the authenticated bot/owner namespace.
ALTER TABLE fit3.measurements
  ADD COLUMN IF NOT EXISTS deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT 'kg' CHECK (unit IN ('kg','kg+g','g')),
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'telegram',
  ADD COLUMN IF NOT EXISTS original_mid bigint,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS time_known boolean NOT NULL DEFAULT false;
UPDATE fit3.measurements m SET original_mid = m.mid, created_at = i.at_time
 FROM fit3.inbox i WHERE (m.bot,m.owner,m.mid) = (i.bot,i.owner,i.mid)
 AND m.original_mid IS NULL;
ALTER TABLE fit3.measurements ALTER COLUMN created_at SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT now(), ALTER COLUMN original_mid SET NOT NULL;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='fit3.measurements'::regclass
                 AND conname='original_message') THEN
   ALTER TABLE fit3.measurements ADD CONSTRAINT original_message
   FOREIGN KEY(bot,owner,original_mid) REFERENCES fit3.inbox(bot,owner,mid);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS fit3.versions (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bot bigint NOT NULL, owner bigint NOT NULL, mid bigint NOT NULL,
  version int NOT NULL, event_mid bigint NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK(kind IN ('create','edit','delete','restore','undo')),
  measured timestamptz NOT NULL, grams int NOT NULL,
  unit text NOT NULL, deleted boolean NOT NULL, time_known boolean NOT NULL,
  FOREIGN KEY(bot,owner,mid) REFERENCES fit3.measurements(bot,owner,mid),
  FOREIGN KEY(bot,owner,event_mid) REFERENCES fit3.inbox(bot,owner,mid),
  UNIQUE(bot,owner,event_mid), UNIQUE(bot,owner,mid,version)
);
CREATE INDEX IF NOT EXISTS versions_owner ON fit3.versions(bot,owner,seq DESC);
INSERT INTO fit3.versions(bot,owner,mid,version,event_mid,changed_at,kind,measured,grams,unit,deleted,time_known)
 SELECT bot,owner,mid,version,mid,created_at,'create',measured,grams,unit,deleted,time_known
 FROM fit3.measurements WHERE version=1 ORDER BY created_at,mid
 ON CONFLICT DO NOTHING;

ALTER TABLE fit3.inbox ADD COLUMN voice jsonb;
CREATE TABLE fit3.speech(bot bigint,owner bigint,enabled boolean NOT NULL DEFAULT false, draft text,asked bigint,expires timestamptz, PRIMARY KEY(bot,owner));

CREATE TABLE fit3.training_session (
 bot bigint NOT NULL, owner bigint NOT NULL, mid bigint NOT NULL,
 started timestamptz NOT NULL, local_day date NOT NULL,
 finished timestamptz, journal jsonb NOT NULL,
 PRIMARY KEY(bot,owner,mid),
 CHECK(jsonb_typeof(journal->'entries')='array')
);
CREATE UNIQUE INDEX one_active_training ON fit3.training_session(bot,owner) WHERE finished IS NULL;
CREATE INDEX training_history ON fit3.training_session(bot,owner,started DESC);

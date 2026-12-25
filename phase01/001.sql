CREATE SCHEMA IF NOT EXISTS fit3;
CREATE TABLE IF NOT EXISTS fit3.inbox (
 bot bigint, uid bigint, owner bigint NOT NULL, mid bigint NOT NULL,
 at_time timestamptz NOT NULL, body text NOT NULL,
 reply text, sent boolean DEFAULT false,
 PRIMARY KEY(bot,uid), UNIQUE(bot,owner,mid)
);
CREATE TABLE IF NOT EXISTS fit3.measurements (
 bot bigint, owner bigint, mid bigint, measured timestamptz NOT NULL,
 grams int NOT NULL CHECK(grams BETWEEN 20000 AND 400000),
 PRIMARY KEY(bot,owner,mid),
 FOREIGN KEY(bot,owner,mid) REFERENCES fit3.inbox(bot,owner,mid)
);
CREATE INDEX IF NOT EXISTS history ON fit3.measurements(bot,owner,measured DESC,mid DESC);
CREATE TABLE IF NOT EXISTS fit3.dialog (
 bot bigint, owner bigint, state jsonb NOT NULL, PRIMARY KEY(bot,owner)
);

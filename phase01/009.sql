CREATE TABLE fit3.coach_memory (
 bot bigint, owner bigint, profile jsonb NOT NULL DEFAULT '{}',
 conversation jsonb NOT NULL DEFAULT '{}', PRIMARY KEY(bot,owner)
);

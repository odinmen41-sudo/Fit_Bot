CREATE TABLE fit3.recovery(bot bigint,owner bigint,mid bigint,day date NOT NULL,details jsonb NOT NULL,note text NOT NULL,PRIMARY KEY(bot,owner,mid));
CREATE INDEX recovery_day ON fit3.recovery(bot,owner,day);

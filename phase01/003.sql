ALTER TABLE fit3.inbox
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN retry_at timestamptz NOT NULL DEFAULT '-infinity',
  ADD COLUMN failed boolean NOT NULL DEFAULT false,
  ADD COLUMN photo bytea;
CREATE INDEX pending ON fit3.inbox(bot,owner,at_time,uid) WHERE NOT sent AND NOT failed;
CREATE TABLE fit3.ai_usage (
  bot bigint, day date, model text,
  calls integer NOT NULL DEFAULT 0, responses integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0, output_tokens bigint NOT NULL DEFAULT 0,
  PRIMARY KEY(bot,day,model)
);

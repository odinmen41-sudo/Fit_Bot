CREATE TABLE fit3.food_profile (
 bot bigint, owner bigint, data jsonb NOT NULL,
 PRIMARY KEY(bot,owner)
);
CREATE TABLE fit3.food_meal (
 bot bigint, owner bigint, mid bigint, day date NOT NULL,
 meal jsonb NOT NULL, deleted boolean NOT NULL DEFAULT false,
 PRIMARY KEY(bot,owner,mid)
);
CREATE INDEX food_period ON fit3.food_meal(bot,owner,day) WHERE NOT deleted;

CREATE TABLE fit3.program(bot bigint,owner bigint,name text,version integer,plan text NOT NULL, PRIMARY KEY(bot,owner,name,version));

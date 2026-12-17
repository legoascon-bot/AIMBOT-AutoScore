CREATE TABLE rooms (
 code TEXT PRIMARY KEY NOT NULL,
 host_token TEXT NOT NULL,
 guest_token TEXT,
 created INTEGER NOT NULL,
 offer TEXT,
 answer TEXT,
 game TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0
);

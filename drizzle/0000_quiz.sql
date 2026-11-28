CREATE TABLE games (
  id TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL,
  created INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX games_mode_created ON games (mode, created);
--> statement-breakpoint
CREATE TABLE questions (
  id TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE photos (
  id TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE lobby (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  game_id TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE login_limits (
  client TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

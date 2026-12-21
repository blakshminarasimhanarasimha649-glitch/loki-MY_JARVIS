-- JARVIS AI 5.0: roles, AI provider choice, resumable tasks, files, Android companion
ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'owner';
ALTER TABLE users ADD COLUMN provider TEXT DEFAULT 'workersai';
ALTER TABLE users ADD COLUMN gemini_model TEXT;
ALTER TABLE users ADD COLUMN gemini_memory INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN iter INTEGER DEFAULT 100000;
ALTER TABLE tasks ADD COLUMN lease INTEGER;
ALTER TABLE tasks ADD COLUMN updated INTEGER;
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT, mime TEXT, size INTEGER, data TEXT, created INTEGER);
CREATE INDEX IF NOT EXISTS idx_files ON files(user_id);
CREATE TABLE IF NOT EXISTS android_nodes(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT, token_hash TEXT NOT NULL, last_seen INTEGER DEFAULT 0, info TEXT);
CREATE INDEX IF NOT EXISTS idx_node_tok ON android_nodes(token_hash);
CREATE TABLE IF NOT EXISTS android_cmds(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, node_id INTEGER NOT NULL, task_id INTEGER, cmd TEXT, args TEXT, confirm INTEGER DEFAULT 0, status TEXT, result TEXT, created INTEGER, done INTEGER);
CREATE INDEX IF NOT EXISTS idx_cmd ON android_cmds(node_id,status);
CREATE INDEX IF NOT EXISTS idx_task_status ON tasks(status,lease);

CREATE TABLE IF NOT EXISTS tg_workspaces (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tg_checkpoints (
  id uuid PRIMARY KEY,
  workspace text NOT NULL REFERENCES tg_workspaces(id) ON DELETE CASCADE,
  spec json NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tg_checkpoints_recent ON tg_checkpoints(workspace, updated_at DESC);

-- Runs are immutable snapshots. They survive checkpoint edits and deletion.
CREATE TABLE IF NOT EXISTS tg_runs (
  id uuid PRIMARY KEY,
  workspace text NOT NULL REFERENCES tg_workspaces(id) ON DELETE CASCADE,
  spec json NOT NULL,
  result json NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('passed','failed','error')),
  status integer,
  elapsed integer NOT NULL,
  passed integer NOT NULL,
  total integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tg_runs_recent ON tg_runs(workspace, created_at DESC);

-- Additive migration. Existing checkpoints and runs stay untouched.
CREATE TABLE IF NOT EXISTS tg_suites (
  id uuid PRIMARY KEY,
  workspace text NOT NULL REFERENCES tg_workspaces(id) ON DELETE CASCADE,
  spec json NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace, id)
);
CREATE INDEX IF NOT EXISTS tg_suites_recent ON tg_suites(workspace, updated_at DESC);
CREATE TABLE IF NOT EXISTS tg_reports (
  id uuid PRIMARY KEY,
  workspace text NOT NULL,
  suite_id uuid NOT NULL,
  report json NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace, suite_id) REFERENCES tg_suites(workspace, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS tg_reports_recent ON tg_reports(workspace, suite_id, created_at DESC);

-- Public connection settings only. Never persist access tokens or login credentials.
CREATE TABLE IF NOT EXISTS tg_connections (
  id uuid PRIMARY KEY,
  workspace text NOT NULL REFERENCES tg_workspaces(id) ON DELETE CASCADE,
  spec json NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tg_connections_recent ON tg_connections(workspace, updated_at DESC);

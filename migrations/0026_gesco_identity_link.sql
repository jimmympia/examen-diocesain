-- Liaison des candidats locaux avec les identifiants GESCO.
-- Migration additive : aucun candidat, résultat ou note n'est modifié.

ALTER TABLE candidates ADD COLUMN gesco_student_id TEXT;
ALTER TABLE candidates ADD COLUMN gesco_school_year_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_gesco_student_id
ON candidates(gesco_student_id)
WHERE gesco_student_id IS NOT NULL
  AND trim(gesco_student_id) <> '';

CREATE TABLE IF NOT EXISTS integration_sync_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  integration_name TEXT NOT NULL DEFAULT 'gesco',
  action TEXT NOT NULL CHECK (
    action IN (
      'candidate_link',
      'candidate_sync',
      'class_mapping',
      'teacher_mapping',
      'marks_import'
    )
  ),
  entity_type TEXT NOT NULL,
  local_entity_id INTEGER,
  external_entity_id TEXT,
  school_year_id TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('success', 'partial', 'rejected', 'failed')
  ),
  details_json TEXT NOT NULL DEFAULT '{}',
  performed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_integration_sync_audit_created
ON integration_sync_audit(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_integration_sync_audit_entity
ON integration_sync_audit(entity_type, local_entity_id, created_at DESC);

-- Un même élève GESCO peut être candidat dans plusieurs années scolaires.
-- L'unicité porte sur l'identité GESCO et l'année cible.
-- Les liaisons historiques sont conservées.

DROP INDEX IF EXISTS idx_candidates_gesco_student_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_gesco_student_year
ON candidates(gesco_student_id, gesco_school_year_id)
WHERE gesco_student_id IS NOT NULL
  AND trim(gesco_student_id) <> ''
  AND gesco_school_year_id IS NOT NULL
  AND trim(gesco_school_year_id) <> '';

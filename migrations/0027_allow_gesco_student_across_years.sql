-- Autoriser un même élève GESCO à être candidat sur plusieurs années scolaires.
-- L'identité externe reste unique à l'intérieur d'une année cible.
BEGIN;

DROP INDEX IF EXISTS idx_candidates_gesco_student_id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_gesco_student_year
ON candidates(gesco_student_id, gesco_school_year_id)
WHERE gesco_student_id IS NOT NULL
  AND trim(gesco_student_id) <> ''
  AND gesco_school_year_id IS NOT NULL
  AND trim(gesco_school_year_id) <> '';

COMMIT;

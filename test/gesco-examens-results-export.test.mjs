import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const route = await readFile(new URL("../src/gesco.js", import.meta.url), "utf8");
const index = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const docs = await readFile(new URL("../docs/gesco-results-export.md", import.meta.url), "utf8").catch(() => "");

test("l'export est limité à l'espace administrateur authentifié", () => {
  assert.match(index, /path\.startsWith\("\/api\/admin\/gesco\/"\)/);
  assert.match(route, /\/api\/admin\/gesco\/exam-results\/preview/);
  assert.match(route, /\/api\/admin\/gesco\/exam-results\/import/);
});

test("l'export exige une publication finale et ne lit jamais les résultats provisoires", () => {
  assert.match(route, /FROM result_publication_history[\s\S]*is_finalized = 1[\s\S]*ORDER BY publication_number DESC LIMIT 1/);
  assert.match(route, /FROM result_snapshots WHERE publication_id = \?/);
});

test("l'administrateur choisit explicitement la séquence 4 ou 5 et la date réelle de l'examen", () => {
  assert.match(route, /!\[4, 5\]\.includes\(Number\(body\.sequenceNumber\)\)/);
  assert.match(route, /validIsoDate\(body\.examDate\)/);
  assert.ok(route.includes('/^\\d{4}-\\d{2}-\\d{2}$/.test(value)'));
  assert.match(app, /name="sequenceNumber" required>[\s\S]*?value="4">Séquence 4[\s\S]*?value="5">Séquence 5/);
  assert.match(app, /name="examDate" type="date" required/);
});

test("la classe cible est vérifiée auprès de GESCO avant de présenter l'aperçu", () => {
  assert.match(route, /api\/integrations\/examens\/classes/);
  assert.match(route, /api\/integrations\/examens\/sequence-for-date/);
  assert.match(route, /sequenceData\.sequenceNumber !== selection\.sequenceNumber/);
  assert.match(route, /X-Examens-Integration-Key/);
  assert.match(route, /targetClass/);
});

test("les candidats sont rapprochés par identifiant GESCO et année, session et classe", () => {
  assert.match(route, /gesco_student_id, gesco_school_year_id/);
  assert.match(route, /candidate\.gesco_school_year_id\) !== selection\.gescoSchoolYearId/);
  assert.match(route, /candidate\.session_id\) !== selection\.sessionId/);
  assert.match(route, /candidate\.class_id\) !== selection\.classId/);
  assert.match(route, /seenGescoStudents/);
});

test("chaque matière doit avoir une correspondance unique et chaque note publiée doit être complète", () => {
  assert.match(route, /const subjectNames = new Set\(\)/);
  assert.match(route, /normalizeName\(mark\?\.subjectName\) !== normalizeName\(expected\.subject_name\)/);
  assert.match(route, /malformedMarks/);
  assert.match(route, /Number\(snapshot\.missing_count\) !== 0/);
  assert.match(route, /mark\?\.score === null \|\| mark\?\.score === undefined/);
  assert.match(route, /score < 0 \|\| score > 20/);
});

test("l'envoi distant utilise le secret serveur, le point d'entrée GESCO et un délai borné", () => {
  assert.match(route, /api\/integrations\/examens\/sequence-results\/import/);
  assert.match(route, /GESCO_EXAMENS_SHARED_SECRET/);
  assert.match(route, /X-Examens-Integration-Key/);
  assert.match(route, /AbortSignal\.timeout\(20000\)/);
  assert.match(route, /redirect: "manual"/);
});

test("l'envoi exige un aperçu récent et bloque tout transfert partiel", () => {
  assert.match(route, /FRESH_PREVIEW_REQUIRED/);
  assert.match(route, /plan\.summary\.blocked > 0/);
  assert.match(route, /plan\.students\.length !== plan\.summary\.students/);
  assert.match(route, /previewToken !== plan\.previewToken/);
});

test("un nouvel essai après un import distant déjà réussi reste idempotent", () => {
  assert.match(route, /EXAMENS_PUBLICATION_ALREADY_IMPORTED/);
  assert.match(route, /alreadyImported/);
  assert.match(route, /RESULTS_EXPORTED_TO_GESCO/);
});

test("l'interface expose aperçu et confirmation séparés et ne transmet pas la clé au navigateur", () => {
  assert.match(app, /examensGescoExportForm/);
  assert.match(app, /examensGescoExportPreviewButton/);
  assert.match(app, /examensGescoExportImportButton/);
  assert.match(app, /api\("\/api\/admin\/gesco\/exam-results\/preview"/);
  assert.match(app, /api\("\/api\/admin\/gesco\/exam-results\/import"/);
  assert.match(app, /previewToken, confirm: true/);
  assert.doesNotMatch(app, /GESCO_EXAMENS_SHARED_SECRET/);
});

test("le transfert GESCO vers Examens transmet aussi la date saisie dans son aperçu", () => {
  assert.match(app, /gescoClassGroupId: String\(form\.elements\.gescoClassGroupId\.value\)\.trim\(\),\s*examDate: String\(form\.elements\.examDate\.value\)/);
});

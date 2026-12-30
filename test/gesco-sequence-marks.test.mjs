import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const route = await readFile(new URL("../src/gesco.js", import.meta.url), "utf8");
const index = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const candidates = await readFile(new URL("../src/candidates.js", import.meta.url), "utf8");
const identityMigration = await readFile(new URL("../migrations/0027_gesco_identity_per_school_year.sql", import.meta.url), "utf8");
const auditMigration = await readFile(new URL("../migrations/0026_gesco_identity_link.sql", import.meta.url), "utf8");
const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
test("les routes de transfert sont réservées à l'espace administrateur authentifié", () => {
  assert.match(index, /handleGescoMarks/);
  assert.match(index, /path\.startsWith\("\/api\/admin\/gesco\/"\)/);
  assert.match(route, /admin\/gesco\/sequence-marks\/preview/);
  assert.match(route, /admin\/gesco\/sequence-marks\/import/);
});
test("l'appel GESCO utilise HTTPS validé, le secret serveur et interdit les redirections", () => {
  assert.match(route, /normalizeGescoApiUrl\(env\.GESCO_API_URL\)/);
  assert.match(route, /GESCO_EXAMENS_SHARED_SECRET/);
  assert.match(route, /X-Examens-Integration-Key/);
  assert.match(route, /redirect: "manual"/);
  assert.match(route, /AbortSignal\.timeout/);
  assert.match(candidates, /endpoint\.protocol === "https:"/);
});
test("le transfert contrôle strictement la session, l'année, la classe et la séquence 1 à 6", () => {
  assert.match(route, /matchesGescoSchoolYear\(session\.name, source, selection\.gescoSchoolYearId\)/);
  assert.match(route, /normalizeName\(source\.class\.name\) !== normalizeName\(schoolClass\.name\)/);
  assert.match(route, /Number\.isInteger\(sequenceNumber\).*sequenceNumber < 1 \|\| sequenceNumber > 6/s);
  assert.match(route, /String\(student\.schoolYearId\) !== selection\.gescoSchoolYearId/);
  assert.match(route, /String\(student\.classGroupId\) !== selection\.gescoClassGroupId/);
});
test("les candidats sont rapprochés par identifiant GESCO et année, sans rapprochement nominal", () => {
  assert.match(route, /WHERE gesco_school_year_id = \?/);
  assert.match(route, /candidate\.gesco_student_id/);
  assert.match(route, /candidatesByGescoId\.get\(externalId\)/);
  assert.match(identityMigration, /UNIQUE INDEX IF NOT EXISTS idx_candidates_gesco_student_year/);
  assert.doesNotMatch(route, /findDuplicate|studentName\s*===/);
});
test("les matières nécessitent une correspondance unique et les notes restent sur 20", () => {
  assert.match(route, /assignmentsBySubject\.get\(subjectKey\)/);
  assert.match(route, /matches\.length === 1/);
  assert.match(route, /score > 20/);
  assert.match(route, /subject\.average === null/);
  assert.match(route, /subject\.complete/);
});
test("l'aperçu bloque les notes déjà présentes et exige un jeton de prévisualisation récent", () => {
  assert.match(route, /FROM marks m[\s\S]*c\.gesco_school_year_id = \?/);
  assert.match(route, /Une note existe déjà dans Examens Diocésains/);
  assert.match(route, /previewToken/);
  assert.match(route, /body\.confirm !== true/);
  assert.match(route, /FRESH_PREVIEW_REQUIRED/);
  assert.match(route, /TRANSFER_HAS_CONFLICTS/);
});
test("l'import insère des notes verrouillées sans mise à jour ni suppression", () => {
  assert.match(route, /INSERT INTO marks/);
  assert.match(route, /FROM json_each\(\?\)/);
  assert.match(route, /await db\.batch\(statements\)/);
  assert.doesNotMatch(route, /UPDATE marks|DELETE FROM marks|INSERT OR REPLACE INTO marks/);
});
test("l'import crée les deux journaux dans la même opération et utilise l'action autorisée marks_import", () => {
  assert.match(route, /INSERT INTO integration_sync_audit/);
  assert.match(route, /'marks_import'/);
  assert.match(route, /INSERT INTO audit_logs/);
  assert.match(route, /MARKS_IMPORTED_FROM_GESCO/);
  assert.match(auditMigration, /'marks_import'/);
});
test("l'interface charge les classes GESCO et sépare aperçu et confirmation", () => {
  assert.match(route, /api\/admin\/gesco\/classes/);
  assert.match(route, /classesRoute/);
  assert.match(route, /request\.method !== "GET"/);
  assert.match(app, /gescoSequenceTransferForm/);
  assert.match(app, /gescoSequenceLoadClasses/);
  assert.match(app, /gescoSequencePreviewButton/);
  assert.match(app, /gescoSequenceImportButton/);
  assert.match(app, /api\("\/api\/admin\/gesco\/sequence-marks\/preview"/);
  assert.match(app, /api\("\/api\/admin\/gesco\/sequence-marks\/import"/);
  assert.match(app, /previewToken/);
});
test("le choix de l'examen filtre les classes locales et invalide l'aperçu", async () => {
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /id="gescoSequenceLocalClass" name="classId" required">\s*<option value="">Choisir une classe<\/option>/);
  assert.match(app, /optionsForClasses\(transferExam\.value\)/);
  assert.match(app, /transferExam\?\.addEventListener\("change", syncTransferClasses\)/);
  assert.match(app, /syncTransferClasses\(\)/);
  assert.match(app, /syncTransferClasses[\s\S]*?clearTransferPreview\(\)/);
});

test("le numéro de séquence transmis sous forme de chaîne numérique est accepté", () => {
  assert.ok(route.includes('typeof rawSequence === "string" && /^\\d+$/.test(rawSequence)'));
});

test("le transfert Examens n'accepte que les séquences 4 et 5", () => {
  assert.match(route, /!\[4, 5\]\.includes\(sequenceNumber\)/);
  assert.match(app, /<option value="4">Séquence 4<\/option>\s*<option value="5">Séquence 5<\/option>/);
  assert.doesNotMatch(app, /\[1,2,3,4,5,6\]\.map\(number/);
});

test("un transfert volumineux est arrêté avant la construction d'un lot D1 trop grand", () => {
  assert.match(route, /MAX_TRANSFER_MARKS = 5000/);
  assert.match(route, /items\.length >= MAX_TRANSFER_MARKS/);
  assert.match(route, /status: 413/);
});

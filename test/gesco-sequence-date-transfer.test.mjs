import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const backend = await readFile(new URL("../src/gesco.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../public/app.js", import.meta.url), "utf8");

test("le transfert exige une date réelle et ne reçoit plus de séquence choisie manuellement", () => {
  assert.match(backend, /body\?\.examDate/);
  assert.match(backend, /INVALID_SEQUENCE_DATE_FILTER|examDate/);
  assert.doesNotMatch(backend, /!\[4, 5\]\.includes\(sequenceNumber\)/);
  assert.match(frontend, /name="examDate" type="date" required/);
  assert.doesNotMatch(frontend, /name="sequenceNumber"/);
});

test("Examens demande à GESCO la séquence officielle avant d'exporter les notes", () => {
  assert.match(backend, /\/api\/integrations\/examens\/sequence-for-date/);
  assert.match(backend, /resolvedData\.sequenceNumber/);
  assert.match(backend, /selection\.sequenceNumber = resolvedData\.sequenceNumber/);
  assert.match(backend, /\/api\/integrations\/examens\/sequence-grades/);
});

test("une période absente ou ambiguë bloque le transfert sans choix arbitraire", () => {
  assert.match(backend, /Aucune séquence officielle ne couvre la date/);
  assert.match(backend, /plusieurs périodes GESCO/);
  assert.match(backend, /status: resolved\.status === 404 \? 404 : resolved\.status === 409 \? 409 : 502/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { matchesGescoSchoolYear, normalizeGescoApiUrl, normalizeGescoSearchStudents } from "../src/candidates.js";

test("la recherche GESCO accepte un identifiant d'année scolaire numérique", () => {
  const result = normalizeGescoSearchStudents({
    students: [{
      id: 501,
      studentNumber: "CST-0501",
      lastName: "ABANA",
      firstNames: "Paul",
      schoolYearId: 2026,
      schoolYear: "2026-2027",
      className: "3e ALL"
    }]
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].id, "501");
  assert.equal(result[0].schoolYearId, "2026");
});

test("la recherche GESCO conserve la compatibilité avec un identifiant texte strict", () => {
  const result = normalizeGescoSearchStudents({
    students: [{
      id: "502",
      studentNumber: "CST-0502",
      lastName: "MANGA",
      firstNames: "Marie",
      schoolYearId: "2026",
      schoolYear: "2026-2027",
      className: "3e ESP"
    }]
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].schoolYearId, "2026");
});

test("la recherche GESCO écarte les identifiants d'année invalides", () => {
  const invalidIds = [0, -1, "2e3", "0x10", "+2", "2.0", null];
  const students = invalidIds.map((schoolYearId, index) => ({
    id: 600 + index,
    studentNumber: "CST-" + (600 + index),
    lastName: "TEST",
    firstNames: "Élève",
    schoolYearId,
    schoolYear: "2026-2027",
    className: "3e ALL"
  }));

  assert.deepEqual(normalizeGescoSearchStudents({ students }), []);
});

test("la recherche GESCO reste limitée à quinze élèves", () => {
  const students = Array.from({ length: 20 }, (_, index) => ({
    id: 700 + index,
    studentNumber: "CST-" + (700 + index),
    lastName: "TEST",
    firstNames: "Élève",
    schoolYearId: 2026,
    schoolYear: "2026-2027",
    className: "3e ALL"
  }));

  assert.equal(normalizeGescoSearchStudents({ students }).length, 15);
});


test("l'inscription individuelle GESCO exige la même année scolaire que la session Examens", () => {
  assert.equal(matchesGescoSchoolYear("2026-2027", {
    schoolYear: { id: 2026, label: "2026-2027" }
  }, "2026"), true);
  assert.equal(matchesGescoSchoolYear(" 2026-2027 ", {
    schoolYear: { id: 2026, label: "2026-2027 " }
  }, 2026), true);
  assert.equal(matchesGescoSchoolYear("2026-2027", {
    schoolYear: { id: 2027, label: "2026-2027" }
  }, 2026), false);
  assert.equal(matchesGescoSchoolYear("2026-2027", {
    schoolYear: { id: 2026, label: "2027-2028" }
  }, 2026), false);
  assert.equal(matchesGescoSchoolYear("2026-2027", {
    schoolYear: {}
  }), false);
  assert.equal(matchesGescoSchoolYear("", {
    schoolYear: { label: "2026-2027" }
  }), false);
});

test("les appels GESCO exigent HTTPS hors loopback et refusent les URL avec identifiants", () => {
  assert.equal(normalizeGescoApiUrl("https://gesco.example.cm/"), "https://gesco.example.cm");
  assert.equal(normalizeGescoApiUrl("http://127.0.0.1:8080"), "http://127.0.0.1:8080");
  assert.equal(normalizeGescoApiUrl("http://localhost:8080"), "http://localhost:8080");
  assert.equal(normalizeGescoApiUrl("http://gesco.example.cm"), "");
  assert.equal(normalizeGescoApiUrl("ftp://gesco.example.cm"), "");
  assert.equal(normalizeGescoApiUrl("https://user:pass@gesco.example.cm"), "");
  assert.equal(normalizeGescoApiUrl("https://gesco.example.cm?token=x"), "");
  assert.equal(normalizeGescoApiUrl("not a URL"), "");
});

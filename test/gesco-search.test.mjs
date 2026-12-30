import test from "node:test";
import assert from "node:assert/strict";
import { buildGescoClassLookup, classifyGescoCandidateConflict, resolveGescoClassId, matchesGescoSchoolYear, normalizeGescoApiUrl, normalizeGescoSearchStudents } from "../src/candidates.js";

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


test("la synchronisation GESCO résout les classes sans accepter les noms ambigus", () => {
  const { classByName, ambiguousNames } = buildGescoClassLookup([
    { id: 1, name: "3e ALL" },
    { id: 2, name: "1ère ALL" },
    { id: 3, name: "Tle D" }
  ]);

  assert.equal(classByName.get("3e all"), 1);
  assert.equal(classByName.get("1ere all"), 2);
  assert.equal(classByName.get("tle d"), 3);
  assert.equal(ambiguousNames.size, 0);
});

test("la synchronisation GESCO refuse une classe dont le nom normalisé correspond à plusieurs classes", () => {
  const { classByName, ambiguousNames } = buildGescoClassLookup([
    { id: 1, name: "3e ALL" },
    { id: 2, name: " 3e   ALL " },
    { id: 3, name: "1ère ALL" }
  ]);

  assert.equal(classByName.has("3e all"), false);
  assert.equal(ambiguousNames.has("3e all"), true);
  assert.equal(classByName.get("1ere all"), 3);
});

test("la synchronisation GESCO ignore les classes mal formées dans le référentiel local", () => {
  const { classByName, ambiguousNames } = buildGescoClassLookup([
    { id: 0, name: "Classe invalide" },
    { id: "x", name: "Classe invalide 2" },
    { id: 4, name: "" },
    null,
    { id: 5, name: "3e ESP" }
  ]);

  assert.equal(classByName.size, 1);
  assert.equal(classByName.get("3e esp"), 5);
  assert.equal(ambiguousNames.size, 0);
});


test("l'inscription individuelle GESCO exige une correspondance de classe unique", () => {
  const classes = [
    { id: 1, name: "3e ALL" },
    { id: 2, name: "1ère ALL" }
  ];
  assert.deepEqual(resolveGescoClassId(classes, "3e ALL"), {
    status: "matched",
    classId: 1
  });
  assert.deepEqual(resolveGescoClassId(classes, "3e ESP"), {
    status: "missing",
    classId: null
  });
  assert.deepEqual(resolveGescoClassId([
    ...classes,
    { id: 3, name: " 3e   ALL " }
  ], "3e ALL"), {
    status: "ambiguous",
    classId: null
  });
});


test("la synchronisation distingue un homonyme dans la même classe d'un candidat dans une autre classe", () => {
  const candidates = [
    {
      id: 11,
      class_id: 3,
      table_number: "0011",
      last_name: "MANGA",
      first_name: "Marie",
      sex: "F"
    }
  ];

  const sameClass = classifyGescoCandidateConflict(
    candidates, " MANGA ", "Marie", "F", 3
  );
  assert.equal(sameClass.type, "homonym_link");
  assert.equal(sameClass.candidate.id, 11);

  const otherClass = classifyGescoCandidateConflict(
    candidates, "MANGA", "Marie", "F", 4
  );
  assert.equal(otherClass.type, "class_mismatch");
  assert.equal(otherClass.candidate.id, 11);

  assert.equal(
    classifyGescoCandidateConflict(candidates, "MANGA", "Jean", "M", 3),
    null
  );
});

import { normalizeGescoApiUrl, matchesGescoSchoolYear } from "./candidates.js";

const MAX_TRANSFER_MARKS = 5000;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});

function validId(value) {
  return (typeof value === "string" || typeof value === "number") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0;
}

function normalizeName(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

async function readBody(request) {
  try {
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return null;
    const length = request.headers.get("Content-Length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > 128 * 1024)) return null;
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 128 * 1024) return null;
    const body = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function makePreviewToken(plan) {
  const canonical = JSON.stringify({
    sessionId: plan.selection.sessionId,
    examId: plan.selection.examId,
    classId: plan.selection.classId,
    gescoSchoolYearId: plan.selection.gescoSchoolYearId,
    gescoClassGroupId: plan.selection.gescoClassGroupId,
    examDate: plan.selection.examDate,
    sequenceNumber: plan.selection.sequenceNumber,
    periodId: plan.sequence.periodId,
    items: plan.items.map(item => ({
      gescoStudentId: item.gescoStudentId,
      gescoSubjectId: item.gescoSubjectId,
      candidateId: item.candidateId,
      assignmentId: item.assignmentId,
      score: item.score,
      status: item.status,
      reason: item.reason || null
    }))
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64Url(new Uint8Array(digest));
}

async function fetchGescoSequence(env, selection) {
  const baseUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
  const secret = env.GESCO_EXAMENS_SHARED_SECRET;
  if (!baseUrl || typeof secret !== "string" || secret.length < 32) {
    return { error: "La connexion sécurisée à GESCO n'est pas configurée.", status: 503 };
  }

  const resolver = new URL("/api/integrations/examens/sequence-for-date", baseUrl);
  resolver.search = new URLSearchParams({ schoolYearId: selection.gescoSchoolYearId, examDate: selection.examDate }).toString();
  let resolved;
  try {
    resolved = await fetch(resolver.toString(), {
      method: "GET", headers: { Accept: "application/json", "X-Examens-Integration-Key": secret },
      redirect: "manual", signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error("GESCO official sequence resolver unavailable:", error);
    return { error: "GESCO est momentanément inaccessible pour déterminer la séquence officielle.", status: 502 };
  }
  if (!resolved.ok) {
    console.error("GESCO sequence resolver returned HTTP", resolved.status);
    return { error: resolved.status === 404 ? "Aucune séquence officielle ne couvre la date de l'examen dans GESCO." : resolved.status === 409 ? "La date de l'examen correspond à plusieurs périodes GESCO : corrige le calendrier officiel." : "La résolution de séquence officielle GESCO a échoué.", status: resolved.status === 404 ? 404 : resolved.status === 409 ? 409 : 502 };
  }
  let resolvedData;
  try { resolvedData = await resolved.json(); } catch { return { error: "Réponse du calendrier GESCO invalide.", status: 502 }; }
  if (String(resolvedData?.schoolYear?.id) !== selection.gescoSchoolYearId ||
      resolvedData.examDate !== selection.examDate || !Number.isInteger(resolvedData.sequenceNumber) ||
      resolvedData.sequenceNumber < 1 || resolvedData.sequenceNumber > 6) {
    return { error: "La séquence résolue par GESCO ne correspond pas à la date et à l'année sélectionnées.", status: 502 };
  }
  selection.sequenceNumber = resolvedData.sequenceNumber;
  const endpoint = new URL("/api/integrations/examens/sequence-grades", baseUrl);
  endpoint.search = new URLSearchParams({ schoolYearId: selection.gescoSchoolYearId, classGroupId: selection.gescoClassGroupId, sequenceNumber: String(selection.sequenceNumber) }).toString();

  let response;
  try {
    response = await fetch(endpoint.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "X-Examens-Integration-Key": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error("GESCO sequence export unavailable:", error);
    return { error: "GESCO est momentanément inaccessible.", status: 502 };
  }

  if (!response.ok) {
    console.error("GESCO sequence export returned HTTP", response.status);
    return {
      error: response.status === 401 || response.status === 503
        ? "La connexion sécurisée à GESCO est refusée ou non configurée."
        : response.status === 409
          ? "La séquence demandée n'est pas officiellement publiée dans GESCO."
          : "L'export des notes séquentielles GESCO a échoué.",
      status: response.status === 503 ? 503 : response.status === 409 ? 409 : 502
    };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return { error: "Réponse GESCO invalide.", status: 502 };
  }

  if (!validId(data?.schoolYear?.id) ||
      String(data.schoolYear.id) !== selection.gescoSchoolYearId ||
      !validId(data?.class?.id) ||
      String(data.class.id) !== selection.gescoClassGroupId ||
      Number(data?.sequence?.number) !== selection.sequenceNumber ||
      !validId(data?.sequence?.periodId) ||
      !Array.isArray(data?.students) || data.students.length > 1000) {
    return { error: "Les données exportées par GESCO ne correspondent pas à la sélection.", status: 502 };
  }
  return { data };
}

async function buildPlan(request, env, admin, selection) {
  const db = env.DB;
  const session = await db.prepare(
    "SELECT id, name FROM academic_sessions WHERE id = ? AND is_active = 1"
  ).bind(selection.sessionId).first();
  const schoolClass = await db.prepare(
    "SELECT id, exam_id, name FROM school_classes WHERE id = ? AND exam_id = ?"
  ).bind(selection.classId, selection.examId).first();
  if (!session || !schoolClass) return { error: "Session, examen ou classe locale invalide.", status: 400 };

  const fetched = await fetchGescoSequence(env, selection);
  if (fetched.error) return fetched;
  const source = fetched.data;
  if (!matchesGescoSchoolYear(session.name, source, selection.gescoSchoolYearId)) {
    return {
      error: "L'année scolaire GESCO ne correspond pas à la session Examens sélectionnée.",
      status: 409,
      code: "SCHOOL_YEAR_SESSION_MISMATCH"
    };
  }
  if (normalizeName(source.class.name) !== normalizeName(schoolClass.name)) {
    return {
      error: "La classe GESCO ne correspond pas exactement à la classe locale sélectionnée.",
      status: 409,
      code: "CLASS_MAPPING_MISMATCH"
    };
  }

  const [assignmentsResult, linkedResult] = await Promise.all([
    db.prepare(`SELECT a.id, a.subject_id, s.name AS subject_name
      FROM assignments a JOIN subjects s ON s.id = a.subject_id
      WHERE a.session_id = ? AND a.exam_id = ? AND a.class_id = ? AND s.is_active = 1
      ORDER BY s.name COLLATE NOCASE`).bind(selection.sessionId, selection.examId, selection.classId).all(),
    db.prepare(`SELECT id, session_id, class_id, gesco_student_id, gesco_school_year_id, table_number
      FROM candidates
      WHERE gesco_school_year_id = ? AND gesco_student_id IS NOT NULL`)
      .bind(selection.gescoSchoolYearId).all()
  ]);

  const assignmentsBySubject = new Map();
  for (const assignment of assignmentsResult.results || []) {
    const key = normalizeName(assignment.subject_name);
    if (!assignmentsBySubject.has(key)) assignmentsBySubject.set(key, []);
    assignmentsBySubject.get(key).push(assignment);
  }
  const candidatesByGescoId = new Map(
    (linkedResult.results || []).map(candidate => [String(candidate.gesco_student_id), candidate])
  );

  const items = [];
  const seenStudents = new Set();
  for (const student of source.students) {
    if (!student || !validId(student.id) ||
        String(student.schoolYearId) !== selection.gescoSchoolYearId ||
        String(student.classGroupId) !== selection.gescoClassGroupId ||
        !Array.isArray(student.subjects) || student.subjects.length === 0 || student.subjects.length > 100) {
      return { error: "Une fiche élève exportée par GESCO est incomplète ou incohérente.", status: 502 };
    }
    const externalId = String(student.id);
    if (seenStudents.has(externalId)) {
      return { error: "GESCO a retourné un identifiant élève en double.", status: 502 };
    }
    seenStudents.add(externalId);

    const linked = candidatesByGescoId.get(externalId);
    let candidate = null;
    let candidateIssue = null;
    if (!linked) candidateIssue = "Candidat non lié à cet élève GESCO pour l'année sélectionnée.";
    else if (Number(linked.session_id) !== selection.sessionId ||
             Number(linked.class_id) !== selection.classId) {
      candidateIssue = "Le candidat lié appartient à une autre session ou classe locale.";
    } else candidate = linked;

    const seenSubjects = new Set();
    for (const subject of student.subjects) {
      const subjectKey = normalizeName(subject?.subject);
      const externalSubjectId = validId(subject?.subjectId) ? String(subject.subjectId) : "";
      if (!subjectKey || !externalSubjectId || seenSubjects.has(externalSubjectId)) {
        return { error: "GESCO a retourné une matière invalide ou en double.", status: 502 };
      }
      seenSubjects.add(externalSubjectId);
      const matches = assignmentsBySubject.get(subjectKey) || [];
      const assignment = matches.length === 1 ? matches[0] : null;
      const scoreValue = subject.average === null || subject.average === undefined || subject.average === ""
        ? NaN : Number(subject.average);
      const score = Number.isFinite(scoreValue) ? Math.round(scoreValue * 100) / 100 : null;
      let reason = candidateIssue;
      if (!reason && matches.length === 0) reason = "Aucune attribution locale ne correspond exactement à cette matière GESCO.";
      if (!reason && matches.length > 1) reason = "Correspondance de matière ambiguë : plusieurs attributions locales.";
      if (!reason && (!subject.complete || subject.average === null || subject.average === undefined || score === null || score < 0 || score > 20)) {
        reason = "La moyenne GESCO n'est pas complète ou n'est pas comprise entre 0 et 20.";
      }
      if (items.length >= MAX_TRANSFER_MARKS) {
        return { error: "Le transfert dépasse la limite sécurisée de 5 000 notes. Réduisez le périmètre et recommencez.", status: 413 };
      }
      items.push({
        gescoStudentId: externalId,
        gescoStudentNumber: String(student.studentNumber || ""),
        studentName: [student.lastName, student.firstNames].filter(Boolean).join(" "),
        gescoSubjectId: externalSubjectId,
        gescoSubject: String(subject.subject || ""),
        subjectCode: String(subject.subjectCode || ""),
        candidateId: candidate?.id ?? null,
        tableNumber: candidate?.table_number ?? null,
        assignmentId: assignment?.id ?? null,
        score,
        status: reason ? "blocked" : "ready",
        reason
      });
    }
  }

  if (!items.length) return { error: "Aucune note de matière n'est disponible dans cette séquence.", status: 409 };

  const pairs = items.filter(item => item.status === "ready");
  let existing = new Set();
  if (pairs.length) {
    const candidateMarks = await db.prepare(`SELECT m.candidate_id, m.assignment_id
      FROM marks m
      JOIN candidates c ON c.id = m.candidate_id
      JOIN assignments a ON a.id = m.assignment_id
      WHERE c.gesco_school_year_id = ?
        AND c.session_id = ? AND c.class_id = ?
        AND a.session_id = ? AND a.exam_id = ? AND a.class_id = ?`)
      .bind(selection.gescoSchoolYearId, selection.sessionId, selection.classId,
        selection.sessionId, selection.examId, selection.classId).all();
    existing = new Set((candidateMarks.results || []).map(row => `${row.candidate_id}:${row.assignment_id}`));
  }
  for (const item of items) {
    if (item.status === "ready" && existing.has(`${item.candidateId}:${item.assignmentId}`)) {
      item.status = "blocked";
      item.reason = "Une note existe déjà dans Examens Diocésains ; elle ne sera jamais remplacée par ce transfert.";
    }
  }

  const selectionSummary = {
    sessionId: selection.sessionId, examId: selection.examId, classId: selection.classId,
    gescoSchoolYearId: selection.gescoSchoolYearId, gescoClassGroupId: selection.gescoClassGroupId,
    examDate: selection.examDate, sequenceNumber: selection.sequenceNumber
  };
  const plan = {
    selection: selectionSummary,
    schoolYear: source.schoolYear,
    class: { ...source.class, localClassId: schoolClass.id, localClassName: schoolClass.name },
    sequence: source.sequence,
    items
  };
  plan.previewToken = await makePreviewToken(plan);
  plan.summary = {
    students: seenStudents.size,
    totalMarks: items.length,
    ready: items.filter(item => item.status === "ready").length,
    blocked: items.filter(item => item.status === "blocked").length
  };
  return { plan, adminId: Number(admin.id ?? admin.user_id), db };
}


function validIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

function parseSnapshotMarks(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function makeExamensExportToken(plan) {
  const canonical = JSON.stringify({
    selection: plan.selection,
    publication: { id: plan.publication.id, number: plan.publication.number },
    items: plan.items.map(item => ({
      candidateId: item.candidateId,
      gescoStudentId: item.gescoStudentId,
      assignmentId: item.assignmentId,
      subjectName: item.subjectName,
      score: item.score,
      status: item.status,
      reason: item.reason || null
    }))
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64Url(new Uint8Array(digest));
}

async function buildExamensResultsExportPlan(env, body) {
  if (!body || !validId(body.sessionId) || !validId(body.examId) ||
      !validId(body.classId) || !validId(body.gescoSchoolYearId) ||
      !validId(body.gescoClassGroupId) || ![4, 5].includes(Number(body.sequenceNumber)) ||
      !validIsoDate(body.examDate)) {
    return { error: "Sélection invalide : vérifie la session, l'examen, les classes, la séquence 4 ou 5 et la date réelle de l'examen.", status: 400 };
  }

  const selection = {
    sessionId: Number(body.sessionId),
    examId: Number(body.examId),
    classId: Number(body.classId),
    gescoSchoolYearId: String(body.gescoSchoolYearId),
    gescoClassGroupId: String(body.gescoClassGroupId),
    sequenceNumber: Number(body.sequenceNumber),
    examDate: body.examDate
  };
  const baseUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
  const secret = env.GESCO_EXAMENS_SHARED_SECRET;
  if (!baseUrl || typeof secret !== "string" || secret.length < 32) {
    return { error: "La connexion sécurisée à GESCO n'est pas configurée.", status: 503 };
  }

  const [session, schoolClass, publication] = await Promise.all([
    env.DB.prepare("SELECT id, name, is_active FROM academic_sessions WHERE id = ?").bind(selection.sessionId).first(),
    env.DB.prepare("SELECT id, name, exam_id FROM school_classes WHERE id = ? AND exam_id = ?").bind(selection.classId, selection.examId).first(),
    env.DB.prepare(`SELECT id, publication_number, created_at, published_by
      FROM result_publication_history
      WHERE session_id = ? AND exam_id = ? AND class_id = ? AND is_finalized = 1
      ORDER BY publication_number DESC LIMIT 1`).bind(selection.sessionId, selection.examId, selection.classId).first()
  ]);
  if (!session || Number(session.is_active) !== 1 || !schoolClass) {
    return { error: "La session doit être active et la classe doit correspondre à l'examen sélectionné.", status: 409 };
  }
  if (!publication) {
    return { error: "Aucune publication finale des résultats n'existe pour cette session, cet examen et cette classe.", status: 409 };
  }

  const resolver = new URL("/api/integrations/examens/sequence-for-date", baseUrl);
  resolver.search = new URLSearchParams({
    schoolYearId: selection.gescoSchoolYearId,
    examDate: selection.examDate
  }).toString();
  let sequenceResponse;
  try {
    sequenceResponse = await fetch(resolver.toString(), {
      headers: { Accept: "application/json", "X-Examens-Integration-Key": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error("GESCO official sequence resolver unavailable for results export:", error);
    return { error: "GESCO est momentanément inaccessible pour vérifier la séquence officielle de cette date.", status: 502 };
  }
  if (!sequenceResponse.ok) {
    return { error: sequenceResponse.status === 404
      ? "Aucune séquence officielle GESCO ne couvre la date réelle de l'examen."
      : sequenceResponse.status === 409
        ? "Le calendrier GESCO contient plusieurs séquences pour cette date."
        : "Impossible de vérifier la séquence officielle auprès de GESCO.",
      status: sequenceResponse.status === 404 ? 404 : sequenceResponse.status === 409 ? 409 : 502 };
  }
  let sequenceData;
  try { sequenceData = await sequenceResponse.json(); } catch {
    return { error: "Réponse du calendrier séquentiel GESCO invalide.", status: 502 };
  }
  if (String(sequenceData?.schoolYear?.id) !== selection.gescoSchoolYearId ||
      sequenceData.examDate !== selection.examDate ||
      !Number.isInteger(sequenceData.sequenceNumber)) {
    return { error: "La réponse du calendrier GESCO ne correspond pas à la date et à l'année sélectionnées.", status: 502 };
  }
  if (sequenceData.sequenceNumber !== selection.sequenceNumber) {
    return { error: `Le calendrier officiel GESCO associe cette date à la séquence ${sequenceData.sequenceNumber}, et non à la séquence ${selection.sequenceNumber} sélectionnée.`, status: 409 };
  }

  let classResponse;
  try {
    const endpoint = new URL("/api/integrations/examens/classes", baseUrl);
    endpoint.searchParams.set("schoolYearId", selection.gescoSchoolYearId);
    classResponse = await fetch(endpoint.toString(), {
      headers: { Accept: "application/json", "X-Examens-Integration-Key": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(10000)
    });
  } catch (error) {
    console.error("GESCO target classes unavailable:", error);
    return { error: "GESCO est momentanément inaccessible pour vérifier la classe cible.", status: 502 };
  }
  if (!classResponse.ok) {
    return { error: classResponse.status === 404
      ? "Année scolaire GESCO introuvable."
      : "Impossible de vérifier la classe cible dans GESCO.", status: classResponse.status === 404 ? 404 : 502 };
  }
  let classData;
  try { classData = await classResponse.json(); } catch {
    return { error: "Réponse de la liste des classes GESCO invalide.", status: 502 };
  }
  if (String(classData?.schoolYear?.id) !== selection.gescoSchoolYearId ||
      !Array.isArray(classData.classes)) {
    return { error: "La liste des classes GESCO ne correspond pas à l'année sélectionnée.", status: 502 };
  }
  const targetClass = classData.classes.find(row => String(row?.id) === selection.gescoClassGroupId);
  if (!targetClass || typeof targetClass.name !== "string") {
    return { error: "La classe cible n'existe pas parmi les classes diocésaines autorisées de GESCO.", status: 404 };
  }
  if (!matchesGescoSchoolYear(session.name, classData, selection.gescoSchoolYearId)) {
    return { error: "L'année scolaire GESCO ne correspond pas à la session Examens sélectionnée.", status: 409 };
  }
  if (normalizeName(targetClass.name) !== normalizeName(schoolClass.name)) {
    return { error: "La classe GESCO choisie ne correspond pas à la classe locale sélectionnée.", status: 409 };
  }

  const snapshotsResult = await env.DB.prepare(`SELECT candidate_id, table_number, last_name, first_name,
      average, decision, missing_count, marks_json
    FROM result_snapshots WHERE publication_id = ?
    ORDER BY table_number`).bind(publication.id).all();
  const snapshots = snapshotsResult.results || [];
  if (!snapshots.length) return { error: "La publication finale ne contient aucun instantané de candidat.", status: 409 };
  if (snapshots.length > 1000) {
    return { error: "La publication dépasse la limite sécurisée de 1 000 candidats.", status: 413 };
  }

  // La publication figée est la source des matières : une modification ultérieure
  // du catalogue ou de l'état actif des matières ne réécrit pas un résultat publié.
  const firstMarks = parseSnapshotMarks(snapshots[0].marks_json);
  if (!firstMarks || firstMarks.length < 1 || firstMarks.length > 100) {
    return { error: "La publication ne contient pas de liste de matières exploitable.", status: 409 };
  }
  const assignments = [];
  const assignmentIds = new Set();
  const subjectNames = new Set();
  for (const mark of firstMarks) {
    const assignmentId = validId(mark?.assignmentId) ? String(mark.assignmentId) : "";
    const subjectName = typeof mark?.subjectName === "string" ? mark.subjectName.trim() : "";
    const subjectKey = normalizeName(subjectName);
    if (!assignmentId || !subjectKey || assignmentIds.has(assignmentId) || subjectNames.has(subjectKey)) {
      return { error: "La publication contient des matières ou attributions invalides ou ambiguës.", status: 409 };
    }
    assignmentIds.add(assignmentId);
    subjectNames.add(subjectKey);
    assignments.push({ id: assignmentId, subject_name: subjectName });
  }

  const candidateIds = snapshots.map(row => Number(row.candidate_id));
  if (candidateIds.some(id => !validId(id)) || new Set(candidateIds).size !== candidateIds.length) {
    return { error: "La publication contient des identifiants de candidats invalides ou en double.", status: 502 };
  }
  const candidatesResult = await env.DB.prepare(`SELECT id, session_id, class_id, gesco_student_id, gesco_school_year_id
    FROM candidates WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(?))`)
    .bind(JSON.stringify(candidateIds)).all();
  const candidatesById = new Map((candidatesResult.results || []).map(row => [String(row.id), row]));
  const assignmentById = new Map(assignments.map(row => [String(row.id), row]));

  const items = [];
  const students = [];
  const seenGescoStudents = new Set();
  for (const snapshot of snapshots) {
    const candidate = candidatesById.get(String(snapshot.candidate_id));
    const mappedId = candidate?.gesco_student_id;
    let candidateIssue = null;
    if (!candidate || Number(candidate.session_id) !== selection.sessionId ||
        Number(candidate.class_id) !== selection.classId) {
      candidateIssue = "Le candidat de la publication ne correspond plus à la session ou à la classe sélectionnée.";
    } else if (!validId(mappedId) || String(candidate.gesco_school_year_id) !== selection.gescoSchoolYearId) {
      candidateIssue = "Le candidat n'est pas lié à un élève GESCO pour l'année scolaire sélectionnée.";
    } else if (seenGescoStudents.has(String(mappedId))) {
      candidateIssue = "Plusieurs candidats de cette publication pointent vers le même élève GESCO.";
    }
    if (validId(mappedId)) seenGescoStudents.add(String(mappedId));

    const rawMarks = parseSnapshotMarks(snapshot.marks_json);
    const marksByAssignment = new Map();
    let malformedMarks = !rawMarks || rawMarks.length !== assignments.length ||
      Number(snapshot.missing_count) !== 0 || snapshot.average === null;
    if (rawMarks) {
      for (const mark of rawMarks) {
        const id = String(mark?.assignmentId ?? "");
        const expected = assignmentById.get(id);
        if (!expected || marksByAssignment.has(id) ||
            normalizeName(mark?.subjectName) !== normalizeName(expected.subject_name)) {
          malformedMarks = true;
        } else {
          marksByAssignment.set(id, mark);
        }
      }
    }

    const studentItems = [];
    const studentSubjects = [];
    for (const assignment of assignments) {
      const mark = marksByAssignment.get(String(assignment.id));
      const score = mark?.score === null || mark?.score === undefined || mark?.score === ""
        ? NaN : Number(mark.score);
      let reason = candidateIssue;
      if (!reason && (!mark || !Number.isFinite(score) || score < 0 || score > 20)) {
        reason = "La publication contient une note absente ou invalide pour cette matière.";
      }
      if (!reason && malformedMarks) {
        reason = "Le résultat publié est incomplet ou ne correspond plus aux matières attribuées.";
      }
      const item = {
        candidateId: Number(snapshot.candidate_id),
        tableNumber: String(snapshot.table_number || ""),
        studentName: [snapshot.last_name, snapshot.first_name].filter(Boolean).join(" "),
        gescoStudentId: validId(mappedId) ? String(mappedId) : "",
        assignmentId: Number(assignment.id),
        subjectName: String(assignment.subject_name),
        score: Number.isFinite(score) ? Math.round(score * 100) / 100 : null,
        status: reason ? "blocked" : "ready",
        reason
      };
      studentItems.push(item);
      items.push(item);
      if (!reason) studentSubjects.push({ subjectName: item.subjectName, score: item.score });
    }
    if (studentItems.every(item => item.status === "ready")) {
      students.push({ gescoStudentId: String(mappedId), subjects: studentSubjects });
    }
  }

  if (!items.length || items.length > 5000) {
    return { error: "Le nombre de résultats à transférer est nul ou dépasse la limite de 5 000 notes.", status: 413 };
  }

  const plan = {
    selection,
    publication: {
      id: Number(publication.id),
      number: Number(publication.publication_number),
      publishedAt: publication.created_at
    },
    schoolYear: classData.schoolYear,
    class: { id: String(targetClass.id), name: targetClass.name },
    students,
    items,
    summary: {
      students: snapshots.length,
      totalMarks: items.length,
      ready: items.filter(item => item.status === "ready").length,
      blocked: items.filter(item => item.status === "blocked").length
    }
  };
  plan.previewToken = await makeExamensExportToken(plan);
  return { plan };
}

async function handleExamensResultsExport(request, env, admin) {
  const path = new URL(request.url).pathname;
  const previewRoute = path === "/api/admin/gesco/exam-results/preview";
  const importRoute = path === "/api/admin/gesco/exam-results/import";
  if (!previewRoute && !importRoute) return null;
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const body = await readBody(request);
  const prepared = await buildExamensResultsExportPlan(env, body);
  if (prepared.error) return json({ error: prepared.error }, prepared.status);
  const { plan } = prepared;

  if (previewRoute) return json({ success: true, preview: plan });
  if (body.confirm !== true || typeof body.previewToken !== "string" ||
      body.previewToken !== plan.previewToken) {
    return json({
      error: "Refais l'aperçu puis confirme explicitement le transfert.",
      code: "FRESH_PREVIEW_REQUIRED",
      preview: plan
    }, 409);
  }
  if (plan.summary.blocked > 0 || plan.students.length !== plan.summary.students) {
    return json({
      error: "Le transfert est bloqué : chaque candidat et chaque matière doivent être liés et complets.",
      code: "TRANSFER_HAS_CONFLICTS",
      preview: plan
    }, 409);
  }

  const adminId = validId(admin?.id ?? admin?.user_id);
  if (!adminId) return json({ error: "Administrateur invalide." }, 403);
  const baseUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
  const secret = env.GESCO_EXAMENS_SHARED_SECRET;
  const payload = {
    sourcePublicationId: `examens-diocesains-${plan.publication.id}`,
    sourceSessionId: String(plan.selection.sessionId),
    sourceExamId: String(plan.selection.examId),
    sourceClassId: String(plan.selection.classId),
    schoolYearId: plan.selection.gescoSchoolYearId,
    classGroupId: plan.selection.gescoClassGroupId,
    sequenceNumber: plan.selection.sequenceNumber,
    examDate: plan.selection.examDate,
    students: plan.students
  };

  let response;
  try {
    response = await fetch(new URL("/api/integrations/examens/sequence-results/import", baseUrl).toString(), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Examens-Integration-Key": secret
      },
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    console.error("Examens results export to GESCO unavailable:", error);
    return json({ error: "La connexion à GESCO a échoué. Refais un aperçu avant toute nouvelle tentative.", code: "GESCO_UNAVAILABLE" }, 502);
  }

  let remote = {};
  try { remote = await response.json(); } catch {}
  const alreadyImported = response.status === 409 && remote?.error === "EXAMENS_PUBLICATION_ALREADY_IMPORTED";
  if (!response.ok && !alreadyImported) {
    return json({
      error: remote?.message || "GESCO a refusé l'import des résultats. Vérifie l'année, les inscriptions, la classe, la séquence et les matières.",
      code: remote?.error || "GESCO_IMPORT_REJECTED"
    }, response.status >= 500 ? 502 : response.status);
  }

  const auditDetails = {
    destination: "gesco",
    sourcePublicationId: payload.sourcePublicationId,
    publicationNumber: plan.publication.number,
    sessionId: plan.selection.sessionId,
    examId: plan.selection.examId,
    classId: plan.selection.classId,
    gescoSchoolYearId: plan.selection.gescoSchoolYearId,
    gescoClassGroupId: plan.selection.gescoClassGroupId,
    sequenceNumber: plan.selection.sequenceNumber,
    examDate: plan.selection.examDate,
    students: plan.summary.students,
    subjectResults: plan.summary.totalMarks,
    alreadyImported
  };
  await env.DB.prepare(`INSERT INTO audit_logs
    (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, 'RESULTS_EXPORTED_TO_GESCO', 'publication', ?, ?, ?)`)
    .bind(adminId, plan.publication.id, JSON.stringify(auditDetails),
      request.headers.get("CF-Connecting-IP") || null).run();

  return json({
    success: true,
    alreadyImported,
    publicationNumber: plan.publication.number,
    sequenceNumber: plan.selection.sequenceNumber,
    importedStudents: alreadyImported ? 0 : Number(remote.importedStudents || plan.summary.students),
    importedSubjectResults: alreadyImported ? 0 : Number(remote.importedSubjectResults || plan.summary.totalMarks),
    message: alreadyImported
      ? "Cette publication avait déjà été intégrée dans la séquence GESCO sélectionnée."
      : "Les résultats publiés ont été transmis à GESCO. Le bulletin séquentiel doit maintenant être recalculé puis publié dans GESCO."
  });
}

export async function handleGescoMarks(request, env, admin) {
  const url = new URL(request.url);
  const path = url.pathname;
  const classesRoute = path === "/api/admin/gesco/classes";
  const previewRoute = path === "/api/admin/gesco/sequence-marks/preview";
  const importRoute = path === "/api/admin/gesco/sequence-marks/import";
  if (path.startsWith("/api/admin/gesco/exam-results/")) {
    return handleExamensResultsExport(request, env, admin);
  }
  if (!classesRoute && !previewRoute && !importRoute) return null;

  if (classesRoute) {
    if (request.method !== "GET") return json({ error: "Méthode non autorisée." }, 405);
    const schoolYearId = url.searchParams.get("schoolYearId") || "";
    if (!validId(schoolYearId)) return json({ error: "Identifiant d'année GESCO invalide." }, 400);
    const baseUrl = normalizeGescoApiUrl(env.GESCO_API_URL);
    const secret = env.GESCO_EXAMENS_SHARED_SECRET;
    if (!baseUrl || typeof secret !== "string" || secret.length < 32) {
      return json({ error: "La connexion sécurisée à GESCO n'est pas configurée." }, 503);
    }
    const endpoint = new URL("/api/integrations/examens/classes", baseUrl);
    endpoint.searchParams.set("schoolYearId", schoolYearId);
    let response;
    try {
      response = await fetch(endpoint.toString(), {
        headers: { Accept: "application/json", "X-Examens-Integration-Key": secret },
        redirect: "manual",
        signal: AbortSignal.timeout(10000)
      });
    } catch (error) {
      console.error("GESCO class list unavailable:", error);
      return json({ error: "GESCO est momentanément inaccessible." }, 502);
    }
    if (!response.ok) {
      return json({ error: response.status === 404
        ? "Année scolaire GESCO introuvable."
        : "Impossible de charger les classes GESCO." }, response.status === 404 ? 404 : 502);
    }
    let data;
    try { data = await response.json(); } catch {
      return json({ error: "Réponse GESCO invalide." }, 502);
    }
    if (!validId(data?.schoolYear?.id) ||
        String(data.schoolYear.id) !== String(schoolYearId) ||
        !Array.isArray(data.classes) || data.classes.length > 20 ||
        data.classes.some(row => !validId(row?.id) || typeof row?.name !== "string")) {
      return json({ error: "La liste des classes GESCO est incohérente." }, 502);
    }
    return json({ schoolYear: data.schoolYear, classes: data.classes });
  }

  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const body = await readBody(request);
  const examDate = typeof body?.examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.examDate) &&
    !Number.isNaN(Date.parse(body.examDate)) && new Date(body.examDate).toISOString().slice(0, 10) === body.examDate
    ? body.examDate : null;
  if (!body || !validId(body.sessionId) || !validId(body.examId) ||
      !validId(body.classId) || !validId(body.gescoSchoolYearId) ||
      !validId(body.gescoClassGroupId) || !examDate) {
    return json({ error: "Sélection invalide : renseigne les identifiants et la date réelle de l'examen." }, 400);
  }
  const selection = {
    sessionId: Number(body.sessionId),
    examId: Number(body.examId),
    classId: Number(body.classId),
    gescoSchoolYearId: String(body.gescoSchoolYearId),
    gescoClassGroupId: String(body.gescoClassGroupId),
    examDate
  };

  const prepared = await buildPlan(request, env, admin, selection);
  if (prepared.error) return json({ error: prepared.error, code: prepared.code }, prepared.status);
  const { plan, adminId, db } = prepared;

  if (path.endsWith("/preview")) {
    return json({ success: true, preview: plan });
  }
  if (body.confirm !== true || typeof body.previewToken !== "string" ||
      body.previewToken !== plan.previewToken) {
    return json({
      error: "Confirmez explicitement le transfert à partir de l'aperçu le plus récent.",
      code: "FRESH_PREVIEW_REQUIRED",
      preview: plan
    }, 409);
  }
  if (plan.summary.blocked > 0 || plan.summary.ready === 0) {
    return json({
      error: "Le transfert est bloqué : corrigez d'abord les correspondances et les notes déjà présentes.",
      code: "TRANSFER_HAS_CONFLICTS",
      preview: plan
    }, 409);
  }

  const markRows = plan.items.map(item => ({
    assignmentId: item.assignmentId,
    candidateId: item.candidateId,
    score: item.score
  }));
  const statements = [
    db.prepare(`INSERT INTO marks
      (assignment_id, candidate_id, score, entered_by, is_locked)
      SELECT
        CAST(json_extract(value, '$.assignmentId') AS INTEGER),
        CAST(json_extract(value, '$.candidateId') AS INTEGER),
        CAST(json_extract(value, '$.score') AS REAL),
        ?, 1
      FROM json_each(?)`)
      .bind(adminId, JSON.stringify(markRows))
  ];
  const auditDetails = {
    source: "gesco",
    periodId: plan.sequence.periodId,
    sequenceNumber: plan.sequence.number,
    gescoSchoolYearId: selection.gescoSchoolYearId,
    gescoClassGroupId: selection.gescoClassGroupId,
    examDate: selection.examDate,
    sessionId: selection.sessionId,
    examId: selection.examId,
    classId: selection.classId,
    importedCount: plan.items.length,
    previewToken: plan.previewToken
  };
  statements.push(db.prepare(`INSERT INTO integration_sync_audit
    (integration_name, action, entity_type, local_entity_id, external_entity_id,
     school_year_id, status, details_json, performed_by)
    VALUES ('gesco', 'marks_import', 'sequence', ?, ?, ?, 'success', ?, ?)`)
    .bind(selection.classId, String(plan.sequence.periodId), selection.gescoSchoolYearId,
      JSON.stringify(auditDetails), adminId));
  statements.push(db.prepare(`INSERT INTO audit_logs
    (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, 'MARKS_IMPORTED_FROM_GESCO', 'sequence', ?, ?, ?)`)
    .bind(adminId, selection.classId, JSON.stringify(auditDetails),
      request.headers.get("CF-Connecting-IP") || null));

  try {
    const results = await db.batch(statements);
    const insertedMarks = Number(results[0]?.meta?.changes || 0);
    const integrationAudit = Number(results[1]?.meta?.changes || 0);
    const localAudit = Number(results[2]?.meta?.changes || 0);
    if (insertedMarks !== plan.items.length || integrationAudit !== 1 || localAudit !== 1) {
      throw new Error("Importation ou journalisation incomplète.");
    }
    return json({
      success: true,
      message: "Les notes de la séquence ont été importées et verrouillées.",
      imported: insertedMarks,
      sequence: plan.sequence,
      auditRecorded: true
    });
  } catch (error) {
    console.error("GESCO sequence marks import failed:", error);
    return json({
      error: "Le transfert n'a pas été appliqué intégralement. Aucune note existante n'a été remplacée ; relancez l'aperçu.",
      code: "IMPORT_TRANSACTION_FAILED"
    }, 409);
  }
}

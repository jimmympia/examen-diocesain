import { calculateResults } from "./results.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function validId(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const number = Number(value);

  return Number.isSafeInteger(number) && number > 0
    ? number
    : null;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function emptyStats() {
  return {
    candidates: 0,
    classified: 0,
    admitted: 0,
    failed: 0,
    notClassified: 0,
    average: null,
    successRate: null,
    failureRate: null
  };
}

function buildStats(records) {
  const stats = emptyStats();
  let averageTotal = 0;

  for (const record of records) {
    stats.candidates++;

    if (record.decision === "ADMIS") {
      stats.classified++;
      stats.admitted++;
    } else if (record.decision === "ÉCHOUE") {
      stats.classified++;
      stats.failed++;
    } else {
      stats.notClassified++;
    }

    if (
      record.average !== null &&
      record.average !== undefined &&
      record.decision !== "NON CLASSÉ"
    ) {
      averageTotal += Number(record.average);
    }
  }

  if (stats.classified > 0) {
    stats.average = round2(averageTotal / stats.classified);
    stats.successRate = round2(
      (stats.admitted / stats.classified) * 100
    );
    stats.failureRate = round2(
      (stats.failed / stats.classified) * 100
    );
  }

  return stats;
}

async function getLiveClassResults(
  db,
  sessionId,
  examId,
  classId
) {
  const candidatesResult = await db.prepare(`
    SELECT
      id,
      table_number,
      last_name,
      first_name,
      sex
    FROM candidates
    WHERE session_id = ?
      AND class_id = ?
      AND is_active = 1
    ORDER BY last_name, first_name
  `).bind(sessionId, classId).all();

  const candidates = candidatesResult.results || [];

  if (candidates.length === 0) {
    return [];
  }

  const assignmentsResult = await db.prepare(`
    SELECT
      id,
      coefficient
    FROM assignments
    WHERE session_id = ?
      AND exam_id = ?
      AND class_id = ?
    ORDER BY id
  `).bind(sessionId, examId, classId).all();

  const assignments = assignmentsResult.results || [];

  if (assignments.length === 0) {
    return candidates.map(candidate => ({
      candidateId: candidate.id,
      tableNumber: candidate.table_number,
      lastName: candidate.last_name,
      firstName: candidate.first_name,
      sex: candidate.sex,
      average: null,
      decision: "NON CLASSÉ"
    }));
  }

  const marksResult = await db.prepare(`
    SELECT
      m.candidate_id,
      m.assignment_id,
      m.score
    FROM marks m
    JOIN assignments a
      ON a.id = m.assignment_id
    WHERE a.session_id = ?
      AND a.exam_id = ?
      AND a.class_id = ?
  `).bind(sessionId, examId, classId).all();

  const marks = marksResult.results || [];

  const marksMap = new Map();

  for (const mark of marks) {
    marksMap.set(
      `${mark.candidate_id}:${mark.assignment_id}`,
      Number(mark.score)
    );
  }

  const totalCoefficient = assignments.reduce(
    (total, assignment) => total + Number(assignment.coefficient),
    0
  );

  if (totalCoefficient <= 0) {
    return candidates.map(candidate => ({
      candidateId: candidate.id,
      tableNumber: candidate.table_number,
      lastName: candidate.last_name,
      firstName: candidate.first_name,
      sex: candidate.sex,
      average: null,
      decision: "NON CLASSÉ"
    }));
  }

  return candidates.map(candidate => {
    let weightedTotal = 0;
    let missingCount = 0;

    for (const assignment of assignments) {
      const key = `${candidate.id}:${assignment.id}`;

      if (!marksMap.has(key)) {
        missingCount++;
        continue;
      }

      const score = marksMap.get(key);

      weightedTotal +=
        score * Number(assignment.coefficient);
    }

    let average = null;
    let decision = "NON CLASSÉ";

    if (missingCount === 0) {
      average = round2(weightedTotal / totalCoefficient);

      decision = average >= 10
        ? "ADMIS"
        : "ÉCHOUE";
    }

    return {
      candidateId: candidate.id,
      tableNumber: candidate.table_number,
      lastName: candidate.last_name,
      firstName: candidate.first_name,
      sex: candidate.sex,
      average,
      decision
    };
  });
}

async function getClassRecords(
  db,
  sessionId,
  examId,
  classId
) {
  const publication = await db.prepare(`
    SELECT
      id,
      publication_number,
      created_at
    FROM result_publication_history
    WHERE session_id = ?
      AND exam_id = ?
      AND class_id = ?
      AND is_finalized = 1
    ORDER BY publication_number DESC, id DESC
    LIMIT 1
  `).bind(sessionId, examId, classId).first();

  if (publication) {
    const snapshotsResult = await db.prepare(`
      SELECT
        candidate_id,
        table_number,
        last_name,
        first_name,
        sex,
        average,
        decision,
        rank
      FROM result_snapshots
      WHERE publication_id = ?
      ORDER BY
        CASE WHEN rank IS NULL THEN 1 ELSE 0 END,
        rank,
        last_name,
        first_name
    `).bind(publication.id).all();

    const records = (snapshotsResult.results || []).map(row => ({
      candidateId: row.candidate_id,
      tableNumber: row.table_number,
      lastName: row.last_name,
      firstName: row.first_name,
      sex: row.sex,
      average: row.average === null
        ? null
        : Number(row.average),
      decision: row.decision,
      rank: row.rank,
      source: "publication"
    }));

    return {
      records,
      source: "publication",
      publicationId: publication.id,
      publicationNumber: publication.publication_number,
      publishedAt: publication.created_at
    };
  }

  const records = await getLiveClassResults(
    db,
    sessionId,
    examId,
    classId
  );

  return {
    records: records.map(record => ({
      ...record,
      source: "live"
    })),
    source: "live",
    publicationId: null,
    publicationNumber: null,
    publishedAt: null
  };
}

function groupRecords(records, keyFunction, labelFunction) {
  const groups = new Map();

  for (const record of records) {
    const key = keyFunction(record);

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label: labelFunction(record),
        records: []
      });
    }

    groups.get(key).records.push(record);
  }

  return Array.from(groups.values()).map(group => ({
    key: group.key,
    label: group.label,
    ...buildStats(group.records)
  }));
}

export async function handleStatistics(request, env, user) {
  if (user.role !== "admin") {
    return json({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  if (request.method !== "GET") {
    return json({
      error: "Méthode non autorisée."
    }, 405);
  }

  const url = new URL(request.url);

  const sessionId = validId(url.searchParams.get("sessionId"));
  const examId = validId(url.searchParams.get("examId"));
  const classId = validId(url.searchParams.get("classId"));

  const sex = url.searchParams.get("sex") || "";

  if (
    url.searchParams.has("sessionId") &&
    !sessionId
  ) {
    return json({ error: "Session invalide." }, 400);
  }

  if (
    url.searchParams.has("examId") &&
    !examId
  ) {
    return json({ error: "Examen invalide." }, 400);
  }

  if (
    url.searchParams.has("classId") &&
    !classId
  ) {
    return json({ error: "Classe invalide." }, 400);
  }

  if (sex && sex !== "M" && sex !== "F") {
    return json({ error: "Filtre de sexe invalide." }, 400);
  }

  try {
    const db = env.DB;

    const sessionsResult = await db.prepare(`
      SELECT id, name, is_active
      FROM academic_sessions
      ORDER BY name DESC
    `).all();

    const examsResult = await db.prepare(`
      SELECT id, code, name
      FROM exams
      ORDER BY id
    `).all();

    const sessions = sessionsResult.results || [];
    const exams = examsResult.results || [];

    let classesQuery = `
      SELECT
        c.id,
        c.exam_id,
        c.code,
        c.name,
        c.series,
        e.name AS exam_name
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      WHERE 1 = 1
    `;

    const classParams = [];

    if (examId) {
      classesQuery += " AND c.exam_id = ?";
      classParams.push(examId);
    }

    if (classId) {
      classesQuery += " AND c.id = ?";
      classParams.push(classId);
    }

    classesQuery += " ORDER BY e.id, c.name";

    const classesResult = await db.prepare(classesQuery)
      .bind(...classParams)
      .all();

    const classes = classesResult.results || [];

    if (classes.length === 0) {
      return json({
        filters: {
          sessionId,
          examId,
          classId,
          sex
        },
        options: {
          sessions,
          exams,
          classes: []
        },
        totals: emptyStats(),
        byExam: [],
        byClass: [],
        bySeries: [],
        bySex: [],
        records: [],
        sources: []
      });
    }

    let selectedSessionId = sessionId;

    if (!selectedSessionId) {
      const activeSession = sessions.find(
        session => Number(session.is_active) === 1
      );

      selectedSessionId = activeSession
        ? Number(activeSession.id)
        : null;
    }

    if (!selectedSessionId) {
      return json({
        error: "Aucune session académique disponible."
      }, 400);
    }

    const selectedRecords = [];
    const sources = [];

    for (const schoolClass of classes) {
      const recordsResult = await getClassRecords(
        db,
        selectedSessionId,
        Number(schoolClass.exam_id),
        Number(schoolClass.id)
      );

      sources.push({
        classId: schoolClass.id,
        className: schoolClass.name,
        source: recordsResult.source,
        publicationId: recordsResult.publicationId,
        publicationNumber: recordsResult.publicationNumber,
        publishedAt: recordsResult.publishedAt
      });

      for (const record of recordsResult.records) {
        if (sex && record.sex !== sex) {
          continue;
        }

        selectedRecords.push({
          ...record,
          sessionId: selectedSessionId,
          examId: Number(schoolClass.exam_id),
          examName: schoolClass.exam_name,
          classId: Number(schoolClass.id),
          classCode: schoolClass.code,
          className: schoolClass.name,
          series: schoolClass.series || "Non renseignée"
        });
      }
    }

    const totals = buildStats(selectedRecords);

    const byExam = groupRecords(
      selectedRecords,
      record => String(record.examId),
      record => record.examName
    );

    const byClass = groupRecords(
      selectedRecords,
      record => String(record.classId),
      record => record.className
    );

    const bySeries = groupRecords(
      selectedRecords,
      record => `${record.examId}:${record.series}`,
      record => `${record.examName} - ${record.series}`
    );

    const bySex = [
      {
        key: "M",
        label: "Garçons",
        ...buildStats(
          selectedRecords.filter(record => record.sex === "M")
        )
      },
      {
        key: "F",
        label: "Filles",
        ...buildStats(
          selectedRecords.filter(record => record.sex === "F")
        )
      }
    ];

    return json({
      filters: {
        sessionId: selectedSessionId,
        examId,
        classId,
        sex
      },
      options: {
        sessions,
        exams,
        classes
      },
      totals,
      byExam,
      byClass,
      bySeries,
      bySex,
      records: selectedRecords,
      sources
    });

  } catch (error) {
    return json({
      error: "Erreur lors du calcul des statistiques.",
      details: error.message
    }, 500);
  }
}

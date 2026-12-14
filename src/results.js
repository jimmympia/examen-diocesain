
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function audit(env, request, user, action, entityId, details) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    user.user_id,
    action,
    "result",
    entityId,
    JSON.stringify(details),
    request.headers.get("CF-Connecting-IP") || null
  ).run();
}

function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function handleResults(request, env, user) {
  if (user.role !== "admin") {
    return json({ error: "Accès réservé à l'administration." }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;

  // Consultation et calcul des résultats d'une classe.
  if (path === "/api/admin/results" && request.method === "GET") {
    const sessionId = validId(url.searchParams.get("sessionId"));
    const examId = validId(url.searchParams.get("examId"));
    const classId = validId(url.searchParams.get("classId"));

    if (!sessionId || !examId || !classId) {
      return json({
        error: "Session, examen et classe sont obligatoires."
      }, 400);
    }

    const academicClass = await env.DB.prepare(`
      SELECT
        c.id,
        c.name AS class_name,
        c.exam_id,
        e.name AS exam_name,
        s.id AS session_id,
        s.name AS session_name
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      JOIN academic_sessions s ON s.id = ?
      WHERE c.id = ?
        AND c.exam_id = ?
    `).bind(sessionId, classId, examId).first();

    if (!academicClass) {
      return json({
        error: "Session, examen ou classe introuvable ou incohérent."
      }, 404);
    }

    const assignmentsResult = await env.DB.prepare(`
      SELECT
        a.id,
        a.subject_id,
        sub.name AS subject_name,
        a.coefficient
      FROM assignments a
      JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.session_id = ?
        AND a.exam_id = ?
        AND a.class_id = ?
        AND sub.is_active = 1
      ORDER BY sub.name
    `).bind(sessionId, examId, classId).all();

    const assignments = assignmentsResult.results || [];

    if (assignments.length === 0) {
      return json({
        error: "Aucune matière attribuée à cette classe pour cette session."
      }, 409);
    }

    const candidatesResult = await env.DB.prepare(`
      SELECT
        id AS candidate_id,
        table_number,
        last_name,
        first_name,
        sex
      FROM candidates
      WHERE session_id = ?
        AND class_id = ?
        AND is_active = 1
      ORDER BY table_number
    `).bind(sessionId, classId).all();

    const candidates = candidatesResult.results || [];

    const marksResult = await env.DB.prepare(`
      SELECT
        m.candidate_id,
        m.assignment_id,
        m.score
      FROM marks m
      JOIN assignments a ON a.id = m.assignment_id
      JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.session_id = ?
        AND a.exam_id = ?
        AND a.class_id = ?
        AND sub.is_active = 1
    `).bind(sessionId, examId, classId).all();

    const marksByCandidate = new Map();

    for (const mark of marksResult.results || []) {
      if (!marksByCandidate.has(mark.candidate_id)) {
        marksByCandidate.set(mark.candidate_id, new Map());
      }

      marksByCandidate.get(mark.candidate_id).set(
        mark.assignment_id,
        Number(mark.score)
      );
    }

    const totalCoefficient = assignments.reduce(
      (sum, assignment) => sum + Number(assignment.coefficient),
      0
    );

    if (!Number.isFinite(totalCoefficient) || totalCoefficient <= 0) {
      return json({
        error: "Les coefficients des matières sont invalides."
      }, 500);
    }

    const results = candidates.map(candidate => {
      const candidateMarks =
        marksByCandidate.get(candidate.candidate_id) || new Map();

      let weightedTotal = 0;
      let missingCount = 0;
      const subjectMarks = [];

      for (const assignment of assignments) {
        const hasMark = candidateMarks.has(assignment.id);
        const score = hasMark
          ? candidateMarks.get(assignment.id)
          : null;

        if (!hasMark) {
          missingCount++;
        } else {
          weightedTotal +=
            score * Number(assignment.coefficient);
        }

        subjectMarks.push({
          subjectId: assignment.subject_id,
          subject: assignment.subject_name,
          coefficient: Number(assignment.coefficient),
          score
        });
      }

      const complete = missingCount === 0;
      const average = complete
        ? round2(weightedTotal / totalCoefficient)
        : null;

      return {
        candidateId: candidate.candidate_id,
        tableNumber: candidate.table_number,
        lastName: candidate.last_name,
        firstName: candidate.first_name,
        sex: candidate.sex,
        marks: subjectMarks,
        missingCount,
        average,
        decision: !complete
          ? "NON CLASSÉ"
          : average >= 10
            ? "ADMIS"
            : "ÉCHOUE",
        rank: null
      };
    });

    // Les candidats incomplets ne sont pas classés.
    const classified = results
      .filter(candidate => candidate.average !== null)
      .sort((a, b) => b.average - a.average);

    let previousAverage = null;
    let previousRank = null;

    classified.forEach((candidate, index) => {
      if (candidate.average !== previousAverage) {
        previousRank = index + 1;
        previousAverage = candidate.average;
      }

      candidate.rank = previousRank;
    });

    const publication = await env.DB.prepare(`
      SELECT
        published_at,
        published_by
      FROM result_publications
      WHERE session_id = ?
        AND exam_id = ?
        AND class_id = ?
    `).bind(sessionId, examId, classId).first();

    const summary = {
      totalCandidates: results.length,
      classified: classified.length,
      notClassified: results.length - classified.length,
      admitted: results.filter(
        candidate => candidate.decision === "ADMIS"
      ).length,
      failed: results.filter(
        candidate => candidate.decision === "ÉCHOUE"
      ).length,
      totalSubjects: assignments.length,
      totalCoefficient: round2(totalCoefficient)
    };

    return json({
      academicClass,
      summary,
      publication: publication || null,
      results
    });
  }

  // Publication officielle des résultats.
  if (
    path === "/api/admin/results/publish" &&
    request.method === "POST"
  ) {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Données JSON invalides." }, 400);
    }

    const sessionId = validId(body.sessionId);
    const examId = validId(body.examId);
    const classId = validId(body.classId);

    if (!sessionId || !examId || !classId) {
      return json({
        error: "Session, examen et classe sont obligatoires."
      }, 400);
    }

    const academicClass = await env.DB.prepare(`
      SELECT c.id
      FROM school_classes c
      JOIN academic_sessions s ON s.id = ?
      WHERE c.id = ?
        AND c.exam_id = ?
    `).bind(sessionId, classId, examId).first();

    if (!academicClass) {
      return json({
        error: "Session, examen ou classe incohérent."
      }, 404);
    }

    const assignmentCount = await env.DB.prepare(`
      SELECT COUNT(*) AS total
      FROM assignments a
      JOIN subjects sub ON sub.id = a.subject_id
      WHERE a.session_id = ?
        AND a.exam_id = ?
        AND a.class_id = ?
        AND sub.is_active = 1
    `).bind(sessionId, examId, classId).first();

    if (!assignmentCount || Number(assignmentCount.total) === 0) {
      return json({
        error: "Impossible de publier : aucune matière attribuée."
      }, 409);
    }

    const publication = await env.DB.prepare(`
      INSERT INTO result_publications
        (session_id, exam_id, class_id, published_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id, exam_id, class_id)
      DO UPDATE SET
        published_by = excluded.published_by,
        published_at = CURRENT_TIMESTAMP
    `).bind(
      sessionId,
      examId,
      classId,
      user.user_id
    ).run();

    await audit(
      env,
      request,
      user,
      "RESULTS_PUBLISHED",
      publication.meta.last_row_id || classId,
      {
        sessionId,
        examId,
        classId
      }
    );

    return json({
      success: true,
      message: "Publication des résultats enregistrée."
    }, 200);
  }

  return json({
    error: "Route de résultats introuvable."
  }, 404);
}

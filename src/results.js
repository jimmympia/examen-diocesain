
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
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) <= 0
  ) {
    return null;
  }

  return Number(value);
}


function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

function parseMarks(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function audit(env, user, action, entityId, details, request) {
  await env.DB.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, ?, 'result', ?, ?, ?)
  `).bind(
    user.id,
    action,
    entityId ? String(entityId) : null,
    JSON.stringify(details),
    getIp(request)
  ).run();
}

async function calculateResults(env, sessionId, examId, classId) {
  const assignmentsResult = await env.DB.prepare(`
    SELECT
      a.id,
      a.subject_id,
      s.name AS subject_name,
      a.coefficient
    FROM assignments a
    JOIN subjects s ON s.id = a.subject_id
    WHERE a.session_id = ?
      AND a.exam_id = ?
      AND a.class_id = ?
    ORDER BY s.name COLLATE NOCASE
  `).bind(sessionId, examId, classId).all();

  const assignments = assignmentsResult.results || [];

  if (!assignments.length) {
    return {
      error: "Aucune matière n'est attribuée à cette classe."
    };
  }

  const candidatesResult = await env.DB.prepare(`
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
    ORDER BY table_number
  `).bind(sessionId, classId).all();

  const candidates = candidatesResult.results || [];

  const marksResult = await env.DB.prepare(`
    SELECT
      m.candidate_id,
      m.assignment_id,
      m.score,
      s.name AS subject_name,
      a.coefficient
    FROM marks m
    JOIN assignments a ON a.id = m.assignment_id
    JOIN subjects s ON s.id = a.subject_id
    WHERE a.session_id = ?
      AND a.exam_id = ?
      AND a.class_id = ?
  `).bind(sessionId, examId, classId).all();

  const marks = marksResult.results || [];
  const marksByCandidate = new Map();

  for (const mark of marks) {
    if (!marksByCandidate.has(mark.candidate_id)) {
      marksByCandidate.set(mark.candidate_id, []);
    }

    marksByCandidate.get(mark.candidate_id).push({
      assignmentId: mark.assignment_id,
      subjectName: mark.subject_name,
      coefficient: Number(mark.coefficient),
      score: Number(mark.score)
    });
  }

  const totalCoefficient = assignments.reduce(
    (sum, assignment) => sum + Number(assignment.coefficient),
    0
  );

  const results = candidates.map(candidate => {
    const candidateMarks =
      marksByCandidate.get(candidate.id) || [];

    const marksByAssignment = new Map(
      candidateMarks.map(mark => [mark.assignmentId, mark])
    );

    const detailedMarks = assignments.map(assignment => {
      const mark = marksByAssignment.get(assignment.id);

      return {
        assignmentId: assignment.id,
        subjectName: assignment.subject_name,
        coefficient: Number(assignment.coefficient),
        score: mark ? Number(mark.score) : null
      };
    });

    const missingCount = detailedMarks.filter(
      mark => mark.score === null
    ).length;

    let average = null;
    let decision = "NON CLASSÉ";

    if (missingCount === 0 && totalCoefficient > 0) {
      const weightedTotal = detailedMarks.reduce(
        (sum, mark) =>
          sum + mark.score * mark.coefficient,
        0
      );

      average = round2(weightedTotal / totalCoefficient);
      decision = average >= 10 ? "ADMIS" : "ÉCHOUE";
    }

    return {
      candidateId: candidate.id,
      tableNumber: candidate.table_number,
      lastName: candidate.last_name,
      firstName: candidate.first_name,
      sex: candidate.sex,
      average,
      decision,
      rank: null,
      missingCount,
      marks: detailedMarks
    };
  });

  const classified = results
    .filter(result => result.average !== null)
    .sort((a, b) => b.average - a.average);

  let previousAverage = null;
  let currentRank = 0;

  classified.forEach((result, index) => {
    if (result.average !== previousAverage) {
      currentRank = index + 1;
      previousAverage = result.average;
    }

    result.rank = currentRank;
  });

  const admitted = results.filter(
    result => result.decision === "ADMIS"
  ).length;

  const failed = results.filter(
    result => result.decision === "ÉCHOUE"
  ).length;

  const notClassified = results.filter(
    result => result.decision === "NON CLASSÉ"
  ).length;

  return {
    assignments,
    results,
    totalCoefficient,
    summary: {
      totalCandidates: results.length,
      classified: classified.length,
      notClassified,
      admitted,
      failed,
      totalSubjects: assignments.length,
      totalCoefficient
    }
  };
}

function resultFromSnapshot(snapshot) {
  return {
    candidateId: snapshot.candidate_id,
    tableNumber: snapshot.table_number,
    lastName: snapshot.last_name,
    firstName: snapshot.first_name,
    sex: snapshot.sex,
    average: snapshot.average === null
      ? null
      : Number(snapshot.average),
    decision: snapshot.decision,
    rank: snapshot.rank,
    missingCount: snapshot.missing_count,
    marks: parseMarks(snapshot.marks_json)
  };
}

async function getLatestPublication(
  env,
  sessionId,
  examId,
  classId
) {
  return env.DB.prepare(`
    SELECT *
    FROM result_publication_history
    WHERE session_id = ?
      AND exam_id = ?
      AND class_id = ?
    ORDER BY publication_number DESC
    LIMIT 1
  `).bind(sessionId, examId, classId).first();
}

export async function handleResults(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (user.role !== "admin") {
    return json({ error: "Accès réservé à l'administration." }, 403);
  }

  // =====================================================
  // CONSULTATION DES RESULTATS
  // =====================================================

  if (request.method === "GET" && path === "/api/admin/results") {
    const sessionId = validId(url.searchParams.get("sessionId"));
    const examId = validId(url.searchParams.get("examId"));
    const classId = validId(url.searchParams.get("classId"));

    if (!sessionId || !examId || !classId) {
      return json({ error: "Paramètres de recherche invalides." }, 400);
    }

    const academicClass = await env.DB.prepare(`
      SELECT
        c.id,
        c.code,
        c.name,
        c.series,
        e.id AS exam_id,
        e.code AS exam_code,
        e.name AS exam_name,
        s.id AS session_id,
        s.name AS session_name
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      JOIN academic_sessions s ON s.id = ?
      WHERE c.id = ?
        AND e.id = ?
    `).bind(sessionId, classId, examId).first();

    if (!academicClass) {
      return json({ error: "Classe, examen ou session introuvable." }, 404);
    }

    const latest = await getLatestPublication(
      env,
      sessionId,
      examId,
      classId
    );

    // Après publication, afficher exclusivement les résultats figés.
    if (latest) {
      const snapshotsResult = await env.DB.prepare(`
        SELECT *
        FROM result_snapshots
        WHERE publication_id = ?
        ORDER BY
          CASE WHEN rank IS NULL THEN 1 ELSE 0 END,
          rank,
          table_number
      `).bind(latest.id).all();

      const results = (snapshotsResult.results || [])
        .map(resultFromSnapshot);

      return json({
        academicClass,
        summary: {
          totalCandidates: latest.total_candidates,
          classified: latest.classified,
          notClassified: latest.not_classified,
          admitted: latest.admitted,
          failed: latest.failed,
          totalSubjects: latest.total_subjects,
          totalCoefficient: Number(latest.total_coefficient)
        },
        publication: {
          id: latest.id,
          publicationNumber: latest.publication_number,
          publishedAt: latest.created_at,
          publishedBy: latest.published_by,
          reason: latest.reason,
          isSnapshot: true
        },
        results
      });
    }

    // Avant la première publication, afficher un calcul provisoire.
    const calculated = await calculateResults(
      env,
      sessionId,
      examId,
      classId
    );

    if (calculated.error) {
      return json({ error: calculated.error }, 400);
    }

    return json({
      academicClass,
      summary: calculated.summary,
      publication: null,
      results: calculated.results
    });
  }

  // =====================================================
  // HISTORIQUE DES PUBLICATIONS
  // =====================================================

  if (
    request.method === "GET" &&
    path === "/api/admin/results/history"
  ) {
    const sessionId = validId(url.searchParams.get("sessionId"));
    const examId = validId(url.searchParams.get("examId"));
    const classId = validId(url.searchParams.get("classId"));

    if (!sessionId || !examId || !classId) {
      return json({ error: "Paramètres de recherche invalides." }, 400);
    }

    const historyResult = await env.DB.prepare(`
      SELECT
        h.id,
        h.publication_number,
        h.reason,
        h.total_candidates,
        h.classified,
        h.not_classified,
        h.admitted,
        h.failed,
        h.total_subjects,
        h.total_coefficient,
        h.created_at,
        u.full_name AS published_by_name
      FROM result_publication_history h
      JOIN users u ON u.id = h.published_by
      WHERE h.session_id = ?
        AND h.exam_id = ?
        AND h.class_id = ?
      ORDER BY h.publication_number DESC
    `).bind(sessionId, examId, classId).all();

    return json({
      history: historyResult.results || []
    });
  }

  // =====================================================
  // CONSULTATION D'UNE ANCIENNE PUBLICATION
  // =====================================================

  const historyMatch = path.match(
    /^\/api\/admin\/results\/history\/(\d+)$/
  );

  if (request.method === "GET" && historyMatch) {
    const publicationId = validId(historyMatch[1]);

    if (!publicationId) {
      return json({ error: "Publication invalide." }, 400);
    }

    const publication = await env.DB.prepare(`
      SELECT
        h.*,
        u.full_name AS published_by_name,
        s.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        c.code AS class_code
      FROM result_publication_history h
      JOIN users u ON u.id = h.published_by
      JOIN academic_sessions s ON s.id = h.session_id
      JOIN exams e ON e.id = h.exam_id
      JOIN school_classes c ON c.id = h.class_id
      WHERE h.id = ?
    `).bind(publicationId).first();

    if (!publication) {
      return json({ error: "Publication introuvable." }, 404);
    }

    const snapshotsResult = await env.DB.prepare(`
      SELECT *
      FROM result_snapshots
      WHERE publication_id = ?
      ORDER BY
        CASE WHEN rank IS NULL THEN 1 ELSE 0 END,
        rank,
        table_number
    `).bind(publicationId).all();

    return json({
      publication,
      results: (snapshotsResult.results || []).map(resultFromSnapshot)
    });
  }

  // =====================================================
  // PUBLICATION OU REPUBLICATION
  // =====================================================

  if (
    request.method === "POST" &&
    path === "/api/admin/results/publish"
  ) {
    let body;

    try {
      body = await request.json();
    } catch {
      return json({ error: "Corps de requête invalide." }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
  return json({ error: "Corps de requête invalide." }, 400);
}

    const sessionId = validId(body.sessionId);
    const examId = validId(body.examId);
    const classId = validId(body.classId);
    const reason = typeof body.reason === "string"
      ? body.reason.trim()
      : "";

    if (!sessionId || !examId || !classId) {
      return json({ error: "Paramètres de publication invalides." }, 400);
    }

    if (reason.length < 3 || reason.length > 500) {
      return json({
        error: "Le motif de publication doit contenir entre 3 et 500 caractères."
      }, 400);
    }

    const academicClass = await env.DB.prepare(`
      SELECT c.id
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      JOIN academic_sessions s ON s.id = ?
      WHERE c.id = ?
        AND e.id = ?
    `).bind(sessionId, classId, examId).first();

    if (!academicClass) {
      return json({ error: "Classe, examen ou session introuvable." }, 404);
    }

    const calculated = await calculateResults(
      env,
      sessionId,
      examId,
      classId
    );

    if (calculated.error) {
      return json({ error: calculated.error }, 400);
    }

    const latest = await getLatestPublication(
      env,
      sessionId,
      examId,
      classId
    );

    const publicationNumber = latest
      ? Number(latest.publication_number) + 1
      : 1;

    const summary = calculated.summary;

    const statements = [];

    // 1. Créer une nouvelle version historique.
    statements.push(
      env.DB.prepare(`
        INSERT INTO result_publication_history (
          session_id,
          exam_id,
          class_id,
          publication_number,
          published_by,
          reason,
          total_candidates,
          classified,
          not_classified,
          admitted,
          failed,
          total_subjects,
          total_coefficient
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        sessionId,
        examId,
        classId,
        publicationNumber,
        user.id,
        reason,
        summary.totalCandidates,
        summary.classified,
        summary.notClassified,
        summary.admitted,
        summary.failed,
        summary.totalSubjects,
        summary.totalCoefficient
      )
    );

    // 2. Enregistrer chaque candidat dans cette version.
    for (const result of calculated.results) {
      statements.push(
        env.DB.prepare(`
          INSERT INTO result_snapshots (
            publication_id,
            candidate_id,
            table_number,
            last_name,
            first_name,
            sex,
            average,
            decision,
            rank,
            missing_count,
            marks_json
          )
          SELECT
            h.id,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?
          FROM result_publication_history h
          WHERE h.session_id = ?
            AND h.exam_id = ?
            AND h.class_id = ?
            AND h.publication_number = ?
        `).bind(
          result.candidateId,
          result.tableNumber,
          result.lastName,
          result.firstName,
          result.sex,
          result.average,
          result.decision,
          result.rank,
          result.missingCount,
          JSON.stringify(result.marks),
          sessionId,
          examId,
          classId,
          publicationNumber
        )
      );
    }

    // 3. Mettre à jour le pointeur vers la publication actuelle.
    statements.push(
      env.DB.prepare(`
        INSERT INTO result_publications (
          session_id,
          exam_id,
          class_id,
          published_by,
          published_at
        )
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(session_id, exam_id, class_id)
        DO UPDATE SET
          published_by = excluded.published_by,
          published_at = excluded.published_at
      `).bind(sessionId, examId, classId, user.id)
    );

    // 4. Enregistrer l'opération dans le journal d'audit.
    statements.push(
      env.DB.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        VALUES (?, ?, 'result', ?, ?, ?)
      `).bind(
        user.id,
        latest ? "RESULTS_REPUBLISHED" : "RESULTS_PUBLISHED",
        `${sessionId}:${examId}:${classId}`,
        JSON.stringify({
          publicationNumber,
          reason,
          summary
        }),
        getIp(request)
      )
    );

    try {
      await env.DB.batch(statements);
    } catch (error) {
      if (
        String(error?.message || "").toLowerCase().includes("unique")
      ) {
        return json({
          error: "Une publication concurrente a été détectée. Rechargez les résultats avant de recommencer."
        }, 409);
      }

      return json({
        error: "La publication n'a pas pu être enregistrée."
      }, 500);
    }

    return json({
      success: true,
      message: latest
        ? "Nouvelle publication enregistrée. Les versions précédentes sont conservées."
        : "Première publication enregistrée.",
      publicationNumber,
      summary
    });
  }

  return json({ error: "Route des résultats introuvable." }, 404);
}

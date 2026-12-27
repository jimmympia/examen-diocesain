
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
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

function parseMarks(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function readBody(request) {
  const MAX_JSON_BODY_SIZE = 16 * 1024;

  try {

        const contentType = request.headers.get("Content-Type") || "";

    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return null;
    }

    const contentLength = request.headers.get("Content-Length");

    if (
      contentLength !== null &&
      (
        !/^\d+$/.test(contentLength) ||
        Number(contentLength) > MAX_JSON_BODY_SIZE
      )
    ) {
      return null;
    }
    const reader = request.body?.getReader();

    if (!reader) {
      return null;
    }

    const chunks = [];
    let totalSize = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalSize += value.byteLength;

      if (totalSize > MAX_JSON_BODY_SIZE) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }

    const bodyBytes = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      bodyBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(bodyBytes);

    const body = JSON.parse(text);

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body;
  } catch {
    return null;
  }
}

export async function calculateResults(
  env,
  sessionId,
  examId,
  classId,
  scoreOverride = null
) {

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
      AND s.is_active = 1
    ORDER BY s.name COLLATE NOCASE
  `).bind(sessionId, examId, classId).all();

  const assignments = assignmentsResult.results || [];

  if (!assignments.length) {
    return {
      error: "Aucune matière n'est attribuée à cette classe."
    };
  }

  const totalCoefficient = assignments.reduce(
    (sum, assignment) => {
      const coefficient = Number(assignment.coefficient);

      if (!Number.isFinite(coefficient) || coefficient <= 0) {
        return NaN;
      }

      return sum + coefficient;
    },
    0
  );

  if (
    !Number.isFinite(totalCoefficient) ||
    totalCoefficient <= 0
  ) {
    return {
      error: "Les coefficients des matières sont invalides."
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
  m.id AS mark_id,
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
      AND s.is_active = 1
  `).bind(sessionId, examId, classId).all();

  const marks = marksResult.results || [];
  const marksByCandidate = new Map();

  for (const mark of marks) {
    if (!marksByCandidate.has(mark.candidate_id)) {
      marksByCandidate.set(mark.candidate_id, []);
    }

    marksByCandidate.get(mark.candidate_id).push({
  markId: mark.mark_id,
  assignmentId: mark.assignment_id,
  subjectName: mark.subject_name,
  coefficient: Number(mark.coefficient),
  score: Number(mark.score)
});
  }

  const results = candidates.map(candidate => {
    const candidateMarks =
      marksByCandidate.get(candidate.id) || [];

    const marksByAssignment = new Map(
      candidateMarks.map(mark => [mark.assignmentId, mark])
    );

    const detailedMarks = assignments.map(assignment => {
  const mark = marksByAssignment.get(assignment.id);

  let score = null;

  if (mark) {
    score = (
      scoreOverride &&
      Number(mark.markId) === Number(scoreOverride.markId)
    )
      ? Number(scoreOverride.score)
      : Number(mark.score);

    if (
      !Number.isFinite(score) ||
      score < 0 ||
      score > 20
    ) {
      score = null;
    }
  }

  return {
    assignmentId: assignment.id,
    subjectName: assignment.subject_name,
    coefficient: Number(assignment.coefficient),
    score
  };
});

    const missingCount = detailedMarks.filter(
      mark => mark.score === null
    ).length;

    let average = null;
    let decision = "NON CLASSÉ";

    if (missingCount === 0) {
      const weightedTotal = detailedMarks.reduce(
        (sum, mark) => sum + mark.score * mark.coefficient,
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
  .sort((a, b) => {
    if (b.average !== a.average) {
      return b.average - a.average;
    }

    return String(a.tableNumber).localeCompare(
      String(b.tableNumber),
      "fr",
      { numeric: true }
    );
  });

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

export async function getLatestPublication(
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
      AND is_finalized = 1
    ORDER BY publication_number DESC
    LIMIT 1
  `).bind(sessionId, examId, classId).first();
}

export async function handleResults(request, env, user) {
    const url = new URL(request.url);
  const path = url.pathname;

  const historyMatch = path.match(
    /^\/api\/admin\/results\/history\/(\d+)$/
  );

  const isResultsRoute = [
    "/api/admin/results",
    "/api/admin/results/history",
    "/api/admin/results/publish"
  ].includes(path) || Boolean(historyMatch);

  if (!isResultsRoute) {
    return null;
  }

  if (!user || user.role !== "admin") {
    return json({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  const adminId = validId(user.id ?? user.user_id);

  if (!adminId) {
    return json({
      error: "Identifiant administrateur invalide."
    }, 403);
  }

  const activeAdmin = await env.DB.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'admin'
      AND is_active = 1
  `).bind(adminId).first();

  if (!activeAdmin) {
    return json({
      error: "Compte administrateur inactif ou inexistant."
    }, 403);
  }

  // =====================================================
  // 1. CONSULTATION DES RESULTATS
  // =====================================================

  if (
    request.method === "GET" &&
    path === "/api/admin/results"
  ) {
    const sessionId = validId(url.searchParams.get("sessionId"));
    const examId = validId(url.searchParams.get("examId"));
    const classId = validId(url.searchParams.get("classId"));

    if (!sessionId || !examId || !classId) {
      return json({
        error: "Paramètres de recherche invalides."
      }, 400);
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
      return json({
        error: "Classe, examen ou session introuvable."
      }, 404);
    }

    const latest = await getLatestPublication(
      env,
      sessionId,
      examId,
      classId
    );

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
        AND s.is_active = 1
    ORDER BY s.name COLLATE NOCASE
  `).bind(sessionId, examId, classId).all();

      return json({
        academicClass,
        assignments: assignmentsResult.results || [],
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
        results: (snapshotsResult.results || [])
          .map(resultFromSnapshot)
      });
    }

    const calculated = await calculateResults(
      env,
      sessionId,
      examId,
      classId
    );

    if (calculated.error) {
      return json({
        error: calculated.error
      }, 400);
    }

    return json({
      
      academicClass,
      assignments: calculated.assignments,
      summary: calculated.summary,
      publication: null,
      results: calculated.results
    });
  }

  // =====================================================
  // 2. HISTORIQUE DES PUBLICATIONS
  // =====================================================

  if (
    request.method === "GET" &&
    path === "/api/admin/results/history"
  ) {
    const sessionId = validId(url.searchParams.get("sessionId"));
    const examId = validId(url.searchParams.get("examId"));
    const classId = validId(url.searchParams.get("classId"));

    if (!sessionId || !examId || !classId) {
      return json({
        error: "Paramètres de recherche invalides."
      }, 400);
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
        AND h.is_finalized = 1
      ORDER BY h.publication_number DESC
    `).bind(sessionId, examId, classId).all();

    return json({
      history: historyResult.results || []
    });
  }

  // =====================================================
  // 3. CONSULTATION D'UNE ANCIENNE PUBLICATION
  // =====================================================

  if (request.method === "GET" && historyMatch) {
    const publicationId = validId(historyMatch[1]);

    if (!publicationId) {
      return json({
        error: "Publication invalide."
      }, 400);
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
        AND h.is_finalized = 1
    `).bind(publicationId).first();

    if (!publication) {
      return json({
        error: "Publication introuvable."
      }, 404);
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
      results: (snapshotsResult.results || [])
        .map(resultFromSnapshot)
    });
  }

  // =====================================================
  // 4. PUBLICATION OU REPUBLICATION
  // =====================================================

  if (
    request.method === "POST" &&
    path === "/api/admin/results/publish"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide."
      }, 400);
    }

    const sessionId = validId(body.sessionId);
    const examId = validId(body.examId);
    const classId = validId(body.classId);

    const reason = typeof body.reason === "string"
      ? body.reason.trim()
      : "";

    if (!sessionId || !examId || !classId) {
      return json({
        error: "Paramètres de publication invalides."
      }, 400);
    }

    if (reason.length < 3 || reason.length > 500) {
      return json({
        error: "Le motif doit contenir entre 3 et 500 caractères."
      }, 400);
    }

    const academicClass = await env.DB.prepare(`
      SELECT
        c.id,
        s.is_active
      FROM school_classes c
      JOIN exams e ON e.id = c.exam_id
      JOIN academic_sessions s ON s.id = ?
      WHERE c.id = ?
        AND e.id = ?
    `).bind(sessionId, classId, examId).first();

    if (!academicClass) {
      return json({
        error: "Classe, examen ou session introuvable."
      }, 404);
    }

    if (Number(academicClass.is_active) !== 1) {
      return json({
        error: "Seule la session académique active peut être publiée."
      }, 400);
    }

    const calculated = await calculateResults(
      env,
      sessionId,
      examId,
      classId
    );

    if (calculated.error) {
      return json({
        error: calculated.error
      }, 400);
    }

    if (calculated.results.length === 0) {
      return json({
        error: "Impossible de publier les résultats : aucun candidat actif dans cette classe."
      }, 400);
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

    // Vérifier que la session, l'administrateur
    // et la dernière publication n'ont pas changé.

    statements.push(
      env.DB.prepare(`
        SELECT json(
          CASE
            WHEN
              EXISTS (
                SELECT 1
                FROM users
                WHERE id = ?
                  AND role = 'admin'
                  AND is_active = 1
              )
              AND EXISTS (
                SELECT 1
                FROM academic_sessions
                WHERE id = ?
                  AND is_active = 1
              )
              AND (
                (
                  ? IS NULL
                  AND NOT EXISTS (
                    SELECT 1
                    FROM result_publication_history
                    WHERE session_id = ?
                      AND exam_id = ?
                      AND class_id = ?
                      AND is_finalized = 1
                  )
                )
                OR
                (
                  ? IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM result_publication_history
                    WHERE id = ?
                      AND is_finalized = 1
                  )
                  AND NOT EXISTS (
                    SELECT 1
                    FROM result_publication_history
                    WHERE session_id = ?
                      AND exam_id = ?
                      AND class_id = ?
                      AND is_finalized = 1
                      AND publication_number > ?
                  )
                )
              )
            THEN '{}'
            ELSE 'invalid'
          END
        )
      `).bind(
        adminId,
        sessionId,
        latest ? latest.id : null,
        sessionId,
        examId,
        classId,
        latest ? latest.id : null,
        latest ? latest.id : null,
        sessionId,
        examId,
        classId,
        latest ? latest.publication_number : 0
      )
    );

    // 1. Créer la nouvelle publication.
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
        adminId,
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

    // 2. Enregistrer les instantanés de tous les candidats.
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
            AND h.is_finalized = 0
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

    // 3. Mettre à jour le pointeur de publication actuelle.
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
      `).bind(
        sessionId,
        examId,
        classId,
        adminId
      )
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
        VALUES (
          ?,
          ?,
          'result',
          (
            SELECT id
            FROM result_publication_history
            WHERE session_id = ?
              AND exam_id = ?
              AND class_id = ?
              AND publication_number = ?
          ),
          ?,
          ?
        )
      `).bind(
        adminId,
        latest ? "RESULTS_REPUBLISHED" : "RESULTS_PUBLISHED",
        sessionId,
        examId,
        classId,
        publicationNumber,
        JSON.stringify({
          publicationNumber,
          reason,
          summary
        }),
        getIp(request)
      )
    );

    // 5. Finaliser la publication après les instantanés.
    statements.push(
      env.DB.prepare(`
        UPDATE result_publication_history
        SET is_finalized = 1
        WHERE session_id = ?
          AND exam_id = ?
          AND class_id = ?
          AND publication_number = ?
          AND is_finalized = 0
      `).bind(
        sessionId,
        examId,
        classId,
        publicationNumber
      )
    );

    try {
      await env.DB.batch(statements);
    } catch (error) {
      const message = String(error?.message || "").toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "La publication a rencontré un conflit ou une erreur d'intégrité. Rechargez les résultats avant de recommencer."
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

  return json({
    error: "Route des résultats introuvable."
  }, 404);
}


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
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !/^\d+$/.test(value)
  ) {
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
  let averageCount = 0;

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

    const average = Number(record.average);

    if (
      record.average !== null &&
      record.average !== undefined &&
      record.average !== "" &&
      Number.isFinite(average) &&
      (
        record.decision === "ADMIS" ||
        record.decision === "ÉCHOUE"
      )
    ) {
      averageTotal += average;
      averageCount++;
    }
  }

  if (averageCount > 0) {
    stats.average = round2(
      averageTotal / averageCount
    );
  }

  if (stats.classified > 0) {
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
  env,
  sessionId,
  examId,
  classId
) {
  const calculated = await calculateResults(
    env,
    sessionId,
    examId,
    classId
  );

  if (
    !calculated ||
    calculated.error ||
    !Array.isArray(calculated.results)
  ) {
    return {
      error: calculated?.error ||
        "Impossible de calculer les résultats de cette classe."
    };
  }

  return calculated.results;
}

async function getClassRecords(
  env,
  sessionId,
  examId,
  classId
) {
  const publication = await env.DB.prepare(`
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
  `).bind(
    sessionId,
    examId,
    classId
  ).first();

  if (publication) {
    const snapshotsResult = await env.DB.prepare(`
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
    env,
    sessionId,
    examId,
    classId
  );

  if (records.error) {
    return {
      error: records.error
    };
  }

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

function groupRecords(
  records,
  keyFunction,
  labelFunction
) {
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

export async function handleStatistics(
  request,
  env,
  user
) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // 1. IDENTIFIER LA ROUTE
  // =====================================================

  if (path !== "/api/admin/statistics") {
    return null;
  }

  // =====================================================
  // 2. VÉRIFIER LA MÉTHODE
  // =====================================================

  if (method !== "GET") {
    return json({
      error: "Méthode non autorisée."
    }, 405);
  }

  // =====================================================
  // 3. AUTHENTIFICATION ET AUTORISATION
  // =====================================================

  if (!user) {
    return json({
      error: "Authentification requise."
    }, 401);
  }

  if (user.role !== "admin") {
    return json({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  const rawUserId = user.id ?? user.user_id;
  const userId = validId(rawUserId);

  if (!userId) {
    return json({
      error: "Utilisateur invalide."
    }, 401);
  }

  const activeAdmin = await env.DB.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'admin'
      AND is_active = 1
  `).bind(userId).first();

  if (!activeAdmin) {
    return json({
      error: "Compte administrateur inactif ou invalide."
    }, 403);
  }

  // =====================================================
  // 4. VALIDER LES FILTRES
  // =====================================================

  const sessionId = validId(
    url.searchParams.get("sessionId")
  );

  const examId = validId(
    url.searchParams.get("examId")
  );

  const classId = validId(
    url.searchParams.get("classId")
  );

  const sex = url.searchParams.get("sex") || "";

  if (
    url.searchParams.has("sessionId") &&
    !sessionId
  ) {
    return json({
      error: "Session invalide."
    }, 400);
  }

  if (
    url.searchParams.has("examId") &&
    !examId
  ) {
    return json({
      error: "Examen invalide."
    }, 400);
  }

  if (
    url.searchParams.has("classId") &&
    !classId
  ) {
    return json({
      error: "Classe invalide."
    }, 400);
  }

  if (
    sex &&
    sex !== "M" &&
    sex !== "F"
  ) {
    return json({
      error: "Filtre de sexe invalide."
    }, 400);
  }

  // =====================================================
  // 5. CHARGER LES DONNÉES DE RÉFÉRENCE
  // =====================================================

  try {
    const db = env.DB;

    const sessionsResult = await db.prepare(`
      SELECT
        id,
        name,
        is_active
      FROM academic_sessions
      ORDER BY name DESC, id DESC
    `).all();

    const examsResult = await db.prepare(`
      SELECT
        id,
        code,
        name
      FROM exams
      ORDER BY id
    `).all();

    const sessions = sessionsResult.results || [];
    const exams = examsResult.results || [];

    // Vérifier que l'examen demandé existe réellement.
    if (
      examId &&
      !exams.some(exam => Number(exam.id) === examId)
    ) {
      return json({
        error: "Examen introuvable."
      }, 404);
    }

    // =====================================================
    // 6. CHARGER LES CLASSES SELON LES FILTRES
    // =====================================================

    let classesQuery = `
      SELECT
        c.id,
        c.exam_id,
        c.code,
        c.name,
        c.series,
        e.name AS exam_name
      FROM school_classes c
      INNER JOIN exams e
        ON e.id = c.exam_id
      WHERE 1 = 1
    `;

    const classParams = [];

    if (examId) {
      classesQuery += `
        AND c.exam_id = ?
      `;

      classParams.push(examId);
    }

    if (classId) {
      classesQuery += `
        AND c.id = ?
      `;

      classParams.push(classId);
    }

    classesQuery += `
      ORDER BY e.id, c.name, c.id
    `;

    const classesResult = await db.prepare(
      classesQuery
    ).bind(
      ...classParams
    ).all();

    const classes = classesResult.results || [];

    // Si une classe est explicitement demandée,
    // elle doit exister et correspondre à l'examen choisi.

    if (classId && classes.length === 0) {
      return json({
        error: examId
          ? "Cette classe n'appartient pas à l'examen sélectionné."
          : "Classe introuvable."
      }, 404);
    }

    // =====================================================
    // 7. SÉLECTIONNER LA SESSION
    // =====================================================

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

    const selectedSession = sessions.find(
      session => Number(session.id) === selectedSessionId
    );

    if (!selectedSession) {
      return json({
        error: "Session académique introuvable."
      }, 404);
    }

    // =====================================================
    // 8. SI AUCUNE CLASSE N'EST DISPONIBLE
    // =====================================================

    if (classes.length === 0) {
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

    // =====================================================
    // 9. RÉCUPÉRER LES RÉSULTATS DE CHAQUE CLASSE
    // =====================================================

    const selectedRecords = [];
    const sources = [];

    for (const schoolClass of classes) {
      const recordsResult = await getClassRecords(
        env,
        selectedSessionId,
        Number(schoolClass.exam_id),
        Number(schoolClass.id)
      );

      if (recordsResult.error) {
        return json({
          error: recordsResult.error
        }, 400);
      }

      sources.push({
        classId: schoolClass.id,
        className: schoolClass.name,
        source: recordsResult.source,
        publicationId: recordsResult.publicationId,
        publicationNumber: recordsResult.publicationNumber,
        publishedAt: recordsResult.publishedAt
      });

      for (const record of recordsResult.records) {
        if (
          sex &&
          record.sex !== sex
        ) {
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

    // =====================================================
    // 10. CALCULER LES STATISTIQUES GLOBALES
    // =====================================================

    const totals = buildStats(selectedRecords);

    // =====================================================
    // 11. STATISTIQUES PAR EXAMEN
    // =====================================================

    const byExam = groupRecords(
      selectedRecords,
      record => String(record.examId),
      record => record.examName
    );

    // =====================================================
    // 12. STATISTIQUES PAR CLASSE
    // =====================================================

    const byClass = groupRecords(
      selectedRecords,
      record => String(record.classId),
      record => record.className
    );

    // =====================================================
    // 13. STATISTIQUES PAR SÉRIE
    // =====================================================

    const bySeries = groupRecords(
      selectedRecords,
      record => `${record.examId}:${record.series}`,
      record => `${record.examName} - ${record.series}`
    );

    // =====================================================
    // 14. STATISTIQUES PAR SEXE
    // =====================================================

    const bySex = [
      {
        key: "M",
        label: "Garçons",
        ...buildStats(
          selectedRecords.filter(
            record => record.sex === "M"
          )
        )
      },
      {
        key: "F",
        label: "Filles",
        ...buildStats(
          selectedRecords.filter(
            record => record.sex === "F"
          )
        )
      }
    ];

    // =====================================================
    // 15. RETOURNER LES STATISTIQUES
    // =====================================================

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
    console.error(
      "Erreur statistiques :",
      error
    );

    return json({
      error: "Erreur lors du calcul des statistiques."
    }, 500);
  }
}

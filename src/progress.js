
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
  return (
    typeof value === "string" &&
    /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

function validDate(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    return null;
  }

  const timestamp = new Date(value).getTime();

  return Number.isFinite(timestamp)
    ? timestamp
    : null;
}

export async function handleProgress(request, env, user) {
  const url = new URL(request.url);

  // =====================================================
  // ROUTE ET AUTORISATIONS
  // =====================================================

  if (url.pathname !== "/api/admin/progress") {
    return null;
  }

  if (request.method !== "GET") {
    return json({
      error: "Méthode non autorisée."
    }, 405);
  }

  if (!user || user.role !== "admin") {
    return json({
      error: "Accès interdit."
    }, 403);
  }

  // =====================================================
  // VALIDATION DES FILTRES
  // =====================================================

  const sessionParam = url.searchParams.get("sessionId");
  const examParam = url.searchParams.get("examId");
  const classParam = url.searchParams.get("classId");

  for (const value of [
    sessionParam,
    examParam,
    classParam
  ]) {
    if (value !== null && !validId(value)) {
      return json({
        error: "Filtre invalide."
      }, 400);
    }
  }

  // =====================================================
  // RÉCUPÉRATION DES STATISTIQUES
  // =====================================================

  let query = `
    SELECT
      a.id AS assignment_id,
      a.session_id,
      ac.name AS session_name,
      a.exam_id,
      e.name AS exam_name,
      a.class_id,
      c.name AS class_name,
      a.subject_id,
      s.name AS subject_name,
      a.coefficient,

      u.id AS teacher_id,
      u.full_name AS teacher_name,

      COUNT(DISTINCT ca.id) AS expected_marks,
      COUNT(DISTINCT m.id) AS entered_marks,

      d.opens_at,
      d.closes_at,
      d.is_active AS deadline_active,

      (
        SELECT de.new_closing_at
        FROM deadline_extensions de
        WHERE de.assignment_id = a.id
          AND de.new_closing_at IS NOT NULL
        ORDER BY
          julianday(de.new_closing_at) DESC,
          de.id DESC
        LIMIT 1
      ) AS extension_closing_at

    FROM assignments a

    INNER JOIN academic_sessions ac
      ON ac.id = a.session_id

    INNER JOIN exams e
      ON e.id = a.exam_id

    INNER JOIN school_classes c
  ON c.id = a.class_id
  AND c.exam_id = a.exam_id

    INNER JOIN subjects s
      ON s.id = a.subject_id

    INNER JOIN users u
      ON u.id = a.teacher_id

    LEFT JOIN deadlines d
      ON d.session_id = a.session_id
      AND d.exam_id = a.exam_id
      AND d.class_id = a.class_id

    LEFT JOIN candidates ca
      ON ca.session_id = a.session_id
      AND ca.class_id = a.class_id
      AND ca.is_active = 1

    LEFT JOIN marks m
      ON m.assignment_id = a.id
      AND m.candidate_id = ca.id

    WHERE 1 = 1
  `;

  const bindings = [];

  if (sessionParam !== null) {
    query += " AND a.session_id = ?";
    bindings.push(Number(sessionParam));
  }

  if (examParam !== null) {
    query += " AND a.exam_id = ?";
    bindings.push(Number(examParam));
  }

  if (classParam !== null) {
    query += " AND a.class_id = ?";
    bindings.push(Number(classParam));
  }

  query += `
    GROUP BY
      a.id,
      a.session_id,
      ac.name,
      a.exam_id,
      e.name,
      a.class_id,
      c.name,
      a.subject_id,
      s.name,
      a.coefficient,
      u.id,
      u.full_name,
      d.opens_at,
      d.closes_at,
      d.is_active

    ORDER BY
      ac.name DESC,
      e.name,
      c.name,
      s.name,
      u.full_name
  `;

  const result = await env.DB.prepare(query)
    .bind(...bindings)
    .all();

  // =====================================================
  // CALCUL DES PROGRESSIONS ET DES DÉLAIS
  // =====================================================

  const now = Date.now();

  const assignments = (result.results || []).map(item => {
    const expected = Number(item.expected_marks) || 0;
    const entered = Number(item.entered_marks) || 0;

    const missing = Math.max(
      0,
      expected - entered
    );

    const percentage = expected > 0
      ? Math.round(
          (
            Math.min(entered, expected) /
            expected
          ) * 10000
        ) / 100
      : 0;

    // -----------------------------------------------------
    // DATE DE CLÔTURE EFFECTIVE
    // -----------------------------------------------------

    const closingCandidates = [
      item.closes_at,
      item.extension_closing_at
    ]
      .filter(value => typeof value === "string" && value)
      .map(value => ({
        value,
        timestamp: validDate(value)
      }))
      .filter(item => item.timestamp !== null)
      .sort((a, b) => b.timestamp - a.timestamp);

    const effectiveClosing = closingCandidates.length > 0
      ? closingCandidates[0].value
      : null;

    const openingTime = validDate(item.opens_at);
    const closingTime = validDate(effectiveClosing);

    // -----------------------------------------------------
    // ÉTAT DE L'ÉCHÉANCE
    // -----------------------------------------------------

    let deadlineStatus = "non_configurée";

    if (item.deadline_active !== null) {
      if (Number(item.deadline_active) !== 1) {
        deadlineStatus = "désactivée";
      } else if (
        openingTime === null ||
        closingTime === null
      ) {
        deadlineStatus = "dates_invalides";
      } else if (closingTime < openingTime) {
        deadlineStatus = "dates_invalides";
      } else if (now < openingTime) {
        deadlineStatus = "à_venir";
      } else if (now <= closingTime) {
        deadlineStatus = "ouverte";
      } else {
        deadlineStatus = "fermée";
      }
    }

    return {
      ...item,

      expected_marks: expected,
      entered_marks: entered,
      missing_marks: missing,

      progress_percentage: percentage,

      deadline_status: deadlineStatus,
      effective_closing_at: effectiveClosing
    };
  });

  // =====================================================
  // TOTAUX GÉNÉRAUX
  // =====================================================

  const totals = assignments.reduce((acc, item) => {
    acc.assignments += 1;
    acc.expected_marks += item.expected_marks;
    acc.entered_marks += item.entered_marks;
    acc.missing_marks += item.missing_marks;

    return acc;
  }, {
    assignments: 0,
    expected_marks: 0,
    entered_marks: 0,
    missing_marks: 0
  });

  totals.progress_percentage = totals.expected_marks > 0
    ? Math.round(
        (
          Math.min(
            totals.entered_marks,
            totals.expected_marks
          ) / totals.expected_marks
        ) * 10000
      ) / 100
    : 0;

  // =====================================================
  // RÉPONSE
  // =====================================================

  return json({
    totals,
    assignments
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const MAX_JSON_BODY_SIZE = 16 * 1024;

function validId(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

function validScore(value) {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return false;
  }

  const text = String(value).trim();

  if (!/^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/.test(text)) {
    return false;
  }

  const score = Number(text);

  return Number.isFinite(score) && score >= 0 && score <= 20;
}

function nowISO() {
  return new Date().toISOString();
}

function laterDate(first, second) {
  if (!first) return second || null;
  if (!second) return first;

  const firstTime = Date.parse(first);
  const secondTime = Date.parse(second);

  if (!Number.isFinite(firstTime)) return second;
  if (!Number.isFinite(secondTime)) return first;

  return secondTime > firstTime ? second : first;
}

async function readBody(request) {
  try {
    const contentType = request.headers.get("Content-Type") || "";

    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return null;
    }

    const contentLengthHeader = request.headers.get("Content-Length");

    if (contentLengthHeader !== null) {
      if (!/^\d+$/.test(contentLengthHeader)) {
        return null;
      }

      if (Number(contentLengthHeader) > MAX_JSON_BODY_SIZE) {
        return null;
      }
    }

    if (!request.body) {
      return null;
    }

    const reader = request.body.getReader();
    const chunks = [];
    let totalSize = 0;

    try {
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
    } finally {
      reader.releaseLock();
    }

    const combined = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const decoded = new TextDecoder("utf-8", {
      fatal: true
    }).decode(combined);

    const body = JSON.parse(decoded);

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

export async function handleTeacher(request, env, user) {
  const method = request.method;
  const url = new URL(request.url);
  const pathname = url.pathname;

  const isAssignmentsRoute =
    pathname === "/api/teacher/assignments";

  const candidatesMatch = pathname.match(
    /^\/api\/teacher\/assignments\/(\d+)\/candidates$/
  );

  const isMarksRoute =
    pathname === "/api/teacher/marks";

  // Laisser les autres modules traiter leurs routes.
  if (
    !isAssignmentsRoute &&
    !candidatesMatch &&
    !isMarksRoute
  ) {
    return null;
  }

  // Vérifier la méthode HTTP.
  if (
    (isAssignmentsRoute && method !== "GET") ||
    (candidatesMatch && method !== "GET") ||
    (isMarksRoute && method !== "POST")
  ) {
    return json({
      error: "Méthode non autorisée."
    }, 405);
  }

  // Vérifier l'authentification et le rôle.
  if (!user) {
    return json({
      error: "Authentification requise."
    }, 401);
  }

  const rawUserId = user.id ?? user.user_id;

  if (
    !["teacher", "admin"].includes(user.role) ||
    !validId(rawUserId)
  ) {
    return json({
      error: "Accès réservé aux enseignants."
    }, 403);
  }

  const userId = Number(rawUserId);
  const db = env.DB;

  if (!db) {
    return json({
      error: "Base de données indisponible."
    }, 500);
  }

  // Vérifier que le compte existe et est actif.
  const activeTeacher = await db.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role IN ('teacher', 'admin')
      AND is_active = 1
  `).bind(userId).first();

  if (!activeTeacher) {
    return json({
      error: "Compte enseignant inactif ou inexistant."
    }, 403);
  }

  // ==========================================================
  // 1. LISTE DES ATTRIBUTIONS DE L'ENSEIGNANT
  // GET /api/teacher/assignments
  // ==========================================================

  if (
    method === "GET" &&
    isAssignmentsRoute
  ) {
    const result = await db.prepare(`
      SELECT
        a.id AS assignment_id,
        a.session_id,
        s.name AS session_name,
        a.exam_id,
        e.code AS exam_code,
        e.name AS exam_name,
        a.class_id,
        c.code AS class_code,
        c.name AS class_name,
        c.series,
        a.subject_id,
        sub.name AS subject_name,
        a.coefficient,
        d.opens_at,
        d.closes_at,
        d.is_active AS deadline_active,
        (
          SELECT de.new_closing_at
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
          ORDER BY
            julianday(de.new_closing_at) DESC,
            de.id DESC
          LIMIT 1
        ) AS extension_closing_at
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      LEFT JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role IN ('teacher', 'admin')
        AND u.is_active = 1
      ORDER BY
        e.id,
        c.id,
        sub.name
    `).bind(userId).all();

    const assignments = (result.results || []).map(item => {
      const effectiveClosingAt = laterDate(
        item.closes_at,
        item.extension_closing_at
      );

      return {
        ...item,
        effective_closing_at: effectiveClosingAt
      };
    });

    return json({
      assignments
    });
  }

  // ==========================================================
  // 2. CANDIDATS ANONYMES D'UNE ATTRIBUTION
  // GET /api/teacher/assignments/:id/candidates
  // ==========================================================

  if (
    method === "GET" &&
    candidatesMatch
  ) {
    const assignmentId = candidatesMatch[1];

    if (!validId(assignmentId)) {
      return json({
        error: "Attribution invalide."
      }, 400);
    }

    // Vérifier que l'attribution appartient à l'utilisateur.
    const assignment = await db.prepare(`
      SELECT
        a.id AS assignment_id,
        a.session_id,
        a.exam_id,
        a.class_id,
        a.subject_id,
        d.opens_at,
        d.closes_at,
        d.is_active AS deadline_active,
        (
          SELECT de.new_closing_at
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
          ORDER BY
            julianday(de.new_closing_at) DESC,
            de.id DESC
          LIMIT 1
        ) AS extension_closing_at
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
       AND c.exam_id = a.exam_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      LEFT JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role IN ('teacher', 'admin')
        AND u.is_active = 1
    `).bind(
      Number(assignmentId),
      userId
    ).first();

    if (!assignment) {
      return json({
        error: "Attribution introuvable ou non autorisée."
      }, 404);
    }

    const effectiveClosingAt = laterDate(
      assignment.closes_at,
      assignment.extension_closing_at
    );

    // Aucun nom ni prénom n'est transmis à l'enseignant.
    const candidates = await db.prepare(`
      SELECT
        c.id AS candidate_id,
        c.table_number,
        m.id AS mark_id,
        m.score,
        CASE
          WHEN m.id IS NULL THEN 0
          ELSE 1
        END AS mark_entered,
        COALESCE(m.is_locked, 0) AS mark_locked
      FROM candidates c
      LEFT JOIN marks m
        ON m.candidate_id = c.id
       AND m.assignment_id = ?
      WHERE c.session_id = ?
        AND c.class_id = ?
        AND c.is_active = 1
      ORDER BY
        c.table_number
    `).bind(
      Number(assignmentId),
      assignment.session_id,
      assignment.class_id
    ).all();

    return json({
      candidates: candidates.results || [],
      deadline: {
        opens_at: assignment.opens_at,
        closes_at: assignment.closes_at,
        effective_closing_at: effectiveClosingAt,
        is_active: Boolean(assignment.deadline_active)
      }
    });
  }

  // ==========================================================
  // 3. SAISIE D'UNE NOTE
  // POST /api/teacher/marks
  // ==========================================================

  if (
    method === "POST" &&
    isMarksRoute
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide ou trop volumineux."
      }, 400);
    }

    if (
      !validId(body.assignmentId) ||
      !validId(body.candidateId) ||
      !validScore(body.score)
    ) {
      return json({
        error: "Attribution, candidat ou note invalide."
      }, 400);
    }

    const assignmentId = Number(body.assignmentId);
    const candidateId = Number(body.candidateId);
    const score = Number(String(body.score).trim());
    const timestamp = nowISO();

    // Vérifier que l'attribution appartient à l'utilisateur,
    // que la classe correspond à l'examen et que la session
    // ainsi que les éléments pédagogiques sont actifs.
    const assignment = await db.prepare(`
      SELECT
        a.id,
        a.session_id,
        a.exam_id,
        a.class_id,
        a.subject_id
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN school_classes sc
        ON sc.id = a.class_id
       AND sc.exam_id = a.exam_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.role IN ('teacher', 'admin')
        AND u.is_active = 1
    `).bind(
      assignmentId,
      userId
    ).first();

    if (!assignment) {
      return json({
        error: "Attribution introuvable ou non autorisée."
      }, 403);
    }

    // Vérifier que le candidat appartient à la session
    // et à la classe de cette attribution.
    const candidate = await db.prepare(`
      SELECT id
      FROM candidates
      WHERE id = ?
        AND session_id = ?
        AND class_id = ?
        AND is_active = 1
    `).bind(
      candidateId,
      assignment.session_id,
      assignment.class_id
    ).first();

    if (!candidate) {
      return json({
        error: "Candidat introuvable pour cette attribution."
      }, 404);
    }

    // Une note existante ne peut jamais être modifiée
    // directement par cette route.
    const existingMark = await db.prepare(`
  SELECT id, score
  FROM marks
  WHERE assignment_id = ?
    AND candidate_id = ?
`).bind(
  assignmentId,
  candidateId
).first();

if (existingMark) {
  return json({
    success: true,
    alreadyExists: true,
    mark: {
      id: existingMark.id,
      score: existingMark.score
    },
    message: "Cette note est déjà enregistrée et verrouillée."
  }, 200);
}

    // L'insertion recontrôle les autorisations et l'échéance
    // directement dans la requête SQL.
    //
    // Une prolongation n'est retenue que si elle dépasse
    // réellement la date de clôture initiale.

    const insertStatement = db.prepare(`
      INSERT INTO marks (
        assignment_id,
        candidate_id,
        score,
        entered_by,
        is_locked,
        created_at,
        updated_at
      )
      SELECT
        a.id,
        c.id,
        ?,
        ?,
        1,
        ?,
        ?
      FROM assignments a
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN school_classes sc
        ON sc.id = a.class_id
       AND sc.exam_id = a.exam_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      INNER JOIN candidates c
        ON c.id = ?
       AND c.session_id = a.session_id
       AND c.class_id = a.class_id
       AND c.is_active = 1
      INNER JOIN deadlines d
        ON d.session_id = a.session_id
       AND d.exam_id = a.exam_id
       AND d.class_id = a.class_id
       AND d.is_active = 1
      WHERE a.id = ?
        AND a.teacher_id = ?
        AND s.is_active = 1
        AND sub.is_active = 1
        AND u.id = ?
        AND u.role IN ('teacher', 'admin')
        AND u.is_active = 1
        AND julianday(d.opens_at) <= julianday('now')
        AND julianday(
          CASE
            WHEN julianday((
              SELECT de.new_closing_at
              FROM deadline_extensions de
              WHERE de.assignment_id = a.id
              ORDER BY
                julianday(de.new_closing_at) DESC,
                de.id DESC
              LIMIT 1
            )) > julianday(d.closes_at)
            THEN (
              SELECT de.new_closing_at
              FROM deadline_extensions de
              WHERE de.assignment_id = a.id
              ORDER BY
                julianday(de.new_closing_at) DESC,
                de.id DESC
              LIMIT 1
            )
            ELSE d.closes_at
          END
        ) >= julianday('now')
        AND NOT EXISTS (
          SELECT 1
          FROM marks existing
          WHERE existing.assignment_id = a.id
            AND existing.candidate_id = c.id
        )
    `).bind(
      score,
      userId,
      timestamp,
      timestamp,
      candidateId,
      assignmentId,
      userId,
      userId
    );

    try {
      const result = await insertStatement.run();

      const inserted = Number(
        result.meta?.changes || 0
      );

      if (inserted !== 1) {
  const savedMark = await db.prepare(`
    SELECT id, score
    FROM marks
    WHERE assignment_id = ?
      AND candidate_id = ?
  `).bind(
    assignmentId,
    candidateId
  ).first();

  if (savedMark) {
    return json({
      success: true,
      alreadyExists: true,
      mark: {
        id: savedMark.id,
        score: savedMark.score
      },
      message: "Note enregistrée et verrouillée."
    }, 200);
  }

  return json({
    error: "La note n'a pas été enregistrée. Vérifiez l'échéance ou contactez l'administrateur."
  }, 409);
}

      // La migration 0009 journalise automatiquement
      // l'insertion dans audit_logs.

      return json({
        success: true,
        message: "Note enregistrée et verrouillée."
      }, 201);

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "Une note existe déjà ou les données ne respectent pas les contraintes."
        }, 409);
      }

      return json({
        error: "Erreur lors de l'enregistrement de la note."
      }, 500);
    }
  }

  return null;
}

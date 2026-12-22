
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

async function readBody(request) {
  try {
    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );

    if (contentLength > MAX_JSON_BODY_SIZE || !request.body) {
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

    const body = JSON.parse(
      new TextDecoder().decode(combined)
    );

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

  if (
    (isAssignmentsRoute && method !== "GET") ||
    (candidatesMatch && method !== "GET") ||
    (isMarksRoute && method !== "POST")
  ) {
    return json({
      error: "Méthode non autorisée."
    }, 405);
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

  // Vérifier que le compte est toujours actif.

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

  const method = request.method;
  const url = new URL(request.url);
  const pathname = url.pathname;

  // ==========================================================
  // 1. LISTE DES ATTRIBUTIONS DE L'ENSEIGNANT
  // GET /api/teacher/assignments
  // ==========================================================

  if (
    method === "GET" &&
    pathname === "/api/teacher/assignments"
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
          SELECT MAX(de.new_closing_at)
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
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
      const extension = item.extension_closing_at;
      const initialClosing = item.closes_at;

      const effectiveClosingAt =
        extension && initialClosing && extension > initialClosing
          ? extension
          : initialClosing;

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

  const candidatesMatch = pathname.match(
    /^\/api\/teacher\/assignments\/(\d+)\/candidates$/
  );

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
          SELECT MAX(de.new_closing_at)
          FROM deadline_extensions de
          WHERE de.assignment_id = a.id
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

    const extension = assignment.extension_closing_at;
    const initialClosing = assignment.closes_at;

    const effectiveClosingAt =
      extension && initialClosing && extension > initialClosing
        ? extension
        : initialClosing;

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
      ORDER BY c.table_number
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
    pathname === "/api/teacher/marks"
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

    // Vérifier que l'attribution appartient à l'utilisateur.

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

    // Vérifier que le candidat appartient à la bonne session
    // et à la bonne classe.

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

    // Une note existante ne peut pas être modifiée directement.

    const existingMark = await db.prepare(`
      SELECT id
      FROM marks
      WHERE assignment_id = ?
        AND candidate_id = ?
    `).bind(
      assignmentId,
      candidateId
    ).first();

    if (existingMark) {
      return json({
        error: "Une note existe déjà pour ce candidat. Toute correction doit suivre la procédure officielle."
      }, 409);
    }

    // L'insertion vérifie à nouveau les autorisations,
    // la session, le candidat, le délai et les prolongations.
    // Ces contrôles sont exécutés au moment de l'écriture.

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
        AND d.is_active = 1
        AND u.role IN ('teacher', 'admin')
        AND u.is_active = 1
AND d.opens_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        AND (
          CASE
            WHEN (
              SELECT MAX(de.new_closing_at)
              FROM deadline_extensions de
              WHERE de.assignment_id = a.id
            ) > d.closes_at
            THEN (
              SELECT MAX(de.new_closing_at)
              FROM deadline_extensions de
              WHERE de.assignment_id = a.id
            )
            ELSE d.closes_at
          END
        ) >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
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
    );

    try {
      const result = await insertStatement.run();

      const inserted = Number(
        result.meta?.changes || 0
      );

      if (inserted !== 1) {
        return json({
          error: "La note n'a pas pu être enregistrée. Vérifiez le délai ou contactez l'administrateur."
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

      if (message.includes("unique")) {
        return json({
          error: "Une note existe déjà pour ce candidat."
        }, 409);
      }

      return json({
        error: "Erreur lors de l'enregistrement de la note."
      }, 500);
    }
  }

  return null;
}

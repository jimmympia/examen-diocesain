
const MAX_JSON_BODY_SIZE = 16 * 1024;

function response(data, status = 200) {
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
    (typeof value === "number" || typeof value === "string") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

async function readBody(request) {
  try {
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

    if (!request.body) return null;

    const reader = request.body.getReader();
    const chunks = [];
    let totalSize = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalSize += value.byteLength;

      if (totalSize > MAX_JSON_BODY_SIZE) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }

    const bytes = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(bytes);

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

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

export async function handleAcademics(request, env, user) {
  if (user.role !== "admin") {
    return response({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  const userId = Number(user.id ?? user.user_id);

  if (!validId(userId)) {
    return response({
      error: "Utilisateur invalide."
    }, 401);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const db = env.DB;
  const ipAddress = getClientIp(request);

  // =====================================================
  // CONSULTATION DES SESSIONS, EXAMENS ET CLASSES
  // GET /api/admin/academics
  // =====================================================

  if (
    path === "/api/admin/academics" &&
    method === "GET"
  ) {
    const [sessions, exams, classes] = await Promise.all([
      db.prepare(`
        SELECT id, name, is_active
        FROM academic_sessions
        ORDER BY name DESC
      `).all(),

      db.prepare(`
        SELECT id, code, name
        FROM exams
        ORDER BY id
      `).all(),

      db.prepare(`
        SELECT
          c.id,
          c.code,
          c.name,
          c.series,
          e.id AS exam_id,
          e.name AS exam_name
        FROM school_classes c
        JOIN exams e ON e.id = c.exam_id
        ORDER BY e.id, c.name
      `).all()
    ]);

    return response({
      sessions: sessions.results || [],
      exams: exams.results || [],
      classes: classes.results || []
    });
  }

  // =====================================================
  // LISTE DES MATIÈRES
  // GET /api/admin/subjects
  // =====================================================

  if (
    path === "/api/admin/subjects" &&
    method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT id, name, is_active
      FROM subjects
      ORDER BY name COLLATE NOCASE
    `).all();

    return response({
      subjects: result.results || []
    });
  }

  // =====================================================
  // CRÉATION D'UNE MATIÈRE
  // POST /api/admin/subjects
  // =====================================================

  if (
    path === "/api/admin/subjects" &&
    method === "POST"
  ) {
    const body = await readBody(request);

    if (
      !body ||
      typeof body.name !== "string" ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 100
    ) {
      return response({
        error: "Nom de matière invalide."
      }, 400);
    }

    const name = body.name.trim();

    try {
      const results = await db.batch([
        db.prepare(`
          INSERT INTO subjects (name)
          VALUES (?)
        `).bind(name),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT
            ?,
            'SUBJECT_CREATED',
            'subject',
            id,
            ?,
            ?
          FROM subjects
          WHERE name = ?
            AND changes() = 1
          ORDER BY id DESC
          LIMIT 1
        `).bind(
          userId,
          JSON.stringify({ name }),
          ipAddress,
          name
        )
      ]);

      const inserted = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (inserted !== 1 || audited !== 1) {
        return response({
          error: "La création de la matière n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Matière créée."
      }, 201);

    } catch (error) {
      if (
        String(error?.message || "").toLowerCase().includes("unique")
      ) {
        return response({
          error: "Cette matière existe déjà."
        }, 409);
      }

      throw error;
    }
  }

  // =====================================================
  // ACTIVATION OU DÉSACTIVATION D'UNE MATIÈRE
  // PATCH /api/admin/subjects/:id/status
  // =====================================================

  const subjectMatch = path.match(
    /^\/api\/admin\/subjects\/(\d+)\/status$/
  );

  if (
    subjectMatch &&
    method === "PATCH"
  ) {
    const subjectId = Number(subjectMatch[1]);

    if (!validId(subjectId)) {
      return response({
        error: "Identifiant de matière invalide."
      }, 400);
    }

    const body = await readBody(request);

    if (!body || typeof body.active !== "boolean") {
      return response({
        error: "Statut invalide."
      }, 400);
    }

    const subject = await db.prepare(`
      SELECT id, is_active
      FROM subjects
      WHERE id = ?
    `).bind(subjectId).first();

    if (!subject) {
      return response({
        error: "Matière introuvable."
      }, 404);
    }

    const previousStatus = Number(subject.is_active);
    const newStatus = body.active ? 1 : 0;

    if (previousStatus === newStatus) {
      return response({
        ok: true,
        message: "Le statut de la matière est déjà à jour."
      });
    }

    const action = body.active
      ? "SUBJECT_ACTIVATED"
      : "SUBJECT_DEACTIVATED";

    const results = await db.batch([
      db.prepare(`
        UPDATE subjects
        SET is_active = ?
        WHERE id = ?
          AND is_active = ?
      `).bind(
        newStatus,
        subjectId,
        previousStatus
      ),

      db.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        SELECT
          ?,
          ?,
          'subject',
          id,
          ?,
          ?
        FROM subjects
        WHERE id = ?
          AND is_active = ?
          AND changes() = 1
      `).bind(
        userId,
        action,
        JSON.stringify({
          previousStatus,
          newStatus
        }),
        ipAddress,
        subjectId,
        newStatus
      )
    ]);

    const updated = Number(
      results[0]?.meta?.changes || 0
    );

    const audited = Number(
      results[1]?.meta?.changes || 0
    );

    if (updated !== 1 || audited !== 1) {
      return response({
        error: "La modification du statut n'a pas pu être confirmée."
      }, 409);
    }

    return response({
      ok: true,
      message: "Statut de la matière modifié."
    });
  }

  // =====================================================
  // LISTE DES ATTRIBUTIONS
  // GET /api/admin/assignments
  // =====================================================

  if (
    path === "/api/admin/assignments" &&
    method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT
        a.id,
        a.session_id,
        s.name AS session_name,
        a.exam_id,
        e.name AS exam_name,
        a.class_id,
        c.name AS class_name,
        a.subject_id,
        sub.name AS subject_name,
        a.teacher_id,
        u.full_name AS teacher_name,
        u.username AS teacher_username,
        a.coefficient
      FROM assignments a
      JOIN academic_sessions s ON s.id = a.session_id
      JOIN exams e ON e.id = a.exam_id
      JOIN school_classes c ON c.id = a.class_id
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN users u ON u.id = a.teacher_id
      ORDER BY
        s.name DESC,
        e.name,
        c.name,
        sub.name
    `).all();

    return response({
      assignments: result.results || []
    });
  }

  // =====================================================
  // CRÉATION D'UNE ATTRIBUTION
  // POST /api/admin/assignments
  // =====================================================

  if (
    path === "/api/admin/assignments" &&
    method === "POST"
  ) {
    const body = await readBody(request);

    if (!body) {
      return response({
        error: "Données invalides."
      }, 400);
    }

    // Validation avant conversion numérique.
    if (
      !validId(body.sessionId) ||
      !validId(body.examId) ||
      !validId(body.classId) ||
      !validId(body.subjectId) ||
      !validId(body.teacherId)
    ) {
      return response({
        error: "Identifiants d'attribution invalides."
      }, 400);
    }

    if (
      typeof body.coefficient === "boolean" ||
      body.coefficient === null ||
      body.coefficient === ""
    ) {
      return response({
        error: "Coefficient invalide."
      }, 400);
    }

    const sessionId = Number(body.sessionId);
    const examId = Number(body.examId);
    const classId = Number(body.classId);
    const subjectId = Number(body.subjectId);
    const teacherId = Number(body.teacherId);
    const coefficient = Number(body.coefficient);

    if (
      !Number.isFinite(coefficient) ||
      coefficient <= 0
    ) {
      return response({
        error: "Le coefficient doit être un nombre supérieur à zéro."
      }, 400);
    }

    const [session, schoolClass, subject, teacher] =
      await Promise.all([
        db.prepare(`
          SELECT id
          FROM academic_sessions
          WHERE id = ?
            AND is_active = 1
        `).bind(sessionId).first(),

        db.prepare(`
          SELECT id
          FROM school_classes
          WHERE id = ?
            AND exam_id = ?
        `).bind(classId, examId).first(),

        db.prepare(`
          SELECT id
          FROM subjects
          WHERE id = ?
            AND is_active = 1
        `).bind(subjectId).first(),

        db.prepare(`
          SELECT id
          FROM users
          WHERE id = ?
            AND role IN ('teacher', 'admin')
            AND is_active = 1
        `).bind(teacherId).first()
      ]);

    if (!session) {
      return response({
        error: "Session académique inactive ou introuvable."
      }, 400);
    }

    if (!schoolClass) {
      return response({
        error: "Cette classe ne correspond pas à cet examen."
      }, 400);
    }

    if (!subject) {
      return response({
        error: "Matière inactive ou introuvable."
      }, 400);
    }

    if (!teacher) {
      return response({
        error: "Enseignant ou administrateur inactif ou introuvable."
      }, 400);
    }

    try {
      const details = {
        sessionId,
        examId,
        classId,
        subjectId,
        teacherId,
        coefficient
      };

      const results = await db.batch([
        db.prepare(`
          INSERT INTO assignments (
            session_id,
            exam_id,
            class_id,
            subject_id,
            teacher_id,
            coefficient
          )
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(
          sessionId,
          examId,
          classId,
          subjectId,
          teacherId,
          coefficient
        ),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT
            ?,
            'ASSIGNMENT_CREATED',
            'assignment',
            id,
            ?,
            ?
          FROM assignments
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
            AND subject_id = ?
            AND teacher_id = ?
            AND coefficient = ?
            AND changes() = 1
          ORDER BY id DESC
          LIMIT 1
        `).bind(
          userId,
          JSON.stringify(details),
          ipAddress,
          sessionId,
          examId,
          classId,
          subjectId,
          teacherId,
          coefficient
        )
      ]);

      const inserted = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (inserted !== 1 || audited !== 1) {
        return response({
          error: "La création de l'attribution n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Attribution créée."
      }, 201);

    } catch (error) {
      if (
        String(error?.message || "").toLowerCase().includes("unique")
      ) {
        return response({
          error: "Cette matière est déjà attribuée pour cette classe, cet examen et cette session."
        }, 409);
      }

      throw error;
    }
  }

  return response({
    error: "Route académique introuvable."
  }, 404);
}

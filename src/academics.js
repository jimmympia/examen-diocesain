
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

function validName(value, min = 2, max = 100) {
  if (typeof value !== "string") {
    return false;
  }

  const name = value.trim();

  return (
    name.length >= min &&
    name.length <= max &&
    !/[\u0000-\u001F\u007F]/.test(name)
  );
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

async function readBody(request) {
  let reader = null;

  try {
    const contentLength = request.headers.get("Content-Length");
    const contentType = request.headers.get("Content-Type") || "";

    // Accepter uniquement les requêtes JSON.
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return null;
    }

    if (
      contentLength !== null &&
      (
        !/^\d+$/.test(contentLength) ||
        Number(contentLength) > MAX_JSON_BODY_SIZE
      )
    ) {
      return null;
    }

    if (!request.body) {
      return null;
    }

    reader = request.body.getReader();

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

  } finally {
    if (reader) {
      try {
        reader.releaseLock();
      } catch {
        // Le lecteur peut déjà avoir été libéré ou annulé.
      }
    }
  }
}

export async function handleAcademics(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // IDENTIFICATION DES ROUTES DE CE MODULE
  // =====================================================

  const isAcademicsRoute =
    path === "/api/admin/academics";

  const isSubjectsRoute =
    path === "/api/admin/subjects";

  const subjectEditMatch = path.match(
  /^\/api\/admin\/subjects\/(\d+)$/
);

  const subjectMatch = path.match(
    /^\/api\/admin\/subjects\/(\d+)\/status$/
  );

  const isAssignmentsRoute =
  path === "/api/admin/assignments";

const assignmentMatch = path.match(
  /^\/api\/admin\/assignments\/(\d+)$/
);

  const isAcademicsModuleRoute =
  isAcademicsRoute ||
  isSubjectsRoute ||
    Boolean(subjectEditMatch) ||
  Boolean(subjectMatch) ||
  isAssignmentsRoute ||
  Boolean(assignmentMatch);

  // Les routes des autres modules ne sont pas traitées ici.
  if (!isAcademicsModuleRoute) {
    return null;
  }

  // =====================================================
  // CONTRÔLE DES MÉTHODES HTTP
  // =====================================================

  const allowedMethod =
  isAcademicsRoute
    ? method === "GET"
    : isSubjectsRoute
      ? ["GET", "POST"].includes(method)
    : subjectEditMatch
  ? method === "PATCH"
      : subjectMatch
        ? method === "PATCH"
        : assignmentMatch
          ? method === "PATCH"
          : isAssignmentsRoute
            ? ["GET", "POST"].includes(method)
            : false;

  if (!allowedMethod) {
    return response({
      error: "Méthode non autorisée."
    }, 405);
  }

  // =====================================================
  // AUTHENTIFICATION ET AUTORISATION ADMINISTRATEUR
  // =====================================================

  if (!user) {
    return response({
      error: "Authentification requise."
    }, 401);
  }

  const rawUserId = user.id ?? user.user_id;

  if (
    user.role !== "admin" ||
    !validId(rawUserId)
  ) {
    return response({
      error: "Accès réservé à l'administration."
    }, 403);
  }

  const userId = Number(rawUserId);
  const db = env.DB;
  const ipAddress = getClientIp(request);

  if (!db) {
    return response({
      error: "Base de données indisponible."
    }, 500);
  }

  // Vérifier que le compte administrateur existe
  // toujours et qu'il est actif.
  const activeAdmin = await db.prepare(`
    SELECT id
    FROM users
    WHERE id = ?
      AND role = 'admin'
      AND is_active = 1
  `).bind(userId).first();

  if (!activeAdmin) {
    return response({
      error: "Compte administrateur inactif ou inexistant."
    }, 403);
  }

  // =====================================================
  // 1. CONSULTATION DES SESSIONS, EXAMENS ET CLASSES
  // GET /api/admin/academics
  // =====================================================

  if (
    isAcademicsRoute &&
    method === "GET"
  ) {
    const [sessions, exams, classes] = await Promise.all([
      db.prepare(`
        SELECT
          id,
          name,
          is_active
        FROM academic_sessions
        ORDER BY
          name DESC,
          id DESC
      `).all(),

      db.prepare(`
        SELECT
          id,
          code,
          name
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
          e.code AS exam_code,
          e.name AS exam_name
        FROM school_classes c
        INNER JOIN exams e
          ON e.id = c.exam_id
        ORDER BY
          e.id,
          c.name,
          c.id
      `).all()
    ]);

    return response({
      sessions: sessions.results || [],
      exams: exams.results || [],
      classes: classes.results || []
    });
  }

  // =====================================================
  // 2. LISTE DES MATIÈRES
  // GET /api/admin/subjects
  // =====================================================

  if (
    isSubjectsRoute &&
    method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT
        id,
        name,
        is_active
      FROM subjects
      ORDER BY
        name COLLATE NOCASE,
        id
    `).all();

    return response({
      subjects: result.results || []
    });
  }

  // =====================================================
  // 3. CRÉATION D'UNE MATIÈRE
  // POST /api/admin/subjects
  // =====================================================

  if (
    isSubjectsRoute &&
    method === "POST"
  ) {
    const body = await readBody(request);

    if (
      !body ||
      !validName(body.name)
    ) {
      return response({
        error: "Nom de matière invalide."
      }, 400);
    }

    const name = body.name
      .trim()
      .replace(/\s+/g, " ");

    try {
      const results = await db.batch([
        db.prepare(`
          INSERT INTO subjects (
            name
          )
          VALUES (?)
        `).bind(name),

        // last_insert_rowid() désigne la matière
        // créée par la première instruction du batch.
        db.prepare(`
          INSERT INTO audit_logs (
            userId,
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
            last_insert_rowid(),
            ?,
            ?
          WHERE changes() = 1
        `).bind(
          userId,
          JSON.stringify({ name }),
          ipAddress
        )
      ]);

      const inserted = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (
        inserted !== 1 ||
        audited !== 1
      ) {
        return response({
          error: "La création de la matière n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Matière créée.",
        subjectId: Number(results[0]?.meta?.last_row_id)
      }, 201);

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return response({
          error: "Cette matière existe déjà ou les données ne respectent pas les contraintes."
        }, 409);
      }

      console.error("Subject creation error:", error);

      return response({
        error: "Erreur lors de la création de la matière."
      }, 500);
    }
  }

  // =====================================================
  // MODIFICATION DE L'INTITULÉ D'UNE MATIÈRE
  // PATCH /api/admin/subjects/:id
  // =====================================================

  if (
    subjectEditMatch &&
    method === "PATCH"
  ) {
    const subjectId = Number(subjectEditMatch[1]);

    if (!validId(subjectId)) {
      return response({
        error: "Identifiant de matière invalide."
      }, 400);
    }

    const body = await readBody(request);
    const name = typeof body?.name === "string"
      ? body.name.trim().replace(/\s+/g, " ")
      : "";

    if (!validName(name)) {
      return response({
        error: "Intitulé de matière invalide."
      }, 400);
    }

    try {
      const subject = await db.prepare(`
        SELECT id, name
        FROM subjects
        WHERE id = ?
      `).bind(subjectId).first();

      if (!subject) {
        return response({
          error: "Matière introuvable."
        }, 404);
      }

      const duplicate = await db.prepare(`
        SELECT id
        FROM subjects
        WHERE name = ? COLLATE NOCASE
          AND id <> ?
      `).bind(name, subjectId).first();

      if (duplicate) {
        return response({
          error: "Une matière portant déjà cet intitulé existe."
        }, 409);
      }

      if (subject.name === name) {
        return response({
          success: true,
          message: "Aucune modification nécessaire."
        });
      }

      const result = await db.prepare(`
        UPDATE subjects
        SET name = ?
        WHERE id = ?
      `).bind(name, subjectId).run();

      if (!result.meta?.changes) {
        return response({
          error: "La modification n'a pas été effectuée."
        }, 500);
      }

      await db.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(
        user.id,
        "SUBJECT_UPDATED",
        "subject",
        subjectId,
        JSON.stringify({
          previousName: subject.name,
          newName: name
        }),
        ipAddress
      ).run();

      return response({
        success: true,
        message: "Intitulé de la matière modifié avec succès."
      });

    } catch (error) {
      console.error("Subject update error:", error);

      return response({
        error: "Erreur lors de la modification de la matière."
      }, 500);
    }
  }
  

  // =====================================================
  // 4. ACTIVATION OU DÉSACTIVATION D'UNE MATIÈRE
  // PATCH /api/admin/subjects/:id/status
  // =====================================================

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

    if (
      !body ||
      typeof body.active !== "boolean"
    ) {
      return response({
        error: "Statut invalide."
      }, 400);
    }

    const subject = await db.prepare(`
      SELECT
        id,
        is_active
      FROM subjects
      WHERE id = ?
    `).bind(subjectId).first();

    if (!subject) {
      return response({
        error: "Matière introuvable."
      }, 404);
    }

    const previousStatus =
      Number(subject.is_active) === 1 ? 1 : 0;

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

    try {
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

        // L'audit est créé uniquement si
        // la modification précédente a réussi.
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
            ?,
            ?,
            ?
          WHERE changes() = 1
        `).bind(
          userId,
          action,
          subjectId,
          JSON.stringify({
            previousStatus,
            newStatus
          }),
          ipAddress
        )
      ]);

      const updated = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (
        updated !== 1 ||
        audited !== 1
      ) {
        return response({
          error: "La modification du statut n'a pas pu être confirmée. Rechargez la page."
        }, 409);
      }

      return response({
        ok: true,
        message: body.active
          ? "Matière activée."
          : "Matière désactivée."
      });

    } catch (error) {
      console.error("Subject status error:", error);

      return response({
        error: "Impossible de modifier le statut de la matière."
      }, 500);
    }
  }

  // =====================================================
  // 5. LISTE DES ATTRIBUTIONS
  // GET /api/admin/assignments
  // =====================================================

  if (
    isAssignmentsRoute &&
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
        c.code AS class_code,
      a.subject_id,
sub.name AS subject_name,
sub.is_active AS subject_active,
a.teacher_id,
        u.full_name AS teacher_name,
        u.username AS teacher_username,
        a.coefficient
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
      ORDER BY
        s.name DESC,
        e.name,
        c.name,
        sub.name,
        a.id
    `).all();

    return response({
      assignments: result.results || []
    });
  }

  // =====================================================
  // 6. MODIFICATION D'UNE ATTRIBUTION
  // PATCH /api/admin/assignments/:id
  // =====================================================

  if (
    assignmentMatch &&
    method === "PATCH"
  ) {
    const assignmentId = Number(assignmentMatch[1]);
    const body = await readBody(request);

    if (
      !validId(assignmentId) ||
      !body ||
      !validId(body.sessionId) ||
      !validId(body.examId) ||
      !validId(body.classId) ||
      !validId(body.subjectId) ||
      !validId(body.teacherId)
    ) {
      return response({
        error: "Données de modification invalides."
      }, 400);
    }

    if (
      typeof body.coefficient === "boolean" ||
      body.coefficient === null ||
      body.coefficient === undefined ||
      !["number", "string"].includes(typeof body.coefficient) ||
      String(body.coefficient).trim() === ""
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
        error: "Le coefficient doit être supérieur à zéro."
      }, 400);
    }

    try {
      const assignment = await db.prepare(`
        SELECT
          id,
          session_id,
          exam_id,
          class_id,
          subject_id,
          teacher_id,
          coefficient
        FROM assignments
        WHERE id = ?
      `).bind(assignmentId).first();

      if (!assignment) {
        return response({
          error: "Attribution introuvable."
        }, 404);
      }

      const [
        session,
        exam,
        schoolClass,
        subject,
        teacher
      ] = await Promise.all([
        db.prepare(`
          SELECT id
          FROM academic_sessions
          WHERE id = ?
        `).bind(sessionId).first(),

        db.prepare(`
          SELECT id
          FROM exams
          WHERE id = ?
        `).bind(examId).first(),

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

      if (!session || !exam || !schoolClass || !subject || !teacher) {
        return response({
          error: "Session, examen, classe, matière ou enseignant invalide."
        }, 400);
      }

      const structureChanged =
        Number(assignment.session_id) !== sessionId ||
        Number(assignment.exam_id) !== examId ||
        Number(assignment.class_id) !== classId ||
        Number(assignment.subject_id) !== subjectId;

      const coefficientChanged =
        Number(assignment.coefficient) !== coefficient;

      if (structureChanged || coefficientChanged) {
        const publication = await db.prepare(`
          SELECT id
          FROM result_publication_history
          WHERE session_id = ?
            AND exam_id = ?
            AND class_id = ?
            AND is_finalized = 1
          LIMIT 1
        `).bind(
          assignment.session_id,
          assignment.exam_id,
          assignment.class_id
        ).first();

        if (structureChanged) {
          const existingMarks = await db.prepare(`
            SELECT id
            FROM marks
            WHERE assignment_id = ?
            LIMIT 1
          `).bind(assignmentId).first();

          if (existingMarks || publication) {
            return response({
              error: "Modification refusée : cette attribution possède déjà des notes ou des résultats publiés. Seul l'enseignant peut être changé."
            }, 409);
          }
        } else if (coefficientChanged && publication) {
          return response({
            error: "Modification du coefficient refusée : les résultats de cette classe ont déjà été publiés."
          }, 409);
        }
      }

      const previous = {
        sessionId: Number(assignment.session_id),
        examId: Number(assignment.exam_id),
        classId: Number(assignment.class_id),
        subjectId: Number(assignment.subject_id),
        teacherId: Number(assignment.teacher_id),
        coefficient: Number(assignment.coefficient)
      };

      const updated = {
        sessionId,
        examId,
        classId,
        subjectId,
        teacherId,
        coefficient
      };

      const results = await db.batch([
        db.prepare(`
          UPDATE assignments
          SET
            session_id = ?,
            exam_id = ?,
            class_id = ?,
            subject_id = ?,
            teacher_id = ?,
            coefficient = ?
          WHERE id = ?
        `).bind(
          sessionId,
          examId,
          classId,
          subjectId,
          teacherId,
          coefficient,
          assignmentId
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
            'ASSIGNMENT_UPDATED',
            'assignment',
            ?,
            ?,
            ?
          WHERE changes() = 1
        `).bind(
          userId,
          assignmentId,
          JSON.stringify({ previous, updated }),
          ipAddress
        )
      ]);

      const changed = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (changed !== 1 || audited !== 1) {
        return response({
          error: "La modification n'a pas pu être confirmée."
        }, 409);
      }

      return response({
        ok: true,
        message: "Attribution modifiée avec succès."
      });

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return response({
          error: "Cette modification créerait une attribution en double ou ne respecte pas une contrainte."
        }, 409);
      }

      console.error("Assignment update error:", error);

      return response({
        error: "Erreur lors de la modification de l'attribution."
      }, 500);
    }
  }
  
  // =====================================================
  // 6. CRÉATION D'UNE ATTRIBUTION
  // POST /api/admin/assignments
  // =====================================================

  if (
    isAssignmentsRoute &&
    method === "POST"
  ) {
    const body = await readBody(request);

    if (!body) {
      return response({
        error: "Données invalides."
      }, 400);
    }

    // Vérifier les identifiants avant conversion.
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
      body.coefficient === undefined ||
      (
        typeof body.coefficient !== "number" &&
        typeof body.coefficient !== "string"
      ) ||
      String(body.coefficient).trim() === ""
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

    // Vérifier l'existence et l'état de chaque élément.
    const [
      session,
      schoolClass,
      subject,
      teacher
    ] = await Promise.all([
      db.prepare(`
        SELECT id
        FROM academic_sessions
        WHERE id = ?
          AND is_active = 1
      `).bind(sessionId).first(),

      db.prepare(`
        SELECT
          id,
          exam_id
        FROM school_classes
        WHERE id = ?
          AND exam_id = ?
      `).bind(
        classId,
        examId
      ).first(),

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

    const details = {
      sessionId,
      examId,
      classId,
      subjectId,
      teacherId,
      coefficient
    };

    try {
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
          SELECT ?, ?, ?, ?, ?, ?
          WHERE EXISTS (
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
          AND EXISTS (
            SELECT 1
            FROM exams
            WHERE id = ?
          )
          AND EXISTS (
            SELECT 1
            FROM school_classes
            WHERE id = ?
              AND exam_id = ?
          )
          AND EXISTS (
            SELECT 1
            FROM subjects
            WHERE id = ?
              AND is_active = 1
          )
          AND EXISTS (
            SELECT 1
            FROM users
            WHERE id = ?
              AND role IN ('teacher', 'admin')
              AND is_active = 1
          )
        `).bind(
          sessionId,
          examId,
          classId,
          subjectId,
          teacherId,
          coefficient,
          userId,
          sessionId,
          examId,
          classId,
          examId,
          subjectId,
          teacherId
        ),

        // L'audit utilise directement l'identifiant
        // de l'attribution créée par le premier INSERT.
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
            last_insert_rowid(),
            ?,
            ?
          WHERE changes() = 1
        `).bind(
          userId,
          JSON.stringify(details),
          ipAddress
        )
      ]);

      const inserted = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (
        inserted !== 1 ||
        audited !== 1
      ) {
        return response({
          error: "La création de l'attribution n'a pas pu être confirmée."
        }, 500);
      }

      return response({
        ok: true,
        message: "Attribution créée.",
        assignmentId: Number(results[0]?.meta?.last_row_id)
      }, 201);

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return response({
          error: "Cette attribution existe déjà ou les données ne respectent pas les contraintes."
        }, 409);
      }

      console.error("Assignment creation error:", error);

      return response({
        error: "Erreur lors de la création de l'attribution."
      }, 500);
    }
  }

  return null;
}

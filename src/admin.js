
const PASSWORD_ITERATIONS = 100000;
const MAX_JSON_BODY_SIZE = 16 * 1024;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const result = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: Uint8Array.from(
        atob(salt),
        char => char.charCodeAt(0)
      ),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256"
    },
    key,
    256
  );

  return toBase64(new Uint8Array(result));
}

function validUsername(username) {
  return (
    typeof username === "string" &&
    /^[a-zA-Z0-9._-]{3,40}$/.test(username.trim())
  );
}

function validTeacherName(name) {
  if (typeof name !== "string") {
    return false;
  }

  const normalized = name.trim().replace(/\s+/g, " ");

  return (
    normalized.length >= 2 &&
    normalized.length <= 100 &&
    !/[\u0000-\u001F\u007F]/.test(normalized)
  );
}

function validId(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    /^\d+$/.test(String(value)) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0
  );
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || null;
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

    if (contentLength !== null) {
      if (
        !/^\d+$/.test(contentLength) ||
        Number(contentLength) > MAX_JSON_BODY_SIZE
      ) {
        return null;
      }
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

export async function handleAdmin(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // IDENTIFICATION DES ROUTES ADMINISTRATIVES
  // =====================================================

  const isTeachersRoute =
    path === "/api/admin/teachers";

  const statusMatch = path.match(
    /^\/api\/admin\/teachers\/(\d+)\/status$/
  );

  const teacherEditMatch = path.match(
  /^\/api\/admin\/teachers\/(\d+)$/
);

  const resetMatch = path.match(
    /^\/api\/admin\/teachers\/(\d+)\/reset-password$/
  );

  const isAdminRoute =
    isTeachersRoute ||
    Boolean(statusMatch) ||
    Boolean(teacherEditMatch) ||
    Boolean(resetMatch);

  // Les autres routes sont traitées par leurs modules.
  if (!isAdminRoute) {
    return null;
  }

  // =====================================================
  // CONTRÔLE DES MÉTHODES HTTP
  // =====================================================

  const allowedMethod =
  isTeachersRoute
    ? ["GET", "POST"].includes(method)
    : statusMatch
      ? method === "PATCH"
      : teacherEditMatch
        ? method === "PATCH"
        : method === "POST";

  if (!allowedMethod) {
    return jsonResponse({
      error: "Méthode non autorisée."
    }, 405);
  }

  // =====================================================
  // AUTHENTIFICATION ADMINISTRATEUR
  // =====================================================

  if (!user) {
    return jsonResponse({
      error: "Authentification requise."
    }, 401);
  }

  const rawAdminId = user.id ?? user.user_id;

  if (
    user.role !== "admin" ||
    !validId(rawAdminId)
  ) {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  const adminId = Number(rawAdminId);
  const db = env.DB;

  if (!db) {
    return jsonResponse({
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
  `).bind(adminId).first();

  if (!activeAdmin) {
    return jsonResponse({
      error: "Compte administrateur inactif ou inexistant."
    }, 403);
  }

  // =====================================================
  // 1. LISTE DES ENSEIGNANTS
  // GET /api/admin/teachers
  // =====================================================

  if (
    isTeachersRoute &&
    method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT
        id,
        username,
        full_name,
        role,
        is_active,
        must_change_password,
        created_at
      FROM users
      WHERE role IN ('teacher', 'admin')
      ORDER BY
        full_name COLLATE NOCASE,
        id
    `).all();

    return jsonResponse({
      teachers: result.results || []
    });
  }

  // =====================================================
  // 2. CRÉATION D'UN ENSEIGNANT
  // POST /api/admin/teachers
  // =====================================================

  if (
    isTeachersRoute &&
    method === "POST"
  ) {
    const body = await readBody(request);

    if (
      !body ||
      !validUsername(body.username) ||
      !validTeacherName(body.fullName)
    ) {
      return jsonResponse({
        error: "Identifiant ou nom complet invalide."
      }, 400);
    }

    const username = body.username.trim();
    const fullName = body.fullName
      .trim()
      .replace(/\s+/g, " ");

    // Mot de passe initial imposé.
    const initialPassword = "123456";
    const salt = toBase64(randomBytes(16));

    const passwordHash = await hashPassword(
      initialPassword,
      salt
    );

    try {
      const results = await db.batch([
        db.prepare(`
          INSERT INTO users (
            username,
            full_name,
            password_hash,
            password_salt,
            role,
            is_active,
            must_change_password
          )
          VALUES (?, ?, ?, ?, 'teacher', 1, 1)
        `).bind(
          username,
          fullName,
          passwordHash,
          salt
        ),

        // Journalisation de la création.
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
            'TEACHER_CREATED',
            'user',
            id,
            ?,
            ?
          FROM users
          WHERE username = ? COLLATE NOCASE
            AND role = 'teacher'
        `).bind(
          adminId,
          JSON.stringify({
            username,
            fullName
          }),
          getClientIp(request),
          username
        )
      ]);

      const teacherId = Number(
        results[0]?.meta?.last_row_id
      );

      const inserted = Number(
        results[0]?.meta?.changes || 0
      );

      const audited = Number(
        results[1]?.meta?.changes || 0
      );

      if (
        inserted !== 1 ||
        audited !== 1 ||
        !validId(teacherId)
      ) {
        throw new Error(
          "Création ou journalisation non confirmée."
        );
      }

      return jsonResponse({
        success: true,
        message: "Enseignant créé. Mot de passe initial : 123456. Il devra le changer à sa première connexion.",
        teacherId
      }, 201);

    } catch (error) {
      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return jsonResponse({
          error: "Cet identifiant existe déjà ou les données ne respectent pas les contraintes."
        }, 409);
      }

      console.error("Teacher creation error:", error);

      return jsonResponse({
        error: "Erreur lors de la création de l'enseignant."
      }, 500);
    }
  }

  // =====================================================
  // 3. ACTIVATION OU DÉSACTIVATION
  // PATCH /api/admin/teachers/:id/status
  // =====================================================
if (teacherEditMatch && method === "PATCH") {
  const teacherId = Number(teacherEditMatch[1]);
  const body = await readBody(request);

  const username = typeof body.username === "string"
    ? body.username.trim()
    : "";

  const fullName = typeof body.full_name === "string"
    ? body.full_name.trim().replace(/\s+/g, " ")
    : "";

  if (!validUsername(username)) {
    return jsonResponse({
      error: "Identifiant invalide (3 à 40 caractères)."
    }, 400);
  }

  if (!validTeacherName(fullName)) {
    return jsonResponse({
      error: "Nom complet invalide."
    }, 400);
  }

  const teacher = await db.prepare(`
    SELECT id
    FROM users
    WHERE id = ? AND role = 'teacher'
  `).bind(teacherId).first();

  if (!teacher) {
    return jsonResponse({
      error: "Enseignant introuvable."
    }, 404);
  }

  const duplicate = await db.prepare(`
    SELECT id
    FROM users
    WHERE LOWER(username) = LOWER(?)
      AND id != ?
    LIMIT 1
  `).bind(username, teacherId).first();

  if (duplicate) {
    return jsonResponse({
      error: "Cet identifiant est déjà utilisé."
    }, 409);
  }

  await db.prepare(`
    UPDATE users
    SET username = ?,
        full_name = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND role = 'teacher'
  `).bind(username, fullName, teacherId).run();

  await db.prepare(`
    INSERT INTO audit_logs (
      user_id, action, entity_type, entity_id, details
    )
    VALUES (?, 'teacher_updated', 'user', ?, ?)
  `).bind(
    user.id,
    teacherId,
    JSON.stringify({ username, full_name: fullName })
  ).run();

  return jsonResponse({
    success: true,
    message: "Profil enseignant modifié."
  });
}
  
  if (
    statusMatch &&
    method === "PATCH"
  ) {
    const teacherId = Number(statusMatch[1]);
    const body = await readBody(request);

    if (
      !validId(teacherId) ||
      !body ||
      typeof body.active !== "boolean"
    ) {
      return jsonResponse({
        error: "Statut ou identifiant invalide."
      }, 400);
    }

    const teacher = await db.prepare(`
      SELECT
        id,
        is_active
      FROM users
      WHERE id = ?
        AND role = 'teacher'
    `).bind(teacherId).first();

    if (!teacher) {
      return jsonResponse({
        error: "Enseignant introuvable."
      }, 404);
    }

    const previousStatus =
      Number(teacher.is_active) === 1;

    const newStatus = body.active;

    if (previousStatus === newStatus) {
      return jsonResponse({
        success: true,
        message: newStatus
          ? "Cet enseignant est déjà actif."
          : "Cet enseignant est déjà désactivé."
      });
    }

    const action = newStatus
      ? "TEACHER_ACTIVATED"
      : "TEACHER_DEACTIVATED";

    const statements = [
      db.prepare(`
        UPDATE users
        SET
          is_active = ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND role = 'teacher'
          AND is_active = ?
      `).bind(
        newStatus ? 1 : 0,
        teacherId,
        previousStatus ? 1 : 0
      ),

      // Journaliser uniquement si l'UPDATE
      // précédent a réellement modifié une ligne.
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
          'user',
          ?,
          ?,
          ?
        WHERE changes() = 1
      `).bind(
        adminId,
        action,
        teacherId,
        JSON.stringify({
          previousStatus,
          newStatus
        }),
        getClientIp(request)
      )
    ];

    // Invalidation des sessions si l'enseignant
    // est désactivé.
    if (!newStatus) {
      statements.push(
        db.prepare(`
          DELETE FROM sessions
          WHERE user_id = ?
        `).bind(teacherId)
      );
    }

    try {
      const results = await db.batch(statements);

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
        return jsonResponse({
          error: "Le statut de l'enseignant a changé. Rechargez la liste avant de réessayer."
        }, 409);
      }

    } catch (error) {
      console.error("Teacher status error:", error);

      return jsonResponse({
        error: "Impossible de modifier le statut de l'enseignant."
      }, 500);
    }

    return jsonResponse({
      success: true,
      message: newStatus
        ? "Enseignant activé."
        : "Enseignant désactivé."
    });
  }

  // =====================================================
  // 4. RÉINITIALISATION DU MOT DE PASSE
  // POST /api/admin/teachers/:id/reset-password
  // =====================================================

  if (
    resetMatch &&
    method === "POST"
  ) {
    const teacherId = Number(resetMatch[1]);

    if (!validId(teacherId)) {
      return jsonResponse({
        error: "Identifiant invalide."
      }, 400);
    }

    const teacher = await db.prepare(`
      SELECT
        id,
        username
      FROM users
      WHERE id = ?
        AND role = 'teacher'
    `).bind(teacherId).first();

    if (!teacher) {
      return jsonResponse({
        error: "Enseignant introuvable."
      }, 404);
    }

    // Mot de passe de réinitialisation imposé.
    const resetPassword = "123456";
    const salt = toBase64(randomBytes(16));

    const passwordHash = await hashPassword(
      resetPassword,
      salt
    );

    try {
      const results = await db.batch([
        db.prepare(`
          UPDATE users
          SET
            password_hash = ?,
            password_salt = ?,
            must_change_password = 1,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND role = 'teacher'
        `).bind(
          passwordHash,
          salt,
          teacherId
        ),

        // Journaliser uniquement si le mot de passe
        // a réellement été mis à jour.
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
            'TEACHER_PASSWORD_RESET',
            'user',
            ?,
            ?,
            ?
          WHERE changes() = 1
        `).bind(
          adminId,
          teacherId,
          JSON.stringify({
            username: teacher.username,
            mustChangePassword: true
          }),
          getClientIp(request)
        ),

        // Invalider les anciennes sessions.
        db.prepare(`
          DELETE FROM sessions
          WHERE user_id = ?
        `).bind(teacherId)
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
        return jsonResponse({
          error: "La réinitialisation n'a pas pu être confirmée. Vérifiez le compte enseignant."
        }, 409);
      }

    } catch (error) {
      console.error("Teacher password reset error:", error);

      return jsonResponse({
        error: "Impossible de réinitialiser le mot de passe."
      }, 500);
    }

    return jsonResponse({
      success: true,
      message: "Mot de passe réinitialisé à 123456. L'enseignant devra le changer à sa prochaine connexion."
    });
  }

  return null;
}

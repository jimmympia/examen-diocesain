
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
  return typeof username === "string" &&
    /^[a-zA-Z0-9._-]{3,40}$/.test(username);
}

function validTeacherName(name) {
  return typeof name === "string" &&
    name.trim().length >= 2 &&
    name.trim().length <= 100;
}

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || null;
}

async function readBody(request) {
  try {
    const contentLength = request.headers.get("Content-Length");

    if (contentLength !== null) {
      if (
        !/^\d+$/.test(contentLength) ||
        Number(contentLength) > MAX_JSON_BODY_SIZE
      ) {
        return null;
      }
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

export async function handleAdmin(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;

  const adminId = Number(user.id ?? user.user_id);

  if (
    user.role !== "admin" ||
    !Number.isSafeInteger(adminId) ||
    adminId <= 0
  ) {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  // =====================================================
  // LISTE DES ENSEIGNANTS
  // GET /api/admin/teachers
  // =====================================================

  if (
    path === "/api/admin/teachers" &&
    request.method === "GET"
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
      ORDER BY full_name COLLATE NOCASE
    `).all();

    return jsonResponse({
      teachers: result.results || []
    });
  }

  // =====================================================
  // CRÉATION D'UN ENSEIGNANT
  // POST /api/admin/teachers
  // =====================================================

  if (
    path === "/api/admin/teachers" &&
    request.method === "POST"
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
    const fullName = body.fullName.trim();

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
        message: "Enseignant créé. Mot de passe initial : 123456.",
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
          error: "Cet identifiant existe déjà."
        }, 409);
      }

      console.error("Teacher creation error:", error);

      return jsonResponse({
        error: "Erreur lors de la création de l'enseignant."
      }, 500);
    }
  }

  // =====================================================
  // ACTIVATION OU DÉSACTIVATION
  // PATCH /api/admin/teachers/:id/status
  // =====================================================

  const statusMatch = path.match(
    /^\/api\/admin\/teachers\/(\d+)\/status$/
  );

  if (
    statusMatch &&
    request.method === "PATCH"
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
      SELECT id, is_active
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
        SET is_active = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND role = 'teacher'
          AND is_active = ?
      `).bind(
        newStatus ? 1 : 0,
        teacherId,
        previousStatus ? 1 : 0
      ),

      // changes() vérifie le résultat de l'UPDATE précédent.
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

    // La suppression des sessions intervient après l'audit.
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

      if (updated !== 1 || audited !== 1) {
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
  // RÉINITIALISATION DU MOT DE PASSE
  // POST /api/admin/teachers/:id/reset-password
  // =====================================================

  const resetMatch = path.match(
    /^\/api\/admin\/teachers\/(\d+)\/reset-password$/
  );

  if (
    resetMatch &&
    request.method === "POST"
  ) {
    const teacherId = Number(resetMatch[1]);

    if (!validId(teacherId)) {
      return jsonResponse({
        error: "Identifiant invalide."
      }, 400);
    }

    const teacher = await db.prepare(`
      SELECT id, username
      FROM users
      WHERE id = ?
        AND role = 'teacher'
    `).bind(teacherId).first();

    if (!teacher) {
      return jsonResponse({
        error: "Enseignant introuvable."
      }, 404);
    }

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
          SET password_hash = ?,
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

        // L'audit est ajouté uniquement si l'UPDATE a réussi.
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

        // Invalidation des sessions après la modification.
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

      if (updated !== 1 || audited !== 1) {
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

  return jsonResponse({
    error: "Route administrative introuvable."
  }, 404);
}

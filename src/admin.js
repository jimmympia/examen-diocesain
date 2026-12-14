
const PASSWORD_ITERATIONS = 120000;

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

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || null;
}

function validTeacherName(name) {
  return typeof name === "string" &&
    name.trim().length >= 2 &&
    name.trim().length <= 100;
}

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function handleAdmin(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;

  if (user.role !== "admin") {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  // Liste des enseignants.
  if (
    path === "/api/admin/teachers" &&
    request.method === "GET"
  ) {
    const result = await db.prepare(`
      SELECT
        id,
        username,
        full_name,
        is_active,
        must_change_password,
        created_at
      FROM users
      WHERE role = 'teacher'
      ORDER BY full_name COLLATE NOCASE
    `).all();

    return jsonResponse({
      teachers: result.results || []
    });
  }

  // Création d'un enseignant.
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
          user.user_id,
          JSON.stringify({
            username,
            fullName
          }),
          getClientIp(request),
          username
        )
      ]);

      const teacherId = results[0]?.meta?.last_row_id;

      return jsonResponse({
        ok: true,
        message: "Enseignant créé. Mot de passe initial : 123456.",
        teacherId
      }, 201);

    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return jsonResponse({
          error: "Cet identifiant existe déjà."
        }, 409);
      }

      console.error("Teacher creation error:", error);
      throw error;
    }
  }

  // Activation ou désactivation.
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

    const action = body.active
      ? "TEACHER_ACTIVATED"
      : "TEACHER_DEACTIVATED";

    const statements = [
      db.prepare(`
        UPDATE users
        SET is_active = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
          AND role = 'teacher'
      `).bind(
        body.active ? 1 : 0,
        teacherId
      )
    ];

    if (!body.active) {
      statements.push(
        db.prepare(`
          DELETE FROM sessions
          WHERE user_id = ?
        `).bind(teacherId)
      );
    }

    statements.push(
      db.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        VALUES (?, ?, 'user', ?, ?, ?)
      `).bind(
        user.user_id,
        action,
        teacherId,
        JSON.stringify({
          previousStatus: Boolean(teacher.is_active),
          newStatus: body.active
        }),
        getClientIp(request)
      )
    );

    await db.batch(statements);

    return jsonResponse({
      ok: true,
      message: body.active
        ? "Enseignant activé."
        : "Enseignant désactivé."
    });
  }

  // Réinitialisation du mot de passe.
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

    await db.batch([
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

      db.prepare(`
        DELETE FROM sessions
        WHERE user_id = ?
      `).bind(teacherId),

      db.prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          ip_address
        )
        VALUES (?, 'TEACHER_PASSWORD_RESET', 'user', ?, ?, ?)
      `).bind(
        user.user_id,
        teacherId,
        JSON.stringify({
          username: teacher.username,
          mustChangePassword: true
        }),
        getClientIp(request)
      )
    ]);

    return jsonResponse({
      ok: true,
      message: "Mot de passe réinitialisé à 123456. L'enseignant devra le changer à sa prochaine connexion."
    });
  }

  return jsonResponse({
    error: "Route administrative introuvable."
  }, 404);
}

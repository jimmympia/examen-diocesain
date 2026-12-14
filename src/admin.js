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
      salt: Uint8Array.from(atob(salt), c => c.charCodeAt(0)),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256"
    },
    key,
    256
  );

  return toBase64(new Uint8Array(result));
}

async function audit(db, userId, action, entityId, details) {
  await db.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details)
    VALUES (?, ?, 'user', ?, ?)
  `).bind(
    userId,
    action,
    entityId,
    JSON.stringify(details || {})
  ).run();
}

function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 12 &&
    password.length <= 200;
}

function validUsername(username) {
  return typeof username === "string" &&
    /^[a-zA-Z0-9._-]{3,40}$/.test(username);
}

export async function handleAdmin(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Protection : administrateur uniquement.
  if (user.role !== "admin") {
    return jsonResponse({ error: "Accès réservé à l'administrateur." }, 403);
  }

  // Liste des enseignants.
  if (path === "/api/admin/teachers" && request.method === "GET") {
    const result = await env.DB.prepare(`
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

    return jsonResponse({ teachers: result.results || [] });
  }

  // Création d'un enseignant.
  if (path === "/api/admin/teachers" && request.method === "POST") {
    const body = await request.json().catch(() => null);

    if (!body ||
        !validUsername(body.username) ||
        typeof body.fullName !== "string" ||
        body.fullName.trim().length < 2 ||
        body.fullName.trim().length > 100 ||
        !validPassword(body.password)) {
      return jsonResponse({
        error: "Informations invalides. Le mot de passe doit contenir au moins 12 caractères."
      }, 400);
    }

    const salt = toBase64(randomBytes(16));
    const passwordHash = await hashPassword(body.password, salt);

    try {
      const result = await env.DB.prepare(`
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
        body.username.trim(),
        body.fullName.trim(),
        passwordHash,
        salt
      ).run();

      const teacherId = result.meta.last_row_id;

      await audit(env.DB, user.user_id, "TEACHER_CREATED", teacherId, {
        username: body.username.trim(),
        fullName: body.fullName.trim()
      });

      return jsonResponse({
        ok: true,
        message: "Enseignant créé.",
        teacherId
      }, 201);
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) {
        return jsonResponse({
          error: "Cet identifiant existe déjà."
        }, 409);
      }

      throw error;
    }
  }

  // Activation ou désactivation d'un enseignant.
  const statusMatch = path.match(
    /^\/api\/admin\/teachers\/(\d+)\/status$/
  );

  if (statusMatch && request.method === "PATCH") {
    const teacherId = Number(statusMatch[1]);
    const body = await request.json().catch(() => null);

    if (!body || typeof body.active !== "boolean") {
      return jsonResponse({ error: "Statut invalide." }, 400);
    }

    const teacher = await env.DB.prepare(`
      SELECT id FROM users
      WHERE id = ? AND role = 'teacher'
    `).bind(teacherId).first();

    if (!teacher) {
      return jsonResponse({ error: "Enseignant introuvable." }, 404);
    }

    await env.DB.prepare(`
      UPDATE users
      SET is_active = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND role = 'teacher'
    `).bind(body.active ? 1 : 0, teacherId).run();

    if (!body.active) {
      await env.DB.prepare(`
        DELETE FROM sessions WHERE user_id = ?
      `).bind(teacherId).run();
    }

    await audit(
      env.DB,
      user.user_id,
      body.active ? "TEACHER_ACTIVATED" : "TEACHER_DEACTIVATED",
      teacherId,
      {}
    );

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

  if (resetMatch && request.method === "POST") {
    const teacherId = Number(resetMatch[1]);
    const body = await request.json().catch(() => null);

    if (!body || !validPassword(body.newPassword)) {
      return jsonResponse({
        error: "Le nouveau mot de passe doit contenir au moins 12 caractères."
      }, 400);
    }

    const teacher = await env.DB.prepare(`
      SELECT id FROM users
      WHERE id = ? AND role = 'teacher'
    `).bind(teacherId).first();

    if (!teacher) {
      return jsonResponse({ error: "Enseignant introuvable." }, 404);
    }

    const salt = toBase64(randomBytes(16));
    const passwordHash = await hashPassword(body.newPassword, salt);

    await env.DB.prepare(`
      UPDATE users
      SET password_hash = ?,
          password_salt = ?,
          must_change_password = 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND role = 'teacher'
    `).bind(passwordHash, salt, teacherId).run();

    await env.DB.prepare(`
      DELETE FROM sessions WHERE user_id = ?
    `).bind(teacherId).run();

    await audit(
      env.DB,
      user.user_id,
      "TEACHER_PASSWORD_RESET",
      teacherId,
      {}
    );

    return jsonResponse({
      ok: true,
      message: "Mot de passe réinitialisé. L'enseignant devra le changer à sa prochaine connexion."
    });
  }

  return jsonResponse({ error: "Route introuvable." }, 404);
}

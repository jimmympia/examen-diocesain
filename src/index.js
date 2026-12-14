
import { handleAdmin } from "./admin.js";
import { handleAcademics } from "./academics.js";
import { handleCandidates } from "./candidates.js";
import { handleDeadlines } from "./deadlines.js";
import { handleTeacher } from "./teacher.js";
import { handleResults } from "./results.js";
import { handleCorrections } from "./corrections.js";
import { handleProgress } from "./progress.js";
import { handleSessions } from "./sessions.js";

const SESSION_COOKIE = "exam_session";
const SESSION_DURATION = 60 * 60 * 12;
const PASSWORD_ITERATIONS = 120000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function getCookie(request, name) {
  const cookies = request.headers.get("Cookie") || "";

  for (const part of cookies.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;

    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }

  return null;
}

function cookieHeader(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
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

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function sha256(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );

  return toBase64(new Uint8Array(digest));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: fromBase64(salt),
      iterations: PASSWORD_ITERATIONS,
      hash: "SHA-256"
    },
    key,
    256
  );

  return toBase64(new Uint8Array(bits));
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  const length = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;

  for (let i = 0; i < length; i++) {
    difference |=
      (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }

  return difference === 0;
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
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

async function audit(
  db,
  userId,
  action,
  entityType = null,
  entityId = null,
  details = null,
  request = null
) {
  await db.prepare(`
    INSERT INTO audit_logs
      (user_id, action, entity_type, entity_id, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    userId,
    action,
    entityType,
    entityId,
    details ? JSON.stringify(details) : null,
    request?.headers.get("CF-Connecting-IP") || null
  ).run();
}

async function createSession(db, userId) {
  const token = toBase64(randomBytes(32));
  const tokenHash = await sha256(token);

  const expiresAt = new Date(
    Date.now() + SESSION_DURATION * 1000
  ).toISOString();

  await db.prepare(`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (?, ?, ?)
  `).bind(userId, tokenHash, expiresAt).run();

  return token;
}

async function authenticate(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;

  const tokenHash = await sha256(token);

  return await env.DB.prepare(`
    SELECT
      sessions.id AS session_id,
      sessions.user_id AS id,
      sessions.user_id,
      users.username,
      users.full_name,
      users.role,
      users.is_active,
      users.must_change_password
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
      AND julianday(sessions.expires_at) > julianday('now')
      AND users.is_active = 1
    LIMIT 1
  `).bind(tokenHash).first();
}

function requireMethod(request, method) {
  return request.method === method;
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Vérification de la base de données.
  if (path === "/api/health" && requireMethod(request, "GET")) {
    try {
      await env.DB.prepare("SELECT 1").first();
      return json({ ok: true, database: "connected" });
    } catch {
      return json({
        ok: false,
        error: "Database unavailable"
      }, 503);
    }
  }

  // Vérification publique de l'état de l'installation.
  if (path === "/api/setup-status" && requireMethod(request, "GET")) {
    const admin = await env.DB.prepare(`
      SELECT id FROM users
      WHERE role = 'admin'
      LIMIT 1
    `).first();

    return json({ setupRequired: !admin });
  }

  // Création unique du premier administrateur.
  if (path === "/api/setup" && requireMethod(request, "POST")) {
    if (!env.SETUP_SECRET) {
      return json({
        error: "Initialisation non configurée."
      }, 503);
    }

    const body = await readBody(request);
    if (!body) {
      return json({ error: "Données invalides." }, 400);
    }

    if (!safeEqual(body.setupSecret, env.SETUP_SECRET)) {
      return json({ error: "Accès refusé." }, 403);
    }

    if (
      !validUsername(body.username) ||
      typeof body.fullName !== "string" ||
      body.fullName.trim().length < 2 ||
      !validPassword(body.password)
    ) {
      return json({
        error: "Identifiant, nom ou mot de passe invalide. Le mot de passe doit contenir au moins 12 caractères."
      }, 400);
    }

    const existing = await env.DB.prepare(`
      SELECT id FROM users
      WHERE role = 'admin'
      LIMIT 1
    `).first();

    if (existing) {
      return json({
        error: "Le compte administrateur existe déjà."
      }, 409);
    }

    const salt = toBase64(randomBytes(16));
    const hash = await passwordHash(body.password, salt);

    try {
      const created = await env.DB.prepare(`
        INSERT INTO users
          (username, full_name, password_hash, password_salt,
           role, is_active, must_change_password)
        VALUES (?, ?, ?, ?, 'admin', 1, 0)
      `).bind(
        body.username.trim(),
        body.fullName.trim(),
        hash,
        salt
      ).run();

      await audit(
        env.DB,
        created.meta.last_row_id,
        "ADMIN_INITIALIZED",
        "user",
        created.meta.last_row_id,
        null,
        request
      );

      return json({
        ok: true,
        message: "Administrateur créé. Tu peux maintenant te connecter."
      }, 201);
    } catch (error) {
      console.error("Setup error:", error);

      return json({
        error: "Impossible de créer le compte."
      }, 500);
    }
  }

  // Connexion.
  if (path === "/api/login" && requireMethod(request, "POST")) {
    const body = await readBody(request);

    if (
      !body ||
      typeof body.username !== "string" ||
      typeof body.password !== "string"
    ) {
      return json({ error: "Identifiants invalides." }, 400);
    }

    const user = await env.DB.prepare(`
      SELECT * FROM users
      WHERE username = ? COLLATE NOCASE
      LIMIT 1
    `).bind(body.username.trim()).first();

    if (!user || !user.is_active) {
      return json({
        error: "Identifiant ou mot de passe incorrect."
      }, 401);
    }

    const attemptedHash = await passwordHash(
      body.password,
      user.password_salt
    );

    if (!safeEqual(attemptedHash, user.password_hash)) {
      await audit(
        env.DB,
        user.id,
        "LOGIN_FAILED",
        "user",
        user.id,
        null,
        request
      );

      return json({
        error: "Identifiant ou mot de passe incorrect."
      }, 401);
    }

    const token = await createSession(env.DB, user.id);

    await audit(
      env.DB,
      user.id,
      "LOGIN_SUCCESS",
      "user",
      user.id,
      null,
      request
    );

    return json({
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        role: user.role,
        mustChangePassword: Boolean(user.must_change_password)
      }
    }, 200, {
      "Set-Cookie": cookieHeader(token, SESSION_DURATION)
    });
  }

  // Informations du compte connecté.
  if (path === "/api/me" && requireMethod(request, "GET")) {
    const user = await authenticate(request, env);

    if (!user) {
      return json({ error: "Non connecté." }, 401);
    }

    return json({
      id: user.user_id,
      username: user.username,
      fullName: user.full_name,
      role: user.role,
      mustChangePassword: Boolean(user.must_change_password)
    });
  }

  // Changement du mot de passe.
  if (
    path === "/api/change-password" &&
    requireMethod(request, "POST")
  ) {
    const user = await authenticate(request, env);

    if (!user) {
      return json({ error: "Non connecté." }, 401);
    }

    const body = await readBody(request);

    if (
      !body ||
      typeof body.currentPassword !== "string" ||
      !validPassword(body.newPassword)
    ) {
      return json({
        error: "Mot de passe invalide. Le nouveau mot de passe doit contenir au moins 12 caractères."
      }, 400);
    }

    const account = await env.DB.prepare(`
      SELECT * FROM users WHERE id = ?
    `).bind(user.user_id).first();

    if (!account) {
      return json({ error: "Compte introuvable." }, 404);
    }

    const currentHash = await passwordHash(
      body.currentPassword,
      account.password_salt
    );

    if (!safeEqual(currentHash, account.password_hash)) {
      return json({
        error: "Mot de passe actuel incorrect."
      }, 401);
    }

    if (body.currentPassword === body.newPassword) {
      return json({
        error: "Le nouveau mot de passe doit être différent de l'ancien."
      }, 400);
    }

    const newSalt = toBase64(randomBytes(16));
    const newHash = await passwordHash(body.newPassword, newSalt);

    await env.DB.prepare(`
      UPDATE users
      SET password_hash = ?,
          password_salt = ?,
          must_change_password = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(
      newHash,
      newSalt,
      user.user_id
    ).run();

    await env.DB.prepare(`
      DELETE FROM sessions WHERE user_id = ?
    `).bind(user.user_id).run();

    await audit(
      env.DB,
      user.user_id,
      "PASSWORD_CHANGED",
      "user",
      user.user_id,
      null,
      request
    );

    return json({
      ok: true,
      message: "Mot de passe modifié. Reconnecte-toi."
    }, 200, {
      "Set-Cookie": cookieHeader("", 0)
    });
  }

  // Déconnexion.
  if (path === "/api/logout" && requireMethod(request, "POST")) {
    const token = getCookie(request, SESSION_COOKIE);

    if (token) {
      const tokenHash = await sha256(token);

      const session = await env.DB.prepare(`
        SELECT user_id FROM sessions
        WHERE token_hash = ?
      `).bind(tokenHash).first();

      await env.DB.prepare(`
        DELETE FROM sessions
        WHERE token_hash = ?
      `).bind(tokenHash).run();

      if (session) {
        await audit(
          env.DB,
          session.user_id,
          "LOGOUT",
          "user",
          session.user_id,
          null,
          request
        );
      }
    }

    return json({ ok: true }, 200, {
      "Set-Cookie": cookieHeader("", 0)
    });
  }

  // Toutes les routes suivantes nécessitent une authentification.
  if (!path.startsWith("/api/")) {
    return null;
  }

  // Routes administrateur.
  if (path.startsWith("/api/admin/")) {
    const adminUser = await authenticate(request, env);

    if (!adminUser) {
      return json({ error: "Non connecté." }, 401);
    }

    if (adminUser.role !== "admin") {
      return json({ error: "Accès réservé à l'administration." }, 403);
    }

    if (adminUser.must_change_password) {
      return json({
        error: "Vous devez changer votre mot de passe.",
        mustChangePassword: true
      }, 403);
    }
    // Gestion des sessions académiques.
    if (path.startsWith("/api/admin/sessions")) {
      return handleSessions(request, env, adminUser);
    }

    // Résultats et publication.
    if (path.startsWith("/api/admin/results")) {
      return handleResults(request, env, adminUser);
    }

    // Demandes de correction des notes.
    if (path.startsWith("/api/admin/correction-requests")) {
      return handleCorrections(request, env, adminUser);
    }

    // Suivi de progression des saisies.
    if (path === "/api/admin/progress") {
      return handleProgress(request, env, adminUser);
    }
    
    // Prolongation exceptionnelle.
    if (
      /^\/api\/admin\/assignments\/\d+\/extension$/.test(path)
    ) {
      return handleDeadlines(request, env, adminUser);
    }

    // Gestion des matières et attributions.
    if (
      path === "/api/admin/academics" ||
      path.startsWith("/api/admin/subjects") ||
      path.startsWith("/api/admin/assignments")
    ) {
      return handleAcademics(request, env, adminUser);
    }

    // Gestion des candidats.
    if (path.startsWith("/api/admin/candidates")) {
      return handleCandidates(request, env, adminUser);
    }

    // Gestion des délais.
    if (path.startsWith("/api/admin/deadlines")) {
      return handleDeadlines(request, env, adminUser);
    }

    // Gestion des enseignants.
    if (path.startsWith("/api/admin/teachers")) {
      return handleAdmin(request, env, adminUser);
    }

    return json({ error: "Route administrative introuvable." }, 404);
  }

  // Routes enseignant.
  if (path.startsWith("/api/teacher/")) {
    const teacherUser = await authenticate(request, env);

    if (!teacherUser) {
      return json({ error: "Non connecté." }, 401);
    }

    if (teacherUser.role !== "teacher") {
      return json({ error: "Accès réservé aux enseignants." }, 403);
    }

    if (teacherUser.must_change_password) {
      return json({
        error: "Vous devez changer votre mot de passe.",
        mustChangePassword: true
      }, 403);
    }

        if (path.startsWith("/api/teacher/correction-requests")) {
      return handleCorrections(request, env, teacherUser);
    }

    return handleTeacher(request, env, teacherUser);
  }

  // Authentification des autres routes API.
  const user = await authenticate(request, env);

  if (!user) {
    return json({ error: "Non connecté." }, 401);
  }

  if (
    user.must_change_password &&
    path !== "/api/me" &&
    path !== "/api/change-password" &&
    path !== "/api/logout"
  ) {
    return json({
      error: "Vous devez changer votre mot de passe avant de continuer.",
      mustChangePassword: true
    }, 403);
  }

  return json({ error: "Route API non disponible." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Allow": "GET, POST, PATCH, OPTIONS",
            "Cache-Control": "no-store"
          }
        });
      }

      try {
        const response = await handleApi(request, env);

        if (response) {
          return response;
        }

        return json({ error: "Route introuvable." }, 404);
      } catch (error) {
        console.error("API error:", error);

        return json({
          error: "Erreur interne du serveur."
        }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  }
};

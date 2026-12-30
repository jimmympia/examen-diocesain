
import { handleAdmin } from "./admin.js";
import { handleAcademics } from "./academics.js";
import { handleCandidates } from "./candidates.js";
import { handleDeadlines } from "./deadlines.js";
import { handleTeacher } from "./teacher.js";
import { handleResults } from "./results.js";
import { handleCorrections } from "./corrections.js";
import { handleProgress } from "./progress.js";
import { handleSessions } from "./sessions.js";
import { handleStatistics } from "./statistics.js";
import { handleRooms } from "./rooms.js";
import { handleGescoMarks } from "./gesco.js";

const SESSION_COOKIE = "exam_session";
const SESSION_DURATION = 60 * 60 * 12;

// Doit être identique à admin.js.
const PASSWORD_ITERATIONS = 100000;

const LOGIN_WINDOW_MINUTES = 15;
const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_BLOCK_MINUTES = 15;

const MAX_JSON_BODY_SIZE = 16 * 1024;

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

  return Uint8Array.from(
    binary,
    char => char.charCodeAt(0)
  );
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

  const saltBytes = fromBase64(salt);

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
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
      (a.charCodeAt(i) || 0) ^
      (b.charCodeAt(i) || 0);
  }

  return difference === 0;
}

// Lecture JSON limitée à 16 Ko avec validation UTF-8 stricte.
async function readBody(request) {
  let reader = null;

  try {
    const contentLength = request.headers.get("Content-Length");
    const contentType = request.headers.get("Content-Type") || "";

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

// Mot de passe du premier administrateur.
function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 12 &&
    password.length <= 200;
}

// Nouveau mot de passe après connexion ou réinitialisation.
function validNewPassword(password) {
  return typeof password === "string" &&
    password.length >= 6 &&
    password.length <= 200;
}

function validUsername(username) {
  return typeof username === "string" &&
    /^[a-zA-Z0-9._-]{3,40}$/.test(username);
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || null;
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
    request ? getClientIp(request) : null
  ).run();
}

async function createSession(db, userId, request) {
  const token = toBase64(randomBytes(32));
  const tokenHash = await sha256(token);

  const expiresAt = new Date(
    Date.now() + SESSION_DURATION * 1000
  ).toISOString();

  await db.batch([
    db.prepare(`
      INSERT INTO sessions
        (user_id, token_hash, expires_at)
      VALUES (?, ?, ?)
    `).bind(userId, tokenHash, expiresAt),

    db.prepare(`
      INSERT INTO audit_logs
        (user_id, action, entity_type, entity_id, ip_address)
      VALUES (?, 'LOGIN_SUCCESS', 'user', ?, ?)
    `).bind(userId, userId, getClientIp(request))
  ]);

  return token;
}

async function authenticate(request, env) {
  const token = getCookie(request, SESSION_COOKIE);

  if (!token) return null;

  await env.DB.prepare(`
    DELETE FROM sessions
    WHERE julianday(expires_at) <= julianday('now')
  `).run();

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

async function loginRateKeys(request, username) {
  const ip = getClientIp(request) || "unknown";

  return [
    await sha256(`login-ip:${ip}`),
    await sha256(
      `login-account:${ip}:${username.toLowerCase()}`
    )
  ];
}

// Clé distincte pour protéger l'initialisation.
async function setupRateKeys(request) {
  const ip = getClientIp(request) || "unknown";

  return [
    await sha256(`setup-ip:${ip}`)
  ];
}

async function isLoginBlocked(db, keys) {
  const placeholders = keys.map(() => "?").join(",");

  const result = await db.prepare(`
    SELECT rate_key
    FROM login_rate_limits
    WHERE rate_key IN (${placeholders})
      AND blocked_until IS NOT NULL
      AND julianday(blocked_until) > julianday('now')
    LIMIT 1
  `).bind(...keys).first();

  return Boolean(result);
}

async function recordLoginFailure(db, keys) {
  const statements = keys.map(key =>
    db.prepare(`
      INSERT INTO login_rate_limits (
        rate_key,
        window_started_at,
        attempts,
        blocked_until,
        updated_at
      )
      VALUES (
        ?,
        CURRENT_TIMESTAMP,
        1,
        NULL,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT(rate_key) DO UPDATE SET
        window_started_at = CASE
          WHEN julianday(login_rate_limits.window_started_at)
            <= julianday('now', '-${LOGIN_WINDOW_MINUTES} minutes')
          THEN CURRENT_TIMESTAMP
          ELSE login_rate_limits.window_started_at
        END,
        attempts = CASE
          WHEN julianday(login_rate_limits.window_started_at)
            <= julianday('now', '-${LOGIN_WINDOW_MINUTES} minutes')
          THEN 1
          ELSE login_rate_limits.attempts + 1
        END,
        blocked_until = CASE
          WHEN julianday(login_rate_limits.window_started_at)
            <= julianday('now', '-${LOGIN_WINDOW_MINUTES} minutes')
          THEN NULL
          WHEN login_rate_limits.attempts + 1 >= ${LOGIN_MAX_ATTEMPTS}
          THEN datetime('now', '+${LOGIN_BLOCK_MINUTES} minutes')
          ELSE login_rate_limits.blocked_until
        END,
        updated_at = CURRENT_TIMESTAMP
    `).bind(key)
  );

  await db.batch(statements);
}

async function clearLoginFailures(db, keys) {
  const placeholders = keys.map(() => "?").join(",");

  await db.prepare(`
    DELETE FROM login_rate_limits
    WHERE rate_key IN (${placeholders})
  `).bind(...keys).run();
}

function checkRequestOrigin(request) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");

  if (origin && origin !== url.origin) {
    return false;
  }

  if (fetchSite === "cross-site") {
    return false;
  }

  return true;
}

function isMutation(request) {
  return ["POST", "PATCH", "PUT", "DELETE"].includes(
    request.method
  );
}

function requireMethod(request, method) {
  return request.method === method;
}

function methodNotAllowed(allowed) {
  return json({
    error: "Méthode HTTP non autorisée."
  }, 405, {
    Allow: allowed
  });
}

// Réponses 405 pour les routes publiques connues.
function checkPublicMethod(request, path) {
  const publicRoutes = {
    "/api/health": "GET",
    "/api/setup-status": "GET",
    "/api/setup": "POST",
    "/api/login": "POST",
    "/api/me": "GET",
    "/api/change-password": "POST",
    "/api/logout": "POST"
  };

  const expected = publicRoutes[path];

  if (!expected) {
    return null;
  }

  if (request.method !== expected) {
    return methodNotAllowed(expected);
  }

  return null;
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (isMutation(request) && !checkRequestOrigin(request)) {
    return json({
      error: "Origine de requête non autorisée."
    }, 403);
  }

  const publicMethodError = checkPublicMethod(request, path);

  if (publicMethodError) {
    return publicMethodError;
  }

  // Vérification de la base de données.
  if (path === "/api/health" && requireMethod(request, "GET")) {
    try {
      await env.DB.prepare("SELECT 1").first();

      return json({
        ok: true,
        database: "connected"
      });

    } catch {
      return json({
        ok: false,
        error: "Database unavailable"
      }, 503);
    }
  }

  // Vérification de l'installation.
  if (path === "/api/setup-status" && requireMethod(request, "GET")) {
    const admin = await env.DB.prepare(`
      SELECT id
      FROM users
      WHERE role = 'admin'
      LIMIT 1
    `).first();

    return json({
      setupRequired: !admin
    });
  }

  // Création du premier administrateur.
  if (path === "/api/setup" && requireMethod(request, "POST")) {
    if (
      !env.SETUP_SECRET ||
      typeof env.SETUP_SECRET !== "string"
    ) {
      return json({
        error: "Initialisation non configurée."
      }, 503);
    }

    const rateKeys = await setupRateKeys(request);

    if (await isLoginBlocked(env.DB, rateKeys)) {
      return json({
        error: "Trop de tentatives d'initialisation. Réessaie dans 15 minutes."
      }, 429, {
        "Retry-After": String(LOGIN_BLOCK_MINUTES * 60)
      });
    }

    const body = await readBody(request);

    if (
      !body ||
      typeof body.setupSecret !== "string" ||
      !safeEqual(body.setupSecret, env.SETUP_SECRET)
    ) {
      await recordLoginFailure(env.DB, rateKeys);

      return json({
        error: "Accès refusé."
      }, 403);
    }

    await clearLoginFailures(env.DB, rateKeys);

    const username = typeof body.username === "string"
      ? body.username.trim()
      : "";

    const fullName = typeof body.fullName === "string"
      ? body.fullName.trim()
      : "";

    if (
      !validUsername(username) ||
      fullName.length < 2 ||
      fullName.length > 100 ||
      !validPassword(body.password)
    ) {
      return json({
        error: "Identifiant, nom ou mot de passe invalide. Le mot de passe doit contenir au moins 12 caractères."
      }, 400);
    }

    const salt = toBase64(randomBytes(16));
    const hash = await passwordHash(body.password, salt);

    try {
      const existing = await env.DB.prepare(`
        SELECT id
        FROM users
        WHERE role = 'admin'
        LIMIT 1
      `).first();

      if (existing) {
        return json({
          error: "Le compte administrateur existe déjà."
        }, 409);
      }

      const results = await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO users (
            username,
            full_name,
            password_hash,
            password_salt,
            role,
            is_active,
            must_change_password
          )
          VALUES (?, ?, ?, ?, 'admin', 1, 0)
        `).bind(username, fullName, hash, salt),

        env.DB.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details,
            ip_address
          )
          SELECT
            id,
            'ADMIN_INITIALIZED',
            'user',
            id,
            '{}',
            ?
          FROM users
          WHERE username = ? COLLATE NOCASE
            AND role = 'admin'
        `).bind(getClientIp(request), username)
      ]);

      if (
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        Number(results[1]?.meta?.changes || 0) !== 1
      ) {
        throw new Error("Initialisation non confirmée.");
      }

      return json({
        ok: true,
        message: "Administrateur créé. Tu peux maintenant te connecter."
      }, 201);

    } catch (error) {
      const message = String(error?.message || "").toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "Un compte administrateur ou cet identifiant existe déjà."
        }, 409);
      }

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
      typeof body.password !== "string" ||
      body.username.length > 100 ||
      body.password.length > 200
    ) {
      return json({
        error: "Identifiants invalides."
      }, 400);
    }

    const username = body.username.trim();

    if (!username) {
      return json({
        error: "Identifiants invalides."
      }, 400);
    }

    const rateKeys = await loginRateKeys(request, username);

    if (await isLoginBlocked(env.DB, rateKeys)) {
      return json({
        error: "Trop de tentatives. Réessaie dans 15 minutes."
      }, 429, {
        "Retry-After": String(LOGIN_BLOCK_MINUTES * 60)
      });
    }

    const user = await env.DB.prepare(`
      SELECT *
      FROM users
      WHERE username = ? COLLATE NOCASE
      LIMIT 1
    `).bind(username).first();

    if (!user || !user.is_active) {
      await recordLoginFailure(env.DB, rateKeys);

      return json({
        error: "Identifiant ou mot de passe incorrect."
      }, 401);
    }

    const attemptedHash = await passwordHash(
      body.password,
      user.password_salt
    );

    if (!safeEqual(attemptedHash, user.password_hash)) {
      await recordLoginFailure(env.DB, rateKeys);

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

    await clearLoginFailures(env.DB, rateKeys);

    const token = await createSession(
      env.DB,
      user.id,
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
      return json({
        error: "Non connecté."
      }, 401);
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
      return json({
        error: "Non connecté."
      }, 401);
    }

    const body = await readBody(request);

    if (
      !body ||
      typeof body.currentPassword !== "string" ||
      body.currentPassword.length > 200 ||
      !validNewPassword(body.newPassword)
    ) {
      return json({
        error: "Mot de passe invalide. Le nouveau mot de passe doit contenir au moins 6 caractères."
      }, 400);
    }

    const account = await env.DB.prepare(`
      SELECT *
      FROM users
      WHERE id = ?
        AND is_active = 1
    `).bind(user.user_id).first();

    if (!account) {
      return json({
        error: "Compte introuvable."
      }, 404);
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

    const newHash = await passwordHash(
      body.newPassword,
      newSalt
    );

    try {
      const results = await env.DB.batch([
        // 1. Modifier le mot de passe uniquement si l'ancien
        // hash n'a pas changé depuis sa vérification.
        env.DB.prepare(`
          UPDATE users
          SET password_hash = ?,
              password_salt = ?,
              must_change_password = 0,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND is_active = 1
            AND password_hash = ?
        `).bind(
          newHash,
          newSalt,
          user.user_id,
          account.password_hash
        ),

        // 2. Invalider les sessions seulement si la modification
        // du mot de passe a bien été effectuée.
        env.DB.prepare(`
          DELETE FROM sessions
          WHERE user_id = ?
            AND EXISTS (
              SELECT 1
              FROM users
              WHERE id = ?
                AND password_hash = ?
                AND password_salt = ?
            )
        `).bind(
          user.user_id,
          user.user_id,
          newHash,
          newSalt
        ),

        // 3. Enregistrer l'audit uniquement après la modification.
        env.DB.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            ip_address
          )
          SELECT
            id,
            'PASSWORD_CHANGED',
            'user',
            id,
            ?
          FROM users
          WHERE id = ?
            AND password_hash = ?
            AND password_salt = ?
        `).bind(
          getClientIp(request),
          user.user_id,
          newHash,
          newSalt
        )
      ]);

      if (
        Number(results[0]?.meta?.changes || 0) !== 1
      ) {
        return json({
          error: "Le mot de passe n'a pas pu être modifié. Réessaie."
        }, 409);
      }

      if (
        Number(results[2]?.meta?.changes || 0) !== 1
      ) {
        throw new Error("Journalisation du changement impossible.");
      }

    } catch (error) {
      console.error("Password change error:", error);

      return json({
        error: "Impossible de terminer le changement de mot de passe."
      }, 500);
    }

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
        SELECT user_id
        FROM sessions
        WHERE token_hash = ?
      `).bind(tokenHash).first();

      if (session) {
        await env.DB.batch([
          env.DB.prepare(`
            DELETE FROM sessions
            WHERE token_hash = ?
          `).bind(tokenHash),

          env.DB.prepare(`
            INSERT INTO audit_logs (
              user_id,
              action,
              entity_type,
              entity_id,
              ip_address
            )
            VALUES (?, 'LOGOUT', 'user', ?, ?)
          `).bind(
            session.user_id,
            session.user_id,
            getClientIp(request)
          )
        ]);
      }
    }

    return json({
      ok: true
    }, 200, {
      "Set-Cookie": cookieHeader("", 0)
    });
  }

  // Toutes les autres routes nécessitent une authentification.
  if (!path.startsWith("/api/")) {
    return null;
  }

  // Routes administrateur.
  if (path.startsWith("/api/admin/")) {
    const adminUser = await authenticate(request, env);

    if (!adminUser) {
      return json({
        error: "Non connecté."
      }, 401);
    }

    if (adminUser.role !== "admin") {
      return json({
        error: "Accès réservé à l'administration."
      }, 403);
    }

    if (adminUser.must_change_password) {
      return json({
        error: "Vous devez changer votre mot de passe.",
        mustChangePassword: true
      }, 403);
    }

    if (path.startsWith("/api/admin/gesco/sequence-marks")) {
      return handleGescoMarks(request, env, adminUser);
    }

    // Statistiques : route exacte.
    if (path === "/api/admin/statistics") {
      return handleStatistics(request, env, adminUser);
    }
    // Gestion du tirage au sort des salles.
if (path.startsWith("/api/admin/rooms")) {
  return handleRooms(request, env, adminUser);
}

    if (path.startsWith("/api/admin/sessions")) {
      return handleSessions(request, env, adminUser);
    }

    if (path.startsWith("/api/admin/results")) {
      return handleResults(request, env, adminUser);
    }

    if (path.startsWith("/api/admin/correction-requests")) {
      return handleCorrections(request, env, adminUser);
    }

    if (path === "/api/admin/progress") {
      return handleProgress(request, env, adminUser);
    }

    if (
      /^\/api\/admin\/assignments\/\d+\/extension$/.test(path)
    ) {
      return handleDeadlines(request, env, adminUser);
    }

    if (
      path === "/api/admin/academics" ||
      path.startsWith("/api/admin/subjects") ||
      path.startsWith("/api/admin/assignments")
    ) {
      return handleAcademics(request, env, adminUser);
    }

    if (path.startsWith("/api/admin/candidates")) {
      return handleCandidates(request, env, adminUser);
    }

    if (path.startsWith("/api/admin/deadlines")) {
      return handleDeadlines(request, env, adminUser);
    }

    if (path.startsWith("/api/admin/teachers")) {
      return handleAdmin(request, env, adminUser);
    }

    return json({
      error: "Route administrative introuvable."
    }, 404);
  }

  // Routes enseignant.
  if (path.startsWith("/api/teacher/")) {
    const teacherUser = await authenticate(request, env);

    if (!teacherUser) {
      return json({
        error: "Non connecté."
      }, 401);
    }

    if (!["teacher", "admin"].includes(teacherUser.role)) {
      return json({
        error: "Accès réservé aux enseignants et aux administrateurs."
      }, 403);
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

  // Autres routes API authentifiées.
  const user = await authenticate(request, env);

  if (!user) {
    return json({
      error: "Non connecté."
    }, 401);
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

  return json({
    error: "Route API non disponible."
  }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Allow": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
            "Cache-Control": "no-store"
          }
        });
      }

      try {
        const response = await handleApi(request, env);

        if (response) {
          return response;
        }

        return json({
          error: "Route introuvable."
        }, 404);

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


import {
  calculateResults,
  getLatestPublication
} from "./results.js";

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

function getIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unavailable";
}

function nowISO() {
  return new Date().toISOString();
}

async function readBody(request) {
  const contentType = request.headers.get("Content-Type") || "";

  if (
    contentType.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return null;
  }

  const rawContentLength = request.headers.get("Content-Length");

  if (rawContentLength !== null) {
    if (!/^\d+$/.test(rawContentLength)) {
      return null;
    }

    const contentLength = Number(rawContentLength);

    if (
      !Number.isSafeInteger(contentLength) ||
      contentLength > MAX_JSON_BODY_SIZE
    ) {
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

      if (done) break;

      totalSize += value.byteLength;

      if (totalSize > MAX_JSON_BODY_SIZE) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }

    const combined = new Uint8Array(totalSize);
    let offset = 0;

    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(combined);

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
    try {
      reader.releaseLock();
    } catch {
      // Le lecteur peut déjà avoir été libéré.
    }
  }
}

function getChanges(result) {
  return Number(result?.meta?.changes || 0);
}

// Vérifie immédiatement que la requête SQL précédente
// a modifié exactement une ligne.
//
// Si ce n'est pas le cas, json() reçoit une valeur invalide
// et provoque une erreur SQL. Dans DB.batch(), cette erreur
// annule l'ensemble de la transaction.
function addOneChangeGuard(env, statements) {
  statements.push(
    env.DB.prepare(`
      SELECT json(
        CASE
          WHEN changes() = 1 THEN '{}'
          ELSE 'invalid'
        END
      )
    `)
  );
}

export async function handleCorrections(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // =====================================================
  // IDENTIFICATION DES ROUTES GÉRÉES PAR CE MODULE
  // =====================================================

  const reviewMatch = path.match(
    /^\/api\/admin\/correction-requests\/(\d+)\/review$/
  );

  const isCorrectionRoute =
    (
      ["GET", "POST"].includes(method) &&
      path === "/api/teacher/correction-requests"
    ) ||
    (
      method === "GET" &&
      path === "/api/admin/correction-requests"
    ) ||
    (
      method === "POST" &&
      Boolean(reviewMatch)
    );

  if (!isCorrectionRoute) {
    return null;
  }

  // =====================================================
  // VÉRIFICATION DE LA SESSION UTILISATEUR
  // =====================================================

  if (!user) {
    return json({
      error: "Authentification requise."
    }, 401);
  }

  const rawUserId = user.id ?? user.user_id;

  if (!validId(rawUserId)) {
    return json({
      error: "Session utilisateur invalide."
    }, 401);
  }

  const userId = Number(rawUserId);

  if (!["teacher", "admin"].includes(user.role)) {
    return json({
      error: "Rôle utilisateur non autorisé."
    }, 403);
  }

  // Vérification en base de données :
  // le compte doit toujours exister, être actif
  // et conserver le rôle associé à la session.

  const activeUser = await env.DB.prepare(`
    SELECT id, role, is_active
    FROM users
    WHERE id = ?
  `).bind(userId).first();

  if (
    !activeUser ||
    Number(activeUser.is_active) !== 1 ||
    activeUser.role !== user.role
  ) {
    return json({
      error: "Votre compte est inactif ou vos autorisations ont changé."
    }, 403);
  }

  // =====================================================
  // DEMANDE DE CORRECTION PAR UN ENSEIGNANT OU ADMIN
  // =====================================================

  if (
    ["teacher", "admin"].includes(user.role) &&
    method === "POST" &&
    path === "/api/teacher/correction-requests"
  ) {
    const body = await readBody(request);

    if (!body) {
      return json({
        error: "Corps de requête invalide, type de contenu incorrect ou taille dépassée."
      }, 400);
    }

    if (
      !validId(body.markId) ||
      !validScore(body.proposedScore) ||
      typeof body.reason !== "string" ||
      body.reason.trim().length < 5 ||
      body.reason.trim().length > 500
    ) {
      return json({
        error: "Informations de correction invalides. Le motif doit contenir entre 5 et 500 caractères."
      }, 400);
    }

    const markId = Number(body.markId);
    const proposedScore = Number(body.proposedScore);
    const reason = body.reason.trim();
    const timestamp = nowISO();
    const requestIp = getIp(request);

    const mark = await env.DB.prepare(`
      SELECT
        m.id,
        m.score,
        m.is_locked,
        a.teacher_id,
        s.is_active AS session_active,
        sub.is_active AS subject_active,
        u.is_active AS teacher_active,
        u.role AS teacher_role
      FROM marks m
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions s
        ON s.id = a.session_id
      INNER JOIN subjects sub
        ON sub.id = a.subject_id
      INNER JOIN users u
        ON u.id = a.teacher_id
      WHERE m.id = ?
    `).bind(markId).first();

    if (!mark || Number(mark.teacher_id) !== userId) {
      return json({
        error: "Note introuvable ou accès interdit."
      }, 404);
    }

    if (
      Number(mark.teacher_active) !== 1 ||
      Number(mark.session_active) !== 1 ||
      Number(mark.subject_active) !== 1 ||
      !["teacher", "admin"].includes(mark.teacher_role)
    ) {
      return json({
        error: "Votre compte, la session ou la matière n'est pas actif."
      }, 403);
    }

    if (Number(mark.is_locked) !== 1) {
      return json({
        error: "Cette note n'est pas verrouillée."
      }, 409);
    }

    const oldScore = Number(mark.score);

    if (
      !validScore(oldScore) ||
      oldScore === proposedScore
    ) {
      return json({
        error: "La nouvelle note est identique à l'ancienne ou la note actuelle est invalide."
      }, 400);
    }

    try {
      const result = await env.DB.prepare(`
        INSERT INTO mark_correction_requests (
          mark_id,
          requested_by,
          old_score,
          proposed_score,
          reason,
          status,
          created_at,
          request_ip_address
        )
        SELECT
          ?,
          ?,
          m.score,
          ?,
          ?,
          'pending',
          ?,
          ?
        FROM marks m
        INNER JOIN assignments a
          ON a.id = m.assignment_id
        INNER JOIN academic_sessions s
          ON s.id = a.session_id
        INNER JOIN subjects sub
          ON sub.id = a.subject_id
        INNER JOIN users u
          ON u.id = a.teacher_id
        WHERE m.id = ?
          AND m.score = ?
          AND m.is_locked = 1
          AND a.teacher_id = ?
          AND s.is_active = 1
          AND sub.is_active = 1
          AND u.role IN ('teacher', 'admin')
          AND u.is_active = 1
        RETURNING id
      `).bind(
        markId,
        userId,
        proposedScore,
        reason,
        timestamp,
        requestIp,
        markId,
        oldScore,
        userId
      ).first();

      if (!result) {
        return json({
          error: "La note a changé ou les conditions de demande ne sont plus réunies."
        }, 409);
      }

      return json({
        success: true,
        message: "Demande de correction envoyée à l'administration.",
        requestId: result.id
      }, 201);

    } catch (error) {
      console.error("Correction request error:", error);

      const message = String(
        error?.message || ""
      ).toLowerCase();

      if (
        message.includes("unique") ||
        message.includes("constraint")
      ) {
        return json({
          error: "Une demande de correction est déjà en attente pour cette note."
        }, 409);
      }

      return json({
        error: "Impossible d'enregistrer la demande de correction."
      }, 500);
    }
  }

  // =====================================================
  // LISTE DES DEMANDES PERSONNELLES
  // =====================================================

  if (
    ["teacher", "admin"].includes(user.role) &&
    method === "GET" &&
    path === "/api/teacher/correction-requests"
  ) {
    const status = url.searchParams.get("status");

    if (
      status &&
      !["pending", "approved", "rejected"].includes(status)
    ) {
      return json({
        error: "Statut invalide."
      }, 400);
    }

    let query = `
      SELECT
        cr.id,
        cr.mark_id,
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.rejection_reason,
        cr.status,
        cr.created_at,
        cr.reviewed_at,
        reviewer.full_name AS reviewer_name,
        ac.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        s.name AS subject_name,
        ca.table_number
      FROM mark_correction_requests cr
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions ac
        ON ac.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
      INNER JOIN subjects s
        ON s.id = a.subject_id
      INNER JOIN candidates ca
        ON ca.id = m.candidate_id
      LEFT JOIN users reviewer
        ON reviewer.id = cr.reviewed_by
      WHERE cr.requested_by = ?
    `;

    const bindings = [userId];

    if (status) {
      query += " AND cr.status = ?";
      bindings.push(status);
    }

    query += " ORDER BY cr.created_at DESC, cr.id DESC";

    const result = await env.DB.prepare(query)
      .bind(...bindings)
      .all();

    return json({
      requests: result.results || []
    });
  }

  // =====================================================
  // LISTE DES DEMANDES POUR L'ADMINISTRATEUR
  // =====================================================

  if (
    user.role === "admin" &&
    method === "GET" &&
    path === "/api/admin/correction-requests"
  ) {
    const status = url.searchParams.get("status");

    if (
      status &&
      !["pending", "approved", "rejected"].includes(status)
    ) {
      return json({
        error: "Statut invalide."
      }, 400);
    }

    let query = `
      SELECT
        cr.id,
        cr.mark_id,
        cr.requested_by,
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.rejection_reason,
        cr.status,
        cr.created_at,
        cr.reviewed_at,
        cr.reviewed_by,
        a.session_id,
        ac.name AS session_name,
        e.name AS exam_name,
        c.name AS class_name,
        s.name AS subject_name,
        teacher.full_name AS teacher_name,
        reviewer.full_name AS reviewer_name,
        ca.table_number
      FROM mark_correction_requests cr
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions ac
        ON ac.id = a.session_id
      INNER JOIN exams e
        ON e.id = a.exam_id
      INNER JOIN school_classes c
        ON c.id = a.class_id
      INNER JOIN subjects s
        ON s.id = a.subject_id
      INNER JOIN users teacher
        ON teacher.id = cr.requested_by
      INNER JOIN candidates ca
        ON ca.id = m.candidate_id
      LEFT JOIN users reviewer
        ON reviewer.id = cr.reviewed_by
    `;

    const bindings = [];

    if (status) {
      query += " WHERE cr.status = ?";
      bindings.push(status);
    }

    query += " ORDER BY cr.created_at DESC, cr.id DESC";

    const result = await env.DB.prepare(query)
      .bind(...bindings)
      .all();

    return json({
      requests: result.results || []
    });
  }

  // =====================================================
  // APPROBATION OU REJET PAR L'ADMINISTRATEUR
  // =====================================================

  if (
    user.role === "admin" &&
    method === "POST" &&
    reviewMatch
  ) {
    const requestIdRaw = reviewMatch[1];

    if (!validId(requestIdRaw)) {
      return json({
        error: "Identifiant de demande invalide."
      }, 400);
    }

    const requestId = Number(requestIdRaw);
    const body = await readBody(request);

    if (
      !body ||
      !["approved", "rejected"].includes(body.decision)
    ) {
      return json({
        error: "Demande ou décision invalide."
      }, 400);
    }

    if (
      body.decision === "rejected" &&
      (
        typeof body.reason !== "string" ||
        body.reason.trim().length < 5 ||
        body.reason.trim().length > 500
      )
    ) {
      return json({
        error: "Le motif du rejet doit comporter entre 5 et 500 caractères."
      }, 400);
    }

    const correction = await env.DB.prepare(`
      SELECT
        cr.id,
        cr.mark_id,
        cr.requested_by,
        cr.old_score,
        cr.proposed_score,
        cr.reason,
        cr.status,
        m.score AS current_score,
        m.is_locked,
        a.session_id,
        a.exam_id,
        a.class_id,
        ac.is_active AS session_active,
sub.is_active AS subject_active
      FROM mark_correction_requests cr
      INNER JOIN marks m
        ON m.id = cr.mark_id
      INNER JOIN assignments a
        ON a.id = m.assignment_id
      INNER JOIN academic_sessions ac
        ON ac.id = a.session_id
        INNER JOIN subjects sub
  ON sub.id = a.subject_id
      WHERE cr.id = ?
    `).bind(requestId).first();

    if (!correction) {
      return json({
        error: "Demande introuvable."
      }, 404);
    }

    if (correction.status !== "pending") {
      return json({
        error: "Cette demande a déjà été traitée."
      }, 409);
    }

    if (
  body.decision === "approved" &&
  Number(correction.subject_active) !== 1
) {
  return json({
    error: "Impossible d'approuver cette correction : la matière est inactive."
  }, 409);
}

    const oldScore = Number(correction.old_score);
    const newScore = Number(correction.proposed_score);
    const currentScore = Number(correction.current_score);
    const now = nowISO();
    const reviewIp = getIp(request);

    if (
      !validScore(oldScore) ||
      !validScore(newScore) ||
      currentScore !== oldScore ||
      oldScore === newScore ||
      Number(correction.is_locked) !== 1
    ) {
      return json({
        error: "La note a changé depuis la demande. Une vérification administrative est nécessaire."
      }, 409);
    }

    // -----------------------------------------------------
    // APPROBATION
    // -----------------------------------------------------

    if (body.decision === "approved") {
      try {
        const latestPublication = await getLatestPublication(
          env,
          Number(correction.session_id),
          Number(correction.exam_id),
          Number(correction.class_id)
        );

        const mustRepublish = Boolean(latestPublication);

        if (
          mustRepublish &&
          Number(correction.session_active) !== 1
        ) {
          return json({
            error: "La session est inactive. Impossible d'approuver cette correction avec republication automatique."
          }, 409);
        }

        let calculated = null;
        let publicationNumber = null;
        let publicationReason = null;

        if (mustRepublish) {
          calculated = await calculateResults(
            env,
            Number(correction.session_id),
            Number(correction.exam_id),
            Number(correction.class_id),
            {
              markId: Number(correction.mark_id),
              score: newScore
            }
          );

          if (
            !calculated ||
            calculated.error ||
            !Array.isArray(calculated.results) ||
            calculated.results.length === 0 ||
            !calculated.summary
          ) {
            return json({
              error: "Le recalcul des résultats a échoué. La correction n'a pas été approuvée."
            }, 409);
          }

          publicationNumber =
            Number(latestPublication.publication_number) + 1;

          if (
            !Number.isSafeInteger(publicationNumber) ||
            publicationNumber <= 0
          ) {
            return json({
              error: "Numéro de republication invalide."
            }, 409);
          }

          publicationReason =
            "Republication automatique après correction de note";
        }

        const statements = [];

        // Identifiants exacts de la session, de l'examen
        // et de la classe liés à cette demande.
        const sessionId = Number(correction.session_id);
        const examId = Number(correction.exam_id);
        const classId = Number(correction.class_id);

        // Vérifier que la session est toujours active au début du lot.
        statements.push(
          env.DB.prepare(`
            SELECT json(
              CASE
                WHEN EXISTS (
                  SELECT 1
                  FROM academic_sessions
                  WHERE id = ?
                    AND is_active = 1
                )
                THEN '{}'
                ELSE 'invalid'
              END
            )
          `).bind(sessionId)
        );

        // Vérifier que l'état de publication n'a pas changé.
        if (mustRepublish) {
          statements.push(
            env.DB.prepare(`
              SELECT json(
                CASE
                  WHEN EXISTS (
                    SELECT 1
                    FROM result_publication_history
                    WHERE session_id = ?
                      AND exam_id = ?
                      AND class_id = ?
                      AND is_finalized = 1
                      AND publication_number = ?
                      AND NOT EXISTS (
                        SELECT 1
                        FROM result_publication_history newer
                        WHERE newer.session_id = ?
                          AND newer.exam_id = ?
                          AND newer.class_id = ?
                          AND newer.is_finalized = 1
                          AND newer.publication_number > ?
                      )
                  )
                  THEN '{}'
                  ELSE 'invalid'
                END
              )
            `).bind(
              sessionId,
              examId,
              classId,
              latestPublication.publication_number,
              sessionId,
              examId,
              classId,
              latestPublication.publication_number
            )
          );
        } else {
          statements.push(
            env.DB.prepare(`
              SELECT json(
                CASE
                  WHEN NOT EXISTS (
                    SELECT 1
                    FROM result_publication_history
                    WHERE session_id = ?
                      AND exam_id = ?
                      AND class_id = ?
                      AND is_finalized = 1
                  )
                  THEN '{}'
                  ELSE 'invalid'
                END
              )
            `).bind(sessionId, examId, classId)
          );
        }

        // 1. Créer l'autorisation temporaire.
        statements.push(
          env.DB.prepare(`
            INSERT INTO mark_correction_authorizations (
              request_id,
              mark_id,
              reviewer_id,
              old_score,
              new_score
            )
            SELECT
              cr.id,
              cr.mark_id,
              ?,
              cr.old_score,
              cr.proposed_score
            FROM mark_correction_requests cr
            INNER JOIN marks m
              ON m.id = cr.mark_id
            INNER JOIN users reviewer
              ON reviewer.id = ?
            WHERE cr.id = ?
              AND cr.status = 'pending'
              AND cr.old_score = m.score
              AND m.is_locked = 1
              AND cr.proposed_score = ?
              AND reviewer.role = 'admin'
              AND reviewer.is_active = 1
          `).bind(
            userId,
            userId,
            requestId,
            newScore
          )
        );

        addOneChangeGuard(env, statements);

        // 2. Modifier uniquement la note attendue.
        statements.push(
          env.DB.prepare(`
            UPDATE marks
            SET
              score = ?,
              updated_at = ?
            WHERE id = ?
              AND score = ?
              AND is_locked = 1
              AND EXISTS (
                SELECT 1
                FROM mark_correction_requests cr
                INNER JOIN mark_correction_authorizations auth
                  ON auth.request_id = cr.id
                INNER JOIN users reviewer
                  ON reviewer.id = auth.reviewer_id
                WHERE cr.id = ?
                  AND cr.mark_id = marks.id
                  AND cr.status = 'pending'
                  AND cr.old_score = marks.score
                  AND cr.proposed_score = ?
                  AND auth.mark_id = marks.id
                  AND auth.old_score = marks.score
                  AND auth.new_score = ?
                  AND reviewer.role = 'admin'
                  AND reviewer.is_active = 1
              )
          `).bind(
            newScore,
            now,
            correction.mark_id,
            oldScore,
            requestId,
            newScore,
            newScore
          )
        );

        addOneChangeGuard(env, statements);

        // 3. Approuver uniquement si la note a réellement changé.
        statements.push(
          env.DB.prepare(`
            UPDATE mark_correction_requests
            SET
              status = 'approved',
              reviewed_by = ?,
              reviewed_at = ?,
              review_ip_address = ?
            WHERE id = ?
              AND status = 'pending'
              AND old_score = ?
              AND proposed_score = ?
              AND EXISTS (
                SELECT 1
                FROM marks m
                WHERE m.id = mark_correction_requests.mark_id
                  AND m.score = mark_correction_requests.proposed_score
                  AND m.updated_at = ?
                  AND m.is_locked = 1
              )
              AND EXISTS (
                SELECT 1
                FROM users reviewer
                WHERE reviewer.id = ?
                  AND reviewer.role = 'admin'
                  AND reviewer.is_active = 1
              )
          `).bind(
            userId,
            now,
            reviewIp,
            requestId,
            oldScore,
            newScore,
            now,
            userId
          )
        );

        addOneChangeGuard(env, statements);

        // 4. Supprimer l'autorisation temporaire.
        // La migration 0017 peut déjà l'avoir supprimée
        // automatiquement après l'approbation.
        // Cette suppression est donc facultative.
        statements.push(
          env.DB.prepare(`
            DELETE FROM mark_correction_authorizations
            WHERE request_id = ?
              AND mark_id = ?
              AND EXISTS (
                SELECT 1
                FROM mark_correction_requests cr
                WHERE cr.id = ?
                  AND cr.status = 'approved'
              )
          `).bind(
            requestId,
            correction.mark_id,
            requestId
          )
        );

        // -------------------------------------------------
        // REPUBLICATION AUTOMATIQUE
        // -------------------------------------------------

        if (mustRepublish) {
          const summary = calculated.summary;

          // 5. Créer l'historique provisoire.
          statements.push(
            env.DB.prepare(`
              INSERT INTO result_publication_history (
                session_id,
                exam_id,
                class_id,
                publication_number,
                published_by,
                reason,
                total_candidates,
                classified,
                not_classified,
                admitted,
                failed,
                total_subjects,
                total_coefficient,
                created_at,
                is_finalized
              )
              SELECT
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                ?,
                0
              WHERE EXISTS (
                SELECT 1
                FROM mark_correction_requests cr
                INNER JOIN marks m
                  ON m.id = cr.mark_id
                INNER JOIN users reviewer
                  ON reviewer.id = ?
                WHERE cr.id = ?
                  AND cr.status = 'approved'
                  AND cr.proposed_score = m.score
                  AND m.updated_at = ?
                  AND reviewer.role = 'admin'
                  AND reviewer.is_active = 1
              )
            `).bind(
              sessionId,
              examId,
              classId,
              publicationNumber,
              userId,
              publicationReason,
              summary.totalCandidates,
              summary.classified,
              summary.notClassified,
              summary.admitted,
              summary.failed,
              summary.totalSubjects,
              summary.totalCoefficient,
              now,
              userId,
              requestId,
              now
            )
          );

          addOneChangeGuard(env, statements);

          // 6. Insérer les instantanés des candidats.
          for (const candidate of calculated.results) {
            statements.push(
              env.DB.prepare(`
                INSERT INTO result_snapshots (
                  publication_id,
                  candidate_id,
                  table_number,
                  last_name,
                  first_name,
                  sex,
                  average,
                  decision,
                  rank,
                  missing_count,
                  marks_json
                )
                SELECT
                  h.id,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?,
                  ?
                FROM result_publication_history h
                INNER JOIN mark_correction_requests cr
                  ON cr.id = ?
                INNER JOIN marks m
                  ON m.id = cr.mark_id
                WHERE h.session_id = ?
                  AND h.exam_id = ?
                  AND h.class_id = ?
                  AND h.publication_number = ?
                  AND h.is_finalized = 0
                  AND cr.status = 'approved'
                  AND cr.proposed_score = m.score
                  AND m.updated_at = ?
              `).bind(
                candidate.candidateId,
                candidate.tableNumber,
                candidate.lastName,
                candidate.firstName,
                candidate.sex,
                candidate.average,
                candidate.decision,
                candidate.rank,
                candidate.missingCount,
                JSON.stringify(candidate.marks),
                requestId,
                sessionId,
                examId,
                classId,
                publicationNumber,
                now
              )
            );

            addOneChangeGuard(env, statements);
          }

          // 7. Mettre à jour la publication courante.
          statements.push(
            env.DB.prepare(`
              INSERT INTO result_publications (
                session_id,
                exam_id,
                class_id,
                published_by,
                published_at
              )
              SELECT
                h.session_id,
                h.exam_id,
                h.class_id,
                ?,
                ?
              FROM result_publication_history h
              INNER JOIN mark_correction_requests cr
                ON cr.id = ?
              INNER JOIN marks m
                ON m.id = cr.mark_id
              WHERE h.session_id = ?
                AND h.exam_id = ?
                AND h.class_id = ?
                AND h.publication_number = ?
                AND h.is_finalized = 0
                AND cr.status = 'approved'
                AND cr.proposed_score = m.score
                AND m.updated_at = ?
              ON CONFLICT(session_id, exam_id, class_id)
              DO UPDATE SET
                published_by = excluded.published_by,
                published_at = excluded.published_at
            `).bind(
              userId,
              now,
              requestId,
              sessionId,
              examId,
              classId,
              publicationNumber,
              now
            )
          );

          addOneChangeGuard(env, statements);

          // 8. Enregistrer l'audit de la republication.
          statements.push(
            env.DB.prepare(`
              INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                details,
                ip_address,
                created_at
              )
              SELECT
                ?,
                'RESULTS_REPUBLISHED',
                'result_publication',
                NULL,
                ?,
                ?,
                ?
              WHERE EXISTS (
                SELECT 1
                FROM mark_correction_requests cr
                INNER JOIN marks m
                  ON m.id = cr.mark_id
                WHERE cr.id = ?
                  AND cr.status = 'approved'
                  AND cr.proposed_score = m.score
                  AND m.updated_at = ?
              )
            `).bind(
              userId,
              JSON.stringify({
                session_id: sessionId,
                exam_id: examId,
                class_id: classId,
                publication_number: publicationNumber,
                correction_request_id: requestId,
                mark_id: Number(correction.mark_id),
                old_score: oldScore,
                new_score: newScore,
                reason: publicationReason
              }),
              reviewIp,
              now,
              requestId,
              now
            )
          );

          addOneChangeGuard(env, statements);

          // 9. Finaliser la nouvelle publication.
          statements.push(
            env.DB.prepare(`
              UPDATE result_publication_history
              SET is_finalized = 1
              WHERE session_id = ?
                AND exam_id = ?
                AND class_id = ?
                AND publication_number = ?
                AND is_finalized = 0
                AND EXISTS (
                  SELECT 1
                  FROM mark_correction_requests cr
                  INNER JOIN marks m
                    ON m.id = cr.mark_id
                  WHERE cr.id = ?
                    AND cr.status = 'approved'
                    AND cr.proposed_score = m.score
                    AND m.updated_at = ?
                )
            `).bind(
              sessionId,
              examId,
              classId,
              publicationNumber,
              requestId,
              now
            )
          );

          addOneChangeGuard(env, statements);
        }

        // =================================================
        // EXÉCUTION TRANSACTIONNELLE DU BATCH
        // =================================================

        // Les contrôles SQL ajoutés après chaque opération
        // critique provoquent une erreur si une opération
        // attendue n'a pas modifié exactement une ligne.
        //
        // D1 annule alors l'ensemble du batch.
        await env.DB.batch(statements);

        return json({
          success: true,
          message: mustRepublish
            ? "Correction approuvée. Les résultats de toute la classe ont été recalculés et republiés."
            : "Correction approuvée. La note a été mise à jour.",
          correctionRequestId: requestId,
          markId: Number(correction.mark_id),
          oldScore,
          newScore,
          republished: mustRepublish,
          publicationNumber
        });

      } catch (error) {
        console.error("Correction approval error:", error);

        return json({
          error: "La correction ou la republication a échoué. Aucune modification du batch n'a été conservée. Vérifiez les journaux avant toute nouvelle tentative."
        }, 500);
      }
    }

    // -----------------------------------------------------
    // REJET
    // -----------------------------------------------------

    const rejectionReason = body.reason.trim();

    try {
      const result = await env.DB.prepare(`
        UPDATE mark_correction_requests
        SET
          status = 'rejected',
          reviewed_by = ?,
          reviewed_at = ?,
          rejection_reason = ?,
          review_ip_address = ?
        WHERE id = ?
          AND status = 'pending'
          AND old_score = ?
          AND proposed_score = ?
          AND EXISTS (
            SELECT 1
            FROM marks m
            WHERE m.id = mark_correction_requests.mark_id
              AND m.score = ?
              AND m.is_locked = 1
          )
          AND EXISTS (
            SELECT 1
            FROM users reviewer
            WHERE reviewer.id = ?
              AND reviewer.role = 'admin'
              AND reviewer.is_active = 1
          )
      `).bind(
        userId,
        now,
        rejectionReason,
        reviewIp,
        requestId,
        oldScore,
        newScore,
        oldScore,
        userId
      ).run();

      const requestUpdated = getChanges(result);

      if (requestUpdated !== 1) {
        return json({
          error: "La demande n'a pas pu être rejetée. Vérifiez son état."
        }, 409);
      }

    } catch (error) {
      console.error("Correction rejection error:", error);

      return json({
        error: "Impossible d'enregistrer le rejet."
      }, 500);
    }

    return json({
      success: true,
      message: "Demande de correction rejetée."
    });
  }

  return null;
}

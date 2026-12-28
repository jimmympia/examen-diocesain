

const ROOM_COUNT = 5;
const BENCHES_PER_ROOM = 20;
const SEATS_PER_BENCH = 2;
const TOTAL_CAPACITY = 200;
const MAX_BENCHES = 100;
const MAX_JSON_BODY_SIZE = 16 * 1024;


// ============================================================
// RÉPONSES JSON
// ============================================================

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}


// ============================================================
// VALIDATION DES IDENTIFIANTS
// ============================================================

function validId(value) {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) {
    return null;
  }

  if (
    typeof value === "string" &&
    !/^[1-9]\d*$/.test(value)
  ) {
    return null;
  }

  const id = Number(value);

  return Number.isSafeInteger(id) && id > 0
    ? id
    : null;
}


// ============================================================
// LECTURE SÉCURISÉE DU JSON
// ============================================================

async function readBody(request) {
  const contentLength = Number(
    request.headers.get("Content-Length") || 0
  );

  if (contentLength > MAX_JSON_BODY_SIZE || !request.body) {
    return null;
  }

  try {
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

    const decoded = new TextDecoder(
      "utf-8",
      { fatal: true }
    ).decode(bytes);

    const data = JSON.parse(decoded);

    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      return null;
    }

    return data;

  } catch {
    return null;
  }
}


// ============================================================
// MÉLANGE ALÉATOIRE
// ============================================================

function shuffle(items) {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));

    [result[i], result[j]] = [
      result[j],
      result[i]
    ];
  }

  return result;
}


// ============================================================
// IDENTIFICATION DE LA CLASSE ET DE L'EXAMEN
// ============================================================

function classKey(candidate) {
  return `${Number(candidate.exam_id)}-${Number(candidate.class_id)}`;
}


// ============================================================
// FORMATION DES PAIRES
// DEUX EXAMENS DIFFÉRENTS PAR BANC
// ============================================================

function createPairs(candidates) {
  const groups = new Map();

  for (const candidate of shuffle(candidates)) {
    const examId = Number(candidate.exam_id);

    if (!groups.has(examId)) {
      groups.set(examId, []);
    }

    groups.get(examId).push(candidate);
  }

  const remaining = [...groups.entries()].map(
    ([examId, list]) => ({
      examId,
      candidates: shuffle(list)
    })
  );

  const pairs = [];

  // À chaque étape, choisir les deux examens
  // qui ont le plus de candidats disponibles.
  // Cette méthode évite d'épuiser prématurément
  // un seul examen et maximise les paires possibles.

  while (true) {
    const active = remaining
      .filter(group => group.candidates.length > 0)
      .sort(
        (a, b) =>
          b.candidates.length - a.candidates.length
      );

    if (active.length < 2) break;

    const first = active[0].candidates.pop();
    const second = active[1].candidates.pop();

    if (Number(first.exam_id) === Number(second.exam_id)) {
      throw new Error(
        "Deux candidats du même examen ne peuvent partager un banc."
      );
    }

    pairs.push(shuffle([first, second]));
  }

  // Les candidats restants occupent seuls leur banc.
  for (const group of remaining) {
    for (const candidate of group.candidates) {
      pairs.push([candidate]);
    }
  }

  return shuffle(pairs);
}


// ============================================================
// CONTRÔLE DE LA CAPACITÉ
// ============================================================

function validateClassCapacity(candidates) {
  return (
    Array.isArray(candidates) &&
    candidates.length > 0 &&
    candidates.length <= TOTAL_CAPACITY
  );
}


// ============================================================
// OPTIMISATION DES ESPACEMENTS
// ============================================================

function scoreNextPair(pair, ordered) {
  let score = Math.random();

  for (const candidate of pair) {
    const key = classKey(candidate);

    // Éviter les candidats de même classe et examen
    // sur des bancs immédiatement voisins.
    for (let distance = 1; distance <= 2; distance++) {
      const previous =
        ordered[ordered.length - distance];

      if (!previous) continue;

      if (
        previous.some(
          other => classKey(other) === key
        )
      ) {
        score += distance === 1 ? 1000 : 100;
      }
    }
  }

  return score;
}


function orderPairsForSpacing(pairs) {
  const remaining = shuffle(pairs);
  const ordered = [];

  while (remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const score = scoreNextPair(
        remaining[i],
        ordered
      );

      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    ordered.push(
      remaining.splice(bestIndex, 1)[0]
    );
  }

  return ordered;
}


// ============================================================
// RÉPARTITION ÉQUILIBRÉE ENTRE LES CINQ SALLES
// ============================================================


function distributePairsBetweenRooms(pairs) {
  const rooms = Array.from(
    { length: ROOM_COUNT },
    (_, index) => ({
      room_number: index + 1,
      pairs: [],
      candidate_count: 0
    })
  );

  // Placer les bancs de deux candidats en priorité.
  // Les bancs d'un seul candidat seront ainsi placés à la fin.
  const sortedPairs = [...pairs].sort(
    (a, b) => b.length - a.length
  );

  for (let index = 0; index < sortedPairs.length; index++) {
    const roomIndex = Math.floor(
      index / BENCHES_PER_ROOM
    );

    if (roomIndex >= ROOM_COUNT) {
      throw new Error(
        "La capacité des cinq salles est dépassée."
      );
    }

    const room = rooms[roomIndex];
    const pair = sortedPairs[index];

    room.pairs.push(pair);
    room.candidate_count += pair.length;
  }

  return rooms;
}



// ============================================================
// CRÉATION DES PLACEMENTS
// ============================================================


function createRoomAssignments(pairs) {
  if (
    !Array.isArray(pairs) ||
    pairs.length > MAX_BENCHES
  ) {
    throw new Error("Nombre de bancs invalide.");
  }

  const rooms = distributePairsBetweenRooms(pairs);
  const assignments = [];

  for (const room of rooms) {
    const orderedPairs = orderPairsForSpacing(room.pairs);

    let benchNumber = 1;

    for (const pair of orderedPairs) {
      for (
        let seatIndex = 0;
        seatIndex < pair.length;
        seatIndex++
      ) {
        assignments.push({
          candidate_id: Number(pair[seatIndex].id),
          room_number: room.room_number,
          bench_number: benchNumber,
          seat_number: seatIndex + 1
        });
      }

      benchNumber++;
    }
  }

  return assignments;
}



// ============================================================
// VALIDATION COMPLÈTE DU PLAN DE SALLE
// ============================================================


function validateAssignments(
  candidates,
  assignments
) {
  if (
    !Array.isArray(candidates) ||
    !Array.isArray(assignments) ||
    candidates.length !== assignments.length ||
    candidates.length === 0 ||
    candidates.length > TOTAL_CAPACITY
  ) {
    return false;
  }

  const candidateMap = new Map(
    candidates.map(candidate => [
      Number(candidate.id),
      candidate
    ])
  );

  const assignedCandidates = new Set();
  const occupiedSeats = new Set();
  const benchCandidates = new Map();

  const roomCandidateCounts =
    new Array(ROOM_COUNT + 1).fill(0);

  const roomBenchCounts =
    new Array(ROOM_COUNT + 1).fill(0);

  for (const assignment of assignments) {
    const candidate = candidateMap.get(
      Number(assignment.candidate_id)
    );

    if (!candidate) return false;

    const room = Number(assignment.room_number);
    const bench = Number(assignment.bench_number);
    const seat = Number(assignment.seat_number);

    if (
      !Number.isInteger(room) ||
      !Number.isInteger(bench) ||
      !Number.isInteger(seat) ||
      room < 1 ||
      room > ROOM_COUNT ||
      bench < 1 ||
      bench > BENCHES_PER_ROOM ||
      seat < 1 ||
      seat > SEATS_PER_BENCH
    ) {
      return false;
    }

    const candidateId = Number(candidate.id);

    if (assignedCandidates.has(candidateId)) {
      return false;
    }

    assignedCandidates.add(candidateId);

    const seatKey = `${room}-${bench}-${seat}`;

    if (occupiedSeats.has(seatKey)) {
      return false;
    }

    occupiedSeats.add(seatKey);

    const benchKey = `${room}-${bench}`;

    if (!benchCandidates.has(benchKey)) {
      benchCandidates.set(benchKey, []);
      roomBenchCounts[room]++;
    }

    const occupants = benchCandidates.get(benchKey);

    if (occupants.length >= SEATS_PER_BENCH) {
      return false;
    }

    // Deux candidats du même examen
    // ne peuvent jamais partager un banc.
    if (
      occupants.some(
        other =>
          Number(other.exam_id) ===
          Number(candidate.exam_id)
      )
    ) {
      return false;
    }

    occupants.push(candidate);
    roomCandidateCounts[room]++;
  }

  if (
    assignedCandidates.size !== candidates.length
  ) {
    return false;
  }

  if (benchCandidates.size > MAX_BENCHES) {
    return false;
  }

  // Vérifier la capacité de chaque salle.
  for (
    let room = 1;
    room <= ROOM_COUNT;
    room++
  ) {
    if (
      roomBenchCounts[room] >
      BENCHES_PER_ROOM
    ) {
      return false;
    }
  }

  // Les salles doivent être remplies dans l'ordre.
  // Une salle suivante ne peut être occupée
  // que si la précédente utilise ses 20 bancs.
  for (
    let room = 1;
    room < ROOM_COUNT;
    room++
  ) {
    if (
      roomBenchCounts[room + 1] > 0 &&
      roomBenchCounts[room] !== BENCHES_PER_ROOM
    ) {
      return false;
    }
  }

  return true;
}



// ============================================================
// STATISTIQUES DES ESPACEMENTS
// ============================================================

function getSpacingStatistics(
  candidates,
  assignments
) {
  const candidateMap = new Map(
    candidates.map(candidate => [
      Number(candidate.id),
      candidate
    ])
  );

  const positions = new Map();

  for (const assignment of assignments) {
    const candidate = candidateMap.get(
      Number(assignment.candidate_id)
    );

    if (!candidate) continue;

    const key = classKey(candidate);

    if (!positions.has(key)) {
      positions.set(key, []);
    }

    positions.get(key).push({
      room: Number(assignment.room_number),
      bench: Number(assignment.bench_number)
    });
  }

  let adjacent = 0;
  let oneEmpty = 0;
  let comparisons = 0;

  for (const list of positions.values()) {
    const byRoom = new Map();

    for (const position of list) {
      if (!byRoom.has(position.room)) {
        byRoom.set(position.room, []);
      }

      byRoom.get(position.room).push(
        position.bench
      );
    }

    for (const benches of byRoom.values()) {
      benches.sort((a, b) => a - b);

      for (let i = 1; i < benches.length; i++) {
        const difference =
          benches[i] - benches[i - 1];

        comparisons++;

        if (difference === 1) adjacent++;
        if (difference === 2) oneEmpty++;
      }
    }
  }

  return {
    same_class_pairs_in_adjacent_benches: adjacent,
    same_class_pairs_with_one_empty_bench: oneEmpty,
    measured_pairs: comparisons
  };
}


// ============================================================
// RÉCUPÉRATION DES CANDIDATS ACTIFS
// ============================================================

// Sans examId : tous les examens de la session.
// Avec examId : compatibilité avec les anciens tirages.

async function getActiveCandidates(
  db,
  sessionId,
  examId = null
) {
  let query = `
    SELECT
      c.id,
      c.session_id,
      c.class_id,
      c.table_number,
      c.last_name,
      c.first_name,
      c.sex,
      sc.exam_id AS exam_id,
      e.name AS exam_name,
e.code AS exam_code,
      sc.code AS class_code,
      sc.name AS class_name

    FROM candidates c

    INNER JOIN school_classes sc
  ON sc.id = c.class_id

INNER JOIN exams e
  ON e.id = sc.exam_id

    WHERE c.session_id = ?
      AND c.is_active = 1
  `;

  const bindings = [sessionId];

  if (
    examId !== null &&
    examId !== undefined
  ) {
    query += ` AND sc.exam_id = ?`;
    bindings.push(examId);
  }

  query += `
    ORDER BY
      sc.exam_id ASC,
      sc.code ASC,
      c.last_name ASC,
      c.first_name ASC
  `;

  const result = await db.prepare(query)
    .bind(...bindings)
    .all();

  return result.results || [];
}


// ============================================================
// STATISTIQUES DES SALLES
// ============================================================

function getRoomStatistics(assignments) {
  const rooms = [];

  for (
    let roomNumber = 1;
    roomNumber <= ROOM_COUNT;
    roomNumber++
  ) {
    const roomAssignments = assignments.filter(
      item =>
        Number(item.room_number) === roomNumber
    );

    const benches = new Set(
      roomAssignments.map(
        item => Number(item.bench_number)
      )
    );

    rooms.push({
      room_number: roomNumber,
      candidate_count: roomAssignments.length,
      bench_count: benches.size,
      empty_benches:
        BENCHES_PER_ROOM - benches.size,
      empty_seats:
        BENCHES_PER_ROOM * SEATS_PER_BENCH -
        roomAssignments.length
    });
  }

  return rooms;
}


// ============================================================
// JOURNALISATION
// ============================================================

function createAuditStatement(
  db,
  userId,
  action,
  entityId,
  details,
  ipAddress
) {
  return db.prepare(`
    INSERT INTO audit_logs (
      user_id,
      action,
      entity_type,
      entity_id,
      details,
      ip_address
    )
    VALUES (?, ?, 'room_draw', ?, ?, ?)
  `).bind(
    userId,
    action,
    entityId,
    JSON.stringify(details),
    ipAddress
  );
}

// ============================================================
// JOURNALISATION CONDITIONNELLE D'UNE SUPPRESSION
// ============================================================
// ============================================================
// GESTION PRINCIPALE DES TIRAGES
// ============================================================

export async function handleRooms(
  request,
  env,
  user
) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const userId = validId(
    user?.id ?? user?.user_id
  );

  // ----------------------------------------------------------
  // 1. CONTRÔLE ADMINISTRATEUR
  // ----------------------------------------------------------

  if (
    !user ||
    user.role !== "admin" ||
    !userId
  ) {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  const ipAddress =
    request.headers.get("CF-Connecting-IP") ||
    "unavailable";


  // ----------------------------------------------------------
  // 2. LISTE DES TIRAGES
  // GET /api/admin/rooms/draws
  // ----------------------------------------------------------

  if (
    method === "GET" &&
    path === "/api/admin/rooms/draws"
  ) {
    try {
      const result = await db.prepare(`
        SELECT
          d.*,
          u.full_name AS created_by_name,
          fu.full_name AS frozen_by_name,
          COUNT(ra.id) AS candidate_count

        FROM room_draws d

        LEFT JOIN users u
          ON u.id = d.created_by

        LEFT JOIN users fu
          ON fu.id = d.frozen_by

        LEFT JOIN room_assignments ra
          ON ra.draw_id = d.id

        GROUP BY d.id

        ORDER BY
          d.created_at DESC,
          d.id DESC
      `).all();

      return jsonResponse({
        draws: result.results || []
      });

    } catch (error) {
      console.error(
        "Erreur liste des tirages :",
        error
      );

      return jsonResponse({
        error: "Impossible de récupérer les tirages."
      }, 500);
    }
  }

  
  // ----------------------------------------------------------
  // 3. SUPPRESSION D'UN TIRAGE
  // DELETE /api/admin/rooms/:id
  // Brouillons et tirages validés autorisés.
  // ----------------------------------------------------------

  const deleteMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)$/
  );

  if (
    method === "DELETE" &&
    deleteMatch
  ) {
    try {
      const drawId = validId(deleteMatch[1]);

      if (!drawId) {
        return jsonResponse({
          error: "Identifiant du tirage invalide."
        }, 400);
      }

      const draw = await db.prepare(`
        SELECT
          d.id,
          d.session_id,
          d.exam_id,
          d.is_global,
          d.status,
          COUNT(ra.id) AS candidate_count

        FROM room_draws d

        LEFT JOIN room_assignments ra
          ON ra.draw_id = d.id

        WHERE d.id = ?

        GROUP BY d.id
      `).bind(drawId).first();

      if (!draw) {
  return jsonResponse({
    error: "Aucun tirage correspondant n'a été trouvé."
  }, 404);
}


      // Autorisation temporaire, suppression en cascade
      // et nettoyage réalisés dans un batch D1 atomique.
      const deleteResults = await db.batch([
        db.prepare(`
          INSERT INTO room_draw_delete_authorizations (
            draw_id
          )
          VALUES (?)
        `).bind(drawId),

        db.prepare(`
          DELETE FROM room_draws
          WHERE id = ?
          RETURNING id
        `).bind(drawId),

        db.prepare(`
          DELETE FROM room_draw_delete_authorizations
          WHERE draw_id = ?
        `).bind(drawId)
      ]);

      const deletedRows =
        deleteResults[1]?.results || [];

      if (
        Number(deleteResults[1]?.meta?.changes) !== 1 ||
        deletedRows.length !== 1
      ) {
        return jsonResponse({
          error: "Aucun tirage correspondant n'a été supprimé."
        }, 409);
      }


if (deletedRows.length !== 1) {
  return jsonResponse({
    error: "Aucun tirage correspondant n'a été supprimé."
  }, 409);
}

      // Journalisation après confirmation de la suppression.
      let auditWarning = false;

      try {
        await createAuditStatement(
          db,
          userId,
          "ROOM_DRAW_DELETED",
          drawId,
          {
            sessionId: draw.session_id,
            examId: draw.exam_id,
            isGlobal: Number(draw.is_global) === 1,
            previousStatus: draw.status,
            candidateCount: Number(draw.candidate_count),
            deletedAt: new Date().toISOString()
          },
          ipAddress
        ).run();

      } catch (auditError) {
        auditWarning = true;

        console.error(
          "Erreur journalisation suppression du tirage :",
          auditError
        );
      }

      return jsonResponse({
        success: true,
        message: draw.status === "frozen"
          ? "Le tirage validé et toutes ses affectations ont été supprimés."
          : "Le tirage et toutes ses affectations ont été supprimés.",
        deleted_id: drawId,
        audit_warning: auditWarning
      });

    } catch (error) {
      console.error(
        "Erreur suppression du tirage :",
        error
      );

      return jsonResponse({
        error: "Une erreur est survenue pendant la suppression du tirage."
      }, 500);
    }
  }

  // ---------------------------------------------------------
  // 3. CRÉATION D'UN TIRAGE GLOBAL
  // POST /api/admin/rooms/draws
  // ----------------------------------------------------------

  if (
    method === "POST" &&
    path === "/api/admin/rooms/draws"
  ) {
    let drawId = null;

    try {
      const body = await readBody(request);

      if (!body) {
        return jsonResponse({
          error: "Données JSON invalides ou trop volumineuses."
        }, 400);
      }

      const sessionId = validId(body.sessionId);

      if (!sessionId) {
        return jsonResponse({
          error: "Session invalide."
        }, 400);
      }

      // Récupérer tous les candidats actifs
      // de tous les examens de cette session.
      const candidates = await getActiveCandidates(
        db,
        sessionId
      );

      if (candidates.length === 0) {
        return jsonResponse({
          error: "Aucun candidat actif dans cette session."
        }, 400);
      }

      if (
        candidates.length > TOTAL_CAPACITY
      ) {
        return jsonResponse({
          error: "La capacité physique des cinq salles est dépassée."
        }, 400);
      }

      const examIds = [
        ...new Set(
          candidates.map(
            candidate => Number(candidate.exam_id)
          )
        )
      ].sort((a, b) => a - b);

      if (examIds.length < 2) {
        return jsonResponse({
          error: "Un tirage global exige au moins deux examens représentés."
        }, 400);
      }

      // exam_id reste obligatoire dans la migration 0022.
      // On conserve un examen de référence.
      // is_global = 1 identifie le tirage global.
      const referenceExamId = examIds[0];

      const pairs = createPairs(candidates);

      if (pairs.length > MAX_BENCHES) {
        return jsonResponse({
          error: "Le nombre de bancs nécessaires dépasse les 100 bancs disponibles."
        }, 400);
      }

      const assignments =
        createRoomAssignments(pairs);

      if (
        !validateAssignments(
          candidates,
          assignments
        )
      ) {
        return jsonResponse({
          error: "La répartition générée ne respecte pas les contraintes. Aucun tirage n'a été enregistré."
        }, 400);
      }

      const spacing = getSpacingStatistics(
        candidates,
        assignments
      );

      // Création du tirage global.
      const drawResult = await db.prepare(`
        INSERT INTO room_draws (
          session_id,
          exam_id,
          is_global,
          status,
          created_by
        )
        VALUES (?, ?, 1, 'draft', ?)
      `)
        .bind(
          sessionId,
          referenceExamId,
          userId
        )
        .run();

      drawId = Number(
        drawResult.meta?.last_row_id
      );

      if (!validId(drawId)) {
        throw new Error(
          "Impossible de récupérer l'identifiant du tirage."
        );
      }

      // Préparer les placements.
      const statements = assignments.map(
        assignment =>
          db.prepare(`
            INSERT INTO room_assignments (
              draw_id,
              candidate_id,
              room_number,
              bench_number,
              seat_number
            )
            VALUES (?, ?, ?, ?, ?)
          `).bind(
            drawId,
            assignment.candidate_id,
            assignment.room_number,
            assignment.bench_number,
            assignment.seat_number
          )
      );

      statements.push(
        createAuditStatement(
          db,
          userId,
          "ROOM_GLOBAL_DRAW_CREATED",
          drawId,
          {
            sessionId,
            isGlobal: true,
            examIds,
            candidateCount: candidates.length,
            benchCount: pairs.length,
            roomCount: ROOM_COUNT,
            spacing
          },
          ipAddress
        )
      );

      await db.batch(statements);

      return jsonResponse({
        success: true,
        message: "Le tirage global a été généré avec succès.",

        draw: {
          id: drawId,
          session_id: sessionId,
          exam_id: referenceExamId,
          is_global: 1,
          exam_ids: examIds,
          status: "draft",
          candidate_count: candidates.length,
          bench_count: pairs.length,
          empty_benches:
            MAX_BENCHES - pairs.length,
          empty_seats:
            TOTAL_CAPACITY - candidates.length,
          spacing,
          rooms: getRoomStatistics(assignments)
        }
      }, 201);

    } catch (error) {
      console.error(
        "Erreur création du tirage global :",
        error
      );

      // Nettoyage du tirage incomplet.
      if (drawId) {
        try {
          await db.prepare(`
            DELETE FROM room_draws
            WHERE id = ?
              AND status = 'draft'
          `).bind(drawId).run();

        } catch (cleanupError) {
          console.error(
            "Erreur nettoyage du tirage :",
            cleanupError
          );
        }
      }

      return jsonResponse({
        error: "Une erreur est survenue pendant la génération du tirage global."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 4. DÉTAIL D'UN TIRAGE
  // GET /api/admin/rooms/:id
  // ----------------------------------------------------------

  const detailMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)$/
  );

  if (
    method === "GET" &&
    detailMatch
  ) {
    try {
      const drawId = validId(detailMatch[1]);

      if (!drawId) {
        return jsonResponse({
          error: "Identifiant du tirage invalide."
        }, 400);
      }

      const draw = await db.prepare(`
        SELECT
          d.*,
          u.full_name AS created_by_name,
          fu.full_name AS frozen_by_name

        FROM room_draws d

        LEFT JOIN users u
          ON u.id = d.created_by

        LEFT JOIN users fu
          ON fu.id = d.frozen_by

        WHERE d.id = ?
      `).bind(drawId).first();

      if (!draw) {
        return jsonResponse({
          error: "Tirage introuvable."
        }, 404);
      }

      const result = await db.prepare(`
        SELECT
          ra.id AS assignment_id,
          ra.candidate_id,
          ra.room_number,
          ra.bench_number,
          ra.seat_number,

          c.table_number,
          c.last_name,
          c.first_name,
          c.sex,
          c.class_id,

          sc.exam_id,
e.name AS exam_name,
e.code AS exam_code,
sc.code AS class_code,
sc.name AS class_name

        FROM room_assignments ra

        INNER JOIN candidates c
          ON c.id = ra.candidate_id

        INNER JOIN school_classes sc
          ON sc.id = c.class_id

          INNER JOIN exams e
  ON e.id = sc.exam_id

        WHERE ra.draw_id = ?

        ORDER BY
          ra.room_number,
          ra.bench_number,
          ra.seat_number
      `).bind(drawId).all();

      const assignments =
        result.results || [];

      const rooms = [];

      for (
        let roomNumber = 1;
        roomNumber <= ROOM_COUNT;
        roomNumber++
      ) {
        const roomAssignments =
          assignments.filter(
            item =>
              Number(item.room_number) === roomNumber
          );

        const benchesMap = new Map();

        for (const assignment of roomAssignments) {
          const benchNumber = Number(
            assignment.bench_number
          );

          if (!benchesMap.has(benchNumber)) {
            benchesMap.set(benchNumber, {
              bench_number: benchNumber,
              seats: []
            });
          }

          benchesMap.get(benchNumber).seats.push({
            seat_number: Number(
              assignment.seat_number
            ),
            candidate_id: assignment.candidate_id,
            table_number: assignment.table_number,
            last_name: assignment.last_name,
            first_name: assignment.first_name,
            sex: assignment.sex,
            class_id: assignment.class_id,
            exam_id: assignment.exam_id,
            class_code: assignment.class_code,
            exam_name: assignment.exam_name,
exam_code: assignment.exam_code,
            class_name: assignment.class_name
          });
        }

        const benches = [
          ...benchesMap.values()
        ].sort(
          (a, b) =>
            a.bench_number - b.bench_number
        );

        rooms.push({
          room_number: roomNumber,
          candidate_count: roomAssignments.length,
          bench_count: benches.length,
          benches
        });
      }

      return jsonResponse({
        draw,
        candidate_count: assignments.length,
        empty_seats:
          TOTAL_CAPACITY - assignments.length,
        rooms
      });

    } catch (error) {
      console.error(
        "Erreur détail du tirage :",
        error
      );

      return jsonResponse({
        error: "Impossible de récupérer le détail du tirage."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 5. VALIDATION DÉFINITIVE DU TIRAGE
  // POST /api/admin/rooms/:id/freeze
  // ----------------------------------------------------------

  const freezeMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)\/freeze$/
  );

  if (
    method === "POST" &&
    freezeMatch
  ) {
    try {
      const drawId = validId(freezeMatch[1]);

      if (!drawId) {
        return jsonResponse({
          error: "Identifiant du tirage invalide."
        }, 400);
      }

      const draw = await db.prepare(`
        SELECT *
        FROM room_draws
        WHERE id = ?
      `).bind(drawId).first();

      if (!draw) {
        return jsonResponse({
          error: "Tirage introuvable."
        }, 404);
      }

      if (draw.status === "frozen") {
        return jsonResponse({
          error: "Ce tirage est déjà validé."
        }, 409);
      }

      // Tirage global : tous les examens.
      // Ancien tirage : examen de référence seulement.
      const candidates = await getActiveCandidates(
        db,
        draw.session_id,
        Number(draw.is_global) === 1
          ? null
          : draw.exam_id
      );

      if (
        !validateClassCapacity(candidates)
      ) {
        return jsonResponse({
          error: "Nombre de candidats invalide ou capacité dépassée."
        }, 400);
      }

      const result = await db.prepare(`
        SELECT
          ra.candidate_id,
          ra.room_number,
          ra.bench_number,
          ra.seat_number

        FROM room_assignments ra

        WHERE ra.draw_id = ?

        ORDER BY
          ra.room_number,
          ra.bench_number,
          ra.seat_number
      `).bind(drawId).all();

      const assignments =
        result.results || [];

      if (
        !validateAssignments(
          candidates,
          assignments
        )
      ) {
        return jsonResponse({
          error: "Le plan est incomplet ou ne respecte pas les règles de placement. Il ne peut pas être validé."
        }, 400);
      }

      const spacing = getSpacingStatistics(
        candidates,
        assignments
      );

    
      // Validation définitive et journalisation atomiques.
      const batchResults = await db.batch([
        db.prepare(`
          UPDATE room_draws
          SET
            status = 'frozen',
            frozen_by = ?,
            frozen_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND status = 'draft'
        `).bind(userId, drawId),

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
            ?, ?, 'room_draw', ?, ?, ?
          WHERE changes() = 1
        `).bind(
          userId,
          "ROOM_DRAW_FROZEN",
          drawId,
          JSON.stringify({
            sessionId: draw.session_id,
            isGlobal: Number(draw.is_global) === 1,
            candidateCount: candidates.length,
            benchCount: new Set(
              assignments.map(item =>
                `${item.room_number}-${item.bench_number}`
              )
            ).size,
            spacing
          }),
          ipAddress
        )
      ]);

      if (
        Number(batchResults[0]?.meta?.changes) !== 1
      ) {
        return jsonResponse({
          error: "Ce tirage a déjà été validé ou son état a changé. Recharge la page."
        }, 409);
      }


      const updatedDraw = await db.prepare(`
        SELECT
          id,
          status,
          frozen_by,
          frozen_at,
          is_global

        FROM room_draws

        WHERE id = ?
      `).bind(drawId).first();

      if (
        !updatedDraw ||
        updatedDraw.status !== "frozen"
      ) {
        return jsonResponse({
          error: "La validation du tirage a échoué."
        }, 409);
      }

      return jsonResponse({
        success: true,
        message: "Le plan de salle a été validé définitivement.",
        draw: updatedDraw,
        candidate_count: candidates.length,
        empty_seats:
          TOTAL_CAPACITY - candidates.length,
        spacing,
        rooms: getRoomStatistics(assignments)
      });

    } catch (error) {
      console.error(
        "Erreur validation du tirage :",
        error
      );

      return jsonResponse({
        error: "Une erreur est survenue pendant la validation du tirage."
      }, 500);
    }
  }


  // ----------------------------------------------------------
  // 6. ROUTE INCONNUE
  // ----------------------------------------------------------

  return jsonResponse({
    error: "Route de gestion des salles introuvable."
  }, 404);
}


const ROOM_COUNT = 5;
const BENCHES_PER_ROOM = 20;
const SEATS_PER_BENCH = 2;
const TOTAL_CAPACITY =
  ROOM_COUNT * BENCHES_PER_ROOM * SEATS_PER_BENCH;

function jsonResponse(data, status = 200) {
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

function shuffle(array) {
  const result = [...array];

  for (let i = result.length - 1; i > 0; i--) {
    const random = new Uint32Array(1);
    crypto.getRandomValues(random);

    const j = random[0] % (i + 1);

    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

// Crée des paires de classes différentes.
// Chaque candidat est utilisé une seule fois.
function createPairs(candidates) {
  const groupsMap = new Map();

  for (const candidate of shuffle(candidates)) {
    if (!groupsMap.has(candidate.class_id)) {
      groupsMap.set(candidate.class_id, []);
    }

    groupsMap.get(candidate.class_id).push(candidate);
  }

  const groups = [...groupsMap.values()];

  const pairs = [];

  while (true) {
    const activeGroups = shuffle(
      groups.filter(group => group.length > 0)
    ).sort((a, b) => b.length - a.length);

    if (activeGroups.length === 0) {
      break;
    }

    if (activeGroups.length === 1) {
      if (activeGroups[0].length > 1) {
        throw new Error(
          "Impossible de placer les candidats sans réunir deux élèves de la même classe."
        );
      }

      pairs.push([activeGroups[0].pop()]);
      break;
    }

    const first = activeGroups[0].pop();
    const second = activeGroups[1].pop();

    pairs.push([first, second]);
  }

  return shuffle(pairs);
}

// Répartition des bancs entre les cinq salles.
function createRoomAssignments(pairs) {
  const rooms = Array.from(
    { length: ROOM_COUNT },
    () => []
  );

  const randomizedPairs = shuffle(pairs);

  randomizedPairs.forEach((pair, index) => {
    const roomIndex = index % ROOM_COUNT;

    rooms[roomIndex].push(pair);
  });

  const assignments = [];

  rooms.forEach((room, roomIndex) => {
    room.forEach((pair, benchIndex) => {
      const randomizedSeats = shuffle(pair);

      randomizedSeats.forEach((candidate, seatIndex) => {
        assignments.push({
          candidate_id: candidate.id,
          room_number: roomIndex + 1,
          bench_number: benchIndex + 1,
          seat_number: seatIndex + 1
        });
      });
    });
  });

  return assignments;
}

function validateAssignments(candidates, assignments) {
  if (assignments.length !== candidates.length) {
    return "Le nombre de placements ne correspond pas au nombre de candidats.";
  }

  if (assignments.length > TOTAL_CAPACITY) {
    return "La capacité maximale de 200 candidats est dépassée.";
  }

  const candidateIds = new Set(
    candidates.map(candidate => Number(candidate.id))
  );

  const assignedIds = new Set();

  const benches = new Map();

  for (const assignment of assignments) {
    const candidateId = Number(assignment.candidate_id);

    if (
      !candidateIds.has(candidateId) ||
      assignedIds.has(candidateId)
    ) {
      return "Un candidat est absent ou placé plusieurs fois.";
    }

    assignedIds.add(candidateId);

    const room = Number(assignment.room_number);
    const bench = Number(assignment.bench_number);
    const seat = Number(assignment.seat_number);

    if (
      room < 1 ||
      room > ROOM_COUNT ||
      bench < 1 ||
      bench > BENCHES_PER_ROOM ||
      seat < 1 ||
      seat > SEATS_PER_BENCH
    ) {
      return "Un placement dépasse les limites des salles.";
    }

    const key = `${room}-${bench}`;

    if (!benches.has(key)) {
      benches.set(key, {
        seats: new Set(),
        classes: new Set()
      });
    }

    const currentBench = benches.get(key);

    if (
      currentBench.seats.has(seat) ||
      currentBench.classes.has(
        candidates.find(
          candidate => Number(candidate.id) === candidateId
        )?.class_id
      )
    ) {
      return "Deux candidats de la même classe partagent un banc ou une place est occupée deux fois.";
    }

    const candidate = candidates.find(
      item => Number(item.id) === candidateId
    );

    if (!candidate) {
      return "Candidat introuvable.";
    }

    currentBench.seats.add(seat);
    currentBench.classes.add(candidate.class_id);
  }

  if (assignedIds.size !== candidateIds.size) {
    return "Tous les candidats ne sont pas placés.";
  }

  return null;
}

async function getActiveCandidates(db, sessionId, examId) {
  const result = await db.prepare(`
    SELECT
      c.id,
      c.session_id,
      c.class_id,
      c.table_number,
      c.last_name,
      c.first_name,
      c.sex,
      sc.code AS class_code,
      sc.name AS class_name
    FROM candidates c
    JOIN school_classes sc
      ON sc.id = c.class_id
    WHERE c.session_id = ?
      AND sc.exam_id = ?
      AND c.is_active = 1
    ORDER BY
      sc.code,
      c.last_name COLLATE NOCASE,
      c.first_name COLLATE NOCASE,
      c.id
  `).bind(sessionId, examId).all();

  return result.results || [];
}

function getAdminId(user) {
  const id = user?.id ?? user?.user_id;

  return validId(id) ? Number(id) : null;
}

export async function handleRooms(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (!user || user.role !== "admin") {
    return jsonResponse({
      error: "Accès réservé à l'administrateur."
    }, 403);
  }

  const adminId = getAdminId(user);

  if (!adminId || !env.DB) {
    return jsonResponse({
      error: "Administrateur ou base de données invalide."
    }, 500);
  }

  const db = env.DB;

  // =====================================================
  // 1. LISTE DES TIRAGES
  // GET /api/admin/rooms/draws
  // =====================================================

  if (path === "/api/admin/rooms/draws" && method === "GET") {
    const result = await db.prepare(`
      SELECT
        d.id,
        d.session_id,
        d.exam_id,
        d.status,
        d.created_by,
        d.created_at,
        d.frozen_by,
        d.frozen_at,
        COUNT(a.id) AS candidate_count
      FROM room_draws d
      LEFT JOIN room_assignments a
        ON a.draw_id = d.id
      GROUP BY d.id
      ORDER BY d.created_at DESC, d.id DESC
    `).all();

    return jsonResponse({
      draws: result.results || [],
      capacity: TOTAL_CAPACITY
    });
  }

  // =====================================================
  // 2. GÉNÉRATION D'UN NOUVEAU TIRAGE
  // POST /api/admin/rooms/draws
  // =====================================================

  if (path === "/api/admin/rooms/draws" && method === "POST") {
    let body;

    try {
      body = await request.json();
    } catch {
      return jsonResponse({
        error: "Corps JSON invalide."
      }, 400);
    }

    const sessionId = Number(body?.sessionId);
    const examId = Number(body?.examId);

    if (!validId(sessionId) || !validId(examId)) {
      return jsonResponse({
        error: "Session ou examen invalide."
      }, 400);
    }

    const session = await db.prepare(`
      SELECT id
      FROM academic_sessions
      WHERE id = ?
    `).bind(sessionId).first();

    if (!session) {
      return jsonResponse({
        error: "Session académique introuvable."
      }, 404);
    }

    const exam = await db.prepare(`
      SELECT id
      FROM exams
      WHERE id = ?
    `).bind(examId).first();

    if (!exam) {
      return jsonResponse({
        error: "Examen introuvable."
      }, 404);
    }

    const candidates = await getActiveCandidates(
      db,
      sessionId,
      examId
    );

    if (candidates.length === 0) {
      return jsonResponse({
        error: "Aucun candidat actif trouvé pour cette session et cet examen."
      }, 400);
    }

    if (candidates.length > TOTAL_CAPACITY) {
      return jsonResponse({
        error: `Le nombre de candidats (${candidates.length}) dépasse la capacité maximale de ${TOTAL_CAPACITY} places.`,
        candidateCount: candidates.length,
        capacity: TOTAL_CAPACITY
      }, 409);
    }

    try {
      const pairs = createPairs(candidates);
      const assignments = createRoomAssignments(pairs);

      const validationError = validateAssignments(
        candidates,
        assignments
      );

      if (validationError) {
        return jsonResponse({
          error: validationError
        }, 409);
      }

      const drawResult = await db.prepare(`
        INSERT INTO room_draws (
          session_id,
          exam_id,
          status,
          created_by
        )
        VALUES (?, ?, 'draft', ?)
      `).bind(
        sessionId,
        examId,
        adminId
      ).run();

      const drawId = Number(drawResult.meta?.last_row_id);

      if (!validId(drawId)) {
        throw new Error("Identifiant du tirage non confirmé.");
      }

      try {
        const statements = assignments.map(assignment =>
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
          db.prepare(`
            INSERT INTO audit_logs (
              user_id,
              action,
              entity_type,
              entity_id,
              details
            )
            VALUES (
              ?,
              'ROOM_DRAW_CREATED',
              'room_draw',
              ?,
              ?
            )
          `).bind(
            adminId,
            drawId,
            JSON.stringify({
              sessionId,
              examId,
              candidateCount: candidates.length,
              capacity: TOTAL_CAPACITY
            })
          )
        );

        const results = await db.batch(statements);

        const insertedCount = results
          .slice(0, assignments.length)
          .reduce(
            (total, result) =>
              total + Number(result.meta?.changes || 0),
            0
          );

        if (
          insertedCount !== assignments.length ||
          Number(results[assignments.length]?.meta?.changes || 0) !== 1
        ) {
          throw new Error("Enregistrement incomplet du tirage.");
        }

      } catch (error) {
        // Supprimer le brouillon incomplet.
        await db.prepare(`
          DELETE FROM room_assignments
          WHERE draw_id = ?
        `).bind(drawId).run();

        await db.prepare(`
          DELETE FROM room_draws
          WHERE id = ?
            AND status = 'draft'
        `).bind(drawId).run();

        throw error;
      }

      return jsonResponse({
        success: true,
        message: "Tirage généré. Il reste à le vérifier avant validation définitive.",
        drawId,
        status: "draft",
        candidateCount: candidates.length,
        capacity: TOTAL_CAPACITY,
        emptySeats: TOTAL_CAPACITY - candidates.length,
        rooms: Array.from({ length: ROOM_COUNT }, (_, index) => {
          const roomNumber = index + 1;

          const count = assignments.filter(
            item => item.room_number === roomNumber
          ).length;

          return {
            roomNumber,
            candidateCount: count,
            emptySeats: BENCHES_PER_ROOM * SEATS_PER_BENCH - count
          };
        })
      }, 201);

    } catch (error) {
      console.error("Room draw generation error:", error);

      return jsonResponse({
        error: "Impossible de générer le tirage au sort."
      }, 500);
    }
  }

  // =====================================================
  // 3. CONSULTATION D'UN TIRAGE
  // GET /api/admin/rooms/draws/:id
  // =====================================================

  const detailMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)$/
  );

  if (detailMatch && method === "GET") {
    const drawId = Number(detailMatch[1]);

    if (!validId(drawId)) {
      return jsonResponse({
        error: "Identifiant invalide."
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

    const result = await db.prepare(`
      SELECT
        a.id AS assignment_id,
        a.room_number,
        a.bench_number,
        a.seat_number,
        c.id AS candidate_id,
        c.table_number,
        c.last_name,
        c.first_name,
        c.sex,
        c.class_id,
        sc.code AS class_code,
        sc.name AS class_name
      FROM room_assignments a
      JOIN candidates c
        ON c.id = a.candidate_id
      JOIN school_classes sc
        ON sc.id = c.class_id
      WHERE a.draw_id = ?
      ORDER BY
        a.room_number,
        a.bench_number,
        a.seat_number
    `).bind(drawId).all();

    const assignments = result.results || [];

    const rooms = Array.from(
      { length: ROOM_COUNT },
      (_, index) => {
        const roomNumber = index + 1;

        const roomAssignments = assignments.filter(
          item => item.room_number === roomNumber
        );

        const benches = Array.from(
          { length: BENCHES_PER_ROOM },
          (_, benchIndex) => {
            const benchNumber = benchIndex + 1;

            return {
              benchNumber,
              seats: [1, 2].map(seatNumber =>
                roomAssignments.find(
                  item =>
                    item.bench_number === benchNumber &&
                    item.seat_number === seatNumber
                ) || null
              )
            };
          }
        );

        return {
          roomNumber,
          candidateCount: roomAssignments.length,
          emptySeats:
            BENCHES_PER_ROOM * SEATS_PER_BENCH -
            roomAssignments.length,
          candidates: roomAssignments,
          benches
        };
      }
    );

    return jsonResponse({
      draw,
      candidateCount: assignments.length,
      capacity: TOTAL_CAPACITY,
      emptySeats: TOTAL_CAPACITY - assignments.length,
      rooms
    });
  }

  // =====================================================
  // 4. VALIDATION ET FIGEMENT DU TIRAGE
  // POST /api/admin/rooms/draws/:id/freeze
  // =====================================================

  const freezeMatch = path.match(
    /^\/api\/admin\/rooms\/(\d+)\/freeze$/
  );

  if (freezeMatch && method === "POST") {
    const drawId = Number(freezeMatch[1]);

    if (!validId(drawId)) {
      return jsonResponse({
        error: "Identifiant invalide."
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

    if (draw.status !== "draft") {
      return jsonResponse({
        error: "Ce tirage est déjà figé ou ne peut plus être modifié."
      }, 409);
    }

    // Recharger la liste actuelle des candidats actifs.
    const candidates = await getActiveCandidates(
      db,
      draw.session_id,
      draw.exam_id
    );

    const result = await db.prepare(`
      SELECT
        a.candidate_id,
        a.room_number,
        a.bench_number,
        a.seat_number,
        c.class_id
      FROM room_assignments a
      JOIN candidates c
        ON c.id = a.candidate_id
      WHERE a.draw_id = ?
    `).bind(drawId).all();

    const assignments = result.results || [];

    if (candidates.length !== assignments.length) {
      return jsonResponse({
        error: "Le nombre de candidats actifs a changé depuis la génération. Ce tirage ne peut pas être validé."
      }, 409);
    }

    const validationError = validateAssignments(
      candidates,
      assignments
    );

    if (validationError) {
      return jsonResponse({
        error: validationError
      }, 409);
    }

    // Vérification supplémentaire des candidats présents.
    const currentIds = new Set(
      candidates.map(item => Number(item.id))
    );

    for (const assignment of assignments) {
      if (!currentIds.has(Number(assignment.candidate_id))) {
        return jsonResponse({
          error: "Un candidat placé n'appartient plus à la liste active."
        }, 409);
      }
    }

    try {
      const results = await db.batch([
        db.prepare(`
          UPDATE room_draws
          SET
            status = 'frozen',
            frozen_by = ?,
            frozen_at = CURRENT_TIMESTAMP
          WHERE id = ?
            AND status = 'draft'
        `).bind(adminId, drawId),

        db.prepare(`
          INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            details
          )
          SELECT
            ?,
            'ROOM_DRAW_FROZEN',
            'room_draw',
            ?,
            ?
          WHERE EXISTS (
            SELECT 1
            FROM room_draws
            WHERE id = ?
              AND status = 'frozen'
              AND frozen_by = ?
          )
        `).bind(
          adminId,
          drawId,
          JSON.stringify({
            candidateCount: candidates.length,
            capacity: TOTAL_CAPACITY
          }),
          drawId,
          adminId
        )
      ]);

      if (
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        Number(results[1]?.meta?.changes || 0) !== 1
      ) {
        return jsonResponse({
          error: "La validation du tirage n'a pas pu être confirmée."
        }, 409);
      }

    } catch (error) {
      console.error("Room draw freeze error:", error);

      return jsonResponse({
        error: "Impossible de figer le tirage."
      }, 500);
    }

    return jsonResponse({
      success: true,
      message: "Tirage vérifié et figé définitivement.",
      drawId,
      status: "frozen",
      candidateCount: candidates.length
    });
  }

  // =====================================================
  // 5. ROUTE OU MÉTHODE INCONNUE
  // =====================================================

  if (path.startsWith("/api/admin/rooms")) {
    return jsonResponse({
      error: "Route ou méthode de tirage au sort non disponible."
    }, 404);
  }

  return null;
}

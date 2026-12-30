
const panels = [
  "loading",
  "setupPanel",
  "loginPanel",
  "passwordPanel",
  "dashboardPanel"
];

const adminViews = {
  adminOverview: {
    title: "Vue générale",
    endpoint: "/api/admin/progress",
    target: "adminSummary"
  },
  sessionsView: {
    title: "Sessions académiques",
    endpoint: "/api/admin/sessions",
    target: "sessionsContent"
  },
  teachersView: {
    title: "Enseignants",
    endpoint: "/api/admin/teachers",
    target: "teachersContent"
  },
  academicsView: {
    title: "Matières et attributions",
    endpoint: "/api/admin/academics",
    target: "academicsContent"
  },
  candidatesView: {
    title: "Candidats",
    endpoint: "/api/admin/candidates",
    target: "candidatesContent"
  },
  deadlinesView: {
    title: "Délais",
    endpoint: "/api/admin/deadlines",
    target: "deadlinesContent"
  },
  progressView: {
    title: "Progression",
    endpoint: "/api/admin/progress",
    target: "progressContent"
  },
  correctionsView: {
    title: "Corrections",
    endpoint: "/api/admin/correction-requests",
    target: "correctionsContent"
  },
  resultsView: {
    title: "Résultats",
    endpoint: "/api/admin/results",
    target: "resultsContent"
  },
  statisticsView: {
    title: "Statistiques",
    endpoint: "/api/admin/statistics",
    target: "statisticsContent"
  },
  roomsView: {
    title: "Tirage des salles",
    endpoint: "/api/admin/rooms/draws",
    target: "roomsContent"
  }
};

const teacherViews = {
  teacherOverview: {
    title: "Mes attributions",
    target: "teacherAssignmentsContent"
  },
  teacherMarksView: {
    title: "Saisie des notes",
    target: "teacherMarksContent"
  },
  teacherCorrectionsView: {
    title: "Corrections",
    target: "teacherCorrectionsContent"
  }
};


const fieldLabels = {
  id: "Identifiant",
  name: "Nom",
  code: "Code",
  is_active: "Actif",
  session_name: "Session académique",
  exam_name: "Examen",
  class_name: "Classe",
  subject_name: "Matière",
  teacher_name: "Enseignant",
  teacher_username: "Identifiant enseignant",
  coefficient: "Coefficient",
  table_number: "Numéro de table",
  last_name: "Nom",
  first_name: "Prénom",
  sex: "Sexe",
  opens_at: "Date d'ouverture",
  closes_at: "Date de fermeture",
  updated_at: "Dernière modification",

  totalCandidates: "Nombre de candidats",
  classified: "Classés",
  notClassified: "Non classés",
  admitted: "Admis",
  failed: "Non admis",
  totalSubjects: "Nombre de matières",
  totalCoefficient: "Total des coefficients",
  average: "Moyenne",
  rank: "Rang",
  decision: "Décision",
  missingCount: "Notes manquantes",
  publicationNumber: "Numéro de publication",
  publishedAt: "Date de publication",
  published_by_name: "Publié par",
  reason: "Motif",
  status: "Statut",
  proposed_score: "Note proposée",
  old_score: "Ancienne note",
  score: "Note",
  mark_entered: "Note saisie",
mark_locked: "Note verrouillée",
  percentage: "Pourcentage",

assignment_id: "N° attribution",
session_id: "N° session",
exam_id: "N° examen",
class_id: "N° classe",
subject_id: "N° matière",
teacher_id: "N° enseignant",
academic_year: "Année scolaire",
exam_name: "Examen",
class_name: "Classe",
subject_name: "Matière",
teacher_name: "Enseignant",
expected_marks: "Notes attendues",
entered_marks: "Notes saisies",
missing_marks: "Notes restantes",
progress_percentage: "Progression (%)",
total_marks: "Total des notes",

  assignments: "Nombre d'attributions",
  expected_marks: "Notes attendues",
  entered_marks: "Notes saisies",
  missing_marks: "Notes manquantes",
  progress_percentage: "Pourcentage de progression",
  deadline_status: "État du délai",
  effective_closing_at: "Date effective de clôture"
};


const hiddenFields = new Set([
  "marks",
  "marks_json",
  "password_hash",
  "password_salt",
  "ip_address",
  "request_ip_address",
  "review_ip_address"
]);

let currentUser = null;
let currentTeacherAssignments = [];
let offlineWorkspacePin = null;
let offlineWorkspaceCandidates = {};
let offlineMode = false;
let currentAcademicData = null;
let currentResults = null;
let currentResultFilters = null;
let currentPublicationHistory = [];
let currentCandidates = [];
let currentSubjects = [];
let currentAssignments = [];
let currentTeachers = [];
let currentSessions = [];
let currentDeadlines = [];
let currentStatistics = null;
let selectedTeacherAssignment = null;
let selectedHistoryPublication = null;
let currentRoomDraws = [];
let currentRoomDraw = null;

const $ = id => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function showPanel(panelId) {
  panels.forEach(id => {
    const element = $(id);

    if (element) {
      element.classList.toggle("hidden", id !== panelId);
    }
  });
}

function showMessage(message, type = "info") {
  const element = $("message");
  if (!element) return;

  element.textContent = message;
  element.className = `message ${type}`;
  element.classList.remove("hidden");
}

function clearMessage() {
  const element = $("message");
  if (!element) return;

  element.textContent = "";
  element.className = "message hidden";
}


async function api(url, options = {}) {
  const headers = {
    ...(options.body ? {
      "Content-Type": "application/json"
    } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin"
  });

  let data;

  try {
    data = await response.json();
  } catch {
    const error = new Error(
      `Réponse invalide pour ${url} (HTTP ${response.status}).`
    );
    error.status = response.status;
    error.data = null;
    throw error;
  }

  if (!response.ok) {
    const message = data.error || `Erreur HTTP ${response.status}.`;

    const error = new Error(
      response.status === 404
        ? `${message} Adresse concernée : ${url}`
        : message
    );

    error.status = response.status;
    error.data = data;

    throw error;
  }

  return data;
}


async function refreshPendingMarks() {
  const target = $("pendingMarksOutput");
  if (!target || !currentUser?.id || !window.ExamOfflineMarks) return;
  try {
    const rows = await window.ExamOfflineMarks.list(currentUser.id);
    if (!rows.length) { target.innerHTML = ""; return; }
    target.innerHTML = `
      <section class="panel">
        <h3>Notes en attente de synchronisation (${rows.length})</h3>
        <p class="help">Ces notes sont conservées sur cet appareil. Elles ne sont pas encore officielles.</p>
        ${rows.map(row => `
          <p>Table ${escapeHtml(row.tableNumber || row.candidateId)} — ${escapeHtml(row.score)}/20 — ${escapeHtml(row.status === "conflict" ? "Conflit à vérifier" : row.status === "error" ? "À réessayer" : "En attente")}</p>
          ${row.lastError ? `<p class="help">${escapeHtml(row.lastError)}</p>` : ""}
        `).join("")}
      </section>
    `;
  } catch (error) { target.textContent = error.message; }
}

async function syncPendingTeacherMarks() {
  if (!currentUser?.id || !window.ExamOfflineMarks || !window.ExamOfflineSync || offlineMode) return;
  try {
    const result = await window.ExamOfflineSync.syncPendingMarks({
      userId: currentUser.id,
      queue: window.ExamOfflineMarks,
      send: row => api("/api/teacher/marks", {
        method: "POST",
        body: JSON.stringify({
          assignmentId: row.assignmentId,
          candidateId: row.candidateId,
          score: row.score
        })
      })
    });
    if (!result.skipped) await refreshPendingMarks();
    return result;
  } catch (error) {
    console.warn("Synchronisation de la file locale impossible :", error);
    await refreshPendingMarks();
    return null;
  }
}

window.addEventListener("online", async () => {
  if (offlineMode && currentUser?.id) {
    try {
      const data = await api("/api/me");
      const user = data.user || data;
      if (Number(user.id) !== Number(currentUser.id)) {
        showMessage("La session serveur ne correspond pas au compte ouvert hors connexion. Déconnecte-toi puis authentifie-toi.", "error");
        return;
      }
      offlineMode = false;
      displayUser(user);
      showDashboardForRole();
      await syncPendingTeacherMarks();
    } catch (error) {
      console.warn("Le serveur n'est pas encore joignable :", error);
    }
  } else {
    syncPendingTeacherMarks().catch(error => console.warn("Reprise de synchronisation impossible :", error));
  }
});


function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString("fr-FR");
}

function formatValue(key, value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (key === "is_active") {
    return Number(value) === 1 ? "Oui" : "Non";
  }

  if (
    key.endsWith("_at") ||
    key === "publishedAt" ||
    key === "created_at"
  ) {
    return formatDate(value);
  }

  if (
    key === "average" ||
    key === "coefficient" ||
    key === "totalCoefficient" ||
    key === "score" ||
    key === "proposed_score" ||
    key === "old_score"
  ) {
    return Number(value).toFixed(2);
  }

  if (key === "sex") {
    return value === "M"
      ? "Masculin"
      : value === "F"
        ? "Féminin"
        : value;
  }

  return String(value);
}

function renderCards(items) {
  if (!Array.isArray(items) || !items.length) {
    return `<p class="help">Aucune donnée disponible.</p>`;
  }

  return `
    <div class="summary-grid">
      ${items.map(item => `
        <article class="panel summary-card">
          <strong>${escapeHtml(item.label)}</strong>
          <p>${escapeHtml(item.value ?? 0)}</p>
        </article>
      `).join("")}
    </div>
  `;
}

function findArray(data, names) {
  for (const name of names) {
    if (Array.isArray(data?.[name])) {
      return data[name];
    }
  }

  return [];
}

function selectOptions(rows, valueKey, labelFunction) {
  return rows.map(row => `
    <option value="${escapeHtml(row[valueKey])}">
      ${escapeHtml(labelFunction(row))}
    </option>
  `).join("");
}

function renderTable(rows, columns = null) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return `<p class="help">Aucune donnée disponible.</p>`;
  }

  const keys = columns || Object.keys(rows[0]).filter(
    key => !hiddenFields.has(key)
  );

  const visibleKeys = keys.filter(
    key => !hiddenFields.has(key)
  );

  if (!visibleKeys.length) {
    return `<p class="help">Aucune colonne à afficher.</p>`;
  }

  return `
    <div class="table-container">
      <table>
        <thead>
          <tr>
            ${visibleKeys.map(key => `
              <th>${escapeHtml(fieldLabels[key] || key)}</th>
            `).join("")}
          </tr>
        </thead>

        <tbody>
          ${rows.map(row => `
            <tr>
              ${visibleKeys.map(key => `
                <td>${escapeHtml(formatValue(key, row[key]))}</td>
              `).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function optionsForSessions() {
  return selectOptions(
    currentAcademicData?.sessions || [],
    "id",
    row =>
      `${row.name}${
        Number(row.is_active) === 1 ? " (active)" : ""
      }`
  );
}

function optionsForExams() {
  return selectOptions(
    currentAcademicData?.exams || [],
    "id",
    row => row.name
  );
}

function optionsForClasses(examId = "") {
  const classes = currentAcademicData?.classes || [];

  return selectOptions(
    classes.filter(
      row => !examId || String(row.exam_id) === String(examId)
    ),
    "id",
    row => row.name
  );
}

function optionsForSubjects() {
  return selectOptions(
    currentSubjects.filter(
      row => Number(row.is_active) === 1
    ),
    "id",
    row => row.name
  );
}

function optionsForTeachers() {
  return selectOptions(
    currentTeachers.filter(
      row => Number(row.is_active) === 1
    ),
    "id",
    row => `${row.full_name} (${row.username})`
  );
}

async function loadAcademicData() {
  const [
    academics,
    subjects,
    assignments,
    teachers,
    sessions
  ] = await Promise.all([
    api("/api/admin/academics"),
    api("/api/admin/subjects"),
    api("/api/admin/assignments"),
    api("/api/admin/teachers"),
    api("/api/admin/sessions")
  ]);

  currentAcademicData = academics;

  currentSubjects = findArray(subjects, ["subjects"]);
  currentAssignments = findArray(assignments, ["assignments"]);
  currentTeachers = findArray(teachers, ["teachers", "users"]);
  currentSessions = findArray(sessions, ["sessions"]);

  if (!currentAcademicData.sessions?.length) {
    currentAcademicData.sessions = currentSessions;
  }

  return currentAcademicData;
}

function setView(viewId, role) {
  const views = role === "admin"
    ? Object.keys(adminViews)
    : Object.keys(teacherViews);

  views.forEach(id => {
    const element = $(id);

    if (element) {
      element.classList.toggle("hidden", id !== viewId);
    }
  });

  document.querySelectorAll("[data-view]").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.view === viewId
    );
  });

  if (role === "admin") {
    loadAdminView(viewId).catch(
      error => showMessage(error.message, "error")
    );
  } else {
    loadTeacherView(viewId).catch(
      error => showMessage(error.message, "error")
    );
  }
}

function showDashboardForRole() {
  showPanel("dashboardPanel");

  const isAdmin = currentUser?.role === "admin";

  $("adminDashboard")?.classList.toggle("hidden", !isAdmin);

  $("teacherDashboard")?.classList.toggle(
    "hidden",
    !isAdmin && currentUser?.role !== "teacher"
  );

  const name =
    currentUser?.full_name ||
    currentUser?.username ||
    "";

  $("userInfo").textContent =
    `${name} — ${isAdmin ? "Administrateur" : "Enseignant"}`;

  if (isAdmin) {
  setView("adminOverview", "admin");
} else {
  setView("teacherOverview", "teacher");
}
}

async function loadAdminView(viewId) {
  const view = adminViews[viewId];
  if (!view) return;

  const target = $(view.target);
  if (!target) return;

  target.innerHTML = `<p class="help">Chargement...</p>`;

  if (viewId === "sessionsView") {
    await renderSessions(target);
    return;
  }

  if (viewId === "teachersView") {
    await renderTeachers(target);
    return;
  }

  if (viewId === "academicsView") {
    await renderAcademics(target);
    return;
  }

  if (viewId === "candidatesView") {
    await renderCandidates(target);
    return;
  }

  if (viewId === "deadlinesView") {
    await renderDeadlines(target);
    return;
  }

if (
  viewId === "progressView" ||
  viewId === "adminOverview"
) {
  await renderProgress(
    target,
    viewId === "progressView"
  );
  return;
}

  if (viewId === "correctionsView") {
    await renderAdminCorrections(target);
    return;
  }

  if (viewId === "resultsView") {
    await renderResults(target);
    return;
  }

  if (viewId === "statisticsView") {
    await renderStatistics(target);
    return;
  }

  if (viewId === "roomsView") {
    await renderRooms(target);
    return;
  }
}


  
async function renderSessions(target) {
  const data = await api("/api/admin/sessions");

  currentSessions = findArray(data, ["sessions"]);

  target.innerHTML = `
    <h3>Créer une session académique</h3>

    <form id="sessionForm">
      <label for="sessionName">
        Session (ex. 2027-2028)
      </label>

      <input
        id="sessionName"
        name="name"
        required
        pattern="[0-9]{4}-[0-9]{4}"
        placeholder="2027-2028"
      >

      <button type="submit">Créer la session</button>

      <div
        id="sessionFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>

    <h3>Sessions enregistrées</h3>

    <div class="session-filters">
      <input
        type="search"
        id="sessionSearch"
        placeholder="Rechercher une session..."
        aria-label="Rechercher une session"
      >

      <select id="sessionStatusFilter">
        <option value="all">Toutes les sessions</option>
        <option value="active">Session active</option>
        <option value="inactive">Sessions inactives</option>
      </select>

      <div class="session-filter-result">
        <span id="sessionCount"></span>

        <button
          type="button"
          class="secondary"
          id="sessionFilterReset">
          Réinitialiser
        </button>
      </div>
    </div>

    <div id="sessionList" class="session-list"></div>
  `;

  const sessionList = target.querySelector("#sessionList");
  const sessionSearch = target.querySelector("#sessionSearch");
  const sessionStatusFilter =
    target.querySelector("#sessionStatusFilter");
  const sessionCount = target.querySelector("#sessionCount");
  const sessionFilterReset =
    target.querySelector("#sessionFilterReset");

  function renderSessionCards() {
    const query = sessionSearch.value.trim().toLowerCase();
    const status = sessionStatusFilter.value;

    const filtered = currentSessions.filter(row => {
      const name = String(row.name || "").toLowerCase();
      const active = Number(row.is_active) === 1;

      return (
        name.includes(query) &&
        (
          status === "all" ||
          (status === "active" && active) ||
          (status === "inactive" && !active)
        )
      );
    });

    sessionCount.textContent =
      `${filtered.length} session(s) affichée(s) sur ${currentSessions.length}`;

    if (!filtered.length) {
      sessionList.innerHTML = `
        <p class="help">
          Aucune session ne correspond à cette recherche.
        </p>
      `;
      return;
    }

    sessionList.innerHTML = filtered.map(row => {
      const active = Number(row.is_active) === 1;

      return `
        <article class="session-card">

          <div class="session-card-heading">
            <strong>${escapeHtml(row.name || "")}</strong>

            <span class="${
              active ? "session-active" : "session-inactive"
            }">
              ${active ? "Session active" : "Session inactive"}
            </span>
          </div>

          <div class="session-card-info">
            <span class="session-detail-label">
              Date de création
            </span>

            <span>
              ${escapeHtml(row.created_at || "Non renseignée")}
            </span>
          </div>

          <div class="session-card-actions">
            <button
              type="button"
              class="secondary"
              data-action="activate-session"
              data-id="${escapeHtml(row.id)}"
              ${active ? "disabled" : ""}
            >
              ${active ? "Session actuellement active" : "Activer cette session"}
            </button>

            <div
              id="sessionActivationMessage${escapeHtml(row.id)}"
              class="message hidden"
              role="status"
              aria-live="polite">
            </div>
          </div>

        </article>
      `;
    }).join("");
  }

  sessionSearch.addEventListener("input", renderSessionCards);

  sessionStatusFilter.addEventListener(
    "change",
    renderSessionCards
  );

  sessionFilterReset.addEventListener("click", () => {
    sessionSearch.value = "";
    sessionStatusFilter.value = "all";
    renderSessionCards();
  });

  renderSessionCards();
}



async function renderTeachers(target) {
  const data = await api("/api/admin/teachers");

  currentTeachers = findArray(data, ["teachers", "users"]);

  target.innerHTML = `
    <h3>Créer un compte enseignant</h3>

    <p class="help">
      Le mot de passe provisoire est 123456.
      Son changement sera obligatoire à la première connexion.
    </p>

    <form id="teacherForm">
      <label for="teacherFullName">Nom complet</label>

      <input
        id="teacherFullName"
        name="fullName"
        required
        minlength="2"
        maxlength="100"
      >

      <label for="teacherUsername">Identifiant</label>

      <input
        id="teacherUsername"
        name="username"
        required
        minlength="3"
        maxlength="40"
      >

      <button type="submit">Créer l'enseignant</button>

      <div
        id="teacherFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>

    <h3>Comptes existants</h3>

    <div class="teacher-filters">
      <input
        type="search"
        id="teacherSearch"
        placeholder="Rechercher un nom ou un identifiant..."
        aria-label="Rechercher un enseignant"
      >

      <select id="teacherStatusFilter">
        <option value="all">Tous les comptes</option>
        <option value="active">Comptes actifs</option>
        <option value="inactive">Comptes désactivés</option>
      </select>

      <div class="teacher-filter-result">
        <span id="teacherCount"></span>

        <button
          type="button"
          id="teacherFilterReset"
          class="secondary">
          Réinitialiser
        </button>
      </div>
    </div>

    <div id="teacherList" class="teacher-list"></div>
  `;

  const list = target.querySelector("#teacherList");
  const search = target.querySelector("#teacherSearch");
  const statusFilter = target.querySelector("#teacherStatusFilter");
  const count = target.querySelector("#teacherCount");
  const reset = target.querySelector("#teacherFilterReset");

  function renderTeacherCards() {
    const query = search.value.trim().toLowerCase();
    const status = statusFilter.value;

    const filtered = currentTeachers.filter(row => {
      const name = String(row.full_name || "").toLowerCase();
      const username = String(row.username || "").toLowerCase();

      const active = Number(row.is_active) === 1;

      const matchesSearch =
        name.includes(query) ||
        username.includes(query);

      const matchesStatus =
        status === "all" ||
        (status === "active" && active) ||
        (status === "inactive" && !active);

      return matchesSearch && matchesStatus;
    });

    count.textContent =
      `${filtered.length} compte(s) affiché(s) sur ${currentTeachers.length}`;

    if (!filtered.length) {
      list.innerHTML = `
        <p class="help">
          Aucun compte enseignant ne correspond à cette recherche.
        </p>
      `;
      return;
    }

    list.innerHTML = filtered.map(row => {
      const active = Number(row.is_active) === 1;
      const isTeacher = row.role === "teacher";

      return `
        <article class="teacher-card">

          <div class="teacher-card-heading">
            <div>
              <strong>${escapeHtml(row.full_name || "")}</strong>

              <p>
                Identifiant :
                <span>${escapeHtml(row.username || "")}</span>
              </p>
            </div>

            <span class="${
              active ? "teacher-active" : "teacher-inactive"
            }">
              ${active ? "Actif" : "Désactivé"}
            </span>
          </div>

          <div class="teacher-card-info">
            <span>
              Rôle :
              ${escapeHtml(
                isTeacher ? "Enseignant" : row.role || "Non défini"
              )}
            </span>
          </div>

          <div class="teacher-card-actions">

          <button
  type="button"
  class="secondary"
  data-action="teacher-edit"
  data-id="${escapeHtml(row.id)}"
>
  Modifier le profil
</button>

            <button
              type="button"
              class="secondary"
              data-action="teacher-status"
              data-id="${escapeHtml(row.id)}"
              data-active="${active ? "false" : "true"}"
            >
              ${active ? "Désactiver le compte" : "Activer le compte"}
            </button>

            <div
              id="teacherStatusMessage${escapeHtml(row.id)}"
              class="message hidden"
              role="status"
              aria-live="polite">
            </div>

            ${isTeacher ? `
              <button
                type="button"
                class="secondary"
                data-action="teacher-reset"
                data-id="${escapeHtml(row.id)}"
              >
                Réinitialiser le mot de passe
              </button>

              <div
                id="teacherResetMessage${escapeHtml(row.id)}"
                class="message hidden"
                role="status"
                aria-live="polite">
              </div>
            ` : ""}

          </div>
        </article>
      `;
    }).join("");
  }

  search.addEventListener("input", renderTeacherCards);
  statusFilter.addEventListener("change", renderTeacherCards);

  reset.addEventListener("click", () => {
    search.value = "";
    statusFilter.value = "all";
    renderTeacherCards();
  });

  renderTeacherCards();
}

async function renderAcademics(target) {
  await loadAcademicData();

  target.innerHTML = `
    <h3>Créer une matière</h3>

    <form id="subjectForm">
      <label for="subjectName">Nom de la matière</label>

      <input
        id="subjectName"
        name="name"
        required
        minlength="2"
        maxlength="100"
      >

      <button type="submit">Créer la matière</button>

      <div
        id="subjectFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>

    <h3>Matières enregistrées</h3>

    <div class="academic-filters">
      <input
        type="search"
        id="subjectSearch"
        placeholder="Rechercher une matière..."
        aria-label="Rechercher une matière"
      >

      <select id="subjectStatusFilter">
        <option value="all">Tous les statuts</option>
        <option value="active">Matières actives</option>
        <option value="inactive">Matières désactivées</option>
      </select>

      <div class="academic-filter-result">
        <span id="subjectCount"></span>

        <button
          type="button"
          class="secondary"
          id="subjectReset">
          Réinitialiser
        </button>
      </div>
    </div>

    <div id="subjectList" class="subject-list"></div>

    <h3>Créer une attribution</h3>

    <form id="assignmentForm">
      <label for="assignmentSession">Session</label>

      <select
        id="assignmentSession"
        name="sessionId"
        required
      >
        ${optionsForSessions()}
      </select>

      <label for="assignmentExam">Examen</label>

      <select
        id="assignmentExam"
        name="examId"
        required
      >
        ${optionsForExams()}
      </select>

      <label for="assignmentClass">Classe</label>

      <select
        id="assignmentClass"
        name="classId"
        required
      >
        ${optionsForClasses()}
      </select>

      <label for="assignmentSubject">Matière</label>

      <select
        id="assignmentSubject"
        name="subjectId"
        required
      >
        ${optionsForSubjects()}
      </select>

      <label for="assignmentTeacher">
        Enseignant ou administrateur
      </label>

      <select
        id="assignmentTeacher"
        name="teacherId"
        required
      >
        ${optionsForTeachers()}
      </select>

      <label for="assignmentCoefficient">Coefficient</label>

      <input
        id="assignmentCoefficient"
        name="coefficient"
        type="number"
        min="0.01"
        step="0.01"
        required
      >

      <button type="submit">Créer l'attribution</button>

      <div
        id="assignmentFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>

    <h3>Attributions existantes</h3>

    <div class="academic-filters">
      <input
        type="search"
        id="assignmentSearch"
        placeholder="Rechercher une matière, classe ou enseignant..."
        aria-label="Rechercher une attribution"
      >

      <select id="assignmentExamFilter">
        <option value="all">Tous les examens</option>
        ${[...new Set(currentAssignments.map(row => row.exam_name).filter(Boolean))].map(value => `
          <option value="${escapeHtml(value)}">
            ${escapeHtml(value)}
          </option>
        `).join("")}
      </select>

      <select id="assignmentClassFilter">
        <option value="all">Toutes les classes</option>
        ${[...new Set(currentAssignments.map(row => row.class_name).filter(Boolean))].map(value => `
          <option value="${escapeHtml(value)}">
            ${escapeHtml(value)}
          </option>
        `).join("")}
      </select>

      <div class="academic-filter-result">
        <span id="assignmentCount"></span>

        <button
          type="button"
          class="secondary"
          id="assignmentReset">
          Réinitialiser
        </button>
      </div>
    </div>

    <div id="assignmentList" class="assignment-list"></div>
  `;

  const subjectList = target.querySelector("#subjectList");
  const subjectSearch = target.querySelector("#subjectSearch");
  const subjectStatusFilter =
    target.querySelector("#subjectStatusFilter");
  const subjectCount = target.querySelector("#subjectCount");
  const subjectReset = target.querySelector("#subjectReset");

  const assignmentList =
    target.querySelector("#assignmentList");
  const assignmentSearch =
    target.querySelector("#assignmentSearch");
  const assignmentExamFilter =
    target.querySelector("#assignmentExamFilter");
  const assignmentClassFilter =
    target.querySelector("#assignmentClassFilter");
  const assignmentCount =
    target.querySelector("#assignmentCount");
  const assignmentReset =
    target.querySelector("#assignmentReset");


  
  function renderSubjects() {
    const query = subjectSearch.value.trim().toLowerCase();
    const status = subjectStatusFilter.value;

    const filtered = currentSubjects.filter(row => {
      const name = String(row.name || "").toLowerCase();
      const active = Number(row.is_active) === 1;

      return (
        name.includes(query) &&
        (
          status === "all" ||
          (status === "active" && active) ||
          (status === "inactive" && !active)
        )
      );
    });

    subjectCount.textContent =
      `${filtered.length} matière(s) affichée(s) sur ${currentSubjects.length}`;

    if (!filtered.length) {
      subjectList.innerHTML = `
        <p class="help">
          Aucune matière ne correspond à cette recherche.
        </p>
      `;
      return;
    }

    subjectList.innerHTML = filtered.map(row => {
      const active = Number(row.is_active) === 1;

      return `
        <article class="subject-card">

          <div class="subject-card-heading">
            <strong>${escapeHtml(row.name || "")}</strong>

            <span class="${
              active ? "subject-active" : "subject-inactive"
            }">
              ${active ? "Active" : "Désactivée"}
            </span>
          </div>

          <div class="subject-card-actions">
          <button
  type="button"
  class="secondary"
  data-action="subject-edit"
  data-id="${escapeHtml(row.id)}"
>
  Modifier l’intitulé
</button>
            <button
              type="button"
              class="secondary"
              data-action="subject-status"
              data-id="${escapeHtml(row.id)}"
              data-active="${active ? "false" : "true"}"
            >
              ${active ? "Désactiver" : "Activer"}
            </button>

            <div
              id="subjectStatusMessage${escapeHtml(row.id)}"
              class="message hidden"
              role="status"
              aria-live="polite">
            </div>
          </div>

        </article>
      `;
    }).join("");
  }

  function renderAssignments() {
    const query = assignmentSearch.value.trim().toLowerCase();
    const exam = assignmentExamFilter.value;
    const className = assignmentClassFilter.value;

    const filtered = currentAssignments.filter(row => {
      const searchable = [
        row.session_name,
        row.exam_name,
        row.class_name,
        row.subject_name,
        row.teacher_name,
        row.coefficient
      ].join(" ").toLowerCase();

      return (
        searchable.includes(query) &&
        (exam === "all" || row.exam_name === exam) &&
        (className === "all" || row.class_name === className)
      );
    });

    assignmentCount.textContent =
      `${filtered.length} attribution(s) affichée(s) sur ${currentAssignments.length}`;

    if (!filtered.length) {
      assignmentList.innerHTML = `
        <p class="help">
          Aucune attribution ne correspond à cette recherche.
        </p>
      `;
      return;
    }

    assignmentList.innerHTML = filtered.map(row => `
      <article class="assignment-card">

        <div class="assignment-card-heading">
          <strong>
  ${escapeHtml(row.subject_name || "")}
  ${Number(row.subject_active) !== 1
    ? " — Matière inactive (attribution archivée)"
    : ""}
</strong>
          ${Number(row.subject_active) === 1
  ? ""
  : '<span class="status-inactive">Matière inactive — attribution archivée</span>'}

          <span class="assignment-coefficient">
            Coefficient :
            ${escapeHtml(row.coefficient ?? "")}
          </span>
        </div>

        <div class="assignment-card-details">
          <div>
            <span class="assignment-detail-label">Session</span>
            <strong>${escapeHtml(row.session_name || "")}</strong>
          </div>

          <div>
            <span class="assignment-detail-label">Examen</span>
            <strong>${escapeHtml(row.exam_name || "")}</strong>
          </div>

          <div>
            <span class="assignment-detail-label">Classe</span>
            <strong>${escapeHtml(row.class_name || "")}</strong>
          </div>

          <div>
            <span class="assignment-detail-label">Responsable</span>
            <strong>${escapeHtml(row.teacher_name || "")}</strong>
          </div>
        </div>
            <div class="assignment-card-actions">
          <button
            type="button"
            class="secondary"
            data-action="assignment-edit"
            data-id="${escapeHtml(row.id)}"
          >
            Modifier l'attribution
          </button>
        </div>
      </article>
    `).join("");
  }

  subjectSearch.addEventListener("input", renderSubjects);
  subjectStatusFilter.addEventListener("change", renderSubjects);

  subjectReset.addEventListener("click", () => {
    subjectSearch.value = "";
    subjectStatusFilter.value = "all";
    renderSubjects();
  });

  assignmentSearch.addEventListener("input", renderAssignments);
  assignmentExamFilter.addEventListener("change", renderAssignments);
  assignmentClassFilter.addEventListener("change", renderAssignments);

  assignmentReset.addEventListener("click", () => {
    assignmentSearch.value = "";
    assignmentExamFilter.value = "all";
    assignmentClassFilter.value = "all";
    renderAssignments();
  });

  renderSubjects();
  renderAssignments();
}

      


const renderGescoRosterConflicts = items => {
  if (!Array.isArray(items) || !items.length) return "";
  return "<h4>Éléments à vérifier</h4>" + items.map(item => {
    const canLink = item.type === "homonym_link" &&
      item.localCandidateId && item.gescoStudentId && item.gescoSchoolYearId;
    return `
      <article class="candidate-card">
        <p><strong>${escapeHtml(item.studentNumber || "Matricule inconnu")}</strong> — ${escapeHtml(item.className || "")}</p>
        <p>${escapeHtml(item.reason || "Conflit")}</p>
        ${canLink ? `
          <p>Candidat local : ${escapeHtml(item.localLastName)} ${escapeHtml(item.localFirstName)} — table ${escapeHtml(item.localTableNumber || "—")}</p>
          <button type="button" class="secondary"
            data-action="gesco-roster-homonym-link"
            data-id="${escapeHtml(item.localCandidateId)}"
            data-student-id="${escapeHtml(item.gescoStudentId)}"
            data-year-id="${escapeHtml(item.gescoSchoolYearId)}">
            Vérifier et lier ce candidat
          </button>
        ` : ""}
      </article>
    `;
  }).join("");
};


async function renderCandidates(target) {
  await loadAcademicData();

  const data = await api("/api/admin/candidates");

  currentCandidates = findArray(data, ["candidates"]);

  const getValue = (row, key) => {
    const value = row[key];
    return value === null || value === undefined ? "" : String(value);
  };

  const uniqueClasses = [
    ...new Set(
      currentCandidates
        .map(row => getValue(row, "class_name"))
        .filter(Boolean)
    )
  ].sort((a, b) => a.localeCompare(b, "fr"));

  const renderCandidateCards = rows => {
    if (!rows.length) {
      return `<p class="help">Aucun candidat ne correspond à la recherche.</p>`;
    }

    return rows.map(row => {
      const sex = getValue(row, "sex");
      const active = getValue(row, "is_active");

      return `
        <article class="candidate-card">
          <div class="candidate-card-heading">
            <div>
              <strong>
                ${escapeHtml(getValue(row, "last_name"))}
                ${escapeHtml(getValue(row, "first_name"))}
              </strong>

              <p>
                ${escapeHtml(getValue(row, "class_name"))}
              </p>
            </div>

            <span class="candidate-card-table">
              Table ${escapeHtml(getValue(row, "table_number") || "—")}
            </span>
          </div>

          <div class="candidate-card-footer">
            <span>
              ${sex === "M" ? "Masculin" : sex === "F" ? "Féminin" : escapeHtml(sex || "Sexe non renseigné")}
            </span>

            
<span class="${active === "0" || active === "false" ? "candidate-inactive" : "candidate-active"}">
  ${active === "0" || active === "false" ? "Inactif" : "Actif"}
</span>
</div>


<div class="candidate-card-actions">
  <p class="help">
    Liaison GESCO :
    ${getValue(row, "gesco_student_id")
      ? "connecté (ID " + escapeHtml(getValue(row, "gesco_student_id")) + ")"
      : "non effectuée"}
  </p>
  <button
    type="button"
    class="secondary"
    data-action="candidate-gesco-link"
    data-id="${escapeHtml(getValue(row, "id"))}"
  >
    ${getValue(row, "gesco_student_id") ? "Modifier la liaison GESCO" : "Lier à GESCO"}
  </button>
  <div
    id="candidateGescoForm${escapeHtml(getValue(row, "id"))}"
    class="hidden">
  </div>
  <button
    type="button"
    class="secondary"
    data-action="candidate-edit"
    data-id="${escapeHtml(getValue(row, "id"))}"
  >
    Modifier
  </button>

  <button
    type="button"
    class="secondary"
    data-action="candidate-status"
    data-id="${escapeHtml(getValue(row, "id"))}"
    data-active="${active === "0" || active === "false" ? "true" : "false"}"
  >
    ${active === "0" || active === "false" ? "Réactiver" : "Désactiver"}
  </button>

  <div
    id="candidateStatusMessage${escapeHtml(getValue(row, "id"))}"
    class="message hidden"
    role="status"
    aria-live="polite">
  </div>

  <div
    id="candidateEditForm${escapeHtml(getValue(row, "id"))}"
    class="hidden">
  </div>
</div>

</article>

      `;
    }).join("");
  };

  target.innerHTML = `
    <h2>Gestion des candidats</h2>

    <details class="panel">
      <summary>
        <strong>Générer les listes de candidats</strong>
      </summary>

      <form id="candidateListForm">
        <label for="listSession">Session académique</label>
        <select id="listSession" required>
          ${optionsForSessions()}
        </select>

        <label for="listExam">Examen</label>
        <select id="listExam" required>
          ${optionsForExams()}
        </select>

        <label for="listClass">Classe ou série</label>
        <select id="listClass" required>
          ${optionsForClasses()}
        </select>

        <div class="action-list">
          <button
            type="button"
            data-action="generate-candidate-list"
            data-type="anonymous"
          >
            Générer la liste anonyme
          </button>

          <button
            type="button"
            class="secondary"
            data-action="generate-candidate-list"
            data-type="correspondence"
          >
            Générer la liste nominative
          </button>
        </div>
      </form>

      <div id="candidateListsOutput"></div>
    </details>

    <details class="panel">
      <summary>
        <strong>Rechercher un élève dans GESCO</strong>
      </summary>
      <p class="help">
        Recherche par matricule, nom, prénom ou classe. Les résultats viennent directement de GESCO ; la clé de connexion reste sur le serveur.
      </p>
      <form id="gescoSearchForm">
        <label for="gescoSearchQuery">Recherche GESCO</label>
        <input id="gescoSearchQuery" name="q" minlength="2" maxlength="100" required
          placeholder="Matricule, nom, prénom ou classe">
        <button type="submit" id="gescoSearchButton">Rechercher dans GESCO</button>
        <div id="gescoSearchMessage" class="message hidden" role="status" aria-live="polite"></div>
      </form>
      <div id="gescoSearchResults"></div>
      <form id="gescoRosterSyncForm">
        <label for="gescoRosterSession">Session Examens Diocésains</label>
        <select id="gescoRosterSession" name="sessionId" required>
          ${optionsForSessions()}
        </select>
        <label for="gescoRosterYear">Identifiant GESCO de l'année cible</label>
        <input id="gescoRosterYear" name="gescoSchoolYearId" inputmode="numeric" pattern="[0-9]+" required placeholder="ID de l'année scolaire suivante">
        <p class="help">Synchronise les élèves inscrits et réinscrits dans les dix classes concernées. Les candidats déjà liés sont conservés ; les homonymes et les classes non configurées seront signalés.</p>
        <button type="submit" id="gescoRosterSyncButton">Synchroniser le roster de l'année suivante</button>
        <div id="gescoRosterSyncMessage" class="message hidden" role="status" aria-live="polite"></div>
        <div id="gescoRosterSyncReport"></div>
      </form>
      <div class="actions-row">
        <button type="button" class="secondary" data-action="gesco-sync-audit">Consulter l'historique des synchronisations</button>
      </div>
      <div id="gescoSyncAuditMessage" class="message hidden" role="status" aria-live="polite"></div>
      <div id="gescoSyncAuditOutput"></div>

      <hr>
      <h3>Transférer les notes d'une séquence depuis GESCO</h3>
      <p class="help">Choisis la session, l'examen et la classe locale, charge la classe GESCO, puis indique la date réelle de l'examen. GESCO déterminera automatiquement la séquence à partir de son calendrier officiel. Seuls les bulletins publiés sont transférés ; l'aperçu ne modifie aucune note.</p>
      <form id="gescoSequenceTransferForm">
        <label for="gescoSequenceSession">Session Examens Diocésains</label>
        <select id="gescoSequenceSession" name="sessionId" required>
          ${optionsForSessions()}
        </select>
        <label for="gescoSequenceExam">Examen</label>
        <select id="gescoSequenceExam" name="examId" required>
          ${optionsForExams()}
        </select>
        <label for="gescoSequenceLocalClass">Classe locale Examens</label>
        <select id="gescoSequenceLocalClass" name="classId" required>
          <option value="">Choisir une classe</option>
          ${optionsForClasses()}
        </select>
        <label for="gescoSequenceYear">Identifiant de l'année scolaire GESCO</label>
        <div class="actions-row">
          <input id="gescoSequenceYear" name="gescoSchoolYearId" inputmode="numeric" pattern="[0-9]+" required placeholder="Identifiant de l'année GESCO">
          <button type="button" class="secondary" id="gescoSequenceLoadClasses">Charger les classes GESCO</button>
        </div>
        <label for="gescoSequenceGescoClass">Classe GESCO</label>
        <select id="gescoSequenceGescoClass" name="gescoClassGroupId" required>
          <option value="">Charger d'abord les classes GESCO</option>
        </select>
        <label for="gescoExamDate">Date réelle de l'examen</label>
        <input id="gescoExamDate" name="examDate" type="date" required>
        <div class="actions-row">
          <button type="submit" id="gescoSequencePreviewButton" name="action" value="preview">Prévisualiser le transfert</button>
          <button type="submit" id="gescoSequenceImportButton" name="action" value="import" disabled>Confirmer et importer les notes</button>
        </div>
        <div id="gescoSequenceMessage" class="message hidden" role="status" aria-live="polite"></div>
        <div id="gescoSequencePreview"></div>
      </form>
    </details>

    <details class="panel">
      <summary><strong>Transférer les résultats publiés vers GESCO</strong></summary>
      <h3>Envoyer les résultats officiels d'Examens Diocésains dans GESCO</h3>
      <p class="help">Sélectionne la publication, l'année et la classe GESCO de destination, puis choisis explicitement la séquence 4 ou 5. La transmission ne modifie pas les notes originales de GESCO : elle alimente les résultats de la séquence choisie. Le bulletin devra ensuite être recalculé et publié dans GESCO.</p>
      <form id="examensGescoExportForm">
        <label for="examensGescoExportSession">Session Examens Diocésains</label>
        <select id="examensGescoExportSession" name="sessionId" required>
          ${optionsForSessions()}
        </select>
        <label for="examensGescoExportExam">Examen</label>
        <select id="examensGescoExportExam" name="examId" required>
          ${optionsForExams()}
        </select>
        <label for="examensGescoExportLocalClass">Classe locale</label>
        <select id="examensGescoExportLocalClass" name="classId" required>
          <option value="">Choisir une classe</option>
          ${optionsForClasses()}
        </select>
        <label for="examensGescoExportYear">Identifiant de l'année scolaire GESCO</label>
        <div class="actions-row">
          <input id="examensGescoExportYear" name="gescoSchoolYearId" inputmode="numeric" pattern="[0-9]+" required placeholder="Identifiant de l'année GESCO">
          <button type="button" class="secondary" id="examensGescoExportLoadClasses">Charger les classes GESCO</button>
        </div>
        <label for="examensGescoExportClass">Classe GESCO de destination</label>
        <select id="examensGescoExportClass" name="gescoClassGroupId" required>
          <option value="">Charger d'abord les classes GESCO</option>
        </select>
        <label for="examensGescoExportSequence">Séquence de destination</label>
        <select id="examensGescoExportSequence" name="sequenceNumber" required>
          <option value="">Choisir la séquence</option>
          <option value="4">Séquence 4</option>
          <option value="5">Séquence 5</option>
        </select>
        <label for="examensGescoExportDate">Date réelle de l'examen</label>
        <input id="examensGescoExportDate" name="examDate" type="date" required>
        <div class="actions-row">
          <button type="submit" id="examensGescoExportPreviewButton" value="preview">Prévisualiser les résultats</button>
          <button type="submit" id="examensGescoExportImportButton" value="import" disabled>Confirmer et envoyer à GESCO</button>
        </div>
        <div id="examensGescoExportMessage" class="message hidden" role="status" aria-live="polite"></div>
        <div id="examensGescoExportPreview"></div>
      </form>
    </details>

    <details class="panel">
      <summary>
        <strong>Inscrire un candidat individuellement</strong>
      </summary>

      <form id="candidateForm">
        <label for="candidateSession">Session active</label>
        <select id="candidateSession" name="sessionId" required>
          ${optionsForSessions()}
        </select>

        <label for="candidateClass">Classe</label>
        <select id="candidateClass" name="classId" required>
          ${optionsForClasses()}
        </select>

        <label for="candidateLastName">Nom</label>
        <input id="candidateLastName" name="lastName"
          required minlength="2" maxlength="80">

        <label for="candidateFirstName">Prénom</label>
        <input id="candidateFirstName" name="firstName"
          required minlength="2" maxlength="100">

        <label for="candidateSex">Sexe</label>
        <select id="candidateSex" name="sex" required>
          <option value="">Choisir</option>
          <option value="M">Masculin</option>
          <option value="F">Féminin</option>
        </select>

        <button type="submit">Enregistrer le candidat</button>

        <div
          id="candidateFormMessage"
          class="message hidden"
          role="status"
          aria-live="polite">
        </div>
      </form>
    </details>

    <details class="panel">
      <summary>
        <strong>Importer plusieurs candidats (Excel)</strong>
      </summary>

      <p>
        Le fichier doit contenir trois colonnes :
        Nom, Prénom et Sexe (M ou F).
      </p>

      <form id="candidateImportForm">
        <label for="importExam">Examen</label>
        <select id="importExam" name="examId" required>
          ${optionsForExams()}
        </select>

        <label for="importClass">Classe</label>
        <select id="importClass" name="classId" required>
          <option value="">Choisir d'abord un examen</option>
        </select>

        <label for="candidateImportFile">Fichier Excel</label>
        <input
          type="file"
          id="candidateImportFile"
          accept=".xlsx,.xls"
          required
        >

        <div id="candidateImportPreview"></div>

        <button type="submit" id="candidateImportButton" disabled>
          Importer les candidats
        </button>

        <div
          id="candidateImportMessage"
          class="message hidden"
          role="status"
          aria-live="polite">
        </div>
      </form>
    </details>

    <details class="panel">
      <summary>
        <strong>
          Liste des candidats enregistrés
          (${currentCandidates.length})
        </strong>
      </summary>

      <div class="candidate-filters">
        <input
          type="search"
          id="candidateSearch"
          placeholder="Rechercher un nom, prénom ou numéro de table..."
        >

        <div class="candidate-filter-grid">
          <select id="candidateClassFilter">
            <option value="">Toutes les classes</option>
            ${uniqueClasses.map(value => `
              <option value="${escapeHtml(value)}">
                ${escapeHtml(value)}
              </option>
            `).join("")}
          </select>

          <select id="candidateSexFilter">
            <option value="">Tous les sexes</option>
            <option value="M">Masculin</option>
            <option value="F">Féminin</option>
          </select>
        </div>

        <div class="candidate-filter-result">
          <span id="candidateResultCount">
            ${currentCandidates.length} candidat(s)
          </span>

          <button type="button" id="candidateReset">
            Réinitialiser
          </button>
        </div>
      </div>

      <div class="candidate-list" id="candidateList">
        ${renderCandidateCards(currentCandidates)}
      </div>
    </details>
  `;

  updateClassOptions("listExam", "listClass");
  updateClassOptions("importExam", "importClass");

  const candidateClass = $("candidateClass");

  if (candidateClass) {
    candidateClass.innerHTML = optionsForClasses();
  }

  const searchInput = target.querySelector("#candidateSearch");
  const classFilter = target.querySelector("#candidateClassFilter");
  const sexFilter = target.querySelector("#candidateSexFilter");
  const resultCount = target.querySelector("#candidateResultCount");
  const candidateList = target.querySelector("#candidateList");
  const resetButton = target.querySelector("#candidateReset");

  const applyFilters = () => {
    const search = searchInput.value.trim().toLocaleLowerCase("fr");
    const selectedClass = classFilter.value;
    const selectedSex = sexFilter.value;

    const filtered = currentCandidates.filter(row => {
      const searchableText = [
        getValue(row, "last_name"),
        getValue(row, "first_name"),
        getValue(row, "table_number")
      ].join(" ").toLocaleLowerCase("fr");

      return (
        searchableText.includes(search) &&
        (!selectedClass || getValue(row, "class_name") === selectedClass) &&
        (!selectedSex || getValue(row, "sex") === selectedSex)
      );
    });

    candidateList.innerHTML = renderCandidateCards(filtered);

    resultCount.textContent =
      `${filtered.length} candidat(s) sur ${currentCandidates.length}`;
  };

  searchInput.addEventListener("input", applyFilters);
  classFilter.addEventListener("change", applyFilters);
  sexFilter.addEventListener("change", applyFilters);

  resetButton.addEventListener("click", () => {
    searchInput.value = "";
    classFilter.value = "";
    sexFilter.value = "";
    applyFilters();
  });

  const gescoYear = target.querySelector("#gescoSequenceYear");
  const gescoClass = target.querySelector("#gescoSequenceGescoClass");
  const loadGescoClasses = target.querySelector("#gescoSequenceLoadClasses");
  const transferPreview = target.querySelector("#gescoSequencePreview");
  const transferImport = target.querySelector("#gescoSequenceImportButton");
  const transferMessage = target.querySelector("#gescoSequenceMessage");
  const clearTransferPreview = () => {
    if (transferPreview) {
      transferPreview.innerHTML = "";
      delete transferPreview.dataset.previewToken;
    }
    if (transferImport) transferImport.disabled = true;
    if (transferMessage) transferMessage.className = "message hidden";
  };
  const transferExam = target.querySelector("#gescoSequenceExam");
  const transferLocalClass = target.querySelector("#gescoSequenceLocalClass");
  const syncTransferClasses = () => {
    if (!transferExam || !transferLocalClass) return;
    const previousClass = transferLocalClass.value;
    transferLocalClass.innerHTML = '<option value="">Choisir une classe</option>' +
      optionsForClasses(transferExam.value);
    if (previousClass && [...transferLocalClass.options].some(option => option.value === previousClass)) {
      transferLocalClass.value = previousClass;
    }
    clearTransferPreview();
  };
  syncTransferClasses();
  transferExam?.addEventListener("change", syncTransferClasses);
  target.querySelector("#gescoSequenceTransferForm")?.querySelectorAll("select, input").forEach(field => {
    field.addEventListener("change", clearTransferPreview);
  });
  gescoYear?.addEventListener("input", () => {
    if (gescoClass) gescoClass.innerHTML = "<option value=\"\">Charger d'abord les classes GESCO</option>";
    clearTransferPreview();
  });
  loadGescoClasses?.addEventListener("click", async () => {
    if (!gescoYear?.value.trim()) {
      if (transferMessage) {
        transferMessage.textContent = "Saisis d'abord l'identifiant de l'année scolaire GESCO.";
        transferMessage.className = "message error";
        transferMessage.classList.remove("hidden");
      }
      return;
    }
    loadGescoClasses.disabled = true;
    loadGescoClasses.textContent = "Chargement...";
    clearTransferPreview();
    try {
      const result = await api(`/api/admin/gesco/classes?schoolYearId=${encodeURIComponent(gescoYear.value.trim())}`);
      gescoClass.innerHTML = '<option value="">Choisir une classe GESCO</option>' +
        result.classes.map(row => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.name)} — ID ${escapeHtml(row.id)}</option>`).join("");
      if (transferMessage) {
        transferMessage.textContent = `${result.classes.length} classe(s) diocésaine(s) chargée(s) pour ${result.schoolYear.label}.`;
        transferMessage.className = "message success";
        transferMessage.classList.remove("hidden");
      }
    } catch (error) {
      if (transferMessage) {
        transferMessage.textContent = error.message || "Impossible de charger les classes GESCO.";
        transferMessage.className = "message error";
        transferMessage.classList.remove("hidden");
      }
    } finally {
      loadGescoClasses.disabled = false;
      loadGescoClasses.textContent = "Charger les classes GESCO";
    }
  });

  const exportForm = target.querySelector("#examensGescoExportForm");
  const exportYear = target.querySelector("#examensGescoExportYear");
  const exportClass = target.querySelector("#examensGescoExportClass");
  const exportLoadClasses = target.querySelector("#examensGescoExportLoadClasses");
  const exportPreview = target.querySelector("#examensGescoExportPreview");
  const exportImport = target.querySelector("#examensGescoExportImportButton");
  const exportMessage = target.querySelector("#examensGescoExportMessage");
  const clearExportPreview = () => {
    if (exportPreview) {
      exportPreview.innerHTML = "";
      delete exportPreview.dataset.previewToken;
    }
    if (exportImport) exportImport.disabled = true;
    if (exportMessage) exportMessage.className = "message hidden";
  };
  const exportExam = target.querySelector("#examensGescoExportExam");
  const exportLocalClass = target.querySelector("#examensGescoExportLocalClass");
  const syncExportClasses = () => {
    if (!exportExam || !exportLocalClass) return;
    const previous = exportLocalClass.value;
    exportLocalClass.innerHTML = '<option value="">Choisir une classe</option>' +
      optionsForClasses(exportExam.value);
    if (previous && [...exportLocalClass.options].some(option => option.value === previous)) {
      exportLocalClass.value = previous;
    }
    clearExportPreview();
  };
  syncExportClasses();
  exportExam?.addEventListener("change", syncExportClasses);
  exportForm?.querySelectorAll("select, input").forEach(field => {
    field.addEventListener("change", clearExportPreview);
  });
  exportYear?.addEventListener("input", () => {
    if (exportClass) exportClass.innerHTML = '<option value="">Charger d'abord les classes GESCO</option>';
    clearExportPreview();
  });
  exportLoadClasses?.addEventListener("click", async () => {
    if (!exportYear?.value.trim()) {
      if (exportMessage) {
        exportMessage.textContent = "Saisis d'abord l'identifiant de l'année scolaire GESCO.";
        exportMessage.className = "message error";
        exportMessage.classList.remove("hidden");
      }
      return;
    }
    exportLoadClasses.disabled = true;
    exportLoadClasses.textContent = "Chargement...";
    clearExportPreview();
    try {
      const result = await api(`/api/admin/gesco/classes?schoolYearId=${encodeURIComponent(exportYear.value.trim())}`);
      exportClass.innerHTML = '<option value="">Choisir une classe GESCO</option>' +
        result.classes.map(row => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.name)} — ID ${escapeHtml(row.id)}</option>`).join("");
      if (exportMessage) {
        exportMessage.textContent = `${result.classes.length} classe(s) diocésaine(s) chargée(s) pour ${result.schoolYear.label}.`;
        exportMessage.className = "message success";
        exportMessage.classList.remove("hidden");
      }
    } catch (error) {
      if (exportMessage) {
        exportMessage.textContent = error.message || "Impossible de charger les classes GESCO.";
        exportMessage.className = "message error";
        exportMessage.classList.remove("hidden");
      }
    } finally {
      exportLoadClasses.disabled = false;
      exportLoadClasses.textContent = "Charger les classes GESCO";
    }
  });
}

          
          
  

async function generateCandidateList(type) {
  const sessionId = $("listSession")?.value;
  const examId = $("listExam")?.value;
  const classId = $("listClass")?.value;
  const output = $("candidateListsOutput");

  if (!sessionId || !examId || !classId) {
    throw new Error(
      "Sélectionne une session, un examen et une classe."
    );
  }

  if (!output) {
    throw new Error("Zone d'affichage introuvable.");
  }

  output.innerHTML = `
    <p class="help">Génération de la liste...</p>
  `;

  const query = new URLSearchParams({
    sessionId,
    examId,
    classId,
    type
  });

  const data = await api(
    `/api/admin/candidates/lists?${query}`
  );

  const header = data.header;
  const candidates = data.candidates || [];

  if (!header || candidates.length === 0) {
    output.innerHTML = `
      <p class="help">
        ${escapeHtml(
          data.message || "Aucun candidat à afficher."
        )}
      </p>
    `;
    return;
  }

  const anonymous = type === "anonymous";

  output.innerHTML = `
    <div id="candidateListReport" class="print-report">

      <header class="statistics-header">
        <div class="statistics-institution">
          <img
            src="/logo%20cosatho.png"
            alt="Logo COSATHO"
            class="statistics-logo"
          >

          <div class="statistics-institution-name">
            <h2>DIOCÈSE DE NKONGSAMBA</h2>
            <h3>COLLÈGE SAINT THOMAS DE MANJO</h3>
          </div>
        </div>

        <hr>
      </header>

      <h2>
        ${anonymous
          ? "LISTE ANONYME DES CANDIDATS"
          : "LISTE NOMINATIVE DE CORRESPONDANCE"}
      </h2>

      <p>
        Session :
        <strong>${escapeHtml(header.sessionName)}</strong>
      </p>

      <p>
        Examen :
        <strong>${escapeHtml(header.examName)}</strong>
      </p>

      <p>
        Classe :
        <strong>${escapeHtml(header.className)}</strong>
      </p>

      <p>
        Nombre de candidats :
        <strong>${escapeHtml(header.total)}</strong>
      </p>

      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th>N°</th>
              <th>Numéro de table</th>
              ${anonymous ? "" : `
                <th>Nom</th>
                <th>Prénom</th>
              `}
            </tr>
          </thead>

          <tbody>
            ${candidates.map(candidate => `
              <tr>
                <td>${escapeHtml(candidate.order)}</td>
                <td>${escapeHtml(candidate.tableNumber)}</td>
                ${anonymous ? "" : `
                  <td>${escapeHtml(candidate.lastName)}</td>
                  <td>${escapeHtml(candidate.firstName)}</td>
                `}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>

      <p class="statistics-footer">
        Document généré par le système de gestion
        des examens diocésains.
      </p>

    </div>

    <button
      type="button"
      data-action="print-candidate-list"
    >
      Imprimer la liste
    </button>
  `;
}



// ============================================================
// TIRAGE AU SORT DES SALLES
// ============================================================

async function loadRoomDrawSessions() {
  const select = document.getElementById("roomDrawSession");

  if (!select) return;

  try {
    await loadAcademicData();

    const sessions = currentSessions || [];

    if (!sessions.length) {
      select.innerHTML = '<option value="">Aucune session disponible</option>';
      return;
    }

    select.innerHTML = `
      <option value="">Sélectionner une session</option>
      ${sessions.map(session => `
        <option value="${session.id}">
          ${escapeHtml(
            session.name ||
            session.academic_year ||
            session.year ||
            session.label ||
            String(session.id)
          )}
        </option>
      `).join("")}
    `;

    const activeSession = sessions.find(
      session => session.is_active === 1 || session.is_active === true
    );

    if (activeSession) {
      select.value = String(activeSession.id);
    }
  } catch (error) {
    console.error("Erreur de chargement des sessions :", error);
    select.innerHTML = '<option value="">Erreur de chargement</option>';
  }
}


async function renderRooms() {
  const content = document.getElementById("roomsContent");

  if (!content) return;

  content.innerHTML = `
    <div class="section-card">
      <h2>Tirage global des salles</h2>

      <p>
        Le tirage est effectué en une seule opération pour tous
        les candidats actifs de la session, tous examens et toutes classes confondus.
      </p>

      <ul>
        <li>Deux candidats du même examen ne partagent jamais un banc.</li>
        <li>Les candidats d'une même classe et d'un même examen sont autant que possible éloignés.</li>
        <li>La répartition est équilibrée entre cinq salles.</li>
        <li>Chaque salle dispose de vingt bancs de deux places.</li>
      </ul>

      <div class="form-group">
        <label for="roomDrawSession">Session académique</label>
        <select id="roomDrawSession">
          <option value="">Chargement des sessions...</option>
        </select>
      </div>

      <button
  type="button"
  class="btn btn-primary"
  data-action="generate-room-draw"
>
  Générer le tirage global
</button>
    </div>

    <div id="roomDrawHistory" class="section-card">
      <h3>Historique des tirages</h3>
      <p>Chargement...</p>
    </div>

    <div id="roomDrawDetail"></div>
  `;

  await loadRoomDrawSessions();
 await loadRoomDrawHistory();
}



async function loadRoomDrawHistory() {
  const target = $("roomDrawHistory");
  if (!target) return;

  target.innerHTML = `<p class="help">Chargement des tirages...</p>`;

  try {
    const data = await api("/api/admin/rooms/draws");

    currentRoomDraws = findArray(data, ["draws"]);

    if (!currentRoomDraws.length) {
      target.innerHTML = `
        <h3>Historique des tirages</h3>
        <p class="help">Aucun tirage n'a encore été créé.</p>
      `;
      return;
    }

    target.innerHTML = `
      <h3>Historique des tirages</h3>

      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th>N°</th>
              <th>Session</th>
              <th>Portée</th>
              <th>Candidats</th>
              <th>Statut</th>
              <th>Date de création</th>
              <th>Actions</th>
            </tr>
          </thead>

          <tbody>
            ${currentRoomDraws.map(draw => {
              const session = (currentSessions || []).find(
                row => Number(row.id) === Number(draw.session_id)
              );

              const isGlobal =
                draw.is_global === 1 ||
                draw.is_global === true;

              const exam = currentAcademicData?.exams?.find(
                row => Number(row.id) === Number(draw.exam_id)
              );

              return `
                <tr>
                  <td>${escapeHtml(draw.id)}</td>

                  <td>
                    ${escapeHtml(session?.name || draw.session_id)}
                  </td>

                  <td>
                    ${isGlobal
                      ? "Tous les examens et toutes les classes"
                      : escapeHtml(exam?.name || draw.exam_id)}
                  </td>

                  <td>
                    ${escapeHtml(draw.candidate_count ?? "—")}
                  </td>

                  <td>
                    ${draw.status === "frozen" ? "Validé" : "Brouillon"}
                  </td>

                  <td>
                    ${escapeHtml(formatDate(draw.created_at))}
                  </td>

                  <td>
                    <div class="action-buttons">
                      <button
                        type="button"
                        class="secondary"
                        onclick="viewRoomDraw(${Number(draw.id)})"
                      >
                        Consulter
                      </button>

                      <button
                        type="button"
                        class="danger"
                        onclick="deleteRoomDraw(${Number(draw.id)})"
                      >
                        Supprimer
                      </button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  } catch (error) {
    console.error("Erreur de chargement de l'historique :", error);

    target.innerHTML = `
      <h3>Historique des tirages</h3>
      <p class="help">
        Impossible de charger l'historique des tirages.
      </p>
    `;
  }
}



async function deleteRoomDraw(drawId) {
  const draw = (currentRoomDraws || []).find(
    item => Number(item.id) === Number(drawId)
  );

  if (!draw) {
    alert("Ce tirage est introuvable dans l'historique.");
    return;
  }

  const isFrozen = draw.status === "frozen";

const message = isFrozen
  ? `ATTENTION : ce tirage est déjà VALIDÉ.
Voulez-vous vraiment le supprimer ?
Cette opération est définitive.`
  : `Voulez-vous vraiment supprimer le tirage brouillon n°${drawId} ?

Cette opération est définitive.`;

if (!confirm(message)) return;

  try {
    const result = await api(
      `/api/admin/rooms/${encodeURIComponent(drawId)}`,
      {
        method: "DELETE"
      }
    );

    if (result?.error) {
      throw new Error(result.error);
    }

    if (result?.audit_warning) {
  alert(
    "Le tirage a été supprimé, mais l'enregistrement dans le journal d'audit a échoué. Vérifie les journaux du serveur."
  );
} else {
  alert(result?.message || "Tirage supprimé avec succès.");
}

    // Fermer le détail si le tirage supprimé était affiché.
    const detail = $("roomDrawDetail");

    if (detail) {
      detail.innerHTML = "";
    }

    // Actualiser automatiquement l'historique.
    await loadRoomDrawHistory();

  } catch (error) {
    console.error("Erreur suppression du tirage :", error);

    alert(
      error.message ||
      "Impossible de supprimer ce tirage."
    );
  }
}


async function generateRoomDraw() {
  const sessionId = Number($("roomDrawSession")?.value);

  if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
    throw new Error("Sélectionne une session académique valide.");
  }

  const session = (currentSessions || []).find(
    row => Number(row.id) === sessionId
  );

  if (!confirm(
    `Générer UN SEUL TIRAGE GLOBAL pour la session ` +
    `${session?.name || session?.academic_year || sessionId} ?\n\n` +
    `Tous les candidats actifs des trois examens et de toutes les classes ` +
    `seront répartis ensemble dans les cinq salles.\n\n` +
    `Cette opération créera un nouveau tirage.`
  )) {
    return;
  }
  
const button = document.querySelector(
  '[data-action="generate-room-draw"]'
);

if (button) {
  button.disabled = true;
}
  const detail = $("roomDrawDetail");

  if (detail) {
    detail.innerHTML = `
      <p class="help">Génération du tirage global en cours...</p>
    `;
  }

  try {
    const result = await api("/api/admin/rooms/draws", {
      method: "POST",
      body: JSON.stringify({ sessionId })
    });

    showMessage(
      result.message || "Tirage global généré avec succès.",
      "success"
    );

    await loadRoomDrawHistory();

    const drawId = result.draw?.id;

    if (drawId) {
      await viewRoomDraw(drawId);
    } else if (detail) {
      detail.innerHTML = `
        <p class="help">
          Le tirage global a été créé.
          Sélectionne-le dans l'historique pour afficher les placements.
        </p>
      `;
    }
  } catch (error) {
    console.error("Erreur de génération du tirage global :", error);

    showMessage(
      error.message || "Impossible de générer le tirage global.",
      "error"
    );

    throw error;
  }
  finally {
  if (button) {
    button.disabled = false;
  }
}
}


async function viewRoomDraw(drawId) {
  const target = $("roomDrawDetail");
  if (!target) return;

  target.innerHTML = `<p class="help">Chargement du plan de salle...</p>`;

  let data;

try {
  data = await api(
    `/api/admin/rooms/${encodeURIComponent(drawId)}`
  );
} catch (error) {
  console.error("Erreur de consultation du tirage :", error);

  target.innerHTML = `
    <p class="help">
      Impossible de charger le tirage.
      ${escapeHtml(error.message || String(error))}
    </p>
  `;
  return;
}

if (!data || !data.draw) {
  target.innerHTML = `
    <p class="help">
      Le tirage a été demandé, mais les données reçues sont invalides.
    </p>
  `;
  console.error("Réponse API du tirage :", data);
  return;
}

currentRoomDraw = data;

  const draw = data.draw || {};
  const session = currentSessions.find(
    row => Number(row.id) === Number(draw.session_id)
  );
  
  const rooms = Array.isArray(data.rooms) ? data.rooms : [];
  const frozen = draw.status === "frozen";

  const roomMarkup = rooms.map(room => {
    const benchesByNumber = new Map(
      (room.benches || []).map(bench => [
        Number(bench.bench_number),
        bench
      ])
    );

    const benchRows = Array.from({ length: 20 }, (_, index) => {
      const benchNumber = index + 1;
      const bench = benchesByNumber.get(benchNumber);
      const seats = new Map(
        (bench?.seats || []).map(seat => [
          Number(seat.seat_number),
          seat
        ])
      );

      const seatCell = seatNumber => {
        const candidate = seats.get(seatNumber);
        if (!candidate) {
          return `<td class="room-empty-seat">Place libre</td>`;
        }

        return `
          <td>
            <strong>Table ${escapeHtml(candidate.table_number)}</strong><br>
            ${escapeHtml(candidate.last_name)} ${escapeHtml(candidate.first_name)}<br>
            <small>
  ${escapeHtml(candidate.exam_name || candidate.exam_code || "Examen non précisé")}
  — ${escapeHtml(candidate.class_code || candidate.class_name || "Classe non précisée")}
</small>
          </td>
        `;
      };

      return `
        <tr>
          <th>${benchNumber}</th>
          ${seatCell(1)}
          ${seatCell(2)}
        </tr>
      `;
    }).join("");

    return `
      <section class="room-print-section">
        <h3>SALLE ${escapeHtml(room.room_number)}</h3>
        <p>
          Candidats : ${escapeHtml(room.candidate_count ?? 0)}
          — Bancs occupés : ${escapeHtml(room.bench_count ?? 0)}
        </p>

        <div class="table-container">
          <table>
            <thead>
              <tr>
                <th>Banc</th>
                <th>Place 1</th>
                <th>Place 2</th>
              </tr>
            </thead>
            <tbody>${benchRows}</tbody>
          </table>
        </div>
      </section>
    `;
  }).join("");

  target.innerHTML = `
    <div class="action-list">
      <h3>Détail du tirage n° ${escapeHtml(draw.id)}</h3>
      <span>${frozen ? "Tirage validé définitivement" : "Tirage en brouillon"}</span>
    </div>

    <p>
      Session : <strong>${escapeHtml(session?.name || draw.session_id || "—")}</strong><br>
      Portée : <strong>Tous les examens et toutes les classes</strong><br>
      Candidats : <strong>${escapeHtml(data.candidate_count ?? 0)}</strong><br>
      Places libres : <strong>${escapeHtml(data.empty_seats ?? 0)}</strong>
    </p>

    <div class="action-list">
      <button
        type="button"
        class="secondary"
        data-action="print-room-draw"
      >
        Imprimer les cinq salles
      </button>

      ${frozen ? `
        <strong>Ce tirage est verrouillé.</strong>
      ` : `
        <button
          type="button"
          data-action="freeze-room-draw"
          data-id="${escapeHtml(draw.id)}"
        >
          Valider définitivement le tirage
        </button>
      `}
    </div>

    <div id="roomDrawReport" class="print-report">
      <header class="statistics-header">
        <div class="statistics-institution">
          <img
            src="/logo%20cosatho.png"
            alt="Logo COSATHO"
            class="statistics-logo"
          >
          <div class="statistics-institution-name">
            <h2>DIOCÈSE DE NKONGSAMBA</h2>
            <h3>COLLÈGE SAINT THOMAS DE MANJO</h3>
          </div>
        </div>
        <hr>
      </header>

      <h2>PLAN GLOBAL DE RÉPARTITION DES CANDIDATS</h2>
      <p>Session : ${escapeHtml(session?.name || draw.session_id || "—")}</p>
      <p>Portée : Tous les examens et toutes les classes</p>
      <p>
        Tirage n° ${escapeHtml(draw.id)}
        — ${frozen ? "VALIDÉ" : "BROUILLON"}
      </p>
      <p>
        Nombre de candidats : ${escapeHtml(data.candidate_count ?? 0)}
        — Places libres : ${escapeHtml(data.empty_seats ?? 0)}
      </p>

      ${roomMarkup}

      <p class="statistics-footer">
        Document généré par le système de gestion des examens diocésains.
      </p>
    </div>
  `;
}




async function freezeRoomDraw(drawId) {
  if (!confirm(
    "Confirmer la VALIDATION DÉFINITIVE du tirage global ?\n\n" +
    "Tous les candidats des trois examens et de toutes les classes " +
    "seront concernés.\n\n" +
    "Après validation, le tirage sera verrouillé."
  )) {
    return;
  }

  const button = document.querySelector(
    `[data-action="freeze-room-draw"][data-id="${Number(drawId)}"]`
  );

  if (button) {
    button.disabled = true;
  }

  try {
    const result = await api(
      `/api/admin/rooms/${encodeURIComponent(drawId)}/freeze`,
      { method: "POST" }
    );

    showMessage(
      result.message || "Le tirage global a été validé définitivement.",
      "success"
    );

    await loadRoomDrawHistory();
    await viewRoomDraw(drawId);
  } catch (error) {
    console.error("Erreur de validation du tirage :", error);

    showMessage(
      error.message || "Impossible de valider le tirage.",
      "error"
    );
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

async function renderDeadlines(target) {
  await loadAcademicData();

  const data = await api("/api/admin/deadlines");

  currentDeadlines = findArray(data, ["deadlines"]);

  target.innerHTML = `
    <h3>Créer ou modifier une échéance</h3>

    <form id="deadlineForm">
      <label for="deadlineSession">Session active</label>

      <select
        id="deadlineSession"
        name="sessionId"
        required
      >
        ${optionsForSessions()}
      </select>

      <label for="deadlineExam">Examen</label>

      <select
        id="deadlineExam"
        name="examId"
        required
      >
        ${optionsForExams()}
      </select>

      <label for="deadlineClass">Classe</label>

      <select
        id="deadlineClass"
        name="classId"
        required
      >
        ${optionsForClasses()}
      </select>

      <label for="deadlineOpen">
        Date et heure d'ouverture
      </label>

      <input
        id="deadlineOpen"
        name="opensAt"
        type="datetime-local"
        required
      >

      <label for="deadlineClose">
        Date et heure de fermeture
      </label>

      <input
        id="deadlineClose"
        name="closesAt"
        type="datetime-local"
        required
      >

      <label for="deadlineReason">
        Motif (5 à 500 caractères)
      </label>

      <textarea
        id="deadlineReason"
        name="reason"
        required
        minlength="5"
        maxlength="500"
      ></textarea>

      <button type="submit">Enregistrer l'échéance</button>

      <div
        id="deadlineFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>

    <h3>Échéances enregistrées</h3>

    <div class="deadline-filters">
      <input
        type="search"
        id="deadlineSearch"
        placeholder="Rechercher une session, classe ou examen..."
        aria-label="Rechercher une échéance"
      >

      <select id="deadlineExamFilter">
        <option value="all">Tous les examens</option>
        ${[...new Set(
          currentDeadlines.map(row => row.exam_name).filter(Boolean)
        )].map(value => `
          <option value="${escapeHtml(value)}">
            ${escapeHtml(value)}
          </option>
        `).join("")}
      </select>

      <select id="deadlineStatusFilter">
        <option value="all">Tous les statuts</option>
        <option value="active">Échéances actives</option>
        <option value="inactive">Échéances inactives</option>
      </select>

      <div class="deadline-filter-result">
        <span id="deadlineCount"></span>

        <button
          type="button"
          class="secondary"
          id="deadlineFilterReset">
          Réinitialiser
        </button>
      </div>
    </div>

    <div id="deadlineList" class="deadline-list"></div>

    <h3>Prolongation individuelle</h3>

    <form id="extensionForm">
      <label for="extensionAssignment">
        Attribution concernée
      </label>

      <select
        id="extensionAssignment"
        name="assignmentId"
        required
      >
        ${selectOptions(
  currentAssignments.filter(row => Number(row.subject_active) === 1),
  "id",
  row =>
    `${row.teacher_name} — ${row.class_name} — ${row.subject_name}`
)}
      </select>

      <label for="extensionDate">
        Nouvelle date de fermeture
      </label>

      <input
        id="extensionDate"
        name="newClosingAt"
        type="datetime-local"
        required
      >

      <label for="extensionReason">
        Motif (5 à 500 caractères)
      </label>

      <textarea
        id="extensionReason"
        name="reason"
        required
        minlength="5"
        maxlength="500"
      ></textarea>

      <button type="submit">Accorder la prolongation</button>

      <div
        id="extensionFormMessage"
        class="message hidden"
        role="status"
        aria-live="polite">
      </div>
    </form>
  `;
  // Garde les classes cohérentes avec l'examen sélectionné.
  const deadlineExamSelect =
    target.querySelector("#deadlineExam");
  const deadlineClassSelect =
    target.querySelector("#deadlineClass");

  function syncDeadlineClasses() {
    const selectedClass = deadlineClassSelect.value;

    deadlineClassSelect.innerHTML =
      optionsForClasses(deadlineExamSelect.value);

    if (
      selectedClass &&
      [...deadlineClassSelect.options].some(
        option => option.value === selectedClass
      )
    ) {
      deadlineClassSelect.value = selectedClass;
    }
  }

  syncDeadlineClasses();

  deadlineExamSelect.addEventListener(
    "change",
    syncDeadlineClasses
  );
  
  const deadlineSearch =
    target.querySelector("#deadlineSearch");

  const deadlineExamFilter =
    target.querySelector("#deadlineExamFilter");

  const deadlineStatusFilter =
    target.querySelector("#deadlineStatusFilter");

  const deadlineList =
    target.querySelector("#deadlineList");

  const deadlineCount =
    target.querySelector("#deadlineCount");

  const deadlineFilterReset =
    target.querySelector("#deadlineFilterReset");

  function renderDeadlineCards() {
    const query = deadlineSearch.value.trim().toLowerCase();
    const exam = deadlineExamFilter.value;
    const status = deadlineStatusFilter.value;

    const filtered = currentDeadlines.filter(row => {
      const searchable = [
        row.session_name,
        row.exam_name,
        row.class_name,
        row.opens_at,
        row.closes_at
      ].join(" ").toLowerCase();

      const active = Number(row.is_active) === 1;

      return (
        searchable.includes(query) &&
        (exam === "all" || row.exam_name === exam) &&
        (
          status === "all" ||
          (status === "active" && active) ||
          (status === "inactive" && !active)
        )
      );
    });

    deadlineCount.textContent =
      `${filtered.length} échéance(s) affichée(s) sur ${currentDeadlines.length}`;

    if (!filtered.length) {
      deadlineList.innerHTML = `
        <p class="help">
          Aucune échéance ne correspond à cette recherche.
        </p>
      `;
      return;
    }

    deadlineList.innerHTML = filtered.map(row => {
      const active = Number(row.is_active) === 1;

      return `
        <article class="deadline-card">

          <div class="deadline-card-heading">
            <strong>${escapeHtml(row.class_name || "")}</strong>

            <span class="${
              active ? "deadline-active" : "deadline-inactive"
            }">
              ${active ? "Active" : "Inactive"}
            </span>
          </div>

          <div class="deadline-card-details">

            <div>
              <span class="deadline-detail-label">Session</span>
              <strong>${escapeHtml(row.session_name || "")}</strong>
            </div>

            <div>
              <span class="deadline-detail-label">Examen</span>
              <strong>${escapeHtml(row.exam_name || "")}</strong>
            </div>

            <div>
              <span class="deadline-detail-label">Ouverture</span>
              <strong>${escapeHtml(row.opens_at || "")}</strong>
            </div>

            <div>
              <span class="deadline-detail-label">Fermeture</span>
              <strong>${escapeHtml(row.closes_at || "")}</strong>
            </div>

          </div>

        </article>
      `;
    }).join("");
  }

  deadlineSearch.addEventListener(
    "input",
    renderDeadlineCards
  );

  deadlineExamFilter.addEventListener(
    "change",
    renderDeadlineCards
  );

  deadlineStatusFilter.addEventListener(
    "change",
    renderDeadlineCards
  );

  deadlineFilterReset.addEventListener("click", () => {
    deadlineSearch.value = "";
    deadlineExamFilter.value = "all";
    deadlineStatusFilter.value = "all";

    renderDeadlineCards();
  });

  renderDeadlineCards();
}

  
  



async function renderProgress(target, showDetails = true) {
  const data = await api("/api/admin/progress");

  const assignments = findArray(
    data,
    ["assignments", "progress"]
  );

  const totals = data.totals || data.summary || {};

  const summary = Object.entries(totals).map(
    ([key, value]) => ({
      label: fieldLabels[key] || ({
        assignment: "Nombre d'attributions",
        assignments: "Nombre d'attributions",
        expected_marks: "Notes attendues",
        entered_marks: "Notes saisies",
        missing_marks: "Notes manquantes",
        progress_percentage: "Pourcentage de progression"
      }[key] || key),
      value
    })
  );

  const getValue = (row, key) => {
    const value = row[key];
    return value === null || value === undefined || value === ""
      ? "Non renseigné"
      : String(value);
  };

  const getNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };

  const uniqueValues = key => [
    ...new Set(
      assignments
        .map(row => getValue(row, key))
        .filter(value => value !== "Non renseigné")
    )
  ].sort((a, b) => a.localeCompare(b, "fr"));

  const renderAssignmentCards = rows => {
    if (!rows.length) {
      return `<p class="help">Aucune attribution ne correspond à votre recherche.</p>`;
    }

    return rows.map(row => {
      const expected = getNumber(row.expected_marks);
      const entered = getNumber(row.entered_marks);
      const missing = getNumber(row.missing_marks);

      const percentage = Math.max(
        0,
        Math.min(100, getNumber(row.progress_percentage))
      );

      return `
        <article class="progress-card">
          <div class="progress-card-heading">
            <div>
              <strong>
                ${escapeHtml(getValue(row, "exam_name"))}
                — ${escapeHtml(getValue(row, "class_name"))}
              </strong>

              <p>
                ${escapeHtml(getValue(row, "subject_name"))}
              </p>
            </div>

            <span class="progress-card-percent">
              ${percentage} %
            </span>
          </div>

          <div class="progress-card-teacher">
            Enseignant :
            ${escapeHtml(getValue(row, "teacher_name"))}
          </div>

          <div class="progress-card-bar">
            <div style="width: ${percentage}%"></div>
          </div>

          <div class="progress-card-stats">
            <span>${entered} / ${expected} notes saisies</span>
            <span>${missing} restantes</span>
          </div>

          <div class="progress-card-footer">
            <span>
  ${escapeHtml(({
    non_configurée: "Non configurée",
    désactivée: "Désactivée",
    dates_invalides: "Dates invalides",
    à_venir: "À venir",
    ouverte: "Ouverte",
    fermée: "Fermée"
  })[row.deadline_status] || "Non renseignée")}
</span>

            <span>
              Clôture :
              ${escapeHtml(getValue(row, "effective_closing_at"))}
            </span>
          </div>
        </article>
      `;
    }).join("");
  };

  target.innerHTML = `
    <h3>Synthèse</h3>

    ${renderCards(summary)}

    ${showDetails ? `
      <h3>Détail des attributions</h3>

      <div class="progress-filters">

        <input
          type="search"
          id="progressSearch"
          placeholder="Rechercher une matière ou un enseignant..."
        >

        <div class="progress-filter-grid">
          <select id="progressExamFilter">
            <option value="">Tous les examens</option>
            ${uniqueValues("exam_name").map(value => `
              <option value="${escapeHtml(value)}">
                ${escapeHtml(value)}
              </option>
            `).join("")}
          </select>

          <select id="progressClassFilter">
            <option value="">Toutes les classes</option>
            ${uniqueValues("class_name").map(value => `
              <option value="${escapeHtml(value)}">
                ${escapeHtml(value)}
              </option>
            `).join("")}
          </select>
        </div>

        <select id="progressTeacherFilter">
          <option value="">Tous les enseignants</option>
          ${uniqueValues("teacher_name").map(value => `
            <option value="${escapeHtml(value)}">
              ${escapeHtml(value)}
            </option>
          `).join("")}
        </select>

        <div class="progress-filter-result">
          <span id="progressResultCount">
            ${assignments.length} attribution(s)
          </span>

          <button type="button" id="progressReset">
            Réinitialiser
          </button>
        </div>
      </div>

      <div class="progress-list" id="progressList">
        ${renderAssignmentCards(assignments)}
      </div>
    ` : ""}
  `;

  if (!showDetails) return;

  const searchInput = target.querySelector("#progressSearch");
  const examFilter = target.querySelector("#progressExamFilter");
  const classFilter = target.querySelector("#progressClassFilter");
  const teacherFilter = target.querySelector("#progressTeacherFilter");
  const resultCount = target.querySelector("#progressResultCount");
  const progressList = target.querySelector("#progressList");
  const resetButton = target.querySelector("#progressReset");

  const applyFilters = () => {
    const search = searchInput.value.trim().toLocaleLowerCase("fr");
    const exam = examFilter.value;
    const selectedClass = classFilter.value;
    const teacher = teacherFilter.value;

    const filtered = assignments.filter(row => {
      const searchableText = [
        getValue(row, "subject_name"),
        getValue(row, "teacher_name")
      ].join(" ").toLocaleLowerCase("fr");

      return (
        searchableText.includes(search) &&
        (!exam || getValue(row, "exam_name") === exam) &&
        (!selectedClass || getValue(row, "class_name") === selectedClass) &&
        (!teacher || getValue(row, "teacher_name") === teacher)
      );
    });

    progressList.innerHTML = renderAssignmentCards(filtered);

    resultCount.textContent =
      `${filtered.length} attribution(s) sur ${assignments.length}`;
  };

  searchInput.addEventListener("input", applyFilters);
  examFilter.addEventListener("change", applyFilters);
  classFilter.addEventListener("change", applyFilters);
  teacherFilter.addEventListener("change", applyFilters);

  resetButton.addEventListener("click", () => {
    searchInput.value = "";
    examFilter.value = "";
    classFilter.value = "";
    teacherFilter.value = "";
    applyFilters();
  });
}

              
      



async function renderAdminCorrections(target) {
  const data = await api("/api/admin/correction-requests");

  const requests = findArray(
    data,
    ["requests", "corrections"]
  );

  target.innerHTML = `
    <h3>Demandes de correction</h3>

    ${renderTable(requests, [
      "id",
      "table_number",
      "subject_name",
      "old_score",
      "proposed_score",
      "reason",
      "status"
    ])}

    ${requests
      .filter(row => row.status === "pending")
      .map(row => `
        <div class="action-list">
          <strong>Demande #${escapeHtml(row.id)}</strong>

          <button
            type="button"
            data-action="review-correction"
            data-id="${escapeHtml(row.id)}"
            data-decision="approved"
          >
            Approuver
          </button>

          <button
            type="button"
            class="secondary"
            data-action="review-correction"
            data-id="${escapeHtml(row.id)}"
            data-decision="rejected"
          >
            Rejeter
          </button>

          <div
            id="correctionReviewMessage${escapeHtml(row.id)}"
            class="message hidden"
            role="status"
            aria-live="polite">
          </div>
        </div>
      `).join("")}
  `;
}


function resultFilterForm() {
  return `
    <form id="resultFilterForm">
      <label for="resultSession">Session</label>

      <select
        id="resultSession"
        name="sessionId"
        required
      >
        ${optionsForSessions()}
      </select>

      <label for="resultExam">Examen</label>

      <select
        id="resultExam"
        name="examId"
        required
      >
        ${optionsForExams()}
      </select>

      <label for="resultClass">Classe</label>

      <select
        id="resultClass"
        name="classId"
        required
      >
        ${optionsForClasses()}
      </select>

      <button type="submit">Consulter les résultats</button>
    </form>
  `;
}

async function renderResults(target) {
  await loadAcademicData();

  target.innerHTML = `
    <h3>Choisir une classe</h3>

    ${resultFilterForm()}

    <div id="resultOutput">
      <p class="help">
        Sélectionne une session, un examen et une classe.
      </p>
    </div>
  `;
    updateClassOptions("resultExam", "resultClass");

  if (currentResultFilters) {
    $("resultSession").value =
      currentResultFilters.sessionId;

    $("resultExam").value =
      currentResultFilters.examId;

    updateClassOptions("resultExam", "resultClass");

    $("resultClass").value =
      currentResultFilters.classId;

    await fetchResults(currentResultFilters);
  }
}

function updateClassOptions(examSelectId, classSelectId) {
  const examId = $(examSelectId)?.value || "";
  const select = $(classSelectId);

  if (!select) return;

  const previousValue = select.value;

  select.innerHTML = `
    ${examSelectId === "statisticsExam"
      ? '<option value="">Toutes les classes</option>'
      : ""}
    ${optionsForClasses(examId)}
  `;

  if (
    previousValue &&
    [...select.options].some(
      option => option.value === previousValue
    )
  ) {
    select.value = previousValue;
  }
}



        

function renderPrintableResults(data) {
  const results = data.results || [];
  const assignments = data.assignments || [];

  // Normaliser les décisions pour reconnaître les variantes accentuées.
  const normalizeDecision = value =>
    String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase();

  // Garder uniquement les candidats ayant une moyenne valide.
  const classifiedResults = results
    .filter(candidate => {
      const decision = normalizeDecision(candidate.decision);

      return (
        decision !== "NON CLASSE" &&
        candidate.average !== null &&
        candidate.average !== undefined &&
        candidate.average !== "" &&
        Number.isFinite(Number(candidate.average))
      );
    })
    // Ordre de mérite : moyenne décroissante.
    .sort((a, b) => {
      const averageDifference =
        Number(b.average) - Number(a.average);

      if (averageDifference !== 0) {
        return averageDifference;
      }

      // En cas d'égalité, départager par le rang.
      const rankA = Number(a.rank);
      const rankB = Number(b.rank);

      if (Number.isFinite(rankA) && Number.isFinite(rankB)) {
        return rankA - rankB;
      }

      if (Number.isFinite(rankA)) return -1;
      if (Number.isFinite(rankB)) return 1;

      return 0;
    });

  const firstCandidateWithMarks = classifiedResults.find(
    candidate =>
      Array.isArray(candidate.marks) &&
      candidate.marks.length > 0
  );

  const historicalMarks = firstCandidateWithMarks
    ? firstCandidateWithMarks.marks
    : [];

  const subjects = historicalMarks.length
    ? historicalMarks.map(mark => ({
        id: Number(mark.assignmentId),
        name: mark.subjectName,
        coefficient: mark.coefficient
      }))
    : assignments.map(assignment => ({
        id: Number(assignment.id),
        name: assignment.subject_name,
        coefficient: assignment.coefficient
      }));

  if (!subjects.length || !classifiedResults.length) {
    return `
      <p class="help">
        Aucun candidat classé avec des matières disponibles
        pour l'impression.
      </p>
    `;
  }

  return `
    <section class="print-results-sheet">

      <h3>RELEVÉ COLLECTIF DES RÉSULTATS</h3>

      <div class="print-results-information">
        <p>
          <strong>Session :</strong>
          ${escapeHtml(data.academicClass?.session_name || "")}
        </p>
        <p>
          <strong>Examen :</strong>
          ${escapeHtml(data.academicClass?.exam_name || "")}
        </p>
        <p>
          <strong>Classe :</strong>
          ${escapeHtml(data.academicClass?.name || "")}
        </p>
      </div>

      <div class="print-results-table-container">
        <table class="print-results-table">
          <thead>
            <tr>
              <th rowspan="2">N°</th>
              <th rowspan="2">Nom et prénom</th>

              ${subjects.map(subject => `
                <th>${escapeHtml(subject.name || "")}</th>
              `).join("")}

              <th rowspan="2">Moyenne</th>
              <th rowspan="2">Rang</th>
              <th rowspan="2">Décision</th>
            </tr>

            <tr>
              ${subjects.map(subject => `
                <th>
                  /20<br>
                  <small>
                    Coef. ${escapeHtml(subject.coefficient ?? "—")}
                  </small>
                </th>
              `).join("")}
            </tr>
          </thead>

          <tbody>
            ${classifiedResults.map(candidate => {
              const marks = candidate.marks || [];

              return `
                <tr>
                  <td>
                    ${escapeHtml(candidate.tableNumber ?? "—")}
                  </td>

                  <td class="print-candidate-name">
                    ${escapeHtml(candidate.lastName || "")}
                    ${escapeHtml(candidate.firstName || "")}
                  </td>

                  ${subjects.map(subject => {
                    const mark = marks.find(item =>
                      Number(item.assignmentId) === subject.id
                    );

                    return `
                      <td>
                        ${
                          mark &&
                          mark.score !== null &&
                          mark.score !== undefined &&
                          Number.isFinite(Number(mark.score))
                            ? escapeHtml(formatValue("average", mark.score))
                            : "—"
                        }
                      </td>
                    `;
                  }).join("")}

                  <td>
                    ${escapeHtml(formatValue("average", candidate.average))}
                  </td>

                  <td>${escapeHtml(candidate.rank ?? "—")}</td>

                  <td>${escapeHtml(candidate.decision || "—")}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>

      <div class="print-results-summary">
        <p>Candidats classés : ${classifiedResults.length}</p>
        <p>Admis : ${escapeHtml(data.summary?.admitted ?? 0)}</p>
        <p>Échoués : ${escapeHtml(data.summary?.failed ?? 0)}</p>
      </div>

      <div class="print-results-signatures">
        <div>Le Responsable des examens</div>
        <div>Le Chef d'établissement</div>
      </div>

    </section>
  `;
}

      

  
        


async function fetchResults(filters) {
  const output = $("resultOutput");
  if (!output) return;

  output.innerHTML = `
    <p class="help">Chargement des résultats...</p>
  `;

  try {
    const query = new URLSearchParams(filters);

    const data = await api(
      `/api/admin/results?${query}`
    );

    currentResults = data;
    currentResultFilters = filters;

    const summary = data.summary || {};
    const publication = data.publication;
    const results = data.results || [];

    const resultCards = [
      ["Candidats", summary.totalCandidates ?? 0],
      ["Classés", summary.classified ?? 0],
      ["Non classés", summary.notClassified ?? 0],
      ["Admis", summary.admitted ?? 0],
      ["Ayant échoué", summary.failed ?? 0],
      ["Matières", summary.totalSubjects ?? 0],
      ["Total coefficients", summary.totalCoefficient ?? 0]
    ];

    const resultRows = results.map(row => {
      const decision = String(row.decision || "").toUpperCase();

      let decisionClass = "result-decision-neutral";

      if (decision === "ADMIS") {
        decisionClass = "result-decision-admitted";
      } else if (decision === "ÉCHOUE" || decision === "ECHOUE") {
        decisionClass = "result-decision-failed";
      } else if (decision === "NON CLASSÉ" || decision === "NON CLASSE") {
        decisionClass = "result-decision-unclassified";
      }

      return `
        <article class="result-card">
          <div class="result-card-header">
            <div>
              <strong>${escapeHtml(row.lastName || "")}
                ${escapeHtml(row.firstName || "")}
              </strong>
              <span class="result-candidate-number">
                N° ${escapeHtml(row.tableNumber ?? "—")}
              </span>
            </div>

            <span class="result-decision ${decisionClass}">
              ${escapeHtml(row.decision || "—")}
            </span>
          </div>

          <div class="result-card-details">
            <div>
              <span>Moyenne</span>
              <strong>${escapeHtml(formatValue("average", row.average))}</strong>
            </div>

            <div>
              <span>Rang</span>
              <strong>${escapeHtml(row.rank ?? "—")}</strong>
            </div>

            <div>
              <span>Sexe</span>
              <strong>${escapeHtml(row.sex || "—")}</strong>
            </div>

            <div>
              <span>Matières manquantes</span>
              <strong>${escapeHtml(row.missingCount ?? 0)}</strong>
            </div>
          </div>
        </article>
      `;
    }).join("");

    output.innerHTML = `
      <div id="resultsReport" class="print-report">

        <header class="statistics-header">
          <div class="statistics-institution">
            <img
              src="/logo%20cosatho.png"
              alt="Logo du Collège Saint Thomas de Manjo"
              class="statistics-logo"
            >

            <div class="statistics-institution-name">
              <h2>DIOCÈSE DE NKONGSAMBA</h2>
              <h3>COLLÈGE SAINT THOMAS DE MANJO</h3>
            </div>
          </div>
          <hr>
        </header>

        <h3>Synthèse des résultats</h3>

        <div class="results-summary-grid">
          ${resultCards.map(([label, value]) => `
            <div class="results-summary-card">
              <span>${escapeHtml(label)}</span>
              <strong>${escapeHtml(value)}</strong>
            </div>
          `).join("")}
        </div>

        <section class="results-publication-status">
          <h3>État de la publication</h3>

          ${publication ? `
            <p>
              Publication n°
              <strong>${escapeHtml(publication.publicationNumber)}</strong>
            </p>
            <p>
              Date :
              ${escapeHtml(formatDate(publication.publishedAt))}
            </p>
            <p>${escapeHtml(publication.reason || "")}</p>
          ` : `
            <p class="help">
              Ces résultats ne sont pas encore publiés officiellement.
            </p>
          `}
        </section>

        <button
          type="button"
          class="secondary"
          data-action="print-results"
        >
          Imprimer les résultats
        </button>

        <h3>Résultats individuels</h3>

<div class="results-individual-list no-print">
  ${resultRows || `
    <p class="help">Aucun résultat individuel disponible.</p>
  `}
</div>

<div class="results-print-table">
  ${renderPrintableResults(data)}
</div>

        <section class="results-publication-form">
          <h3>Publication officielle</h3>

          <form id="publishForm">
            <label for="publishReason">
              Motif de publication ou republication
            </label>

            <textarea
              id="publishReason"
              name="reason"
              required
              minlength="3"
              maxlength="500"
            ></textarea>

            <button type="submit">
              ${publication
                ? "Republier les résultats"
                : "Publier les résultats"}
            </button>

            <div
              id="publishFormMessage"
              class="message hidden"
              role="status"
              aria-live="polite"
            ></div>
          </form>
        </section>

        <section class="results-history">
          <h3>Historique des publications</h3>

          <button
            type="button"
            class="secondary"
            data-action="load-history"
          >
            Consulter l'historique
          </button>

          <div id="publicationHistory"></div>
        </section>

      </div>
    `;

  } catch (error) {
    console.error("Erreur de consultation des résultats :", error);

    output.innerHTML = `
      <p class="help">
        Impossible de charger les résultats :
        ${escapeHtml(error.message || "Erreur inconnue.")}
      </p>
    `;
  }
}
  

async function renderStatistics(target) {
  await loadAcademicData();

  target.innerHTML = `
    <h3>Filtres des statistiques</h3>

    <form id="statisticsFilterForm">
      <label for="statisticsSession">
        Session académique
      </label>

      <select
        id="statisticsSession"
        name="sessionId"
        required
      >
        ${optionsForSessions()}
      </select>

      <label for="statisticsExam">Examen</label>

      <select
        id="statisticsExam"
        name="examId"
      >
        <option value="">Tous les examens</option>
        ${optionsForExams()}
      </select>

      <label for="statisticsClass">Classe</label>

      <select
        id="statisticsClass"
        name="classId"
      >
        <option value="">Toutes les classes</option>
        ${optionsForClasses()}
      </select>

      <label for="statisticsSex">Sexe</label>

      <select
        id="statisticsSex"
        name="sex"
      >
        <option value="">Garçons et filles</option>
        <option value="M">Masculin</option>
        <option value="F">Féminin</option>
      </select>

      <button type="submit">
        Afficher les statistiques
      </button>
    </form>

    <div id="statisticsOutput">
      <p class="help">
        Chargement des statistiques...
      </p>
    </div>
  `;

  const activeSession = currentSessions.find(
    row => Number(row.is_active) === 1
  );

  if (activeSession) {
    $("statisticsSession").value = activeSession.id;
  }

  await fetchStatistics();
}

async function fetchStatistics() {
  const output = $("statisticsOutput");
  if (!output) return;

  output.innerHTML = `
    <p class="help">Calcul des statistiques...</p>
  `;

  const filters = {
    sessionId: $("statisticsSession")?.value || "",
    examId: $("statisticsExam")?.value || "",
    classId: $("statisticsClass")?.value || "",
    sex: $("statisticsSex")?.value || ""
  };

  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (value) {
      query.set(key, value);
    }
  }

  const data = await api(
    `/api/admin/statistics?${query.toString()}`
  );

  currentStatistics = data;

  const totals = data.totals || {};
  const options = data.options || {};
  const responseFilters = data.filters || {};

  const sessions = Array.isArray(options.sessions)
    ? options.sessions
    : [];

  const selectedSession = sessions.find(
    row => Number(row.id) === Number(responseFilters.sessionId)
  );

  const percentage = value =>
    value === null || value === undefined
      ? "—"
      : `${Number(value).toFixed(2)} %`;

  const generationDate = new Date().toLocaleString("fr-FR");

  output.innerHTML = `
    <div id="statisticsReport">

<header class="statistics-header">

  <div class="statistics-institution">

    <img
      src="/logo%20cosatho.png"
      alt="Logo du Collège Saint Thomas de Manjo"
      class="statistics-logo"
    >

    <div class="statistics-institution-name">
      <h2>DIOCÈSE DE NKONGSAMBA</h2>
      <h3>COLLÈGE SAINT THOMAS DE MANJO</h3>
    </div>

  </div>

  <hr>
      
        <h2>RAPPORT STATISTIQUE</h2>
        <h3>DES EXAMENS DIOCÉSAINS</h3>

        <p>
          Année académique :
          <strong>
            ${escapeHtml(selectedSession?.name || "—")}
          </strong>
        </p>

        <p>
          Date de génération :
          ${escapeHtml(generationDate)}
        </p>

        <hr>
      </header>

      <h3>Paramètres du rapport</h3>

      <p>
        Examen :
        ${escapeHtml(
          $("statisticsExam")?.selectedOptions[0]?.textContent ||
          "Tous les examens"
        )}
      </p>

      <p>
        Classe :
        ${escapeHtml(
          $("statisticsClass")?.selectedOptions[0]?.textContent ||
          "Toutes les classes"
        )}
      </p>

      <p>
        Sexe :
        ${escapeHtml(
          $("statisticsSex")?.selectedOptions[0]?.textContent ||
          "Garçons et filles"
        )}
      </p>

      <h3>Synthèse générale</h3>

      ${renderCards([
        { label: "Candidats", value: totals.candidates },
        { label: "Classés", value: totals.classified },
        { label: "Admis", value: totals.admitted },
        { label: "Ayant échoué", value: totals.failed },
        { label: "Non classés", value: totals.notClassified },
        {
          label: "Moyenne générale",
          value: totals.average === null ||
            totals.average === undefined
            ? "—"
            : Number(totals.average).toFixed(2)
        },
        {
          label: "Taux de réussite",
          value: percentage(totals.successRate)
        },
        {
          label: "Taux d'échec",
          value: percentage(totals.failureRate)
        }
      ])}

      <h3>Statistiques par examen</h3>
      ${renderStatisticsTable(data.byExam)}

      <h3>Statistiques par classe</h3>
      ${renderStatisticsTable(data.byClass)}

      <h3>Statistiques par série</h3>
      ${renderStatisticsTable(data.bySeries)}

      <h3>Statistiques par sexe</h3>
      ${renderStatisticsTable(data.bySex)}

      <h3>Origine des données</h3>

      ${renderTable(data.sources || [], [
        "className",
        "source",
        "publicationNumber",
        "publishedAt"
      ])}

      <hr>

      <p class="statistics-footer">
        Document généré automatiquement par
        le système de gestion des examens diocésains.
      </p>

    </div>

    <button
      type="button"
      data-action="print-statistics"
    >
      Télécharger / Imprimer le rapport PDF
    </button>
  `;
}

function renderStatisticsTable(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    return `<p class="help">Aucune donnée disponible.</p>`;
  }

  const formatted = rows.map(row => ({
    Groupe: row.label,
    Candidats: row.candidates,
    Classés: row.classified,
    Admis: row.admitted,
    Échoués: row.failed,
    "Non classés": row.notClassified,
    Moyenne: row.average === null
      ? "—"
      : Number(row.average).toFixed(2),
    "Taux de réussite": row.successRate === null
      ? "—"
      : `${Number(row.successRate).toFixed(2)} %`
  }));

  return renderTable(formatted, [
    "Groupe",
    "Candidats",
    "Classés",
    "Admis",
    "Échoués",
    "Non classés",
    "Moyenne",
    "Taux de réussite"
  ]);
}

async function loadPublicationHistory() {
  if (!currentResultFilters) return;

  const query = new URLSearchParams(currentResultFilters);

  const data = await api(
    `/api/admin/results/history?${query}`
  );

  currentPublicationHistory = findArray(
    data,
    ["history"]
  );

  const target = $("publicationHistory");
  if (!target) return;

  target.innerHTML = `
    ${renderTable(currentPublicationHistory, [
      "publication_number",
      "created_at",
      "published_by_name",
      "reason",
      "total_candidates",
      "admitted",
      "failed",
      "not_classified"
    ])}

    ${currentPublicationHistory.map(row => `
      <button
        type="button"
        class="secondary"
        data-action="view-publication"
        data-id="${escapeHtml(row.id)}"
      >
        Consulter la publication n°
        ${escapeHtml(row.publication_number)}
      </button>
    `).join("")}
  `;
}



async function viewPublication(publicationId) {
  const target = $("publicationHistory");
  if (!target) return;

  target.innerHTML = `
    <p class="help">Chargement de la publication...</p>
  `;

  try {
    const data = await api(
      `/api/admin/results/history/${encodeURIComponent(publicationId)}`
    );

    selectedHistoryPublication = data;

    const publication = data.publication || {};
    const results = data.results || [];

    const normalizeDecision = value =>
      String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toUpperCase();

    const classifiedResults = results
      .filter(candidate => {
        const decision = normalizeDecision(candidate.decision);

        return (
          decision !== "NON CLASSE" &&
          candidate.average !== null &&
          candidate.average !== undefined &&
          candidate.average !== "" &&
          Number.isFinite(Number(candidate.average))
        );
      })
      .sort((a, b) => {
        const difference = Number(b.average) - Number(a.average);

        if (difference !== 0) return difference;

        return Number(a.rank || Infinity) -
          Number(b.rank || Infinity);
      });

    const firstCandidate = results.find(
      candidate =>
        Array.isArray(candidate.marks) &&
        candidate.marks.length > 0
    );

    const subjects = firstCandidate
      ? firstCandidate.marks.map(mark => ({
          id: Number(mark.assignmentId),
          name: mark.subjectName,
          coefficient: mark.coefficient
        }))
      : [];

    const cards = [
      ["Candidats", results.length],
      ["Classés", classifiedResults.length],
      ["Admis", results.filter(row =>
        normalizeDecision(row.decision) === "ADMIS"
      ).length],
      ["Ayant échoué", results.filter(row =>
        normalizeDecision(row.decision) === "ECHOUE"
      ).length]
    ];

    target.innerHTML = `
      <section class="publication-detail">

        <div class="publication-detail-header">
          <h4>
            Publication n°
            ${escapeHtml(publication.publication_number ?? "—")}
          </h4>

          <span class="publication-history-label">
            Archive officielle
          </span>
        </div>

        <div class="publication-detail-info">
          <p>
            <strong>Session :</strong>
            ${escapeHtml(publication.session_name || "—")}
          </p>

          <p>
            <strong>Examen :</strong>
            ${escapeHtml(publication.exam_name || "—")}
          </p>

          <p>
            <strong>Classe :</strong>
            ${escapeHtml(publication.class_name || "—")}
          </p>

          <p>
            <strong>Publié par :</strong>
            ${escapeHtml(publication.published_by_name || "—")}
          </p>

          <p>
            <strong>Motif :</strong>
            ${escapeHtml(publication.reason || "—")}
          </p>
        </div>

        <h4>Synthèse de cette publication</h4>

        <div class="results-summary-grid">
          ${cards.map(([label, value]) => `
            <div class="results-summary-card">
              <span>${escapeHtml(label)}</span>
              <strong>${escapeHtml(value)}</strong>
            </div>
          `).join("")}
        </div>

        <h4>Relevé collectif archivé</h4>

        ${subjects.length && classifiedResults.length ? `
          <div class="print-results-table-container">
            <table class="print-results-table">
              <thead>
                <tr>
                  <th rowspan="2">N°</th>
                  <th rowspan="2">Nom et prénom</th>

                  ${subjects.map(subject => `
                    <th>${escapeHtml(subject.name || "")}</th>
                  `).join("")}

                  <th rowspan="2">Moyenne</th>
                  <th rowspan="2">Rang</th>
                  <th rowspan="2">Décision</th>
                </tr>

                <tr>
                  ${subjects.map(subject => `
                    <th>
                      /20<br>
                      <small>
                        Coef. ${escapeHtml(subject.coefficient ?? "—")}
                      </small>
                    </th>
                  `).join("")}
                </tr>
              </thead>

              <tbody>
                ${classifiedResults.map(candidate => `
                  <tr>
                    <td>${escapeHtml(candidate.tableNumber ?? "—")}</td>

                    <td class="print-candidate-name">
                      ${escapeHtml(candidate.lastName || "")}
                      ${escapeHtml(candidate.firstName || "")}
                    </td>

                    ${subjects.map(subject => {
                      const mark = (candidate.marks || []).find(item =>
                        Number(item.assignmentId) === subject.id
                      );

                      return `
                        <td>
                          ${
                            mark &&
                            mark.score !== null &&
                            mark.score !== undefined &&
                            Number.isFinite(Number(mark.score))
                              ? escapeHtml(formatValue("average", mark.score))
                              : "—"
                          }
                        </td>
                      `;
                    }).join("")}

                    <td>
                      ${escapeHtml(formatValue("average", candidate.average))}
                    </td>

                    <td>${escapeHtml(candidate.rank ?? "—")}</td>

                    <td>${escapeHtml(candidate.decision || "—")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `
          <p class="help">
            Aucun relevé collectif détaillé disponible dans cette archive.
          </p>
        `}

        <button
          type="button"
          class="secondary"
          data-action="load-history"
        >
          Retour à l'historique
        </button>

      </section>
    `;

  } catch (error) {
    console.error("Erreur de consultation de la publication :", error);

    target.innerHTML = `
      <p class="help">
        Impossible de consulter cette publication :
        ${escapeHtml(error.message || "Erreur inconnue.")}
      </p>

      <button
        type="button"
        class="secondary"
        data-action="load-history"
      >
        Retour à l'historique
      </button>
    `;
  }
}

        
    


async function loadTeacherView(viewId) {
  if (viewId === "teacherOverview") {
    await renderTeacherAssignments();
  } else if (viewId === "teacherMarksView") {
    await renderTeacherMarks();
  } else if (viewId === "teacherCorrectionsView") {
    await renderTeacherCorrections();
  }
}

async function persistTeacherWorkspace() {
  if (!currentUser?.id || !offlineWorkspacePin || !window.ExamOfflineMarks) return;
  await window.ExamOfflineMarks.saveWorkspace(currentUser, offlineWorkspacePin, { assignments: currentTeacherAssignments, candidatesByAssignment: offlineWorkspaceCandidates });
}
async function renderOfflineUnlock() {
  const container = $("offlineUnlockContainer");
  if (!container || !window.ExamOfflineMarks) return;
  container.innerHTML = [
    '<section class="panel" style="margin-top:1rem"><h3>Ouvrir mon espace hors connexion</h3>',
    '<p class="help">Utilise le code local préparé auparavant. Il ne remplace pas ton mot de passe serveur.</p>',
    '<form id="offlineUnlockForm"><label for="offlineUsername">Identifiant enseignant</label>',
    '<input id="offlineUsername" name="username" autocomplete="username" required>',
    '<label for="offlinePinUnlock">Code hors ligne (6 à 12 chiffres)</label>',
    '<input id="offlinePinUnlock" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" required>',
    '<button type="submit">Déverrouiller l’espace local</button>',
    '<div id="offlineUnlockMessage" class="message hidden" role="status" aria-live="polite"></div></form></section>'
  ].join("");
  if ($("username")?.value) $("offlineUsername").value = $("username").value.trim();
}
async function renderTeacherAssignments() {
  const target = $("teacherAssignmentsContent");
  if (!target) return;
  if (!offlineMode) {
    const data = await api("/api/teacher/assignments");
    currentTeacherAssignments = findArray(data, ["assignments"]);
    await persistTeacherWorkspace();
  }
  const queueUnlock = !offlineMode && !offlineWorkspacePin && currentUser?.username &&
    await window.ExamOfflineMarks?.hasWorkspace(currentUser.username).catch(() => false);
  target.innerHTML =
    (offlineMode ? '<p class="message info">Mode hors connexion : données locales chiffrées. Les nouvelles notes restent en attente jusqu’à validation du serveur.</p>' : "") +
    renderTable(currentTeacherAssignments, ["session_name", "exam_name", "class_name", "subject_name", "coefficient", "opens_at", "closes_at"]) +
    '<h3>Mes matières</h3>' +
    currentTeacherAssignments.map(row => '<button type="button" class="secondary" data-action="select-assignment" data-id="' + escapeHtml(row.assignment_id) + '">' + escapeHtml(row.class_name) + ' — ' + escapeHtml(row.subject_name) + '</button>').join("") +
    (queueUnlock ? '<section class="panel" style="margin-top:1rem"><h3>Déverrouiller les notes en attente</h3><p class="help">Après une fermeture de l’application, saisis ton code local pour déchiffrer la file et reprendre sa synchronisation.</p><form id="offlineQueueUnlockForm"><label for="offlineQueuePin">Code local</label><input id="offlineQueuePin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" required><button type="submit">Déverrouiller et synchroniser</button><div id="offlineQueueUnlockMessage" class="message hidden" role="status" aria-live="polite"></div></form></section>' : "") +
    (offlineMode ? "" : '<section class="panel" style="margin-top:1rem"><h3>Préparer l’accès hors connexion</h3><p class="help">Crée un code local de 6 à 12 chiffres. Il chiffre les attributions, les listes de candidats et les notes en attente. Ne l’utilise pas sur un appareil partagé. Après un redémarrage, le code sera demandé avant la synchronisation.</p><form id="offlineAccessForm"><label for="offlinePin">Code local</label><input id="offlinePin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" required><label for="offlinePinConfirm">Confirmer le code local</label><input id="offlinePinConfirm" name="pinConfirm" type="password" inputmode="numeric" pattern="[0-9]{6,12}" minlength="6" maxlength="12" required><button type="submit">Activer / actualiser mon espace hors ligne</button><div id="offlineAccessMessage" class="message hidden" role="status" aria-live="polite"></div></form></section>');
}
async function renderTeacherMarks() {
  const target = $("teacherMarksContent");
  if (!target) return;
  if (!currentTeacherAssignments.length && !offlineMode) {
    const data = await api("/api/teacher/assignments");
    currentTeacherAssignments = findArray(data, ["assignments"]);
    await persistTeacherWorkspace();
  }
  target.innerHTML = (offlineMode ? '<p class="message info">Mode hors connexion — données du dernier téléchargement. Toute note saisie restera non officielle jusqu’à sa synchronisation.</p>' : "") +
    '<label for="teacherAssignmentSelect">Attribution</label><select id="teacherAssignmentSelect">' +
    selectOptions(currentTeacherAssignments, "assignment_id", row => row.class_name + " — " + row.subject_name) +
    '</select><div id="teacherCandidatesOutput"></div>';
  if (currentTeacherAssignments.length) {
    const requested = selectedTeacherAssignment && currentTeacherAssignments.some(row => Number(row.assignment_id) === Number(selectedTeacherAssignment)) ? selectedTeacherAssignment : currentTeacherAssignments[0].assignment_id;
    selectedTeacherAssignment = requested;
    $("teacherAssignmentSelect").value = requested;
    await loadTeacherCandidates(requested);
  } else $("teacherCandidatesOutput").innerHTML = '<p class="help">Aucune attribution disponible dans les données locales.</p>';
}
async function loadTeacherCandidates(assignmentId) {
  const target = $("teacherCandidatesOutput");
  if (!target) return;
  target.innerHTML = '<p class="help">Chargement des candidats...</p>';
  let candidates;
  if (offlineMode) {
    candidates = offlineWorkspaceCandidates[String(assignmentId)];
    if (!Array.isArray(candidates)) {
      target.innerHTML = '<p class="message error">Cette liste n’a pas été téléchargée auparavant. Reconnecte-toi pour la préparer hors ligne.</p>';
      return;
    }
  } else {
    const data = await api("/api/teacher/assignments/" + encodeURIComponent(assignmentId) + "/candidates");
    candidates = findArray(data, ["candidates"]);
    offlineWorkspaceCandidates[String(assignmentId)] = candidates;
    await persistTeacherWorkspace();
  }
  target.innerHTML = '<h3>Candidats et notes</h3>' +
    renderTable(candidates, ["table_number", "score", "mark_entered", "mark_locked"]) +
    '<h3>Saisir une note</h3><form id="markForm">' +
    '<input type="hidden" name="assignmentId" value="' + escapeHtml(assignmentId) + '">' +
    '<label for="markCandidate">Numéro de table</label><select id="markCandidate" name="candidateId" required>' +
    selectOptions(candidates.filter(row => !row.mark_entered), "candidate_id", row => row.table_number) +
    '</select><label for="markScore">Note sur 20</label><input id="markScore" name="score" type="number" inputmode="decimal" min="0" max="20" step="0.01" required>' +
    '<button type="submit">Enregistrer la note</button><div id="markFormMessage" class="message hidden" role="status" aria-live="polite"></div></form><div id="pendingMarksOutput" aria-live="polite"></div>';
  await refreshPendingMarks();
}
async function renderTeacherCorrections() {
  const target = $("teacherCorrectionsContent");
  if (!target) return;

  if (!currentTeacherAssignments.length) {
    const assignmentData = await api(
      "/api/teacher/assignments"
    );

    currentTeacherAssignments = findArray(
      assignmentData,
      ["assignments"]
    );
  }

  const data = await api(
    "/api/teacher/correction-requests"
  );

  const requests = findArray(
    data,
    ["requests", "corrections"]
  );

  target.innerHTML = `
    <h3>Mes demandes de correction</h3>

    ${renderTable(requests, [
      "id",
      "table_number",
      "subject_name",
      "old_score",
      "proposed_score",
      "reason",
      "status"
    ])}

    <h3>Demander une correction</h3>

    <p class="help">
      Sélectionne une note déjà enregistrée et indique
      la note souhaitée avec un motif précis.
    </p>

    <form id="teacherCorrectionForm">
      <label for="correctionAssignment">
        Attribution
      </label>

      <select
        id="correctionAssignment"
        name="assignmentId"
        required
      >
        ${selectOptions(
          currentTeacherAssignments,
          "assignment_id",
          row => `${row.class_name} — ${row.subject_name}`
        )}
      </select>

      <label for="correctionMark">
        Candidat et note
      </label>

      <select
        id="correctionMark"
        name="markId"
        required
      ></select>

      <label for="correctionScore">
        Nouvelle note
      </label>

      <input
        id="correctionScore"
        name="proposedScore"
        type="number"
        min="0"
        max="20"
        step="0.01"
        required
      >

      <label for="correctionReason">Motif</label>

      <textarea
        id="correctionReason"
        name="reason"
        minlength="5"
        maxlength="500"
        required
      ></textarea>

      <button type="submit">
  Envoyer la demande
</button>

<div
  id="teacherCorrectionFormMessage"
  class="message hidden"
  role="status"
  aria-live="polite">
</div>
    </form>
  `;

  if (currentTeacherAssignments.length) {
    await loadCorrectionMarks(
      currentTeacherAssignments[0].assignment_id
    );
  } else {
    $("correctionMark").innerHTML = `
      <option value="">Aucune note disponible</option>
    `;
  }
}

async function loadCorrectionMarks(assignmentId) {
  const select = $("correctionMark");
  if (!select) return;

  const data = await api(
    `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/candidates`
  );

  const candidates = findArray(
    data,
    ["candidates"]
  ).filter(
    row => row.mark_id && row.mark_entered
  );

  if (!candidates.length) {
    select.innerHTML = `
      <option value="">
        Aucune note enregistrée pour cette attribution
      </option>
    `;
    return;
  }

  select.innerHTML = candidates.map(row => `
    <option value="${escapeHtml(row.mark_id)}">
      Table ${escapeHtml(row.table_number)}
      — note ${escapeHtml(row.score)}
    </option>
  `).join("");
}

function displayUser(user) {
  currentUser = user;
  syncPendingTeacherMarks().catch(error => console.warn("Synchronisation différée :", error));

  const status = $("connectionStatus");

  if (status) {
    status.textContent =
      `Connecté : ${user.full_name || user.username}`;
  }
}


async function unlockOfflineWorkspace(form) {
  const message = $("offlineUnlockMessage");
  try {
    const payload = await window.ExamOfflineMarks.unlockWorkspace(form.elements.username.value, form.elements.pin.value);
    if (!payload.user || !["teacher", "admin"].includes(payload.user.role)) throw new Error("Ce profil ne peut pas ouvrir l’espace enseignant hors connexion.");
    currentUser = payload.user;
    currentTeacherAssignments = Array.isArray(payload.assignments) ? payload.assignments : [];
    offlineWorkspaceCandidates = payload.candidatesByAssignment || {};
    offlineWorkspacePin = form.elements.pin.value;
    offlineMode = true;
    const status = $("connectionStatus");
    if (status) status.textContent = "Hors connexion — données locales du " + new Date(payload.savedAt || payload.updatedAt).toLocaleString("fr-FR");
    showDashboardForRole();
    if (payload.user.role === "admin") {
      $("adminDashboard")?.classList.add("hidden");
      $("teacherDashboard")?.classList.remove("hidden");
    }
    setView("teacherMarksView", "teacher");
    if ($("offlineUnlockContainer")) $("offlineUnlockContainer").innerHTML = "";
  } catch (error) {
    if (message) {
      message.textContent = error.message;
      message.className = "message error";
      message.classList.remove("hidden");
    }
  }
}
async function initialize() {
  try {
    clearMessage();
    showPanel("loading");

    await api("/api/health");

    const setup = await api("/api/setup-status");

    if (setup.setupRequired) {
      showPanel("setupPanel");
      return;
    }

    try {
      const data = await api("/api/me");
      const user = data.user || data;

      if (
        data.mustChangePassword ||
        user.mustChangePassword ||
        user.must_change_password
      ) {
        currentUser = user;
        showPanel("passwordPanel");

        showMessage(
          "Tu dois changer ton mot de passe avant de continuer."
        );

        return;
      }

      displayUser(user);
      showDashboardForRole();
      return;

    } catch (error) {
      showPanel("loginPanel");
      await renderOfflineUnlock();
    }

  } catch (error) {
    showPanel("loginPanel");
    showMessage("Connexion au serveur indisponible. Utilise l’accès hors connexion si tu l’as préparé sur cet appareil.", "info");
    await renderOfflineUnlock();
  }
}


function formObject(form) {
  return Object.fromEntries(
    new FormData(form).entries()
  );
}

function localDateToIso(value) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toISOString();
}

let importedCandidates = [];

function readCandidateFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = event => {
      try {
        let workbook;

        if (file.name.toLowerCase().endsWith(".csv")) {
          workbook = XLSX.read(event.target.result, {
            type: "string"
          });
        } else {
          workbook = XLSX.read(event.target.result, {
            type: "array"
          });
        }

        const sheet = workbook.Sheets[workbook.SheetNames[0]];

        const rows = XLSX.utils.sheet_to_json(sheet, {
          defval: "",
          raw: false
        });

        resolve(rows);

      } catch (error) {
        reject(new Error("Impossible de lire ce fichier."));
      }
    };

    reader.onerror = () => {
      reject(new Error("Erreur pendant la lecture du fichier."));
    };

    if (file.name.toLowerCase().endsWith(".csv")) {
      reader.readAsText(file, "UTF-8");
    } else {
      reader.readAsArrayBuffer(file);
    }
  });
}

function normalizeCandidateRows(rows) {
  return rows.map(row => {
    const values = {};

    for (const [key, value] of Object.entries(row)) {
      const normalized = key
        .toString()
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

      values[normalized] = value;
    }

    return {
      lastName: String(
        values.nom ?? values.lastname ?? ""
      ).trim(),

      firstName: String(
        values.prenom ?? values.firstname ?? ""
      ).trim(),

      sex: String(
        values.sexe ?? values.sex ?? ""
      ).trim().toUpperCase()
    };
  }).filter(row =>
    row.lastName || row.firstName || row.sex
  );
}

document.addEventListener("change", async event => {
  if (event.target.id === "importExam") {
    updateClassOptions("importExam", "importClass");
    return;
  }

  if (event.target.id !== "candidateImportFile") return;

  const file = event.target.files?.[0];
  const preview = $("candidateImportPreview");
  const button = $("candidateImportButton");

  importedCandidates = [];
  button.disabled = true;
  preview.textContent = "";

  if (!file) return;

  try {
    const rows = await readCandidateFile(file);

    importedCandidates = normalizeCandidateRows(rows);

    if (!importedCandidates.length) {
      throw new Error("Aucun candidat trouvé dans le fichier.");
    }

    if (importedCandidates.length > 200) {
      throw new Error("Le fichier ne peut pas contenir plus de 200 candidats.");
    }

    const validCount = importedCandidates.length;

    preview.innerHTML = `
      <p>
        <strong>${importedCandidates.length}</strong>
        candidat(s) détecté(s).
      </p>
      <p>${validCount} ligne(s) semblent valides.</p>
      <p>Vérifie les colonnes avant de lancer l'importation.</p>
    `;

    button.disabled = validCount === 0;

  } catch (error) {
    importedCandidates = [];
    preview.textContent = error.message;
  }
});


async function handleFormSubmit(event) {
  event.preventDefault();

  const form = event.target;

  if (!(form instanceof HTMLFormElement)) return;

  const id = form.id;

  try {
    clearMessage();
    if (id === "examensGescoExportForm") {
      const output = $("examensGescoExportPreview");
      const message = $("examensGescoExportMessage");
      const previewButton = $("examensGescoExportPreviewButton");
      const importButton = $("examensGescoExportImportButton");
      const action = event.submitter?.value === "import" ? "import" : "preview";
      const selection = {
        sessionId: Number(form.elements.sessionId.value),
        examId: Number(form.elements.examId.value),
        classId: Number(form.elements.classId.value),
        gescoSchoolYearId: String(form.elements.gescoSchoolYearId.value).trim(),
        gescoClassGroupId: String(form.elements.gescoClassGroupId.value).trim(),
        sequenceNumber: Number(form.elements.sequenceNumber.value),
        examDate: String(form.elements.examDate.value)
      };
      const showMessage = (value, type = "info") => {
        if (!message) return;
        message.textContent = value;
        message.className = `message ${type}`;
        message.classList.remove("hidden");
      };
      const renderPreview = preview => {
        if (!output) return;
        output.dataset.previewToken = preview.previewToken;
        const rows = preview.items.map(item => `
          <tr>
            <td>${escapeHtml(item.studentName)}<br><small>Table ${escapeHtml(item.tableNumber)}</small></td>
            <td>${escapeHtml(item.subjectName)}</td>
            <td>${item.score === null ? "—" : Number(item.score).toFixed(2)}</td>
            <td>${item.status === "ready" ? "Prête" : "Bloquée"}${item.reason ? `<br><small>${escapeHtml(item.reason)}</small>` : ""}</td>
          </tr>
        `).join("");
        output.innerHTML = `
          <h4>Aperçu — ${escapeHtml(preview.class.name)}, séquence ${escapeHtml(preview.selection.sequenceNumber)}</h4>
          <p>Publication n° ${escapeHtml(preview.publication.number)} du ${escapeHtml(preview.publication.publishedAt || "")}</p>
          <p>${preview.summary.students} élève(s), ${preview.summary.totalMarks} résultat(s) : ${preview.summary.ready} prêt(s), ${preview.summary.blocked} bloqué(s).</p>
          <div class="table-container"><table>
            <thead><tr><th>Élève</th><th>Matière</th><th>Note</th><th>Contrôle</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
        `;
        if (importButton) importButton.disabled = preview.summary.blocked !== 0 ||
          preview.summary.ready === 0 || preview.summary.students !== preview.students.length;
      };

      try {
        if (!selection.sessionId || !selection.examId || !selection.classId ||
            !selection.gescoSchoolYearId || !selection.gescoClassGroupId ||
            ![4, 5].includes(selection.sequenceNumber) || !selection.examDate) {
          throw new Error("Complète toutes les sélections, choisis la séquence 4 ou 5 et renseigne la date réelle de l'examen.");
        }
        if (action === "preview") {
          if (previewButton) {
            previewButton.disabled = true;
            previewButton.textContent = "Lecture de la publication...";
          }
          if (importButton) importButton.disabled = true;
          if (output) {
            output.innerHTML = "";
            delete output.dataset.previewToken;
          }
          const result = await api("/api/admin/gesco/exam-results/preview", {
            method: "POST", body: JSON.stringify(selection)
          });
          renderPreview(result.preview);
          showMessage(result.preview.summary.blocked === 0
            ? "Aucun conflit détecté. Vérifie les résultats avant de confirmer l'envoi."
            : "Des correspondances ou notes sont bloquées. Aucun envoi n'est possible.",
            result.preview.summary.blocked === 0 ? "success" : "error");
        } else {
          const previewToken = output?.dataset.previewToken;
          if (!previewToken) throw new Error("Refais d'abord l'aperçu avant de confirmer l'envoi.");
          if (!confirm(`Envoyer à GESCO les ${output.querySelectorAll("tbody tr").length} résultats de la publication affichée, dans la séquence ${selection.sequenceNumber} ? Les notes originales de GESCO seront conservées.`)) return;
          if (importButton) {
            importButton.disabled = true;
            importButton.textContent = "Envoi à GESCO...";
          }
          const result = await api("/api/admin/gesco/exam-results/import", {
            method: "POST", body: JSON.stringify({ ...selection, previewToken, confirm: true })
          });
          if (output) {
            delete output.dataset.previewToken;
            output.innerHTML = `<p class="help">${escapeHtml(result.message)}</p>`;
          }
          showMessage(result.message, "success");
        }
      } catch (error) {
        showMessage(error.message || "Le transfert vers GESCO a échoué.", "error");
        if (error.data?.preview) renderPreview(error.data.preview);
      } finally {
        if (previewButton) {
          previewButton.disabled = false;
          previewButton.textContent = "Prévisualiser les résultats";
        }
        if (importButton && action === "import") {
          importButton.disabled = true;
          importButton.textContent = "Confirmer et envoyer à GESCO";
        }
      }
      return;
    }

    if (id === "gescoSequenceTransferForm") {
      const message = $("gescoSequenceMessage");
      const output = $("gescoSequencePreview");
      const previewButton = $("gescoSequencePreviewButton");
      const importButton = $("gescoSequenceImportButton");
      const action = event.submitter?.value === "import" ? "import" : "preview";
      const selection = {
        sessionId: Number(form.elements.sessionId.value),
        examId: Number(form.elements.examId.value),
        classId: Number(form.elements.classId.value),
        gescoSchoolYearId: String(form.elements.gescoSchoolYearId.value).trim(),
        gescoClassGroupId: String(form.elements.gescoClassGroupId.value).trim(),
        examDate: String(form.elements.examDate.value),
        sequenceNumber: Number(form.elements.sequenceNumber.value)
      };
      const showTransferMessage = (text, type = "info") => {
        if (!message) return;
        message.textContent = text;
        message.className = `message ${type}`;
        message.classList.remove("hidden");
      };
      const renderTransferPreview = preview => {
        if (!output) return;
        output.dataset.previewToken = preview.previewToken;
        const rows = preview.items.map(item => `
          <tr>
            <td>${escapeHtml(item.studentName)}<br><small>${escapeHtml(item.gescoStudentNumber)}</small></td>
            <td>${escapeHtml(item.gescoSubject)}<br><small>${escapeHtml(item.subjectCode)}</small></td>
            <td>${item.score === null ? "—" : Number(item.score).toFixed(2)}</td>
            <td>${item.status === "ready" ? "Prête" : "Bloquée"}${item.reason ? `<br><small>${escapeHtml(item.reason)}</small>` : ""}</td>
          </tr>
        `).join("");
        output.innerHTML = `
          <h4>Aperçu — ${escapeHtml(preview.class.name)}, séquence ${escapeHtml(preview.sequence.number)}</h4>
          <p>${preview.summary.students} élève(s), ${preview.summary.totalMarks} note(s) : ${preview.summary.ready} prête(s), ${preview.summary.blocked} bloquée(s).</p>
          <div class="table-container"><table>
            <thead><tr><th>Élève</th><th>Matière GESCO</th><th>Moyenne</th><th>Contrôle</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
        `;
        if (importButton) importButton.disabled = preview.summary.blocked !== 0 || preview.summary.ready === 0;
      };

      try {
        if (!selection.sessionId || !selection.examId || !selection.classId ||
            !selection.gescoSchoolYearId || !selection.gescoClassGroupId ||
            !selection.examDate) {
          throw new Error("Complète les sélections et renseigne la date réelle de l'examen.");
        }
        if (action === "preview") {
          if (previewButton) {
            previewButton.disabled = true;
            previewButton.textContent = "Lecture de GESCO...";
          }
          if (importButton) importButton.disabled = true;
          if (output) {
            output.innerHTML = "";
            delete output.dataset.previewToken;
          }
          const result = await api("/api/admin/gesco/sequence-marks/preview", {
            method: "POST",
            body: JSON.stringify(selection)
          });
          renderTransferPreview(result.preview);
          showTransferMessage(
            result.preview.summary.blocked === 0
              ? "Aucun conflit détecté. Vérifie les lignes puis confirme l'import si tout est correct."
              : "Des conflits ont été détectés. Aucun import n'est possible tant qu'ils ne sont pas résolus.",
            result.preview.summary.blocked === 0 ? "success" : "error"
          );
        } else {
          const previewToken = output?.dataset.previewToken;
          if (!previewToken) throw new Error("Refais d'abord l'aperçu avant de confirmer le transfert.");
          if (!confirm(`Confirmer l'importation de ${output.querySelectorAll("tbody tr").length} note(s) de la séquence officielle ${output.querySelector("h4")?.textContent || "résolue par GESCO"} ? Les notes importées seront verrouillées.`)) return;
          if (importButton) {
            importButton.disabled = true;
            importButton.textContent = "Importation...";
          }
          const result = await api("/api/admin/gesco/sequence-marks/import", {
            method: "POST",
            body: JSON.stringify({ ...selection, previewToken, confirm: true })
          });
          if (output) {
            delete output.dataset.previewToken;
            output.innerHTML = `<p class="help">${escapeHtml(result.message)}</p>`;
          }
          showTransferMessage(`${result.imported} note(s) importée(s) et verrouillée(s). Les résultats peuvent maintenant être recalculés et publiés.`, "success");
        }
      } catch (error) {
        showTransferMessage(error.message || "Le transfert GESCO a échoué.", "error");
        if (error.data?.preview) renderTransferPreview(error.data.preview);
      } finally {
        if (previewButton) {
          previewButton.disabled = false;
          previewButton.textContent = "Prévisualiser le transfert";
        }
        if (importButton && action === "import") {
          importButton.disabled = true;
          importButton.textContent = "Confirmer et importer les notes";
        }
      }
      return;
    }

    if (form.dataset.action === "candidate-edit-form") {
      const candidateId = form.dataset.id;
      const submitButton = form.querySelector('button[type="submit"]');
      const message = form.querySelector(".message");

      try {
        submitButton.disabled = true;
        submitButton.textContent = "Enregistrement...";

        const body = Object.fromEntries(new FormData(form).entries());

        await api(`/api/admin/candidates/${candidateId}`, {
          method: "PATCH",
          body: JSON.stringify(body)
        });

        await renderCandidates($("candidatesContent"));

        showMessage(
          "Les informations du candidat ont été modifiées avec succès.",
          "success"
        );

      } catch (error) {
        message.textContent =
          error.message || "Impossible de modifier ce candidat.";
        message.className = "message error";

        submitButton.disabled = false;
        submitButton.textContent = "Enregistrer";
      }

      return;
    }

    if (form.classList.contains("subject-edit-form")) {
      const subjectId = form.closest(".subject-card")
        ?.querySelector('[data-action="subject-edit"]')
        ?.dataset.id;

      const submitButton = form.querySelector('button[type="submit"]');
      const message = form.querySelector(".message");

      try {
        submitButton.disabled = true;
        submitButton.textContent = "Enregistrement...";

        const name = form.querySelector('[name="name"]').value;

        await api(`/api/admin/subjects/${subjectId}`, {
          method: "PATCH",
          body: JSON.stringify({ name })
        });

        await renderAcademics($("academicsContent"));

        showMessage(
          "Intitulé de la matière modifié avec succès.",
          "success"
        );

      } catch (error) {
        message.textContent =
          error.message || "Impossible de modifier la matière.";
        message.className = "message error";

        submitButton.disabled = false;
        submitButton.textContent = "Enregistrer la modification";
      }

      return;
    }
    
    if (id === "setupForm") {
      event.preventDefault();

      const result = await api("/api/setup", {
        method: "POST",
        body: JSON.stringify({
          setupSecret: $("setupSecret").value,
          fullName: $("setupName").value,
          username: $("setupUsername").value,
          password: $("setupPassword").value
        })
      });

      showMessage(
        result.message || "Administrateur créé.",
        "success"
      );

      form.reset();
      showPanel("loginPanel");
      return;
    }

    if (id === "offlineAccessForm") {
      event.preventDefault();
      const message = $("offlineAccessMessage");
      const pin = form.elements.pin.value;
      if (pin !== form.elements.pinConfirm.value) throw new Error("Les deux codes locaux ne correspondent pas.");
      try {
        await window.ExamOfflineMarks.saveWorkspace(currentUser, pin, { assignments: currentTeacherAssignments, candidatesByAssignment: offlineWorkspaceCandidates });
        offlineWorkspacePin = pin;
        await syncPendingTeacherMarks();
        if (message) {
          message.textContent = "Accès hors connexion activé. Ouvre chaque attribution pour télécharger sa liste de candidats.";
          message.className = "message success";
          message.classList.remove("hidden");
        }
        form.reset();
      } catch (error) {
        if (message) {
          message.textContent = error.message;
          message.className = "message error";
          message.classList.remove("hidden");
        }
      }
      return;
    }
    if (id === "offlineUnlockForm") {
      event.preventDefault();
      await unlockOfflineWorkspace(form);
      return;
    }
    if (id === "offlineQueueUnlockForm") {
      event.preventDefault();
      const message = $("offlineQueueUnlockMessage");
      try {
        const payload = await window.ExamOfflineMarks.unlockWorkspace(currentUser.username, form.elements.pin.value);
        if (!payload.user || Number(payload.user.id) !== Number(currentUser.id)) throw new Error("Le code local correspond à un autre compte.");
        offlineWorkspacePin = form.elements.pin.value;
        offlineWorkspaceCandidates = payload.candidatesByAssignment || {};
        await syncPendingTeacherMarks();
        if (message) {
          message.textContent = "File déverrouillée. La synchronisation a été relancée ; les notes non confirmées restent conservées.";
          message.className = "message success";
          message.classList.remove("hidden");
        }
        form.reset();
        await renderTeacherAssignments();
      } catch (error) {
        if (message) {
          message.textContent = error.message;
          message.className = "message error";
          message.classList.remove("hidden");
        }
      }
      return;
    }
    if (id === "loginForm") {
      event.preventDefault();

      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          username: $("username").value,
          password: $("password").value
        })
      });

      const user = result.user || result;

      if (
        result.mustChangePassword ||
        user.must_change_password
      ) {
        currentUser = user;
        showPanel("passwordPanel");

        showMessage(
          "Tu dois changer ton mot de passe avant de continuer."
        );

        return;
      }

      displayUser(user);
      showDashboardForRole();
      form.reset();
      return;
    }

    if (id === "passwordForm") {
      event.preventDefault();

      const result = await api("/api/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: $("currentPassword").value,
          newPassword: $("newPassword").value
        })
      });

      form.reset();
      currentUser = null;

      showMessage(
        result.message ||
          "Mot de passe modifié. Connecte-toi à nouveau.",
        "success"
      );

      showPanel("loginPanel");
      return;
    }

    if (id === "sessionForm") {
  event.preventDefault();

  const submitButton = form.querySelector(
    'button[type="submit"]'
  );

  const messageElement = $("sessionFormMessage");

  const showSessionMessage = (message, type = "info") => {
    if (!messageElement) return;

    messageElement.textContent = message;
    messageElement.className = `message ${type}`;
    messageElement.classList.remove("hidden");
  };

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Création en cours...";
  }

  try {
    await api("/api/admin/sessions", {
      method: "POST",
      body: JSON.stringify({
        name: $("sessionName").value
      })
    });

    await renderSessions($("sessionsContent"));

    const newMessage = $("sessionFormMessage");

    if (newMessage) {
      newMessage.textContent = "Session créée avec succès.";
      newMessage.className = "message success";
      newMessage.classList.remove("hidden");
    }

    return;

  } catch (error) {
    showSessionMessage(
      error.message || "Erreur lors de la création de la session.",
      "error"
    );

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Créer la session";
    }

    return;
  }
}

    if (id === "teacherForm") {
  event.preventDefault();

  const submitButton = form.querySelector(
    'button[type="submit"]'
  );

  const messageElement = $("teacherFormMessage");

  const showTeacherMessage = (message, type = "info") => {
    if (!messageElement) return;

    messageElement.textContent = message;
    messageElement.className = `message ${type}`;
    messageElement.classList.remove("hidden");
  };

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Création en cours...";
  }

  try {
    await api("/api/admin/teachers", {
      method: "POST",
      body: JSON.stringify({
        fullName: $("teacherFullName").value,
        username: $("teacherUsername").value
      })
    });

    await renderTeachers($("teachersContent"));

    const newMessage = $("teacherFormMessage");

    if (newMessage) {
      newMessage.textContent =
        "Compte enseignant créé avec succès. Mot de passe provisoire : 123456. L'enseignant devra le modifier à sa première connexion.";

      newMessage.className = "message success";
      newMessage.classList.remove("hidden");
    }

    return;

  } catch (error) {
    showTeacherMessage(
      error.message || "Erreur lors de la création du compte.",
      "error"
    );

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Créer l'enseignant";
    }

    return;
  }
}

    if (id === "subjectForm") {
  event.preventDefault();

  const submitButton = form.querySelector('button[type="submit"]');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Création en cours...";
  }

  try {
    await api("/api/admin/subjects", {
      method: "POST",
      body: JSON.stringify({
        name: $("subjectName").value
      })
    });

    await renderAcademics($("academicsContent"));

    const message = $("subjectFormMessage");

    if (message) {
      message.textContent = "Matière créée avec succès.";
      message.className = "message success";
      message.classList.remove("hidden");
    }

    return;

  } catch (error) {
    const message = $("subjectFormMessage");

    if (message) {
      message.textContent =
        error.message || "Erreur lors de la création de la matière.";
      message.className = "message error";
      message.classList.remove("hidden");
    }

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Créer la matière";
    }

    return;
  }
}
if (form.classList.contains("assignment-edit-form")) {
  const assignmentId = form.dataset.id;
  const submitButton = form.querySelector('button[type="submit"]');
  const message = form.querySelector(".message");

  submitButton.disabled = true;
  submitButton.textContent = "Enregistrement...";

  try {
    const body = formObject(form);

    body.sessionId = Number(body.sessionId);
    body.examId = Number(body.examId);
    body.classId = Number(body.classId);
    body.subjectId = Number(body.subjectId);
    body.teacherId = Number(body.teacherId);
    body.coefficient = Number(body.coefficient);

    await api(`/api/admin/assignments/${assignmentId}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    });

    await renderAcademics($("academicsContent"));
    showMessage("Attribution modifiée avec succès.", "success");
  } catch (error) {
    if (message) {
      message.textContent = error.message;
      message.className = "message error";
    }

    submitButton.disabled = false;
    submitButton.textContent = "Enregistrer la modification";
  }

  return;
}
    
    if (id === "assignmentForm") {
  event.preventDefault();

  const submitButton = form.querySelector('button[type="submit"]');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Création en cours...";
  }

  try {
    const body = formObject(form);

    body.sessionId = Number(body.sessionId);
    body.examId = Number(body.examId);
    body.classId = Number(body.classId);
    body.subjectId = Number(body.subjectId);
    body.teacherId = Number(body.teacherId);
    body.coefficient = Number(body.coefficient);

    await api("/api/admin/assignments", {
      method: "POST",
      body: JSON.stringify(body)
    });

    await renderAcademics($("academicsContent"));

    const message = $("assignmentFormMessage");

    if (message) {
      message.textContent = "Attribution créée avec succès.";
      message.className = "message success";
      message.classList.remove("hidden");
    }

    return;

  } catch (error) {
    const message = $("assignmentFormMessage");

    if (message) {
      message.textContent =
        error.message || "Erreur lors de la création de l'attribution.";
      message.className = "message error";
      message.classList.remove("hidden");
    }

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Créer l'attribution";
    }

    return;
  }
}

    if (form.classList.contains("gescoEnrollForm")) {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const message = form.querySelector('[role="status"]');
      if (button) {
        button.disabled = true;
        button.textContent = "Inscription en cours...";
      }
      if (message) {
        message.textContent = "";
        message.className = "message hidden";
      }
      try {
        const values = formObject(form);
        const result = await api("/api/admin/candidates/from-gesco", {
          method: "POST",
          body: JSON.stringify({
            gescoStudentId: form.dataset.studentId,
            gescoSchoolYearId: form.dataset.schoolYearId,
            sessionId: Number(values.sessionId),
            classId: Number(values.classId),
            sex: values.sex
          })
        });
        await renderCandidates($("candidatesContent"));
        if (message) {
          message.textContent = `${result.message} Nom : ${result.candidate.lastName} ${result.candidate.firstName}. Numéro de table : ${result.candidate.tableNumber}.`;
          message.className = "message success";
          message.classList.remove("hidden");
        }
        form.reset();
      } catch (error) {
        if (message) {
          message.textContent = error.message || "Inscription GESCO impossible.";
          message.className = "message error";
          message.classList.remove("hidden");
        }
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "Inscrire dans Examens Diocésains";
        }
      }
      return;
    }

    if (id === "gescoRosterSyncForm") {
      const button = $("gescoRosterSyncButton");
      const message = $("gescoRosterSyncMessage");
      const report = $("gescoRosterSyncReport");
      const sessionId = Number(form.elements.sessionId.value);
      const gescoSchoolYearId = String(form.elements.gescoSchoolYearId.value).trim();
      if (button) { button.disabled = true; button.textContent = "Préparation de l'aperçu..."; }
      if (message) { message.textContent = ""; message.className = "message hidden"; }
      if (report) report.innerHTML = "";
      try {
        const preview = await api("/api/admin/candidates/gesco-sync", {
          method: "POST", body: JSON.stringify({ sessionId, gescoSchoolYearId, dryRun: true })
        });
        if (message) {
          message.textContent = `Aperçu : ${preview.created} candidat(s) à créer, ${preview.alreadyLinked} déjà lié(s), ${preview.skipped} ignoré(s), sur ${preview.total} élève(s). Aucun changement n'a encore été enregistré.`;
          message.className = "message info"; message.classList.remove("hidden");
        }
        if (report) report.innerHTML = renderGescoRosterConflicts(preview.conflicts);
        if (!confirm(`Aperçu terminé : ${preview.created} candidat(s) seront créés. Confirmer l'import réel ?`)) {
          if (message) { message.textContent += " Import annulé."; }
          return;
        }
        if (button) button.textContent = "Synchronisation réelle en cours...";
        const result = await api("/api/admin/candidates/gesco-sync", {
          method: "POST", body: JSON.stringify({ sessionId, gescoSchoolYearId, dryRun: false })
        });
        if (message) {
          message.textContent = `Synchronisation terminée : ${result.created} créé(s), ${result.alreadyLinked} déjà lié(s), ${result.skipped} ignoré(s), sur ${result.total} élève(s).`;
          message.className = "message success"; message.classList.remove("hidden");
        }
        if (report) report.innerHTML = renderGescoRosterConflicts(result.conflicts);
        await renderCandidates($("candidatesContent"));
      } catch (error) {
        if (message) { message.textContent = error.message || "Synchronisation GESCO impossible."; message.className = "message error"; message.classList.remove("hidden"); }
      } finally {
        if (button) { button.disabled = false; button.textContent = "Synchroniser le roster de l'année suivante"; }
      }
      return;
    }

    if (id === "gescoSearchForm") {
      event.preventDefault();

      const button = $("gescoSearchButton");
      const message = $("gescoSearchMessage");
      const output = $("gescoSearchResults");
      const query = $("gescoSearchQuery")?.value.trim() || "";

      if (button) {
        button.disabled = true;
        button.textContent = "Recherche...";
      }
      if (message) {
        message.textContent = "";
        message.className = "message hidden";
      }
      if (output) output.innerHTML = "";

      try {
        const result = await api(
          `/api/admin/candidates/gesco-search?q=${encodeURIComponent(query)}`
        );
        const students = Array.isArray(result.students) ? result.students : [];

        if (!output) return;
        if (!students.length) {
          output.innerHTML = '<p class="help">Aucun élève trouvé dans GESCO.</p>';
        } else {
          output.innerHTML = students.map(student => `
            <article class="candidate-card">
              <strong>${escapeHtml(student.lastName)} ${escapeHtml(student.firstNames)}</strong>
              <p>Matricule : ${escapeHtml(student.studentNumber)}</p>
              <p>Classe : ${escapeHtml(student.className)}</p>
              <p>Année scolaire : ${escapeHtml(student.schoolYear)}</p>
              <p>Identifiant GESCO : ${escapeHtml(student.id)}</p>
              <p>Identifiant année GESCO : ${escapeHtml(student.schoolYearId)}</p>
              <form class="gescoEnrollForm" data-student-id="${escapeHtml(student.id)}"
                data-school-year-id="${escapeHtml(student.schoolYearId)}">
                <label>Session d'examen</label>
                <select name="sessionId" required>
                  <option value="">Choisir la session</option>
                  ${optionsForSessions()}
                </select>
                <label>Classe locale</label>
                <select name="classId" required>
                  <option value="">Choisir la classe</option>
                  ${optionsForClasses()}
                </select>
                <label>Sexe (à confirmer par l'administration)</label>
                <select name="sex" required>
                  <option value="">Choisir</option>
                  <option value="M">Masculin</option>
                  <option value="F">Féminin</option>
                </select>
                <button type="submit">Inscrire dans Examens Diocésains</button>
                <div class="message hidden" role="status" aria-live="polite"></div>
              </form>
            </article>
          `).join("");
        }
      } catch (error) {
        if (message) {
          message.textContent = error.message || "Recherche GESCO impossible.";
          message.className = "message error";
          message.classList.remove("hidden");
        }
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "Rechercher dans GESCO";
        }
      }
      return;
    }

    if (id === "candidateImportForm") {
  event.preventDefault();

  const button = $("candidateImportButton");
  const message = $("candidateImportMessage");

  const showImportMessage = (text, type = "info") => {
    if (!message) return;

    message.textContent = text;
    message.className = `message ${type}`;
    message.classList.remove("hidden");
  };

  try {
    if (!importedCandidates.length) {
      throw new Error("Sélectionne d'abord un fichier valide.");
    }

    const activeSession = currentSessions.find(
      row => Number(row.is_active) === 1
    );

    const sessionId = Number(activeSession?.id);
    const examId = Number($("importExam").value);
    const classId = Number($("importClass").value);

    if (!sessionId) {
      throw new Error(
        "Aucune session académique active. Active une session avant l'importation."
      );
    }

    if (!examId || !classId) {
      throw new Error("Sélectionne l'examen et la classe.");
    }

    if (!confirm(
      `Confirmer l'importation de ${importedCandidates.length} candidat(s) ?`
    )) {
      return;
    }

    if (button) {
      button.disabled = true;
      button.textContent = "Importation en cours...";
    }

    const result = await api("/api/admin/candidates/import", {
      method: "POST",
      body: JSON.stringify({
        sessionId,
        examId,
        classId,
        candidates: importedCandidates
      })
    });

    const importedCount = result.imported || 0;
    const rejectedCount = result.rejected?.length || 0;

    importedCandidates = [];
    form.reset();

    await renderCandidates($("candidatesContent"));

    const newMessage = $("candidateImportMessage");

    if (newMessage) {
      newMessage.textContent =
        `${importedCount} candidat(s) importé(s). ` +
        `${rejectedCount} ligne(s) rejetée(s).`;

      newMessage.className = "message success";
      newMessage.classList.remove("hidden");
    }

    return;

  } catch (error) {
    showImportMessage(
      error.message || "Erreur lors de l'importation.",
      "error"
    );

    if (button) {
      button.disabled = importedCandidates.length === 0;
      button.textContent = "Importer les candidats";
    }

    return;
  }
}


  if (id === "candidateForm") {
  event.preventDefault();

  const submitButton = form.querySelector(
    'button[type="submit"]'
  );

  const showCandidateMessage = (message, type = "info") => {
    const element = $("candidateFormMessage");

    if (!element) return;

    element.textContent = message;
    element.className = `message ${type}`;
    element.classList.remove("hidden");
  };

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Enregistrement...";
  }

  try {
    const body = formObject(form);

    body.sessionId = Number(body.sessionId);
    body.classId = Number(body.classId);
    body.confirmDuplicate = false;

    let result;

    try {
      result = await api("/api/admin/candidates", {
        method: "POST",
        body: JSON.stringify(body)
      });

    } catch (error) {
      if (
        error.status !== 409 ||
        !error.data?.duplicateWarning
      ) {
        throw error;
      }

      const existingClass =
        currentAcademicData?.classes?.find(
          row =>
            Number(row.id) ===
            Number(error.data.existingClassId)
        );

      const className = existingClass
        ? existingClass.name
        : "une autre classe";

      const warning =
        `${error.data.message}\n\n` +
        `Candidat déjà enregistré en : ${className}\n` +
        `Numéro de table : ${error.data.existingTableNumber}\n\n` +
        `Souhaites-tu quand même inscrire ce candidat ?`;

      if (!confirm(warning)) {
        return;
      }

      result = await api("/api/admin/candidates", {
        method: "POST",
        body: JSON.stringify({
          ...body,
          confirmDuplicate: true
        })
      });
    }

    const successMessage =
      `${result.message || "Candidat enregistré."} ` +
      `Numéro de table : ${result.candidate?.tableNumber || ""}`;

    await renderCandidates($("candidatesContent"));

    const newMessage = $("candidateFormMessage");

    if (newMessage) {
      newMessage.textContent = successMessage;
      newMessage.className = "message success";
      newMessage.classList.remove("hidden");
    }

    return;

  } catch (error) {
    showCandidateMessage(
      error.message || "Erreur lors de l'enregistrement du candidat.",
      "error"
    );

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Enregistrer le candidat";
    }

    return;
  }
}
if (id === "deadlineForm") {
  event.preventDefault();

  const submitButton = form.querySelector('button[type="submit"]');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Enregistrement...";
  }

  try {
    const body = formObject(form);

    body.sessionId = Number(body.sessionId);
    body.examId = Number(body.examId);
    body.classId = Number(body.classId);
    body.opensAt = localDateToIso(body.opensAt);
    body.closesAt = localDateToIso(body.closesAt);

    await api("/api/admin/deadlines", {
      method: "POST",
      body: JSON.stringify(body)
    });

    await renderDeadlines($("deadlinesContent"));

    const message = $("deadlineFormMessage");

    if (message) {
      message.textContent = "Échéance enregistrée avec succès.";
      message.className = "message success";
      message.classList.remove("hidden");
    }

    return;

  } catch (error) {
    const message = $("deadlineFormMessage");

    if (message) {
      message.textContent =
        error.message || "Erreur lors de l'enregistrement de l'échéance.";
      message.className = "message error";
      message.classList.remove("hidden");
    }

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Enregistrer l'échéance";
    }

    return;
  }
}
  
    if (id === "extensionForm") {
  event.preventDefault();

  const submitButton = form.querySelector('button[type="submit"]');

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Prolongation en cours...";
  }

  try {
    const body = formObject(form);
    const assignmentId = body.assignmentId;

    delete body.assignmentId;

    body.newClosingAt = localDateToIso(
      body.newClosingAt
    );

    await api(
      `/api/admin/assignments/${encodeURIComponent(assignmentId)}/extension`,
      {
        method: "POST",
        body: JSON.stringify(body)
      }
    );

    await renderDeadlines($("deadlinesContent"));

    const message = $("extensionFormMessage");

    if (message) {
      message.textContent = "Prolongation accordée avec succès.";
      message.className = "message success";
      message.classList.remove("hidden");
    }

    return;

  } catch (error) {
    const message = $("extensionFormMessage");

    if (message) {
      message.textContent =
        error.message || "Erreur lors de la prolongation.";
      message.className = "message error";
      message.classList.remove("hidden");
    }

    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Accorder la prolongation";
    }

    return;
  }
}

    if (id === "resultFilterForm") {
      event.preventDefault();

      const filters = {
        sessionId: $("resultSession").value,
        examId: $("resultExam").value,
        classId: $("resultClass").value
      };

      await fetchResults(filters);
      return;
    }

    // Filtrage des statistiques
    if (id === "statisticsFilterForm") {
      event.preventDefault();

      await fetchStatistics();
      return;
    }

  
if (id === "publishForm") {
  event.preventDefault();

  const message = $("publishFormMessage");
  const button = form.querySelector('button[type="submit"]');

  if (!currentResultFilters) {
    if (message) {
      message.textContent =
        "Sélectionne d'abord une classe.";
      message.className = "message error";
    }
    return;
  }

  if (
    !confirm(
      "Confirmer la publication officielle de ces résultats ?"
    )
  ) {
    return;
  }

  const body = {
    ...currentResultFilters,
    reason: $("publishReason").value
  };

  button.disabled = true;
  button.textContent = "Publication en cours...";

  try {
    const result = await api(
      "/api/admin/results/publish",
      {
        method: "POST",
        body: JSON.stringify(body)
      }
    );

    await fetchResults(currentResultFilters);

    const successMessage = $("publishFormMessage");

    if (successMessage) {
      successMessage.textContent =
        result.message || "Publication enregistrée.";

      successMessage.className = "message success";
    }

  } catch (error) {
    if (message) {
      message.textContent =
        error.message || "Impossible de publier les résultats.";

      message.className = "message error";
    }

    button.disabled = false;
    button.textContent = "Publier les résultats";
  }

  return;
}


    if (id === "markForm") {
      event.preventDefault();

      const submitButton = form.querySelector('button[type="submit"]');
      const scrollPosition = window.scrollY;

      const showMarkMessage = (message, type = "info") => {
        const element = $("markFormMessage");
        if (!element) return;

        element.textContent = message;
        element.className = `message ${type}`;
        element.classList.remove("hidden");
      };

      const body = formObject(form);

      body.assignmentId = Number(body.assignmentId);
      body.candidateId = Number(body.candidateId);
      body.score = Number(body.score);

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Enregistrement...";
      }

      try {
        const result = await api("/api/teacher/marks", {
          method: "POST",
          body: JSON.stringify(body)
        });

        const successMessage =
          result.message || "Note enregistrée et verrouillée.";

        await loadTeacherCandidates(body.assignmentId);

        showMarkMessage(successMessage, "success");

        // Le rafraîchissement remplace le formulaire : restaurer
        // la position de lecture pour éviter un retour en haut.
        requestAnimationFrame(() => {
          window.scrollTo({
            top: scrollPosition,
            behavior: "auto"
          });
        });
      } catch (error) {
        const networkFailure = error instanceof TypeError || !error.status;
        if (networkFailure && currentUser?.id && window.ExamOfflineMarks) {
          try {
            body.tableNumber = $("markCandidate")?.selectedOptions?.[0]?.textContent?.trim() || "";
            await window.ExamOfflineMarks.enqueue(currentUser.id, body);
            showMarkMessage("Note conservée sur cet appareil. Elle reste en attente et ne sera officielle qu'après validation du serveur.", "info");
            if (submitButton) { submitButton.disabled = false; submitButton.textContent = "Enregistrer la note"; }
            await refreshPendingMarks();
            return;
          } catch (storageError) {
            showMarkMessage("Impossible de joindre le serveur et d'enregistrer la note localement : " + storageError.message, "error");
          }
        } else {
          showMarkMessage(error.message || "Erreur lors de l'enregistrement de la note.", "error");
        }

        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = "Enregistrer la note";
        }

        // Garder l'erreur près du bouton et ne pas afficher
        // le message global en haut de la page.
      }

      return;
    }

    if (id === "teacherCorrectionForm") {
  event.preventDefault();

  const button = form.querySelector(
    'button[type="submit"]'
  );

  const message = $("teacherCorrectionFormMessage");

  try {
    button.disabled = true;
    button.textContent = "Envoi en cours...";

    const body = formObject(form);

    delete body.assignmentId;

    body.markId = Number(body.markId);
    body.proposedScore = Number(body.proposedScore);

    await api("/api/teacher/correction-requests", {
      method: "POST",
      body: JSON.stringify(body)
    });

    await renderTeacherCorrections();

    const successMessage = $("teacherCorrectionFormMessage");

    if (successMessage) {
      successMessage.textContent =
        "Votre demande de correction a bien été envoyée.";

      successMessage.className = "message success";
    }

  } catch (error) {
    if (message) {
      message.textContent =
        error.message || "Impossible d'envoyer la demande.";

      message.className = "message error";
    }

    button.disabled = false;
    button.textContent = "Envoyer la demande";
  }

  return;
    }
  } catch (error) {
    showMessage(
      error.message || "Une erreur est survenue lors du traitement du formulaire.",
      "error"
    );
  }
}


function printReport(reportId) {
  const report = document.getElementById(reportId);

  if (!report) {
    showMessage("Le rapport à imprimer est introuvable.", "error");
    return;
  }

  const view = report.closest(".dashboard-view, .teacher-view");

  if (!view) {
    showMessage("La section contenant le rapport est introuvable.", "error");
    return;
  }

  // Mémoriser les éléments parents et leurs styles.
  const savedElements = [];
  const ancestors = new Set();

  let element = report;

  while (element && element !== document.documentElement) {
    ancestors.add(element);

    savedElements.push({
      element,
      className: element.getAttribute("class"),
      style: element.getAttribute("style")
    });

    element.classList.remove("hidden");

    element.style.setProperty("display", "block", "important");
    element.style.setProperty("visibility", "visible", "important");
    element.style.setProperty("position", "static", "important");
    element.style.setProperty("height", "auto", "important");
    element.style.setProperty("max-height", "none", "important");
    element.style.setProperty("overflow", "visible", "important");

    element = element.parentElement;
  }

  // Exclure tout ce qui ne fait pas partie du rapport
  // ni de ses éléments parents.
  const excludedElements = [];

  document.body.querySelectorAll("*").forEach(item => {
    if (!report.contains(item) && !ancestors.has(item)) {
      excludedElements.push({
        element: item,
        hadAttribute: item.hasAttribute("data-print-excluded"),
        oldValue: item.getAttribute("data-print-excluded")
      });

      item.setAttribute("data-print-excluded", "true");
    }
  });

  document.querySelectorAll(".print-active").forEach(item => {
    item.classList.remove("print-active");
  });

  view.classList.add("print-active");

  const previousTarget = report.getAttribute("data-print-target");
  report.setAttribute("data-print-target", "true");

  document.body.dataset.printReport = reportId;

  const printStyle = document.createElement("style");
  printStyle.id = "temporary-print-override";

  printStyle.textContent = `
    @media print {
      html, body {
        display: block !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        background: #fff !important;
        color: #000 !important;
      }

      body[data-print-report] [data-print-excluded] {
        display: none !important;
      }

      body[data-print-report] .print-active,
      body[data-print-report] [data-print-target] {
        visibility: visible !important;
      }

      body[data-print-report] [data-print-target] {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        margin: 0 !important;
        padding: 0 !important;
        color: #000 !important;
        background: #fff !important;
        box-sizing: border-box !important;
      }

      body[data-print-report] [data-print-target] button,
      body[data-print-report] [data-print-target] .no-print {
        display: none !important;
      }
    }
  `;

  document.head.appendChild(printStyle);

  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;

    document.body.removeAttribute("data-print-report");

    view.classList.remove("print-active");

    if (previousTarget === null) {
      report.removeAttribute("data-print-target");
    } else {
      report.setAttribute("data-print-target", previousTarget);
    }

    excludedElements.forEach(saved => {
      if (saved.hadAttribute) {
        saved.element.setAttribute(
          "data-print-excluded",
          saved.oldValue
        );
      } else {
        saved.element.removeAttribute("data-print-excluded");
      }
    });

    printStyle.remove();

    savedElements.forEach(saved => {
      if (saved.className === null) {
        saved.element.removeAttribute("class");
      } else {
        saved.element.setAttribute("class", saved.className);
      }

      if (saved.style === null) {
        saved.element.removeAttribute("style");
      } else {
        saved.element.setAttribute("style", saved.style);
      }
    });

    window.removeEventListener("afterprint", cleanup);
  };

  window.addEventListener("afterprint", cleanup, { once: true });

  requestAnimationFrame(() => {
    window.print();
  });
}


async function handleClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;

  event.preventDefault();

  const action = button.dataset.action;
  const id = button.dataset.id;
  const listType = button.dataset.type;

  function setLocalMessage(elementId, text, type = "info") {
    const element = $(elementId);

    if (!element) return;

    element.textContent = text;
    element.className = `message ${type}`;
  }

  try {
    if (action === "generate-candidate-list") {
      await generateCandidateList(listType);
      return;
    }

    if (action === "print-candidate-list") {
      printReport("candidateListReport");
      return;
    }

    clearMessage();

    if (action === "gesco-sync-audit") {
      const output = $("gescoSyncAuditOutput");
      const message = $("gescoSyncAuditMessage");
      button.disabled = true;
      button.textContent = "Chargement de l'historique...";
      if (message) {
        message.textContent = "";
        message.className = "message hidden";
      }
      if (output) output.innerHTML = "";
      try {
        const result = await api("/api/admin/candidates/gesco-sync-audit?limit=20");
        const audits = Array.isArray(result.audits) ? result.audits : [];
        if (!output) return;
        if (!audits.length) {
          output.innerHTML = '<p class="help">Aucune synchronisation GESCO enregistrée pour le moment.</p>';
        } else {
          output.innerHTML = audits.map(audit => {
            const details = audit.details && typeof audit.details === "object" ? audit.details : {};
            const date = audit.createdAt ? new Date(audit.createdAt).toLocaleString("fr-FR") : "Date inconnue";
            const statusLabels = { success: "Réussie", partial: "Partielle", rejected: "Rejetée", failed: "Échec" };
            const statusLabel = statusLabels[audit.status] || audit.status || "Inconnu";
            return `
              <article class="candidate-card">
                <strong>Synchronisation du ${escapeHtml(date)}</strong>
                <p>État : <strong>${escapeHtml(statusLabel)}</strong></p>
                <p>Session Examens : ${escapeHtml(details.examensSessionLabel || details.examensSessionId || "Non précisée")}</p>
                <p>Année GESCO : ${escapeHtml(details.gescoSchoolYearLabel || details.gescoSchoolYearId || audit.gescoSchoolYearId || "Non précisée")}</p>
                <p>Élèves du roster : ${Number(details.rosterCount ?? 0)} · Créés : ${Number(details.created ?? 0)} · Déjà liés : ${Number(details.alreadyLinked ?? 0)} · Ignorés : ${Number(details.skipped ?? 0)} · Conflits : ${Number(details.conflictCount ?? 0)}</p>
                <p>Opération effectuée par : ${escapeHtml(audit.performedBy || "Compte non renseigné")}</p>
              </article>
            `;
          }).join("");
        }
      } catch (error) {
        if (message) {
          message.textContent = error.message || "Impossible de charger l'historique GESCO.";
          message.className = "message error";
        }
      } finally {
        button.disabled = false;
        button.textContent = "Consulter l'historique des synchronisations";
      }
      return;
    }

        if (action === "subject-edit") {
      const subject = currentSubjects.find(
        item => Number(item.id) === Number(id)
      );

      if (!subject) {
        showMessage("Matière introuvable.", "error");
        return;
      }

      const card = button.closest(".subject-card");
      if (!card) return;

      const existingForm = card.querySelector(".subject-edit-form");

      if (existingForm) {
        existingForm.remove();
        return;
      }

      const form = document.createElement("form");
      form.className = "subject-edit-form";

      form.innerHTML = `
        <label>Nouvel intitulé</label>
        <input
          type="text"
          name="name"
          minlength="2"
          maxlength="100"
          required
          value="${escapeHtml(subject.name || "")}"
        >
        <button type="submit">Enregistrer la modification</button>
        <div class="message hidden" role="status"></div>
      `;

      card.appendChild(form);
      return;
    }

    if (action === "print-statistics") {
      printReport("statisticsReport");
      return;
    }

    if (action === "print-results") {
      printReport("resultsReport");
      return;
    }

    if (action === "generate-room-draw") {
      await generateRoomDraw();
      return;
    }

    if (action === "view-room-draw") {
      await viewRoomDraw(id);
      return;
    }

    if (action === "freeze-room-draw") {
      await freezeRoomDraw(id);
      return;
    }

    if (action === "print-room-draw") {
      printReport("roomDrawReport");
      return;
    }

    // Activation d'une session
    if (action === "activate-session") {
      if (!confirm("Activer cette session académique ?")) {
        return;
      }

      button.disabled = true;

      try {
        await api(
          `/api/admin/sessions/${id}/activate`,
          {
            method: "POST"
          }
        );

        await renderSessions($("sessionsContent"));

        setLocalMessage(
          `sessionActivationMessage${id}`,
          "Session activée avec succès.",
          "success"
        );

      } catch (error) {
        setLocalMessage(
          `sessionActivationMessage${id}`,
          error.message || "Impossible d'activer cette session.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

    if (action === "teacher-edit") {
  const teacher = currentTeachers.find(
    row => String(row.id) === String(id)
  );

  if (!teacher) {
    showMessage("Enseignant introuvable.", true);
    return;
  }

  const card = button.closest(".teacher-card");

  if (!card) return;

  const existingForm = card.querySelector(".teacher-edit-form");

  if (existingForm) {
    existingForm.remove();
    return;
  }

  card.insertAdjacentHTML("beforeend", `
    <form class="teacher-edit-form">
      <label>
        Nom complet
        <input
          type="text"
          name="full_name"
          value="${escapeHtml(teacher.full_name || "")}"
          required
        >
      </label>

      <label>
        Identifiant
        <input
          type="text"
          name="username"
          value="${escapeHtml(teacher.username || "")}"
          required
        >
      </label>

      <button type="button" data-action="teacher-edit-save" data-id="${escapeHtml(teacher.id)}">
        Enregistrer la modification
      </button>
    </form>
  `);

  return;
}
// Activation ou désactivation d'un enseignant
  if (action === "teacher-edit-save") {
  const teacherId = button.dataset.id;
  const form = button.closest(".teacher-edit-form");

  if (!form) {
    showMessage("Formulaire de modification introuvable.", "error");
    return;
  }

  const fullName = form.querySelector('[name="full_name"]').value.trim();
  const username = form.querySelector('[name="username"]').value.trim();

  button.disabled = true;
  button.textContent = "Enregistrement...";

  try {
    await api(`/api/admin/teachers/${teacherId}`, {
      method: "PATCH",
      body: JSON.stringify({
        full_name: fullName,
        username
      })
    });

    await renderTeachers($("teachersContent"));

    showMessage(
      "Profil enseignant modifié avec succès.",
      "success"
    );

  } catch (error) {
    showMessage(
      error.message || "Erreur lors de la modification.",
      "error"
    );

    button.disabled = false;
    button.textContent = "Enregistrer la modification";
  }

  return;
}

    
    // Activation ou désactivation d'un enseignant
    if (action === "teacher-status") {
      const active = button.dataset.active === "true";

      button.disabled = true;

      try {
        await api(
          `/api/admin/teachers/${id}/status`,
          {
            method: "PATCH",
            body: JSON.stringify({ active })
          }
        );

        await renderTeachers($("teachersContent"));

        setLocalMessage(
          `teacherStatusMessage${id}`,
          active
            ? "Compte enseignant activé."
            : "Compte enseignant désactivé.",
          "success"
        );

      } catch (error) {
        setLocalMessage(
          `teacherStatusMessage${id}`,
          error.message || "Impossible de modifier le statut.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

    // Réinitialisation du mot de passe enseignant
    if (action === "teacher-reset") {
      if (
        !confirm(
          "Réinitialiser le mot de passe de cet enseignant à 123456 ?"
        )
      ) {
        return;
      }

      button.disabled = true;

      try {
        await api(
          `/api/admin/teachers/${id}/reset-password`,
          {
            method: "POST"
          }
        );

        setLocalMessage(
          `teacherResetMessage${id}`,
          "Mot de passe réinitialisé à 123456. L'enseignant devra le modifier à sa prochaine connexion.",
          "success"
        );

      } catch (error) {
        setLocalMessage(
          `teacherResetMessage${id}`,
          error.message || "Impossible de réinitialiser le mot de passe.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

    // Annulation de la modification d'un candidat
    if (action === "candidate-edit-cancel") {
      const formContainer = $(`candidateEditForm${id}`);

      if (formContainer) {
        formContainer.innerHTML = "";
        formContainer.classList.add("hidden");
      }

      return;
    }

// Rapprochement d'un homonyme détecté pendant la synchronisation GESCO.
if (action === "gesco-roster-homonym-link") {
  const studentId = button.dataset.studentId;
  const schoolYearId = button.dataset.yearId;
  const candidate = currentCandidates.find(row => String(row.id) === String(id));
  if (!candidate || !studentId || !schoolYearId) {
    showMessage("Candidat ou identité GESCO introuvable. Actualisez la liste.", "error");
    return;
  }
  const confirmed = confirm(
    `Confirmer la liaison de ${candidate.last_name} ${candidate.first_name} (table ${candidate.table_number}) avec l'élève GESCO ID ${studentId} ? Le serveur vérifiera le nom, le prénom, le sexe et la classe. Les notes et le numéro de table ne seront pas modifiés.`
  );
  if (!confirmed) return;
  button.disabled = true;
  button.textContent = "Vérification...";
  try {
    await api(`/api/admin/candidates/${id}/gesco-link`, {
      method: "POST",
      body: JSON.stringify({
        gescoStudentId: studentId,
        gescoSchoolYearId: schoolYearId
      })
    });
    await renderCandidates($("candidatesContent"));
    showMessage("Homonyme vérifié et lié à GESCO. Notes et numéro de table conservés.", "success");
  } catch (error) {
    showMessage(error.message || "La liaison manuelle a été refusée.", "error");
    button.disabled = false;
    button.textContent = "Vérifier et lier ce candidat";
  }
  return;
}

// Liaison manuelle et contrôlée avec l'identité GESCO
if (action === "candidate-gesco-link") {
  const candidate = currentCandidates.find(row => String(row.id) === String(id));
  const formContainer = $(`candidateGescoForm${id}`);

  if (!candidate || !formContainer) return;

  formContainer.classList.remove("hidden");
  formContainer.innerHTML = `
    <form>
      <label>Identifiant élève GESCO</label>
      <input name="gescoStudentId" maxlength="64"
        value="${escapeHtml(candidate.gesco_student_id || "")}" required>
      <label>Identifiant année scolaire GESCO</label>
      <input name="gescoSchoolYearId" maxlength="64"
        value="${escapeHtml(candidate.gesco_school_year_id || "")}" required>
      <div class="action-list">
        <button type="button" data-action="candidate-gesco-link-save" data-id="${escapeHtml(id)}">
          Enregistrer la liaison
        </button>
        <button type="button" class="secondary" data-action="candidate-gesco-link-cancel" data-id="${escapeHtml(id)}">
          Annuler
        </button>
      </div>
      <div class="message hidden" role="status" aria-live="polite"></div>
    </form>
  `;
  return;
}

if (action === "candidate-gesco-link-cancel") {
  const formContainer = $(`candidateGescoForm${id}`);
  if (formContainer) {
    formContainer.innerHTML = "";
    formContainer.classList.add("hidden");
  }
  return;
}

if (action === "candidate-gesco-link-save") {
  const formContainer = $(`candidateGescoForm${id}`);
  const form = formContainer?.querySelector("form");
  const message = form?.querySelector(".message");
  if (!form) return;

  const body = Object.fromEntries(new FormData(form).entries());
  button.disabled = true;
  button.textContent = "Enregistrement...";

  try {
    await api(`/api/admin/candidates/${id}/gesco-link`, {
      method: "POST",
      body: JSON.stringify(body)
    });
    await renderCandidates($("candidatesContent"));
    showMessage("Liaison GESCO enregistrée. Notes et numéro de table conservés.", "success");
  } catch (error) {
    if (message) {
      message.textContent = error.message || "Impossible d'enregistrer la liaison GESCO.";
      message.className = "message error";
    }
    button.disabled = false;
    button.textContent = "Enregistrer la liaison";
  }
  return;
}

// Modification des informations d'un candidat
if (action === "candidate-edit") {
  const candidate = currentCandidates.find(
    row => String(row.id) === String(id)
  );

  if (!candidate) {
    return;
  }

  const formContainer = $(`candidateEditForm${id}`);

  if (!formContainer) {
    return;
  }

  formContainer.classList.remove("hidden");

  formContainer.innerHTML = `
    <form data-action="candidate-edit-form" data-id="${escapeHtml(id)}">
      <label>Nom</label>
      <input
        name="lastName"
        value="${escapeHtml(candidate.last_name)}"
        minlength="2"
        maxlength="80"
        required
      >

      <label>Prénom</label>
      <input
        name="firstName"
        value="${escapeHtml(candidate.first_name)}"
        minlength="2"
        maxlength="100"
        required
      >

      <label>Sexe</label>
      <select name="sex" required>
        <option value="M" ${candidate.sex === "M" ? "selected" : ""}>
          Masculin
        </option>
        <option value="F" ${candidate.sex === "F" ? "selected" : ""}>
          Féminin
        </option>
      </select>

      <div class="action-list">
        <button
  type="button"
  data-action="candidate-edit-save"
  data-id="${escapeHtml(id)}"
>
  Enregistrer
</button>
        <button type="button" class="secondary" data-action="candidate-edit-cancel" data-id="${escapeHtml(id)}">
          Annuler
        </button>
      </div>

      <div class="message hidden" role="status"></div>
    </form>
  `;

  return;
}

// Enregistrement des modifications d'un candidat
if (action === "candidate-edit-save") {
  const formContainer = $(`candidateEditForm${id}`);
  const editForm = formContainer?.querySelector("form");
  const message = editForm?.querySelector(".message");

  if (!editForm) {
    showMessage("Formulaire de modification introuvable.", "error");
    return;
  }

  button.disabled = true;
  button.textContent = "Enregistrement...";

  try {
    const body = Object.fromEntries(
      new FormData(editForm).entries()
    );

    await api(`/api/admin/candidates/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    });

    await renderCandidates($("candidatesContent"));

    showMessage(
      "Les informations du candidat ont été modifiées avec succès.",
      "success"
    );

  } catch (error) {
    if (message) {
      message.textContent =
        error.message || "Impossible de modifier ce candidat.";
      message.className = "message error";
    }

    button.disabled = false;
    button.textContent = "Enregistrer";
  }

  return;
}

    
    // Activation ou désactivation d'un candidat
    if (action === "candidate-status") {
      const active = button.dataset.active === "true";

      if (!confirm(
        active
          ? "Réactiver ce candidat ?"
          : "Désactiver ce candidat ? Ses notes et son historique seront conservés."
      )) {
        return;
      }

      button.disabled = true;

      try {
        await api(
          `/api/admin/candidates/${id}/status`,
          {
            method: "PATCH",
            body: JSON.stringify({ active })
          }
        );

        await renderCandidates($("candidatesContent"));

      } catch (error) {
        setLocalMessage(
          `candidateStatusMessage${id}`,
          error.message || "Impossible de modifier le statut du candidat.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

// Modification d'une attribution
if (action === "assignment-edit") {
  const assignment = currentAssignments.find(
    row => String(row.id) === String(id)
  );

  if (!assignment) {
    showMessage("Attribution introuvable.", "error");
    return;
  }

  const card = button.closest(".assignment-card");
  if (!card) return;

  const existingForm = card.querySelector(
    ".assignment-edit-form"
  );

  if (existingForm) {
    existingForm.remove();
    return;
  }

  card.insertAdjacentHTML("beforeend", `
    <form class="assignment-edit-form" data-id="${escapeHtml(assignment.id)}">
      <label>Session</label>
      <select name="sessionId" required>
        ${optionsForSessions()}
      </select>

      <label>Examen</label>
      <select name="examId" required>
        ${optionsForExams()}
      </select>

      <label>Classe</label>
      <select name="classId" required>
        ${optionsForClasses(assignment.exam_id)}
      </select>

      <label>Matière</label>
      <select name="subjectId" required>
        ${optionsForSubjects()}
      </select>

      <label>Enseignant ou administrateur</label>
      <select name="teacherId" required>
        ${optionsForTeachers()}
      </select>

      <label>Coefficient</label>
      <input
        name="coefficient"
        type="number"
        min="0.01"
        step="0.01"
        value="${escapeHtml(assignment.coefficient)}"
        required
      >

      <button type="submit">Enregistrer la modification</button>
      <button type="button" class="secondary"
        data-action="assignment-edit-cancel">
        Annuler
      </button>

      <div class="message hidden" role="status"></div>
    </form>
  `);

  const form = card.querySelector(".assignment-edit-form");
form.elements.examId.addEventListener("change", () => {
  const selectedExam = form.elements.examId.value;

  form.elements.classId.innerHTML =
    `<option value="">Choisir une classe</option>${optionsForClasses(selectedExam)}`;
});
  form.elements.sessionId.value = assignment.session_id;
  form.elements.examId.value = assignment.exam_id;
  form.elements.classId.value = assignment.class_id;
  form.elements.subjectId.value = assignment.subject_id;
  form.elements.teacherId.value = assignment.teacher_id;

  return;
}

if (action === "assignment-edit-cancel") {
  button.closest(".assignment-edit-form")?.remove();
  return;
}
    
    // Activation ou désactivation d'une matière
    if (action === "subject-status") {
      const active = button.dataset.active === "true";

      button.disabled = true;

      try {
        await api(
          `/api/admin/subjects/${id}/status`,
          {
            method: "PATCH",
            body: JSON.stringify({ active })
          }
        );

        await renderAcademics($("academicsContent"));

        setLocalMessage(
          `subjectStatusMessage${id}`,
          active
            ? "Matière activée avec succès."
            : "Matière désactivée avec succès.",
          "success"
        );

      } catch (error) {
        setLocalMessage(
          `subjectStatusMessage${id}`,
          error.message || "Impossible de modifier le statut de la matière.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

    // Approbation ou rejet d'une correction
    if (action === "review-correction") {
      const decision = button.dataset.decision;

      const messageId = `correctionReviewMessage${id}`;

      let reason = "";

      if (decision === "rejected") {
        reason = prompt("Motif obligatoire du rejet :") || "";

        if (reason.trim().length < 5) {
          setLocalMessage(
            messageId,
            "Le motif du rejet doit contenir au moins 5 caractères.",
            "error"
          );

          return;
        }

      } else if (
        !confirm("Confirmer l'approbation de cette correction ?")
      ) {
        return;
      }

      button.disabled = true;

      try {
        await api(
          `/api/admin/correction-requests/${id}/review`,
          {
            method: "POST",
            body: JSON.stringify({
              decision,
              reason
            })
          }
        );

        const successText =
          decision === "approved"
            ? `La demande #${id} a été approuvée.`
            : `La demande #${id} a été rejetée.`;

        await renderAdminCorrections(
          $("correctionsContent")
        );

        const successMessage = document.createElement("div");

        successMessage.className = "message success";
        successMessage.setAttribute("role", "status");
        successMessage.setAttribute("aria-live", "polite");
        successMessage.textContent = successText;

        const correctionsContent = $("correctionsContent");

        if (correctionsContent) {
          correctionsContent.prepend(successMessage);
        }

      } catch (error) {
        setLocalMessage(
          messageId,
          error.message || "Impossible de traiter cette demande.",
          "error"
        );

        button.disabled = false;
      }

      return;
    }

    // Historique des publications
    if (action === "load-history") {
      await loadPublicationHistory();
      return;
    }

    // Consultation d'une publication
    if (action === "view-publication") {
      await viewPublication(id);
      return;
    }

    // Sélection d'une attribution pour la saisie des notes
    if (action === "select-assignment") {
      selectedTeacherAssignment = Number(id);

      setView("teacherMarksView", "teacher");

      if ($("teacherAssignmentSelect")) {
        $("teacherAssignmentSelect").value = id;
      }

      await loadTeacherCandidates(id);
      return;
    }

  } catch (error) {
    showMessage(
      error.message || "Une erreur est survenue.",
      "error"
    );
  }
}


/* =========================================
   GESTION DU MODE CLAIR ET DU MODE SOMBRE
========================================= */

function applyTheme(theme) {
  const selectedTheme = theme === "dark" ? "dark" : "light";

  document.body.dataset.theme = selectedTheme;

  const button = $("themeToggle");

  if (button) {
    if (selectedTheme === "dark") {
      button.textContent = "☀️ Mode clair";
      button.setAttribute(
        "aria-label",
        "Activer le mode clair"
      );
    } else {
      button.textContent = "🌙 Mode sombre";
      button.setAttribute(
        "aria-label",
        "Activer le mode sombre"
      );
    }
  }

  try {
    localStorage.setItem("examens-theme", selectedTheme);
  } catch (error) {
    console.warn("Impossible de mémoriser le thème.");
  }
}

function initializeTheme() {
  let savedTheme = "light";

  try {
    savedTheme =
      localStorage.getItem("examens-theme") || "light";
  } catch (error) {
    console.warn("Préférence de thème inaccessible.");
  }

  applyTheme(savedTheme);

  $("themeToggle")?.addEventListener("click", () => {
    const currentTheme = document.body.dataset.theme;

    applyTheme(
      currentTheme === "dark" ? "light" : "dark"
    );
  });
}

document.addEventListener(
  "submit",
  handleFormSubmit
);

document.addEventListener("click", event => {
  const navButton = event.target.closest("[data-view]");

  if (navButton) {
    const viewId = navButton.dataset.view;

    if (adminViews[viewId]) {
      setView(viewId, "admin");
    } else if (teacherViews[viewId]) {
      setView(viewId, "teacher");
    }

    return;
  }

  handleClick(event);
});

document.addEventListener("change", async event => {
  try {
    if (event.target.id === "listExam") {
  updateClassOptions(
    "listExam",
    "listClass"
  );
}
    if (event.target.id === "assignmentExam") {
      updateClassOptions(
        "assignmentExam",
        "assignmentClass"
      );
    }

    if (event.target.id === "deadlineExam") {
      updateClassOptions(
        "deadlineExam",
        "deadlineClass"
      );
    }

    if (event.target.id === "resultExam") {
      updateClassOptions(
        "resultExam",
        "resultClass"
      );
    }

    // Actualiser les classes selon l'examen choisi
    if (event.target.id === "statisticsExam") {
      updateClassOptions(
        "statisticsExam",
        "statisticsClass"
      );
    }

    if (
      event.target.id === "teacherAssignmentSelect"
    ) {
      selectedTeacherAssignment =
        Number(event.target.value);

      await loadTeacherCandidates(
        selectedTeacherAssignment
      );
    }

    if (
      event.target.id === "correctionAssignment"
    ) {
      await loadCorrectionMarks(
        event.target.value
      );
    }

  } catch (error) {
    showMessage(error.message, "error");
  }
});

$("logoutButton")?.addEventListener(
  "click",
  async () => {
    try {
      if (!offlineMode) await api("/api/logout", { method: "POST" });
      currentUser = null;
      offlineWorkspacePin = null;
      offlineWorkspaceCandidates = {};
      offlineMode = false;
      currentTeacherAssignments = [];
      currentAcademicData = null;
      currentResults = null;
      currentResultFilters = null;
      currentPublicationHistory = [];
      currentCandidates = [];
      currentSubjects = [];
      currentAssignments = [];
      currentTeachers = [];
      currentSessions = [];
      currentDeadlines = [];
      currentStatistics = null;
      selectedTeacherAssignment = null;
      selectedHistoryPublication = null;

      showPanel("loginPanel");

      showMessage(
        "Déconnexion effectuée.",
        "success"
      );

    } catch (error) {
      showMessage(error.message, "error");
    }
  }
);

initializeTheme();
initialize();


let deferredInstallPrompt = null;

const installAppButton = document.getElementById("installAppButton");

if (installAppButton) {
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();

    deferredInstallPrompt = event;
    installAppButton.classList.remove("hidden");
  });

  installAppButton.addEventListener("click", async () => {
    if (!deferredInstallPrompt) {
      alert(
        "Pour installer l'application, ouvre le menu de ton navigateur puis choisis « Installer l'application » ou « Ajouter à l'écran d'accueil »."
      );
      return;
    }

    deferredInstallPrompt.prompt();

    const choice = await deferredInstallPrompt.userChoice;

    if (choice.outcome === "accepted") {
      installAppButton.classList.add("hidden");
    }

    deferredInstallPrompt = null;
  });

  window.addEventListener("appinstalled", () => {
    installAppButton.classList.add("hidden");
    deferredInstallPrompt = null;
  });

  if (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  ) {
    installAppButton.classList.add("hidden");
  }
}

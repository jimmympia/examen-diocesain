
const panels = [
  "loading",
  "setupPanel",
  "loginPanel",
  "passwordPanel",
  "dashboardPanel"
];

const message = document.getElementById("message");

const adminViews = {
  adminOverview: {
    title: "Vue d'ensemble",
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
    title: "Examens, classes et matières",
    endpoint: "/api/admin/academics",
    target: "academicsContent"
  },
  candidatesView: {
    title: "Candidats",
    endpoint: "/api/admin/candidates",
    target: "candidatesContent"
  },
  deadlinesView: {
    title: "Délais de saisie",
    endpoint: "/api/admin/deadlines",
    target: "deadlinesContent"
  },
  progressView: {
    title: "Suivi de la saisie",
    endpoint: "/api/admin/progress",
    target: "progressContent"
  },
  correctionsView: {
    title: "Demandes de correction",
    endpoint: "/api/admin/correction-requests",
    target: "correctionsContent"
  },
  resultsView: {
    title: "Résultats",
    endpoint: "/api/admin/results",
    target: "resultsContent"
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
    title: "Mes demandes de correction",
    target: "teacherCorrectionsContent"
  }
};

let currentUser = null;
let currentTeacherAssignments = [];

function showPanel(id) {
  for (const panel of panels) {
    const element = document.getElementById(panel);
    if (element) {
      element.classList.toggle("hidden", panel !== id);
    }
  }
}

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.remove("hidden", "error");
  if (isError) message.classList.add("error");
}

function clearMessage() {
  message.textContent = "";
  message.classList.add("hidden");
  message.classList.remove("error");
}

async function api(path, options = {}) {
  const headers = {};

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(path, {
    method: options.method || "GET",
    credentials: "same-origin",
    headers,
    body: options.body !== undefined
      ? JSON.stringify(options.body)
      : undefined
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Erreur serveur (${response.status}).`);
  }

  return data;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatValue(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "boolean") {
    return value ? "Oui" : "Non";
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

function extractRows(data) {
  if (Array.isArray(data)) return data;

  if (!data || typeof data !== "object") return [];

  for (const key of [
    "items",
    "rows",
    "results",
    "teachers",
    "sessions",
    "classes",
    "exams",
    "subjects",
    "candidates",
    "deadlines",
    "assignments",
    "requests",
    "correctionRequests",
    "progress"
  ]) {
    if (Array.isArray(data[key])) return data[key];
  }

  const arrays = Object.values(data).filter(Array.isArray);
  if (arrays.length === 1) return arrays[0];

  return [data];
}

function renderTable(container, data, emptyMessage = "Aucune donnée disponible.") {
  if (!container) return;

  const rows = extractRows(data);

  if (!rows.length) {
    container.innerHTML = `<p class="empty-state">${escapeHtml(emptyMessage)}</p>`;
    return;
  }

  const columns = [...new Set(
    rows.flatMap(row =>
      row && typeof row === "object" && !Array.isArray(row)
        ? Object.keys(row)
        : ["information"]
    )
  )];

  const heading = key => {
    const labels = {
      id: "ID",
      fullName: "Nom complet",
      username: "Identifiant",
      role: "Rôle",
      isActive: "Actif",
      active: "Actif",
      name: "Nom",
      code: "Code",
      title: "Intitulé",
      sessionName: "Session",
      examName: "Examen",
      className: "Classe",
      subjectName: "Matière",
      teacherName: "Enseignant",
      coefficient: "Coefficient",
      candidateCount: "Candidats",
      tableNumber: "Numéro de table",
      score: "Note",
      entered: "Saisie effectuée",
      locked: "Verrouillée",
      status: "Statut",
      percentage: "Progression",
      expected: "Notes attendues",
      enteredCount: "Notes saisies",
      missing: "Notes manquantes",
      closingAt: "Date de clôture",
      dueAt: "Date limite",
      average: "Moyenne",
      decision: "Décision",
      rank: "Rang",
      sex: "Sexe",
      createdAt: "Date de création"
    };

    return labels[key] || key;
  };

  const header = columns.map(key =>
    `<th scope="col">${escapeHtml(heading(key))}</th>`
  ).join("");

  const body = rows.map(row => {
    const cells = columns.map(key => {
      const value = row && typeof row === "object"
        ? row[key]
        : row;

      return `<td>${escapeHtml(
        key === "passwordHash" || key === "password_hash"
          ? "Non affiché"
          : formatValue(value)
      )}</td>`;
    }).join("");

    return `<tr>${cells}</tr>`;
  }).join("");

  container.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr>${header}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <p class="table-count">${rows.length} élément(s)</p>
  `;
}

function renderObjectSummary(container, data) {
  if (!container) return;

  if (!data || typeof data !== "object") {
    container.textContent = formatValue(data);
    return;
  }

  const entries = Object.entries(data).filter(([, value]) =>
    value === null ||
    ["string", "number", "boolean"].includes(typeof value)
  );

  if (!entries.length) {
    renderTable(container, data);
    return;
  }

  container.innerHTML = `
    <div class="summary-grid">
      ${entries.map(([key, value]) => `
        <div class="summary-item">
          <span>${escapeHtml(key)}</span>
          <strong>${escapeHtml(formatValue(value))}</strong>
        </div>
      `).join("")}
    </div>
  `;
}

function setActiveNavigation(viewId) {
  document.querySelectorAll("[data-view]").forEach(button => {
    const active = button.dataset.view === viewId;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
}

function showDashboardForRole(user) {
  const admin = user.role === "admin";

  document.getElementById("adminDashboard")
    ?.classList.toggle("hidden", !admin);

  document.getElementById("teacherDashboard")
    ?.classList.toggle("hidden", admin);

  document.getElementById("adminNavigation")
    ?.classList.toggle("hidden", !admin);

  document.getElementById("teacherNavigation")
    ?.classList.toggle("hidden", admin);

  document.getElementById("userInfo").textContent =
    `${user.fullName} — ${admin ? "Administrateur" : "Enseignant"}`;

  showPanel("dashboardPanel");

  if (admin) {
    openAdminView("adminOverview");
  } else {
    openTeacherView("teacherOverview");
  }
}

function displayUser(user) {
  currentUser = user;

  if (user.mustChangePassword) {
    showPanel("passwordPanel");
    return;
  }

  showDashboardForRole(user);
}

async function openAdminView(viewId) {
  const view = adminViews[viewId];
  if (!view || currentUser?.role !== "admin") return;

  clearMessage();
  setActiveNavigation(viewId);

  const target = document.getElementById(view.target);
  if (!target) return;

  target.innerHTML = '<p class="loading-state">Chargement des données…</p>';

  try {
    const data = await api(view.endpoint);

    if (viewId === "adminOverview") {
      renderTable(target, data, "Aucune progression disponible.");
    } else {
      renderTable(target, data);
    }
  } catch (error) {
    target.textContent = error.message;
    showMessage(`Impossible de charger « ${view.title} ».`, true);
  }
}

async function loadTeacherAssignments() {
  const data = await api("/api/teacher/assignments");
  currentTeacherAssignments = extractRows(data);
  return currentTeacherAssignments;
}

async function openTeacherView(viewId) {
  const view = teacherViews[viewId];
  if (!view || currentUser?.role !== "teacher") return;

  clearMessage();
  setActiveNavigation(viewId);

  const target = document.getElementById(view.target);
  if (!target) return;

  target.innerHTML = '<p class="loading-state">Chargement des données…</p>';

  try {
    if (viewId === "teacherOverview") {
      const assignments = await loadTeacherAssignments();
      renderTable(target, assignments, "Aucune attribution pour le moment.");
      return;
    }

    if (viewId === "teacherMarksView") {
      await renderTeacherMarksView(target);
      return;
    }

    if (viewId === "teacherCorrectionsView") {
      target.innerHTML = `
        <p class="help">
          Les demandes de correction sont réservées aux notes déjà enregistrées.
          Cette rubrique sera raccordée à l'affichage de leur historique dans le
          prochain lot.
        </p>
      `;
    }
  } catch (error) {
    target.textContent = error.message;
    showMessage(`Impossible de charger « ${view.title} ».`, true);
  }
}

async function renderTeacherMarksView(target) {
  const assignments = await loadTeacherAssignments();

  if (!assignments.length) {
    target.innerHTML = '<p class="empty-state">Aucune attribution disponible.</p>';
    return;
  }

  const options = assignments.map(assignment => {
    const id = assignment.id ?? assignment.assignmentId;
    const label = [
      assignment.examName,
      assignment.className,
      assignment.subjectName
    ].filter(Boolean).join(" — ") || `Attribution ${id}`;

    return `
      <option value="${escapeHtml(id)}">
        ${escapeHtml(label)}
      </option>
    `;
  }).join("");

  target.innerHTML = `
    <div class="field-group">
      <label for="teacherAssignmentSelect">Choisir une attribution</label>
      <select id="teacherAssignmentSelect">
        ${options}
      </select>
    </div>
    <div id="teacherCandidateList" aria-live="polite">
      <p class="help">Choisis une attribution pour afficher les numéros de table.</p>
    </div>
  `;

  const select = document.getElementById("teacherAssignmentSelect");
  select.addEventListener("change", () => {
    loadTeacherCandidates(select.value);
  });

  if (select.value) {
    await loadTeacherCandidates(select.value);
  }
}

async function loadTeacherCandidates(assignmentId) {
  const target = document.getElementById("teacherCandidateList");
  if (!target || !assignmentId) return;

  target.innerHTML = '<p class="loading-state">Chargement des candidats…</p>';

  try {
    const data = await api(
      `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/candidates`
    );

    const rows = extractRows(data);

    // L'espace enseignant ne doit jamais afficher les noms des candidats.
    const anonymousRows = rows.map(row => ({
      tableNumber: row.tableNumber ?? row.table_number ?? "—",
      score: row.score ?? "Non saisie",
      entered: row.entered ?? row.hasMark ?? false,
      locked: row.locked ?? false
    }));

    renderTable(target, anonymousRows, "Aucun candidat dans cette attribution.");
  } catch (error) {
    target.textContent = error.message;
  }
}

document.querySelectorAll("#adminNavigation [data-view]").forEach(button => {
  button.addEventListener("click", () => {
    openAdminView(button.dataset.view);
  });
});

document.querySelectorAll("#teacherNavigation [data-view]").forEach(button => {
  button.addEventListener("click", () => {
    openTeacherView(button.dataset.view);
  });
});

async function initialize() {
  showPanel("loading");
  clearMessage();

  try {
    const health = await api("/api/health");

    document.getElementById("connectionStatus").textContent =
      health.database === "connected"
        ? "Base de données connectée"
        : "Base de données indisponible";

    const status = await api("/api/setup-status");

    if (status.setupRequired) {
      showPanel("setupPanel");
      return;
    }

    try {
      const user = await api("/api/me");
      displayUser(user);
      return;
    } catch (error) {
      if (!error.message.includes("Non connecté")) {
        throw error;
      }
    }

    showPanel("loginPanel");
  } catch (error) {
    showPanel("loginPanel");
    showMessage(
      "Impossible de joindre le serveur. Vérifie le déploiement et la base D1.",
      true
    );
    document.getElementById("connectionStatus").textContent =
      "Serveur indisponible";
  }
}

document.getElementById("setupForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const button = event.submitter;
  button.disabled = true;

  try {
    const result = await api("/api/setup", {
      method: "POST",
      body: {
        setupSecret: document.getElementById("setupSecret").value,
        fullName: document.getElementById("setupName").value,
        username: document.getElementById("setupUsername").value,
        password: document.getElementById("setupPassword").value
      }
    });

    showMessage(result.message || "Compte administrateur créé.");
    document.getElementById("setupForm").reset();
    showPanel("loginPanel");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const button = event.submitter;
  button.disabled = true;

  try {
    const result = await api("/api/login", {
      method: "POST",
      body: {
        username: document.getElementById("username").value,
        password: document.getElementById("password").value
      }
    });

    document.getElementById("loginForm").reset();
    displayUser(result.user);
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("passwordForm").addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();

  const button = event.submitter;
  button.disabled = true;

  try {
    const result = await api("/api/change-password", {
      method: "POST",
      body: {
        currentPassword: document.getElementById("currentPassword").value,
        newPassword: document.getElementById("newPassword").value
      }
    });

    document.getElementById("passwordForm").reset();
    showMessage(result.message || "Mot de passe modifié. Connecte-toi à nouveau.");
    currentUser = null;
    showPanel("loginPanel");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  const button = document.getElementById("logoutButton");
  button.disabled = true;

  try {
    await api("/api/logout", { method: "POST" });
    currentUser = null;
    currentTeacherAssignments = [];
    showPanel("loginPanel");
    showMessage("Déconnexion effectuée.");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

initialize();

const panels = [
  "loading",
  "setupPanel",
  "loginPanel",
  "passwordPanel",
  "dashboardPanel"
];

const message = document.getElementById("message");

function showPanel(id) {
  for (const panel of panels) {
    document.getElementById(panel).classList.toggle("hidden", panel !== id);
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
  const response = await fetch(path, {
    method: options.method || "GET",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json"
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Une erreur est survenue.");
  }

  return data;
}

function displayUser(user) {
  document.getElementById("userInfo").textContent =
    `${user.fullName} — ${user.role === "admin" ? "Administrateur" : "Enseignant"}`;

  if (user.mustChangePassword) {
    showPanel("passwordPanel");
  } else {
    showPanel("dashboardPanel");
  }
}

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

    showMessage(result.message);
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
    showMessage(result.message);
    showPanel("loginPanel");
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    showPanel("loginPanel");
    showMessage("Déconnexion effectuée.");
  } catch (error) {
    showMessage(error.message, true);
  }
});

initialize();

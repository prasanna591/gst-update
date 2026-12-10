const { app, BrowserWindow, dialog, ipcMain, Notification, shell } = require("electron");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");

let mainWindow;
let backendProcess;
let backendLogFd;
let quitting = false;

const isDev = !app.isPackaged;
const TRUSTED_ORIGIN = isDev ? "http://127.0.0.1:5173" : "http://127.0.0.1:8077";
const BLOCKED_PROTOCOLS = new Set(["file:", "javascript:", "data:", "blob:"]);
const EXTERNAL_HOSTS = new Set(["accounts.google.com", "oauth2.googleapis.com"]);
// WhatsApp deep links (wa.me) are opened straight in the system browser so
// "send wish" actually navigates instead of being silently denied.
const WHATSAPP_HOSTS = new Set(["wa.me", "api.whatsapp.com", "web.whatsapp.com", "www.whatsapp.com"]);
const projectRoot = path.resolve(__dirname, "../..");
const HEALTH_URL = "http://127.0.0.1:8077/api/health";
const devPython = path.join(projectRoot, "venv_build", "Scripts", "python.exe");
const BACKEND = isDev
  ? {
      command: fs.existsSync(devPython) ? devPython : "python",
      args: ["run_server.py"],
      cwd: path.join(projectRoot, "backend"),
    }
  : {
      command: path.join(process.resourcesPath, "backend", "GSTClientApp.exe"),
      args: [],
      cwd: path.join(process.resourcesPath, "backend"),
    };

function parseUrl(value) {
  try {
    return new URL(value);
  } catch (error) {
    return null;
  }
}

function isBlockedProtocol(parsed) {
  return Boolean(parsed && BLOCKED_PROTOCOLS.has(parsed.protocol));
}

function isTrustedUrl(parsed) {
  return Boolean(parsed && parsed.origin === TRUSTED_ORIGIN);
}

function isAllowedExternalUrl(parsed) {
  return Boolean(
    parsed &&
      parsed.protocol === "https:" &&
      EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())
  );
}

function isWhatsAppUrl(parsed) {
  return Boolean(
    parsed &&
      parsed.protocol === "https:" &&
      WHATSAPP_HOSTS.has(parsed.hostname.toLowerCase())
  );
}

function isAllowedNavigation(url, currentUrl) {
  const target = parseUrl(url);
  if (!target || isBlockedProtocol(target)) return false;
  if (isTrustedUrl(target)) return true;
  const current = parseUrl(currentUrl);
  if (!current || isBlockedProtocol(current)) return false;
  return (
    target.protocol === current.protocol &&
    target.hostname === current.hostname &&
    target.port === current.port &&
    target.pathname === current.pathname &&
    target.search === current.search &&
    target.hash !== current.hash
  );
}

ipcMain.handle("desktop-notify", async (event, payload = {}) => {
  if (!Notification || !Notification.isSupported()) return false;
  try {
    const note = new Notification({
      title: payload.title || "GST Client Management System",
      body: payload.body || "",
      silent: Boolean(payload.silent),
    });
    note.on("click", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
      if (payload.link) event.sender.send("notification-click", payload.link);
    });
    note.show();
    return true;
  } catch (error) {
    console.error("Desktop notification failed:", error);
    return false;
  }
});

function desktopToken() {
  try {
    const base = process.env.APPDATA || path.join(os.homedir(), ".gstclientapp");
    const file = path.join(base, "GSTClientApp", "desktop_token.json");
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof parsed.token === "string" ? parsed.token : "";
  } catch (error) {
    return "";
  }
}

function probeBackend() {
  return new Promise((resolve) => {
    const req = http.get(HEALTH_URL, { headers: { "X-Desktop-Token": desktopToken() } }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        let data = null;
        try {
          data = JSON.parse(body);
        } catch (error) {
          data = null;
        }
        const healthy = Boolean(
          res.statusCode === 200 && data && data.status === "healthy"
        );
        resolve({ alive: true, healthy, data });
      });
    });

    req.setTimeout(1500, () => {
      req.destroy();
      resolve({ alive: false, healthy: false, data: null });
    });
    req.on("error", () => resolve({ alive: false, healthy: false, data: null }));
  });
}

function backendMatches(data) {
  if (!data || !data.executable) return false;
  try {
    return (
      path.resolve(data.executable).toLowerCase() ===
      path.resolve(BACKEND.command).toLowerCase()
    );
  } catch (error) {
    return false;
  }
}

const MAX_BACKEND_LOG_BYTES = 5 * 1024 * 1024;
let backendRestartCount = 0;
let backendRestartWindowStart = 0;

function rotateLogFile(file) {
  try {
    if (!fs.existsSync(file)) return;
    const { size } = fs.statSync(file);
    if (size <= MAX_BACKEND_LOG_BYTES) return;
    const old = `${file}.old`;
    if (fs.existsSync(old)) fs.unlinkSync(old);
    fs.renameSync(file, old);
  } catch (error) {
    console.error("Log rotation failed:", error);
  }
}

function ensureBackendLog() {
  if (backendLogFd === undefined) {
    const userData = app.getPath("userData");
    fs.mkdirSync(userData, { recursive: true });
    const logPath = path.join(userData, "backend.log");
    rotateLogFile(logPath);
    backendLogFd = fs.openSync(logPath, "a");
  }
  return backendLogFd;
}

function writeBackendLog(message) {
  try {
    fs.writeSync(ensureBackendLog(), message);
  } catch (error) {
    console.error("Backend log write failed:", error);
  }
}

function nextBackendRestartDelay() {
  const now = Date.now();
  if (now - backendRestartWindowStart > 60000) {
    backendRestartWindowStart = now;
    backendRestartCount = 0;
  }
  backendRestartCount += 1;
  if (backendRestartCount > 10) return null;
  return Math.min(30000, 1500 * Math.max(1, backendRestartCount));
}

function startBackend() {
  const log = ensureBackendLog();
  writeBackendLog(`\n[${new Date().toISOString()}] Starting backend\n`);
  const child = spawn(BACKEND.command, BACKEND.args, {
    cwd: BACKEND.cwd,
    stdio: isDev ? "inherit" : ["ignore", log, log],
    windowsHide: true,
  });
  backendProcess = child;

  child.on("error", (error) => {
    console.error("Backend startup failed:", error);
    writeBackendLog(`[${new Date().toISOString()}] Backend startup failed: ${error.message}\n`);
  });

  child.on("exit", (code) => {
    if (backendProcess === child) backendProcess = undefined;
    if (!quitting) {
      const delay = nextBackendRestartDelay();
      const message = `[${new Date().toISOString()}] Backend exited unexpectedly with code ${code}`;
      console.error(message);
      writeBackendLog(`${message}\n`);
      if (delay === null) {
        const fatal = `${message}. Automatic restart paused after repeated failures.\n`;
        writeBackendLog(fatal);
        dialog.showErrorBox(
          "Backend stopped",
          "The local backend stopped repeatedly and was paused to protect your system. Restart the app after checking the logs."
        );
        return;
      }
      setTimeout(async () => {
        if (quitting) return;
        const probe = await probeBackend();
        if (!quitting && !probe.alive) startBackend();
      }, delay);
    }
  });
}

async function waitForBackend(timeout = 60000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    const probe = await probeBackend();
    if (probe.healthy && backendMatches(probe.data)) return;
    if (probe.alive && !backendMatches(probe.data)) {
      throw new Error(
        "Another program is using port 8077. Close it and restart GST Office."
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("The backend did not become ready within 60 seconds.");
}

async function ensureBackend() {
  const existing = await probeBackend();
  if (existing.alive) {
    if (existing.healthy && backendMatches(existing.data)) return;
    throw new Error(
      "Port 8077 is already in use by another program. Close it and restart GST Office."
    );
  }
  startBackend();
  await waitForBackend();
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: "GST Client Management System",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const parsed = parseUrl(url);
    if (!parsed || isBlockedProtocol(parsed)) return { action: "deny" };
    if (parsed.protocol === "mailto:" || parsed.protocol === "tel:") {
      shell.openExternal(parsed.href).catch((error) => console.error("Could not open external link:", error));
      return { action: "deny" };
    }
    if (isTrustedUrl(parsed)) return { action: "allow" };
    if (isWhatsAppUrl(parsed)) {
      shell.openExternal(parsed.href).catch((error) => console.error("Could not open WhatsApp:", error));
      return { action: "deny" };
    }
    if (!isAllowedExternalUrl(parsed)) return { action: "deny" };

    dialog.showMessageBox(mainWindow, {
      type: "question",
      title: "Open external link",
      message: "Open this link in your browser?",
      detail: parsed.href,
      buttons: ["Open", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) shell.openExternal(parsed.href);
    }).catch((error) => console.error("Could not open external link:", error));

    return { action: "deny" };
  });

  const openExternalProtocols = (url) => {
    if (url.startsWith("mailto:") || url.startsWith("tel:")) {
      shell.openExternal(url).catch((error) => console.error("Could not open external link:", error));
      return true;
    }
    return false;
  };

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (openExternalProtocols(url)) { event.preventDefault(); return; }
    if (!isAllowedNavigation(url, mainWindow.webContents.getURL())) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on("will-frame-navigate", (event, details) => {
    if (openExternalProtocols(details.url)) { event.preventDefault(); return; }
    if (!isAllowedNavigation(details.url, mainWindow.webContents.getURL())) {
      event.preventDefault();
    }
  });

  if (isDev) {
    await mainWindow.loadURL("http://127.0.0.1:5173/");
  } else {
    await mainWindow.loadURL("http://127.0.0.1:8077/");
  }
}

async function showStartupError(error) {
  console.error(error);
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "error",
    title: "Backend startup failed",
    message: "GST Client Management System could not start.",
    detail: error.message || String(error),
    buttons: ["Retry", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    while (!quitting) {
      try {
        await ensureBackend();
        await createWindow();
        break;
      } catch (error) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.close();
          mainWindow = undefined;
        }
        const retry = await showStartupError(error);
        if (!retry) {
          app.quit();
          break;
        }
      }
    }

    app.on("activate", async () => {
      if (BrowserWindow.getAllWindows().length === 0 && !quitting) {
        try {
          await ensureBackend();
          await createWindow();
        } catch (error) {
          await showStartupError(error);
        }
      }
    });
  });
}

app.on("before-quit", () => {
  quitting = true;
  if (backendProcess && backendProcess.exitCode === null) {
    backendProcess.kill();
  }
  if (backendLogFd !== undefined) {
    try {
      fs.closeSync(backendLogFd);
    } catch (error) {
      // ignore close errors during shutdown
    }
    backendLogFd = undefined;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

const stages = [
  { id: "boot", label: "Starting" },
  { id: "font-fetch", label: "Loading font" },
  { id: "font-parse", label: "Parsing font" },
  { id: "geometry", label: "Building characters" },
  { id: "scene", label: "Assembling scroll" },
  { id: "ready", label: "Ready" },
];

const stats = {
  startedAt: performance.now(),
  stage: "boot",
  stageStartedAt: performance.now(),
  error: null,
  details: {},
  logs: [],
};

let statusEl;
let stagesEl;
let errorEl;
let logEl;

const originalConsole = {};
let consolePatched = false;

function formatArg(arg) {
  if (arg instanceof Error) {
    return arg.stack || arg.message;
  }
  if (typeof arg === "string") {
    return arg;
  }
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function formatLogMessage(level, args) {
  const elapsed = Math.round(performance.now() - stats.startedAt);
  const body = args.map(formatArg).join(" ");
  return `[+${elapsed}ms] [${level}] ${body}`;
}

export function startupLog(level, ...args) {
  const line = formatLogMessage(level, args);
  stats.logs.push({ level, line, at: performance.now() });
  renderLogs();
  return line;
}

function renderLogs() {
  if (!logEl) {
    return;
  }

  logEl.textContent = stats.logs.map((entry) => entry.line).join("\n");
  logEl.scrollTop = logEl.scrollHeight;
}

function patchConsoleMethod(level, original) {
  return (...args) => {
    startupLog(level, ...args);
    original(...args);
  };
}

export function installStartupConsoleCapture() {
  if (consolePatched) {
    return;
  }

  for (const level of ["log", "info", "warn", "error"]) {
    originalConsole[level] = console[level].bind(console);
    console[level] = patchConsoleMethod(level, originalConsole[level]);
  }

  consolePatched = true;
  startupLog("info", "Console capture enabled");
}

export function restoreConsole() {
  if (!consolePatched) {
    return;
  }

  for (const level of ["log", "info", "warn", "error"]) {
    console[level] = originalConsole[level];
  }

  consolePatched = false;
}

export function initLoadingUI() {
  statusEl = document.getElementById("loading-status");
  stagesEl = document.getElementById("loading-stages");
  errorEl = document.getElementById("loading-error");
  logEl = document.getElementById("loading-log");

  if (stagesEl) {
    stagesEl.innerHTML = stages
      .map(
        ({ id, label }) =>
          `<div class="loading-stage" data-stage="${id}"><span class="dot">○</span>${label}<span class="stage-ms"></span></div>`,
      )
      .join("");
  }

  installStartupConsoleCapture();
  setStage("boot");
  startupLog("info", "Booting Three.js scene");
}

export function setStage(stageId, details = {}) {
  const now = performance.now();
  const prevStage = stats.stage;

  if (prevStage && prevStage !== stageId) {
    const elapsed = now - stats.stageStartedAt;
    stats.details[prevStage] = {
      ...(stats.details[prevStage] || {}),
      ms: Math.round(elapsed),
    };
    markStageDone(prevStage, elapsed);

    const prev = stages.find((item) => item.id === prevStage);
    startupLog("info", `Finished: ${prev?.label || prevStage} (${Math.round(elapsed)}ms)`);
  }

  stats.stage = stageId;
  stats.stageStartedAt = now;
  stats.details[stageId] = { ...stats.details[stageId], ...details };

  const stage = stages.find((item) => item.id === stageId);
  const detailText = Object.keys(details).length > 0 ? ` ${JSON.stringify(details)}` : "";
  startupLog("info", `Stage: ${stage?.label || stageId}${detailText}`);

  updateUI();
}

export function setProgress(current, total, label) {
  stats.details.geometry = {
    ...stats.details.geometry,
    current,
    total,
    label,
  };

  startupLog("log", `Geometry ${current}/${total}: "${label}"`);
  updateUI();
}

export function setError(error) {
  stats.error = error instanceof Error ? error.message : String(error);
  startupLog("error", stats.error);

  if (errorEl) {
    errorEl.textContent = stats.error;
    errorEl.hidden = false;
  }

  updateUI();
}

export function getStats() {
  return {
    ...stats,
    totalMs: Math.round(performance.now() - stats.startedAt),
    stageMs: Math.round(performance.now() - stats.stageStartedAt),
  };
}

function markStageDone(stageId, elapsed) {
  const row = stagesEl?.querySelector(`[data-stage="${stageId}"]`);
  if (!row) {
    return;
  }

  row.classList.add("done");
  row.querySelector(".dot").textContent = "●";
  const msEl = row.querySelector(".stage-ms");
  if (msEl) {
    msEl.textContent = `${Math.round(elapsed)}ms`;
  }
}

function updateUI() {
  if (statusEl) {
    const stage = stages.find((item) => item.id === stats.stage);
    const elapsed = Math.round(performance.now() - stats.startedAt);
    const stageElapsed = Math.round(performance.now() - stats.stageStartedAt);
    let line = `${stage?.label || stats.stage} — ${stageElapsed}ms (total ${elapsed}ms)`;

    const geometry = stats.details.geometry;
    if (stats.stage === "geometry" && geometry?.total) {
      line += ` — ${geometry.current}/${geometry.total}`;
      if (geometry.label) {
        line += ` (${geometry.label})`;
      }
    }

    if (stats.details["font-fetch"]?.bytes) {
      line += ` — font ${formatBytes(stats.details["font-fetch"].bytes)}`;
    }

    statusEl.textContent = line;
  }

  stagesEl?.querySelectorAll(".loading-stage").forEach((row) => {
    row.classList.toggle("active", row.dataset.stage === stats.stage);
  });
}

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function hideLoadingUI() {
  setStage("ready");
  markStageDone("ready", performance.now() - stats.stageStartedAt);
  startupLog("info", `Load complete in ${Math.round(performance.now() - stats.startedAt)}ms`);

  const loadingEl = document.getElementById("loading");
  if (loadingEl) {
    loadingEl.classList.add("hidden");
  }

  restoreConsole();
}

window.__loadingStats = getStats;

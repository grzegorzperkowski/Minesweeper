(() => {
  const button = document.querySelector("#save-diagnostics");
  if (!button) return;
  const control = button.parentElement;

  const WINDOW_MS = 10_000;
  const MAX_EVENTS = 300;
  const SAMPLE_MS = 75;
  const board = document.querySelector("#board-scroll");
  const viewport = window.visualViewport;
  const worker = navigator.serviceWorker;
  const storageKey = "minesweeper-diagnostics:" + new URL(".", location.href).pathname;
  const build = document.querySelector("[data-playground-build]")?.dataset.playgroundBuild ?? null;
  const entries = [];
  let workerVersion = null;
  let viewQueued = false;
  let lastDecision;
  let lastMoveAt = 0;

  function recent(records, now = Date.now()) {
    return records.filter(entry => entry?.time >= now - WINDOW_MS && entry.time <= now).slice(-MAX_EVENTS);
  }

  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (Array.isArray(saved)) entries.push(...recent(saved));
    sessionStorage.removeItem(storageKey);
  } catch { /* Diagnostics still work in memory. */ }

  function log(type, details) {
    const time = Date.now();
    while (entries.length && (entries[0].time < time - WINDOW_MS || entries.length >= MAX_EVENTS)) entries.shift();
    entries.push({ time, type, ...details });
  }

  function readView() {
    const rect = board.getBoundingClientRect();
    return {
      scale: viewport?.scale ?? 1,
      pageX: viewport?.pageLeft ?? window.scrollX,
      pageY: viewport?.pageTop ?? window.scrollY,
      viewportWidth: viewport?.width ?? window.innerWidth,
      boardX: board.scrollLeft,
      boardContentX: board.scrollLeft - (parseFloat(board.style.getPropertyValue("--zoom-margin-left")) || 0),
      boardMaxX: board.scrollWidth - board.clientWidth,
      boardLeft: rect.left + window.scrollX,
      boardTop: rect.top + window.scrollY,
    };
  }

  function queueView() {
    if (viewQueued) return;
    viewQueued = true;
    window.setTimeout(() => {
      viewQueued = false;
      log("view", readView());
    }, SAMPLE_MS);
  }

  function record(type, details) {
    if (type === "pan-start") lastDecision = undefined;
    log(type, details);
    queueView();
  }

  function move(decision, event, dx, dy) {
    const time = performance.now();
    if (decision === lastDecision && time - lastMoveAt < SAMPLE_MS) return;
    lastDecision = decision;
    lastMoveAt = time;
    record("pan-move", {
      decision, dx, dy, fingers: event.touches.length,
      cancelable: event.cancelable, prevented: event.defaultPrevented,
    });
  }

  function saveTrace() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(recent(entries))); }
    catch { /* The in-memory trace can still be exported. */ }
  }

  function positionButton() {
    const scale = viewport?.scale ?? 1;
    const zoomed = scale > 1;
    const x = viewport?.pageLeft ?? window.scrollX;
    const top = viewport?.pageTop ?? window.scrollY;
    // At zoom, the top edge avoids relying on the browser toolbar's reported height.
    const y = zoomed ? top : top + (viewport?.height ?? window.innerHeight);
    const position = `translate(${x}px, ${y}px) scale(${1 / scale})`;
    control.style.transform = zoomed ? position : `${position} translateY(-100%)`;
    queueView();
  }

  function identifyWorker() {
    workerVersion = null;
    worker.controller?.postMessage({ type: "GET_VERSION" });
  }

  function download(file) {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  button.addEventListener("click", async () => {
    const time = Date.now();
    const exportedAt = new Date(time).toISOString();
    const report = {
      schema: 1, exportedAt, windowMs: WINDOW_MS, build, workerVersion,
      path: location.pathname,
      standalone: navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches,
      userAgent: navigator.userAgent,
      view: readView(),
      events: recent(entries, time),
    };
    const file = new File([JSON.stringify(report, null, 2)], `minesweeper-log-${time}.json`, { type: "application/json" });
    const shareData = { files: [file] };
    if (navigator.canShare?.(shareData)) {
      try { await navigator.share(shareData); return; }
      catch (error) { if (error.name === "AbortError") return; }
    }
    download(file);
  });

  board.addEventListener("scroll", queueView, { passive: true });
  window.addEventListener("scroll", positionButton, { passive: true });
  window.addEventListener("resize", positionButton);
  viewport?.addEventListener("scroll", positionButton);
  viewport?.addEventListener("resize", positionButton);
  window.addEventListener("pagehide", event => {
    log("page-hide", { persisted: event.persisted });
    saveTrace();
  });
  window.addEventListener("pageshow", event => {
    log("page-show", { persisted: event.persisted });
    positionButton();
  });
  document.addEventListener("visibilitychange", () => {
    log("visibility", { state: document.visibilityState });
    if (document.hidden) saveTrace();
  });
  document.addEventListener("click", event => {
    if (event.target.closest?.("[data-playground-breadcrumb], .playground-link a")) log("open-playground");
  });
  if (worker) {
    worker.addEventListener("message", event => {
      if (event.source !== worker.controller) return;
      if (event.data?.type !== "PLAYGROUND_VERSION" && event.data?.type !== "MINESWEEPER_VERSION") return;
      workerVersion = event.data.version;
      log("worker-version", { version: workerVersion });
    });
    worker.addEventListener("controllerchange", () => {
      log("controller-change");
      identifyWorker();
    });
    identifyWorker();
  }

  window.MinesweeperDiagnostics = { record, move };
  log("page-load", { build, navigation: performance.getEntriesByType("navigation")[0]?.type });
  positionButton();
  control.hidden = false;
})();

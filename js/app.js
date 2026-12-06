(() => {
const { DIFFICULTIES, createGame } = window.MinesweeperState;
const { revealCell, toggleFlag, findSmartHint, canUndoTriggeredMine, undoTriggeredMine } = window.MinesweeperRules;
const { renderBoard, renderGameInfo, renderMode, renderStatus, showResult } = window.MinesweeperRenderer;
const diagnostics = window.MinesweeperDiagnostics;

const elements = {
  gameCard: document.querySelector(".game-card"),
  board: document.querySelector("#board"),
  difficultySelect: document.querySelector("#difficulty-select"),
  themeToggle: document.querySelector("#theme-toggle"),
  newGameButton: document.querySelector("#new-game-button"),
  smartHelpButton: document.querySelector("#smart-help-button"),
  revealModeButton: document.querySelector("#reveal-mode-button"),
  flagModeButton: document.querySelector("#flag-mode-button"),
  statusLine: document.querySelector("#status-line"),
  mineCounter: document.querySelector("#mine-counter"),
  timerCounter: document.querySelector("#timer-counter"),
  resultDialog: document.querySelector("#result-dialog"),
  resultKicker: document.querySelector("#result-kicker"),
  resultTitle: document.querySelector("#result-title"),
  resultMessage: document.querySelector("#result-message"),
  resultDetails: document.querySelector("#result-details"),
  playAgainButton: document.querySelector("#play-again-button"),
  continueGameButton: document.querySelector("#continue-game-button"),
  closeResultButton: document.querySelector("#close-result-button"),
  boardScroll: document.querySelector("#board-scroll"),
  confirmDialog: document.querySelector("#confirm-dialog"),
  confirmTitle: document.querySelector("#confirm-title"),
  confirmMessage: document.querySelector("#confirm-message"),
  confirmCancel: document.querySelector("#confirm-cancel"),
  confirmAccept: document.querySelector("#confirm-accept"),
};

const THEME_STORAGE_KEY = "minesweeper-theme";
const GAME_STORAGE_KEY = "minesweeper-game-state";
const LAST_DIFFICULTY_STORAGE_KEY = "minesweeper-last-difficulty";
const RESULT_STORAGE_KEY = "playground.result.minesweeper.v1";
const VIEW_RESET_PARAM = "reset-view";
const GAME_STORAGE_VERSION = 1;
const TOUCH_HOLD_MS = 300;
const TOUCH_TAP_TOLERANCE = 10;
const BOARD_PAN_ZOOM_THRESHOLD = 1.01;
const SINGLE_FINGER_PAN_RATIO = 1.25;
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
const coarsePointerQuery = window.matchMedia("(pointer: coarse)");

function isDifficultyKey(value) {
  return typeof value === "string" && Object.hasOwn(DIFFICULTIES, value);
}

function savedTheme() {
  try {
    const theme = window.localStorage.getItem(THEME_STORAGE_KEY);
    return ["system", "light", "dark"].includes(theme) ? theme : "system";
  } catch {
    return "system";
  }
}

function activeTheme(theme) {
  return theme === "system" ? (systemThemeQuery.matches ? "dark" : "light") : theme;
}

function setTheme(theme, persist = true) {
  const selectedTheme = ["system", "light", "dark"].includes(theme) ? theme : "system";
  const resolvedTheme = activeTheme(selectedTheme);
  const nextTheme = resolvedTheme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = selectedTheme;
  elements.themeToggle.setAttribute("aria-checked", String(resolvedTheme === "dark"));
  elements.themeToggle.title = `Switch to ${nextTheme} theme`;
  document.querySelector("#theme-color").content = resolvedTheme === "dark" ? "#182431" : "#f2f4f7";

  if (!persist) return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, selectedTheme);
  } catch {
    // The app remains usable when storage is unavailable.
  }
}

let game;
let inputMode = "reveal";
let timerId = null;
let timerStartedAt = 0;
let pendingConfirm = null;
let reversibleLoss;
let finishLossFeedback = null;
let touchHold = null;
let boardPan = null;
let zoomMarginLeft = 0;
let zoomMarginRight = 0;
let hintCell = null;

function savedDifficulty() {
  try {
    const difficultyKey = window.localStorage.getItem(LAST_DIFFICULTY_STORAGE_KEY);
    return isDifficultyKey(difficultyKey) ? difficultyKey : "beginner";
  } catch {
    return "beginner";
  }
}

function hydrateGame(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || !isDifficultyKey(snapshot.difficultyKey)) return null;
  if (!Array.isArray(snapshot.cells)) return null;

  const restoredGame = createGame(snapshot.difficultyKey);
  const { rows, columns, mines } = restoredGame.difficulty;
  if (snapshot.cells.length !== rows || !["ready", "playing", "won", "lost"].includes(snapshot.state)) return null;
  if (typeof snapshot.minesGenerated !== "boolean" || !Number.isInteger(snapshot.timer)) return null;

  let mineCount = 0;
  let flaggedCount = 0;
  let safeCellsRemaining = 0;

  for (let row = 0; row < rows; row += 1) {
    const savedRow = snapshot.cells[row];
    if (!Array.isArray(savedRow) || savedRow.length !== columns) return null;

    for (let column = 0; column < columns; column += 1) {
      const savedCell = savedRow[column];
      if (!savedCell || typeof savedCell !== "object") return null;
      if (!["mine", "revealed", "flagged", "exploded", "wrongFlag"].every((field) => typeof savedCell[field] === "boolean")) {
        return null;
      }

      const cell = restoredGame.cells[row][column];
      cell.mine = savedCell.mine;
      cell.revealed = savedCell.revealed;
      cell.flagged = savedCell.flagged;
      cell.exploded = savedCell.exploded;
      cell.wrongFlag = savedCell.wrongFlag;
      mineCount += Number(cell.mine);
      flaggedCount += Number(cell.flagged);
      if (!cell.mine && !cell.revealed) safeCellsRemaining += 1;
    }
  }

  if ((!snapshot.minesGenerated && mineCount > 0) || (snapshot.minesGenerated && mineCount !== mines)) return null;
  if ((snapshot.state === "ready" && snapshot.minesGenerated) || (snapshot.state !== "ready" && !snapshot.minesGenerated)) return null;
  if (snapshot.state === "won" && safeCellsRemaining !== 0) return null;
  if (snapshot.state === "lost" && !restoredGame.cells.flat().some((cell) => cell.exploded && cell.mine)) return null;

  restoredGame.cells.forEach((row, rowIndex) => row.forEach((cell, columnIndex) => {
    if (cell.mine) return;
    let adjacentMines = 0;
    for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
      for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
        if (rowOffset === 0 && columnOffset === 0) continue;
        if (restoredGame.cells[rowIndex + rowOffset]?.[columnIndex + columnOffset]?.mine) {
          adjacentMines += 1;
        }
      }
    }
    cell.adjacentMines = adjacentMines;
  }));

  restoredGame.state = snapshot.state;
  restoredGame.minesGenerated = snapshot.minesGenerated;
  restoredGame.flagsPlaced = flaggedCount;
  restoredGame.safeCellsRemaining = safeCellsRemaining;
  restoredGame.timer = Math.min(999, Math.max(0, snapshot.timer));
  restoredGame.errorUndoUsed = snapshot.errorUndoUsed === true;
  return restoredGame;
}

function savedGame() {
  try {
    const snapshot = JSON.parse(window.localStorage.getItem(GAME_STORAGE_KEY));
    if (!snapshot || snapshot.version !== GAME_STORAGE_VERSION) return null;

    const restoredGame = hydrateGame(snapshot.game);
    if (!restoredGame) return null;

    if (restoredGame.state === "playing" && Number.isFinite(snapshot.savedAt)) {
      const elapsedSinceSave = Math.max(0, Math.floor((Date.now() - snapshot.savedAt) / 1000));
      restoredGame.timer = Math.min(999, restoredGame.timer + elapsedSinceSave);
    }

    const loss = snapshot.reversibleLoss;
    const canRestoreResults = canUndoTriggeredMine(restoredGame) && Number.isSafeInteger(loss?.completedAt)
      && (loss.previous === null || typeof loss.previous === "string");
    return {
      game: restoredGame,
      inputMode: snapshot.inputMode === "flag" ? "flag" : "reveal",
      reversibleLoss: canRestoreResults ? loss : undefined,
    };
  } catch {
    return null;
  }
}

function saveGame() {
  if (!game) return;

  if (timerStartedAt) {
    game.timer = Math.min(999, Math.floor((Date.now() - timerStartedAt) / 1000));
  }

  try {
    window.localStorage.setItem(LAST_DIFFICULTY_STORAGE_KEY, game.difficultyKey);
    window.localStorage.setItem(GAME_STORAGE_KEY, JSON.stringify({
      version: GAME_STORAGE_VERSION,
      savedAt: Date.now(),
      inputMode,
      reversibleLoss,
      game: {
        difficultyKey: game.difficultyKey,
        cells: game.cells,
        state: game.state,
        minesGenerated: game.minesGenerated,
        timer: game.timer,
        errorUndoUsed: game.errorUndoUsed === true,
      },
    }));
    return true;
  } catch {
    // The game remains usable when storage is unavailable or full.
    return false;
  }
}

function isActiveGame() {
  return game && (game.state === "playing" || game.flagsPlaced > 0);
}

function stopTimer() {
  if (timerId !== null) window.clearInterval(timerId);
  timerId = null;
  timerStartedAt = 0;
}

function updateTimer() {
  if (!game || !timerStartedAt) return;
  game.timer = Math.min(999, Math.floor((Date.now() - timerStartedAt) / 1000));
  renderGameInfo(elements, game);
  if (game.timer >= 999) stopTimer();
}

function startTimer() {
  if (timerId !== null || timerStartedAt) return;
  if (game.timer >= 999) return;
  timerStartedAt = Date.now() - game.timer * 1000;
  updateTimer();
  timerId = window.setInterval(updateTimer, 250);
}

function render(action) {
  clearSmartHint();
  elements.gameCard.style.setProperty("--columns", game.difficulty.columns);
  renderBoard(elements.board, game);
  updateBoardZoom();
  renderGameInfo(elements, game);
  renderMode(elements, inputMode);
  renderStatus(elements.statusLine, game, action);
  diagnostics?.record("render", { action, difficulty: game.difficultyKey });
}

function startNewGame(difficultyKey, action = "ready", { focus = true } = {}) {
  stopTimer();
  pendingConfirm = null;
  reversibleLoss = undefined;
  game = createGame(difficultyKey);
  elements.difficultySelect.value = difficultyKey;
  if (elements.resultDialog.open) elements.resultDialog.close();
  if (elements.confirmDialog.open) elements.confirmDialog.close();
  render(action);
  saveGame();
  if (focus) elements.newGameButton.focus();
}

function requestRestart({ title = "Restart this game?", acceptLabel = "New Game", onAccept, onCancel, resumeFocus } = {}) {
  if (!isActiveGame()) {
    onAccept();
    return;
  }
  if (elements.confirmDialog.open) return;
  clearSmartHint();

  const wasPlaying = game.state === "playing";
  if (wasPlaying) {
    updateTimer();
    stopTimer();
  }

  pendingConfirm = { onAccept, onCancel, resumeFocus, resumeTimer: wasPlaying };
  elements.confirmTitle.textContent = title;
  elements.confirmMessage.textContent = "Your current progress will be lost.";
  elements.confirmAccept.textContent = acceptLabel;
  elements.confirmDialog.setAttribute("role", "alertdialog");
  elements.confirmDialog.showModal();
  elements.confirmCancel.focus();
  elements.statusLine.textContent = `${title} Your current progress will be lost.`;
}

function settleConfirm(accepted) {
  if (!pendingConfirm) {
    if (elements.confirmDialog.open) elements.confirmDialog.close();
    return;
  }
  const { onAccept, onCancel, resumeFocus, resumeTimer } = pendingConfirm;
  pendingConfirm = null;
  if (elements.confirmDialog.open) elements.confirmDialog.close();
  elements.confirmDialog.setAttribute("role", "dialog");
  if (accepted) {
    onAccept();
    return;
  }
  if (resumeTimer && game.state === "playing") startTimer();
  if (onCancel) onCancel();
  (resumeFocus || elements.newGameButton).focus();
  elements.statusLine.textContent = "New game cancelled. Current progress kept.";
}

function restoreResultRecord(loss) {
  if (!loss) return;
  try {
    const last = JSON.parse(window.localStorage.getItem(RESULT_STORAGE_KEY))?.stats?.last;
    if (last?.result !== "lost" || last.completedAt !== loss.completedAt) return;
    if (loss.previous === null) window.localStorage.removeItem(RESULT_STORAGE_KEY);
    else window.localStorage.setItem(RESULT_STORAGE_KEY, loss.previous);
  } catch {
    // A continued game keeps the recorded loss when storage cannot be updated.
  }
}

function clearLossFeedback() {
  elements.board.classList.remove("loss-feedback");
  if (!finishLossFeedback) return;
  elements.board.removeEventListener("animationend", finishLossFeedback);
  finishLossFeedback = null;
}

function showGameResult() {
  showResult(elements.resultDialog, elements, game, { canContinue: canUndoTriggeredMine(game) });
}

function resetZoomAfterMine(saved) {
  const viewport = window.visualViewport;
  if (!viewport || Math.abs(viewport.scale - 1) < 0.01) {
    showGameResult();
    return;
  }

  const meta = document.querySelector('meta[name="viewport"]');
  diagnostics?.record("reset-zoom-after-mine", { scale: viewport.scale });
  const original = meta.content;
  const lostGame = game;
  meta.content = `${original}, minimum-scale=1, maximum-scale=1`;
  window.setTimeout(() => {
    meta.content = original;
    if (game !== lostGame || game.state !== "lost") return;
    if (Math.abs(viewport.scale - 1) >= 0.01 && saved) {
      // Safari can ignore viewport limits. A fresh document starts at the initial scale.
      try {
        const url = new URL(window.location.href);
        url.searchParams.set(VIEW_RESET_PARAM, "1");
        diagnostics?.record("reload-after-mine");
        window.location.replace(url.href);
        return;
      } catch { /* Keep the result available if reloading is blocked. */ }
    }
    window.scrollTo({ left: 0, top: 0, behavior: "instant" });
    showGameResult();
  }, 250);
}

function restoreZoomReset() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(VIEW_RESET_PARAM)) return false;
  url.searchParams.delete(VIEW_RESET_PARAM);
  window.history.replaceState(window.history.state, "", url.href);
  window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  return true;
}

function completeGame(action) {
  updateTimer();
  stopTimer();
  render(action);
  try {
    const previousRecord = window.localStorage.getItem(RESULT_STORAGE_KEY);
    const previous = JSON.parse(previousRecord);
    const stats = previous?.version === 1 && previous.app === "minesweeper" && previous.stats && typeof previous.stats === "object" ? previous.stats : {};
    const wins = (Number.isSafeInteger(stats.wins) ? stats.wins : 0) + Number(action === "won");
    const losses = (Number.isSafeInteger(stats.losses) ? stats.losses : 0) + Number(action === "lost");
    const fastestWins = stats.fastestWins && typeof stats.fastestWins === "object" ? { ...stats.fastestWins } : {};
    if (action === "won") fastestWins[game.difficultyKey] = Math.min(Number(fastestWins[game.difficultyKey]) || Infinity, game.timer);
    const fastest = Object.entries(fastestWins).sort((a, b) => a[1] - b[1])[0];
    const difficultyName = key => key ? key[0].toUpperCase() + key.slice(1) : "";
    const completedAt = Date.now();
    window.localStorage.setItem(RESULT_STORAGE_KEY, JSON.stringify({
      version: 1, app: "minesweeper", updatedAt: completedAt,
      summary: { primary: `${wins} win${wins === 1 ? "" : "s"}`, secondary: fastest ? `${difficultyName(fastest[0])} best: ${fastest[1]}s` : `${losses} loss${losses === 1 ? "" : "es"}` },
      stats: { wins, losses, fastestWins, last: { result: action, difficulty: game.difficultyKey, seconds: game.timer, completedAt } }
    }));
    if (canUndoTriggeredMine(game)) reversibleLoss = { previous: previousRecord, completedAt };
  } catch { /* Results are optional when storage is unavailable. */ }
  const saved = saveGame();
  if (action === "lost") {
    clearLossFeedback();
    // Force a new animation even if an earlier loss class has not painted yet.
    void elements.board.offsetWidth;
    elements.board.classList.add("loss-feedback");
    finishLossFeedback = (event) => {
      if (event.target !== elements.board) return;
      clearLossFeedback();
    };
    elements.board.addEventListener("animationend", finishLossFeedback);
    resetZoomAfterMine(saved);
  } else {
    showGameResult();
  }
}

function continueAfterLoss(event) {
  const exploded = elements.board.querySelector(".cell.is-exploded");
  const row = exploded?.dataset.row;
  const column = exploded?.dataset.column;
  if (!undoTriggeredMine(game)) return;

  restoreResultRecord(reversibleLoss);
  reversibleLoss = undefined;
  clearLossFeedback();
  if (elements.resultDialog.open) elements.resultDialog.close();
  render("continued");
  saveGame();
  if (game.state === "playing") startTimer();
  if (event.detail !== 0) return;

  const focusContinuedCell = () => {
    const restoredCell = row != null
      ? elements.board.querySelector(`[data-row="${row}"][data-column="${column}"]`)
      : null;
    (restoredCell || elements.boardScroll).focus();
  };
  focusContinuedCell();
  window.setTimeout(focusContinuedCell, 0);
}

function actOnCell(row, column, action) {
  const result = action === "flag" ? toggleFlag(game, row, column) : revealCell(game, row, column);
  diagnostics?.record("cell-action", { row, column, action, result: result.kind });
  if (result.kind === "ignored") return;
  if (result.started) startTimer();
  if (result.kind === "won" || result.kind === "lost") {
    completeGame(result.kind);
  } else {
    render(result.kind);
    if (action === "flag") {
      elements.board.children[row * game.difficulty.columns + column].classList.add("flag-feedback");
    }
    saveGame();
  }
}

function activateCell(cell) {
  actOnCell(Number(cell.dataset.row), Number(cell.dataset.column), inputMode);
}

function clearSmartHint() {
  if (!hintCell) return;
  hintCell.removeAttribute("data-smart-hint");
  hintCell.removeAttribute("aria-describedby");
  hintCell = null;
}

function showSmartHint() {
  clearSmartHint();
  const cells = game.cells.map((row) => row.map((cell) => ({
    row: cell.row, column: cell.column, flagged: cell.flagged,
    number: cell.revealed ? cell.adjacentMines : null,
  })));
  const hint = findSmartHint({ state: game.state, cells, mineTotal: game.difficulty.mines });
  if (hint.message) {
    elements.statusLine.textContent = hint.message;
    return;
  }

  const { row, column, flagged } = hint.cell;
  hintCell = elements.board.children[row * game.difficulty.columns + column];
  hintCell.dataset.smartHint = hint.kind;
  hintCell.setAttribute("aria-describedby", "status-line");
  const result = hint.kind === "mine" ? "contains a mine" : "is safe";
  const instruction = hint.kind === "safe" && flagged ? " Remove its flag to reveal it." : "";
  elements.statusLine.textContent = `R${row + 1} C${column + 1} ${result}. ${hint.reason}${instruction}`;
  hintCell.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
}

function setMode(mode) {
  inputMode = mode;
  renderMode(elements, inputMode);
  if (!hintCell) elements.statusLine.textContent = mode === "reveal" ? "Reveal mode selected." : "Flag mode selected.";
  saveGame();
}

function cancelTouchHold() {
  if (!touchHold) return;
  window.clearTimeout(touchHold.timer);
  touchHold.canceled = true;
}

function flagTouchHold(hold) {
  if (hold.canceled || hold.flagged || document.hidden || !elements.board.contains(hold.cell)) return;
  hold.flagged = true;
  actOnCell(Number(hold.cell.dataset.row), Number(hold.cell.dataset.column), "flag");
  hold.cell.classList.replace("flag-feedback", "flag-held");
}

function touchDistance(start, touch) {
  return Math.hypot(touch.clientX - start.clientX, touch.clientY - start.clientY);
}

document.addEventListener("touchstart", (event) => {
  cancelTouchHold();
  if (event.touches.length !== 1) return;
  touchHold = null;
  const cell = event.target.closest?.("#board .cell.is-covered:not(:disabled)");
  if (!cell) return;

  const scale = window.visualViewport?.scale ?? 1;
  const hold = { cell, start: event.changedTouches[0], startedAt: event.timeStamp, scale, canceled: false, flagged: false };
  touchHold = hold;
  hold.timer = window.setTimeout(() => flagTouchHold(hold), TOUCH_HOLD_MS);

  const releaseListeners = new AbortController();
  function finishTouch(release) {
    const touch = Array.from(release.changedTouches).find(touch => touch.identifier === hold.start.identifier);
    if (!touch) return;
    const distance = touchDistance(hold.start, touch);
    window.clearTimeout(hold.timer);
    if (release.type === "touchend") {
      if (distance * hold.scale > TOUCH_TAP_TOLERANCE) hold.canceled = true;
      if (release.timeStamp - hold.startedAt >= TOUCH_HOLD_MS) flagTouchHold(hold);
      if (release.cancelable) {
        // The compatibility click can focus a partly visible cell and scroll the board.
        release.preventDefault();
        if (!hold.canceled && !hold.flagged) activateCell(cell);
      }
    }
    if (hold.flagged) cell.classList.replace("flag-held", "flag-feedback");
    diagnostics?.record("cell-touch-release", {
      event: release.type, distance, scale: hold.scale, duration: release.timeStamp - hold.startedAt,
      canceled: hold.canceled, flagged: hold.flagged, cancelable: release.cancelable,
      prevented: release.defaultPrevented,
    });
    if (touchHold === hold) touchHold = null;
    releaseListeners.abort();
  }
  cell.addEventListener("touchend", finishTouch, { passive: false, signal: releaseListeners.signal });
  cell.addEventListener("touchcancel", finishTouch, { signal: releaseListeners.signal });
}, { passive: true });

document.addEventListener("touchmove", (event) => {
  if (!touchHold || touchHold.canceled || touchHold.flagged) return;
  const { start, scale } = touchHold;
  const touch = Array.from(event.changedTouches).find(item => item.identifier === start.identifier);
  if (touch && touchDistance(start, touch) * scale > TOUCH_TAP_TOLERANCE) {
    cancelTouchHold();
  }
}, { passive: true });

function updateBoardZoom() {
  const board = elements.boardScroll;
  const viewport = window.visualViewport;
  const zoomed = viewport?.scale > BOARD_PAN_ZOOM_THRESHOLD;
  const width = board.clientWidth;
  let left = 0;
  let right = 0;
  if (zoomed && coarsePointerQuery.matches) {
    // Extend the scroll range by the part of the board frame outside the visible viewport.
    const start = board.getBoundingClientRect().left - document.documentElement.getBoundingClientRect().left + board.clientLeft;
    left = Math.round(Math.min(width, Math.max(0, viewport.pageLeft - start)));
    right = Math.round(Math.min(width, Math.max(0, start + width - viewport.pageLeft - viewport.width)));
  }
  const canPan = zoomed && board.scrollWidth - zoomMarginLeft - zoomMarginRight + left + right > width;
  board.classList.toggle("is-zoomed-with-overflow", canPan);
  board.classList.toggle("is-zoomed-without-overflow", zoomed && !canPan);
  if (left === zoomMarginLeft && right === zoomMarginRight) return;
  const previousLeft = board.scrollLeft;
  board.style.setProperty("--zoom-margin-left", `${left}px`);
  board.style.setProperty("--zoom-margin-right", `${right}px`);
  board.scrollLeft = previousLeft + left - zoomMarginLeft;
  if (boardPan) boardPan.left += board.scrollLeft - previousLeft;
  zoomMarginLeft = left;
  zoomMarginRight = right;
}

window.visualViewport?.addEventListener("resize", updateBoardZoom);
window.visualViewport?.addEventListener("scroll", updateBoardZoom);

function startBoardPan(touches, scrolling = false) {
  boardPan = null;
  const board = elements.boardScroll;
  const viewport = window.visualViewport;
  const scale = viewport?.scale || 1;
  const fingers = touches.length;
  if (fingers !== 2 && !(fingers === 1 && scale > BOARD_PAN_ZOOM_THRESHOLD)) return;
  if (scale > BOARD_PAN_ZOOM_THRESHOLD) updateBoardZoom();
  const maxLeft = board.scrollWidth - board.clientWidth;
  if (maxLeft <= 0) return;
  const first = touches[0];
  const second = touches[1] ?? first;
  if (!board.contains(first.target) || !board.contains(second.target)) return;

  const left = Math.min(maxLeft, Math.max(0, board.scrollLeft));
  const viewportLeft = board.classList.contains("is-zoomed-with-overflow") && coarsePointerQuery.matches
    ? viewport.pageLeft
    : null;
  boardPan = { first, second, fingers, scale, left, viewportLeft, scrolling };
}

elements.boardScroll.addEventListener("touchstart", (event) => {
  const focused = document.activeElement;
  if (focused && elements.boardScroll.contains(focused)) focused.blur();
  startBoardPan(event.touches);
  diagnostics?.record("pan-start", { fingers: event.touches.length, tracking: Boolean(boardPan) });
}, { passive: true });

// Register before touchstart so the browser waits for the first move's decision.
elements.boardScroll.addEventListener("touchmove", (move) => {
  if (!boardPan) return;
  const { first, second, fingers, scale, left, viewportLeft } = boardPan;
  const viewport = window.visualViewport;
  if (move.touches.length !== fingers
    || (viewportLeft === null && !move.cancelable)
    || (viewportLeft !== null && (Math.abs(viewport.scale - scale) >= 0.01 || Math.abs(viewport.pageLeft - viewportLeft) >= 1))) {
    diagnostics?.record("pan-abandoned", {
      fingers: move.touches.length, expectedFingers: fingers, cancelable: move.cancelable,
      scale, currentScale: viewport?.scale, viewportLeft, currentViewportLeft: viewport?.pageLeft,
    });
    boardPan = null;
    return;
  }
  const firstIndex = move.touches[0].identifier === first.identifier ? 0 : 1;
  const a = move.touches[firstIndex];
  const b = move.touches[1 - firstIndex] ?? a;
  const ax = a.clientX - first.clientX;
  const ay = a.clientY - first.clientY;
  const bx = b.clientX - second.clientX;
  const by = b.clientY - second.clientY;
  const x = (ax + bx) / 2;
  const y = (ay + by) / 2;

  if (!boardPan.scrolling) {
    const horizontalDistance = Math.abs(x) * scale;
    const verticalDistance = Math.abs(y) * scale;
    if (fingers === 1) {
      if (move.cancelable && Math.max(horizontalDistance, verticalDistance) <= TOUCH_TAP_TOLERANCE) {
        diagnostics?.move("below-swipe-threshold", move, x, y);
        return;
      }
      if (!move.cancelable || horizontalDistance <= verticalDistance) {
        diagnostics?.move(move.cancelable ? "vertical" : "native-scroll", move, x, y);
        cancelTouchHold();
        boardPan = null;
        return;
      }
      // The browser can lock a near-diagonal gesture to the blocked horizontal axis.
      if (horizontalDistance <= verticalDistance * SINGLE_FINGER_PAN_RATIO) {
        boardPan.previousScreenY = first.screenY;
      }
    } else {
      if (verticalDistance > Math.max(6, horizontalDistance)) {
        diagnostics?.move("vertical", move, x, y);
        // Start measuring sideways travel again after the browser handles vertical motion.
        if (viewportLeft !== null) {
          boardPan.first = a;
          boardPan.second = b;
        } else {
          boardPan = null;
        }
        return;
      }
      // The slower finger distinguishes a parallel swipe from a pinch with a moving center.
      const smallerMove = Math.min(Math.abs(ax), Math.abs(bx)) * scale;
      if (smallerMove < 12 || ax * bx <= 0) {
        diagnostics?.move("waiting-for-parallel-swipe", move, x, y);
        return;
      }
      if (Math.hypot(ax - bx, ay - by) * scale > smallerMove) {
        diagnostics?.move("pinch", move, x, y);
        boardPan = null;
        return;
      }
    }
    cancelTouchHold();
    boardPan.scrolling = true;
  }

  if (move.cancelable) move.preventDefault();
  if (boardPan.previousScreenY !== undefined) {
    window.scrollBy({ top: (boardPan.previousScreenY - a.screenY) / scale, behavior: "instant" });
    boardPan.previousScreenY = a.screenY;
    diagnostics?.move("vertical-pan", move, x, y);
    return;
  }
  // Both the client coordinates and scrollLeft use layout CSS pixels.
  const board = elements.boardScroll;
  const maxLeft = board.scrollWidth - board.clientWidth;
  const requestedLeft = left - x;
  const nextLeft = Math.min(maxLeft, Math.max(0, requestedLeft));
  // Discard travel beyond an edge so reversing direction moves the board immediately.
  if (nextLeft !== requestedLeft) boardPan.left = nextLeft + x;
  board.scrollLeft = nextLeft;
  diagnostics?.move(nextLeft === requestedLeft ? "board-pan" : "board-edge", move, x, y);
}, { passive: false });

function endBoardPan(event) {
  diagnostics?.record("pan-release", { event: event.type, fingers: event.touches.length, scrolling: Boolean(boardPan?.scrolling) });
  if (boardPan?.scrolling && event.type === "touchend") {
    event.preventDefault();
    if (boardPan.fingers === 2 && event.touches.length === 1) {
      startBoardPan(event.touches, true);
      return;
    }
  }
  boardPan = null;
}

elements.boardScroll.addEventListener("touchend", endBoardPan, { passive: false });
elements.boardScroll.addEventListener("touchcancel", endBoardPan, { passive: true });

elements.board.addEventListener("click", (event) => {
  const cellButton = event.target.closest(".cell");
  if (!cellButton || !elements.board.contains(cellButton)) return;
  activateCell(cellButton);
});

elements.board.addEventListener("contextmenu", (event) => {
  const cellButton = event.target.closest(".cell");
  if (!cellButton || !elements.board.contains(cellButton)) return;
  event.preventDefault();
  if (touchHold || event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents) return;
  actOnCell(Number(cellButton.dataset.row), Number(cellButton.dataset.column), "flag");
});

elements.revealModeButton.addEventListener("click", () => setMode("reveal"));
elements.flagModeButton.addEventListener("click", () => setMode("flag"));
if (elements.smartHelpButton && findSmartHint) {
  elements.smartHelpButton.addEventListener("click", showSmartHint);
  elements.smartHelpButton.hidden = false;
}

elements.newGameButton.addEventListener("click", () => {
  requestRestart({
    onAccept: () => startNewGame(game.difficultyKey, "newGame"),
    resumeFocus: elements.newGameButton,
  });
});

elements.difficultySelect.addEventListener("change", () => {
  const requestedDifficulty = elements.difficultySelect.value;
  if (requestedDifficulty === game.difficultyKey) return;
  requestRestart({
    title: "Change difficulty?",
    acceptLabel: "Change difficulty",
    resumeFocus: elements.difficultySelect,
    onAccept: () => startNewGame(requestedDifficulty, "newGame"),
    onCancel: () => {
      elements.difficultySelect.value = game.difficultyKey;
    },
  });
});
elements.themeToggle.addEventListener("click", () => {
  const nextTheme = activeTheme(document.documentElement.dataset.theme) === "dark" ? "light" : "dark";
  setTheme(nextTheme);
});
const updateSystemTheme = () => {
  if (document.documentElement.dataset.theme === "system") setTheme("system", false);
};
if (typeof systemThemeQuery.addEventListener === "function") {
  systemThemeQuery.addEventListener("change", updateSystemTheme);
} else {
  systemThemeQuery.addListener(updateSystemTheme);
}

elements.playAgainButton.addEventListener("click", () => startNewGame(game.difficultyKey, "newGame"));
elements.continueGameButton.addEventListener("click", continueAfterLoss);
elements.closeResultButton.addEventListener("click", () => elements.resultDialog.close());
elements.resultDialog.addEventListener("close", () => {
  if (elements.confirmDialog.open || game.state === "playing") return;
  elements.newGameButton.focus();
});
elements.confirmCancel.addEventListener("click", () => settleConfirm(false));
elements.confirmAccept.addEventListener("click", () => settleConfirm(true));
elements.confirmDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  settleConfirm(false);
});
window.addEventListener("pagehide", saveGame);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveGame();
});

setTheme(savedTheme(), false);
const restoredGame = savedGame();
if (restoredGame) {
  game = restoredGame.game;
  inputMode = restoredGame.inputMode;
  reversibleLoss = restoredGame.reversibleLoss;
  elements.difficultySelect.value = game.difficultyKey;
  if (game.state === "playing") startTimer();
  render("restored");
} else {
  startNewGame(savedDifficulty(), "ready", { focus: false });
}
const resetView = restoreZoomReset();
if (canUndoTriggeredMine(game) || (resetView && game.state === "lost")) showGameResult();
})();

(() => {
const { DIFFICULTIES, createGame } = window.MinesweeperState;
const { revealCell, toggleFlag, canUndoTriggeredMine, undoTriggeredMine } = window.MinesweeperRules;
const { renderBoard, renderGameInfo, renderMode, renderStatus, showResult } = window.MinesweeperRenderer;

const elements = {
  gameCard: document.querySelector(".game-card"),
  board: document.querySelector("#board"),
  difficultySelect: document.querySelector("#difficulty-select"),
  themeToggle: document.querySelector("#theme-toggle"),
  newGameButton: document.querySelector("#new-game-button"),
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
const GAME_STORAGE_VERSION = 1;
const TOUCH_HOLD_MS = 500;
const TOUCH_HOLD_TOLERANCE = 10;
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");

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
let reversibleLossRecord;
let finishLossFeedback = null;
let touchHold = null;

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

    return {
      game: restoredGame,
      inputMode: snapshot.inputMode === "flag" ? "flag" : "reveal",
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
      game: {
        difficultyKey: game.difficultyKey,
        cells: game.cells,
        state: game.state,
        minesGenerated: game.minesGenerated,
        timer: game.timer,
        errorUndoUsed: game.errorUndoUsed === true,
      },
    }));
  } catch {
    // The game remains usable when storage is unavailable or full.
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
  elements.gameCard.style.setProperty("--columns", game.difficulty.columns);
  renderBoard(elements.board, game);
  renderGameInfo(elements, game);
  renderMode(elements, inputMode);
  renderStatus(elements.statusLine, game, action);
}

function startNewGame(difficultyKey, action = "ready", { focus = true } = {}) {
  stopTimer();
  pendingConfirm = null;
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

function readResultRecord() {
  try {
    return window.localStorage.getItem(RESULT_STORAGE_KEY);
  } catch {
    return undefined;
  }
}

function restoreResultRecord(record) {
  if (record === undefined) return;
  try {
    if (record === null) window.localStorage.removeItem(RESULT_STORAGE_KEY);
    else window.localStorage.setItem(RESULT_STORAGE_KEY, record);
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

function completeGame(action) {
  updateTimer();
  stopTimer();
  render(action);
  saveGame();
  reversibleLossRecord = action === "lost" && canUndoTriggeredMine(game) ? readResultRecord() : undefined;
  try {
    const previous = JSON.parse(window.localStorage.getItem(RESULT_STORAGE_KEY));
    const stats = previous?.version === 1 && previous.app === "minesweeper" && previous.stats && typeof previous.stats === "object" ? previous.stats : {};
    const wins = (Number.isSafeInteger(stats.wins) ? stats.wins : 0) + Number(action === "won");
    const losses = (Number.isSafeInteger(stats.losses) ? stats.losses : 0) + Number(action === "lost");
    const fastestWins = stats.fastestWins && typeof stats.fastestWins === "object" ? { ...stats.fastestWins } : {};
    if (action === "won") fastestWins[game.difficultyKey] = Math.min(Number(fastestWins[game.difficultyKey]) || Infinity, game.timer);
    const fastest = Object.entries(fastestWins).sort((a, b) => a[1] - b[1])[0];
    const difficultyName = key => key ? key[0].toUpperCase() + key.slice(1) : "";
    window.localStorage.setItem(RESULT_STORAGE_KEY, JSON.stringify({
      version: 1, app: "minesweeper", updatedAt: Date.now(),
      summary: { primary: `${wins} win${wins === 1 ? "" : "s"}`, secondary: fastest ? `${difficultyName(fastest[0])} best: ${fastest[1]}s` : `${losses} loss${losses === 1 ? "" : "es"}` },
      stats: { wins, losses, fastestWins, last: { result: action, difficulty: game.difficultyKey, seconds: game.timer, completedAt: Date.now() } }
    }));
  } catch { /* Results are optional when storage is unavailable. */ }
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
  }
  showResult(elements.resultDialog, elements, game, {
    canContinue: action === "lost" && canUndoTriggeredMine(game),
  });
}

function continueAfterLoss() {
  const exploded = elements.board.querySelector(".cell.is-exploded");
  const row = exploded?.dataset.row;
  const column = exploded?.dataset.column;
  if (!undoTriggeredMine(game)) return;

  restoreResultRecord(reversibleLossRecord);
  reversibleLossRecord = undefined;
  clearLossFeedback();
  if (elements.resultDialog.open) elements.resultDialog.close();
  render("continued");
  saveGame();
  if (game.state === "playing") startTimer();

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
  if (result.kind === "ignored") return;
  if (result.started) startTimer();
  if (result.kind === "won" || result.kind === "lost") {
    completeGame(result.kind);
  } else {
    render(result.kind);
    saveGame();
  }
}

function setMode(mode) {
  inputMode = mode;
  renderMode(elements, inputMode);
  elements.statusLine.textContent = mode === "reveal" ? "Reveal mode selected." : "Flag mode selected.";
  saveGame();
}

function endTouchHold(event) {
  if (event.pointerId !== touchHold?.pointerId) return;
  window.clearTimeout(touchHold.timer);
  touchHold = null;
}

document.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") return;
  window.clearTimeout(touchHold?.timer);
  if (!event.isPrimary) return;

  touchHold = null;
  const cell = event.target.closest?.("#board .cell.is-covered:not(:disabled)");
  if (!cell) return;

  const { pointerId, clientX, clientY } = event;
  const timer = window.setTimeout(() => {
    if (document.hidden || !elements.board.contains(cell)) return;
    // The board rerenders on a flag change. Keep the release from activating a cell.
    elements.board.setPointerCapture(pointerId);
    cell.addEventListener("touchend", (endEvent) => endEvent.preventDefault(), { once: true, passive: false });
    actOnCell(Number(cell.dataset.row), Number(cell.dataset.column), "flag");
  }, TOUCH_HOLD_MS);
  touchHold = { pointerId, clientX, clientY, timer };
}, { passive: true });

document.addEventListener("pointermove", (event) => {
  if (event.pointerId !== touchHold?.pointerId) return;
  const distance = Math.hypot(event.clientX - touchHold.clientX, event.clientY - touchHold.clientY);
  if (distance > TOUCH_HOLD_TOLERANCE) window.clearTimeout(touchHold.timer);
}, { passive: true });
document.addEventListener("pointerup", endTouchHold);
document.addEventListener("pointercancel", endTouchHold);

elements.board.addEventListener("click", (event) => {
  const cellButton = event.target.closest(".cell");
  if (!cellButton || !elements.board.contains(cellButton)) return;
  actOnCell(Number(cellButton.dataset.row), Number(cellButton.dataset.column), inputMode === "flag" ? "flag" : "reveal");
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
  elements.difficultySelect.value = game.difficultyKey;
  if (game.state === "playing") startTimer();
  render("restored");
} else {
  startNewGame(savedDifficulty(), "ready", { focus: false });
}
})();

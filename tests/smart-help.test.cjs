const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const window = {};
for (const name of ["game-state", "game-rules"]) {
  runInNewContext(readFileSync(join(__dirname, `../js/${name}.js`), "utf8"), { window });
}
const { findSmartHint, getNeighbors, revealCell } = window.MinesweeperRules;

function hint(grid, mineTotal, state = "playing") {
  const cells = grid.map((line, row) => line.map((value, column) => Object.freeze({
    row, column, number: value === "flag" ? null : value, flagged: value === "flag",
    get mine() { throw new Error("Smart Help must use the visible clues"); },
  })));
  return findSmartHint({ state, cells, mineTotal });
}

test("the first suggested reveal is safe and skips flagged squares", () => {
  const result = hint([["flag", null, null]], 1, "ready");
  assert.equal(result.kind, "safe");
  assert.equal(result.cell.column, 1);
  assert.match(result.reason, /first reveal is safe/);
});

test("a single clue can prove a mine or a wrongly flagged safe square", () => {
  const mine = hint([[1, null]], 1);
  assert.equal(mine.kind, "mine");
  assert.equal(mine.cell.column, 1);
  assert.match(mine.reason, /1 at R1 C1/);

  const safe = hint([[0, "flag", null]], 1);
  assert.equal(safe.kind, "safe");
  assert.equal(safe.cell.column, 1);
  assert(safe.cell.flagged);
});

test("overlapping clues and the total can prove new moves", () => {
  const subset = hint([[null, null, null], [1, 1, 1]], 1);
  assert.equal(subset.kind, "safe");
  assert.equal(subset.cell.column, 2);
  assert.match(subset.reason, /Comparing.*R2 C1.*R2 C2/);

  const total = hint([[1, "flag", null, null]], 1);
  assert.equal(total.kind, "safe");
  assert.equal(total.cell.column, 2);
  assert.match(total.reason, /mine total/);
});

test("a flag alone cannot turn an ambiguous square into a certain hint", () => {
  const ambiguous = hint([["flag", 1, null]], 1);
  assert.equal(ambiguous.cell, undefined);
  assert.match(ambiguous.message, /safely reveal any unflagged square/i);
  const conflict = hint([["flag", 1, "flag"]], 1);
  assert.equal(conflict.cell, undefined);
  assert.match(conflict.message, /Check the flags.*1 at R1 C2/);
});

test("finds a certain move when neither of the overlapping clues contains the other", () => {
  const result = hint([[null, null, null, null, null], [null, 1, 3, null, null]], 4);
  assert.ok(result.cell);
  const id = result.cell.row * 5 + result.cell.column;
  assert.ok(result.kind === "mine" ? [3, 8].includes(id) : [0, 5].includes(id));
});

test("combines the minimum mine counts of independent clue regions", () => {
  const result = hint([[null, 1, null, 1, null, null, 1, null, 1, null, null]], 2);
  assert.ok(result.cell);
  assert.equal(result.kind, [2, 7].includes(result.cell.column) ? "mine" : "safe");
});

function makePosition(grid, mineIds) {
  const columns = grid[0].length;
  const game = {
    state: "playing", minesGenerated: true,
    difficulty: { rows: grid.length, columns, mines: mineIds.length },
    cells: grid.map((line, row) => line.map((value, column) => ({
      row, column, mine: mineIds.includes(row * columns + column),
      revealed: Number.isInteger(value), flagged: value === "flag",
    }))),
  };
  game.safeCellsRemaining = game.cells.flat().filter((cell) => !cell.mine && !cell.revealed).length;
  for (const cell of game.cells.flat()) {
    cell.adjacentMines = getNeighbors(game, cell.row, cell.column).filter((neighbor) => neighbor.mine).length;
  }
  return game;
}

test("every unflagged square can be revealed safely when Smart Help says so", () => {
  const grid = [["flag", 1, null, null, 1, null]];
  const mineIds = [2, 5];
  assert.match(hint(grid, mineIds.length).message, /safely reveal any unflagged square/i);

  for (const column of [2, 3, 5]) {
    const game = makePosition(grid, mineIds);
    assert.ok(["revealed", "rescued", "won"].includes(revealCell(game, 0, column).kind));
    assert.equal(game.cells[0][column].revealed, true);
    assert.equal(game.cells[0][column].mine, false);
    assert.equal(game.cells[0][0].flagged, true);
    assert.equal(game.cells[0][1].adjacentMines, 1);
    assert.equal(game.cells[0][4].adjacentMines, 1);
    assert.equal(game.cells[0].filter((cell) => cell.mine).length, mineIds.length);
  }
});

test("a mine forced by overlapping clues still ends the game if revealed", () => {
  const grid = [[null, null, null, null, null], [null, 1, 3, null, null]];
  assert.equal(revealCell(makePosition(grid, [1, 3, 4, 8]), 0, 3).kind, "lost");
});

test("inconsistent clues cannot justify an unconditional reveal", () => {
  const impossible = hint([[null, null]], 3);
  assert.equal(impossible.cell, undefined);
  assert.doesNotMatch(impossible.message, /safely reveal/);
});

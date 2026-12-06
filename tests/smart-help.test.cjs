const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const window = {};
for (const name of ["game-state", "game-rules"]) {
  runInNewContext(readFileSync(join(__dirname, `../js/${name}.js`), "utf8"), { window });
}
const { findSmartHint } = window.MinesweeperRules;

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
  assert.match(ambiguous.message, /No certain move/);
  const conflict = hint([["flag", 1, "flag"]], 1);
  assert.equal(conflict.cell, undefined);
  assert.match(conflict.message, /Check the flags.*1 at R1 C2/);
});

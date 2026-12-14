(() => {
const { forEachCell, getCell } = window.MinesweeperState;

function getNeighbors(game, row, column) {
  const neighbors = [];
  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      if (rowOffset === 0 && columnOffset === 0) continue;
      const neighbor = getCell(game, row + rowOffset, column + columnOffset);
      if (neighbor) neighbors.push(neighbor);
    }
  }
  return neighbors;
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
  }
  return items;
}

// Mines wait until the first reveal, so its square and (when possible) its neighborhood are safe.
function generateMines(game, firstRow, firstColumn) {
  if (game.minesGenerated) return;

  const firstCell = getCell(game, firstRow, firstColumn);
  const protectedCells = [firstCell, ...getNeighbors(game, firstRow, firstColumn)];
  const protectedIds = new Set(protectedCells.map(({ row, column }) => `${row}:${column}`));
  const totalCells = game.difficulty.rows * game.difficulty.columns;
  const protectNeighborhood = totalCells - protectedIds.size >= game.difficulty.mines;
  const excludedIds = protectNeighborhood
    ? protectedIds
    : new Set([`${firstRow}:${firstColumn}`]);

  const candidates = [];
  forEachCell(game, (cell) => {
    if (!excludedIds.has(`${cell.row}:${cell.column}`)) candidates.push(cell);
  });

  shuffle(candidates)
    .slice(0, game.difficulty.mines)
    .forEach((cell) => { cell.mine = true; });

  forEachCell(game, (cell) => {
    if (!cell.mine) {
      cell.adjacentMines = getNeighbors(game, cell.row, cell.column)
        .filter((neighbor) => neighbor.mine).length;
    }
  });
  game.minesGenerated = true;
}

function revealSafeArea(game, startingCell) {
  const pending = [startingCell];
  let revealedCount = 0;

  // Breadth-first expansion exposes empty squares plus the numbered boundary around them.
  while (pending.length) {
    const cell = pending.shift();
    if (!cell || cell.revealed || cell.flagged || cell.mine) continue;

    cell.revealed = true;
    game.safeCellsRemaining -= 1;
    revealedCount += 1;

    if (cell.adjacentMines === 0) {
      getNeighbors(game, cell.row, cell.column).forEach((neighbor) => {
        if (!neighbor.revealed && !neighbor.flagged && !neighbor.mine) pending.push(neighbor);
      });
    }
  }
  return revealedCount;
}

function revealMinesAndMarkMistakes(game) {
  forEachCell(game, (cell) => {
    if (cell.mine) cell.revealed = true;
    if (cell.flagged && !cell.mine) cell.wrongFlag = true;
  });
}

// Intermediate and expert can take back one losing click per game. Beginner cannot.
function canUndoTriggeredMine(game) {
  return !!game
    && game.state === "lost"
    && game.errorUndoUsed !== true
    && (game.difficultyKey === "intermediate" || game.difficultyKey === "expert");
}

function undoTriggeredMine(game) {
  if (!canUndoTriggeredMine(game)) return false;

  forEachCell(game, (cell) => {
    if (cell.mine) cell.revealed = false;
    cell.exploded = false;
    cell.wrongFlag = false;
  });
  game.state = "playing";
  game.errorUndoUsed = true;
  return true;
}

function applyMineLayout(game, isMine) {
  forEachCell(game, (cell) => {
    cell.mine = isMine(cell);
  });
  forEachCell(game, (cell) => {
    if (cell.mine) {
      cell.adjacentMines = 0;
      return;
    }
    let adjacentMines = 0;
    const neighbors = getNeighbors(game, cell.row, cell.column);
    for (let index = 0; index < neighbors.length; index += 1) {
      if (neighbors[index].mine) adjacentMines += 1;
    }
    cell.adjacentMines = adjacentMines;
  });
}

function makeMineProblem(cells, mineTotal, visibleNumber) {
  const covered = [];
  const clues = [];
  for (const cell of cells.flat()) {
    const number = visibleNumber(cell);
    if (number === null) {
      covered.push(cell);
    } else {
      clues.push({
        id: clues.length,
        cells: getNeighbors({ cells }, cell.row, cell.column).filter((neighbor) => visibleNumber(neighbor) === null),
        need: number,
        label: `the ${number} at ${squareLabel(cell)}`,
      });
    }
  }
  return { covered, clues, mineTotal };
}

function groupCoveredSquares({ covered, clues }, safeCell) {
  const cluesByCell = new Map(covered.map((cell) => [cell, []]));
  const groupsByClue = new Map();
  for (const clue of clues) {
    const unknown = clue.cells.filter((cell) => cell !== safeCell);
    if (clue.need < 0 || clue.need > unknown.length) return null;
    groupsByClue.set(clue, []);
    for (const cell of unknown) cluesByCell.get(cell).push(clue);
  }

  // Squares touching the same clues are interchangeable. Search their mine count once.
  const groupsByNeighbors = new Map();
  for (const cell of covered) {
    if (cell === safeCell) continue;
    const neighbors = cluesByCell.get(cell);
    const key = neighbors.map((clue) => clue.id).join(",");
    if (!groupsByNeighbors.has(key)) {
      const group = { cells: [], clues: neighbors };
      groupsByNeighbors.set(key, group);
      for (const clue of neighbors) groupsByClue.get(clue).push(group);
    }
    groupsByNeighbors.get(key).cells.push(cell);
  }
  return { unvisited: new Set(groupsByNeighbors.values()), groupsByClue };
}

function solveMineComponent(groups, clues, mineTotal) {
  const clueIndexes = new Map(clues.map((clue, index) => [clue, index]));
  const needs = clues.map((clue) => clue.need);
  const slots = clues.map(() => 0);
  const links = groups.map((group) => group.clues.map((clue) => clueIndexes.get(clue)));
  const memo = groups.map(() => new Map());
  const end = { totals: new Set([0]) };
  for (const [index, group] of groups.entries()) {
    for (const clue of links[index]) slots[clue] += group.cells.length;
  }

  // Each node records which mine totals the remaining groups can satisfy.
  function solve(index) {
    if (index === groups.length) return end;
    const key = needs.join(",");
    const cached = memo[index].get(key);
    if (cached) return cached;

    const size = groups[index].cells.length;
    const groupClues = links[index];
    let min = 0;
    let max = Math.min(size, mineTotal);
    for (const clue of groupClues) {
      slots[clue] -= size;
      min = Math.max(min, needs[clue] - slots[clue]);
      max = Math.min(max, needs[clue]);
    }

    const node = { totals: new Set(), choices: [] };
    for (let count = min; count <= max; count += 1) {
      for (const clue of groupClues) needs[clue] -= count;
      const rest = solve(index + 1);
      for (const clue of groupClues) needs[clue] += count;
      for (const total of rest.totals) {
        if (count + total <= mineTotal) node.totals.add(count + total);
      }
      if (rest.totals.size) node.choices.push({ count, rest });
    }
    for (const clue of groupClues) slots[clue] += size;
    memo[index].set(key, node);
    return node;
  }

  return solve(0);
}

function solveMineLayouts(problem, safeCell) {
  const { mineTotal } = problem;
  if (mineTotal < 0 || mineTotal > problem.covered.length) return null;
  const grouped = groupCoveredSquares(problem, safeCell);
  if (!grouped) return null;
  const { unvisited, groupsByClue } = grouped;
  const components = [];
  while (unvisited.size) {
    const [first] = unvisited;
    const groups = [first];
    const clues = new Set();
    unvisited.delete(first);
    for (const group of groups) {
      for (const clue of group.clues) {
        if (clues.has(clue)) continue;
        clues.add(clue);
        for (const neighbor of groupsByClue.get(clue)) {
          if (unvisited.delete(neighbor)) groups.push(neighbor);
        }
      }
    }
    const start = solveMineComponent(groups, [...clues], mineTotal);
    if (!start.totals.size) return null;
    components.push({ groups, start });
  }

  // Clue regions are independent apart from the board's overall mine total.
  const remainingTotals = Array(components.length + 1);
  remainingTotals[components.length] = new Set([0]);
  for (let index = components.length - 1; index >= 0; index -= 1) {
    const totals = new Set();
    for (const count of components[index].start.totals) {
      for (const rest of remainingTotals[index + 1]) {
        if (count + rest <= mineTotal) totals.add(count + rest);
      }
    }
    remainingTotals[index] = totals;
  }
  return remainingTotals[0].has(mineTotal) ? { components, remainingTotals } : null;
}

function rescueAmbiguousMine(game, clickedCell) {
  const problem = makeMineProblem(game.cells, game.difficulty.mines, (cell) => (
    cell.revealed ? cell.adjacentMines : null
  ));
  const layouts = solveMineLayouts(problem, clickedCell);
  if (!layouts) return false;

  // Prefer existing mines when picking a witness that leaves the clicked square empty.
  const mines = new Set();
  let minesLeft = problem.mineTotal;
  for (const [index, { groups, start }] of layouts.components.entries()) {
    const preferred = groups.map((group) => group.cells.filter((cell) => cell.mine).length);
    const currentCount = preferred.reduce((sum, count) => sum + count, 0);
    const possibleTotals = [...start.totals].filter((total) => layouts.remainingTotals[index + 1].has(minesLeft - total));
    possibleTotals.sort((a, b) => Math.abs(a - currentCount) - Math.abs(b - currentCount));
    let needed = possibleTotals[0];
    minesLeft -= needed;

    let node = start;
    for (const [groupIndex, group] of groups.entries()) {
      const current = preferred[groupIndex];
      const choices = node.choices.filter(({ count, rest }) => rest.totals.has(needed - count));
      choices.sort((a, b) => Math.abs(a.count - current) - Math.abs(b.count - current));
      const { count, rest } = choices[0];
      const cells = group.cells.slice().sort((a, b) => Number(b.mine) - Number(a.mine));
      for (const cell of cells.slice(0, count)) mines.add(cell);
      needed -= count;
      node = rest;
    }
  }

  applyMineLayout(game, (cell) => mines.has(cell));
  return true;
}

function revealCell(game, row, column) {
  if (game.state === "won" || game.state === "lost") return { kind: "ignored" };
  const cell = getCell(game, row, column);
  if (!cell || cell.revealed || cell.flagged) return { kind: "ignored" };

  const started = game.state === "ready";
  if (!game.minesGenerated) generateMines(game, row, column);
  game.state = "playing";

  const rescued = cell.mine;
  if (rescued && !rescueAmbiguousMine(game, cell)) {
    cell.exploded = true;
    revealMinesAndMarkMistakes(game);
    game.state = "lost";
    return { kind: "lost", started, revealedCount: 1 };
  }

  const revealedCount = revealSafeArea(game, cell);
  if (game.safeCellsRemaining === 0) {
    game.state = "won";
    return { kind: "won", started, revealedCount, rescued };
  }
  return { kind: rescued ? "rescued" : "revealed", started, revealedCount };
}

function toggleFlag(game, row, column) {
  if (game.state === "won" || game.state === "lost") return { kind: "ignored" };
  const cell = getCell(game, row, column);
  if (!cell || cell.revealed) return { kind: "ignored" };

  cell.flagged = !cell.flagged;
  game.flagsPlaced += cell.flagged ? 1 : -1;
  return { kind: cell.flagged ? "flagged" : "unflagged" };
}

function squareLabel({ row, column }) {
  return `R${row + 1} C${column + 1}`;
}

function findSimpleHint(constraints) {
  const confirmedMines = new Set();

  function resolve(candidates, need, source) {
    if (candidates.length === 0 || (need !== 0 && need !== candidates.length)) return null;
    const kind = need === 0 ? "safe" : "mine";
    const cell = kind === "safe"
      ? candidates.find((candidate) => candidate.flagged) ?? candidates[0]
      : candidates.find((candidate) => !candidate.flagged);
    if (cell) {
      const mines = need === 1 ? "one mine" : `${need} mines`;
      const remaining = candidates.length === 1 ? "one unresolved square" : `${candidates.length} unresolved squares`;
      return { cell, kind, reason: `${source} leaves ${mines} in ${remaining}.` };
    }
    candidates.forEach((candidate) => confirmedMines.add(candidate));
    return null;
  }

  for (;;) {
    const confirmedCount = confirmedMines.size;
    const pending = constraints.map(({ cells, need, label }) => {
      const unknown = cells.filter((cell) => !confirmedMines.has(cell));
      return { cells: unknown, need: need - (cells.length - unknown.length), label };
    }).filter(({ cells }) => cells.length > 0);

    for (const clue of pending) {
      const hint = resolve(clue.cells, clue.need, `Using ${clue.label}`);
      if (hint) return hint;
    }
    if (confirmedMines.size > confirmedCount) continue;

    for (const larger of pending) {
      const neighbors = new Set(larger.cells);
      for (const smaller of pending) {
        const difference = larger.cells.length - smaller.cells.length;
        const need = larger.need - smaller.need;
        if (difference <= 0 || (need !== 0 && need !== difference)) continue;
        if (!smaller.cells.every((cell) => neighbors.has(cell))) continue;
        const extra = larger.cells.filter((cell) => !smaller.cells.includes(cell));
        const hint = resolve(extra, need, `Comparing ${smaller.label} with ${larger.label}`);
        if (hint) return hint;
      }
    }
    if (confirmedMines.size === confirmedCount) break;
  }

  return null;
}

function findExactHint({ components, remainingTotals }, mineTotal) {
  let possibleRemaining = new Set([mineTotal]);
  const reason = "Every layout consistent with the revealed clues and mine total agrees on this square.";
  for (const [index, { groups, start }] of components.entries()) {
    const componentTotals = new Set();
    const nextRemaining = new Set();
    for (const total of possibleRemaining) {
      for (const count of start.totals) {
        if (remainingTotals[index + 1].has(total - count)) {
          componentTotals.add(count);
          nextRemaining.add(total - count);
        }
      }
    }

    // Visit only choices that extend to a layout for the whole board.
    let active = new Map([[start, componentTotals]]);
    for (const group of groups) {
      const next = new Map();
      let canBeSafe = false;
      let canBeMine = false;
      for (const [node, totals] of active) {
        for (const { count, rest } of node.choices) {
          for (const total of totals) {
            if (!rest.totals.has(total - count)) continue;
            if (!next.has(rest)) next.set(rest, new Set());
            next.get(rest).add(total - count);
            canBeSafe ||= count < group.cells.length;
            canBeMine ||= count > 0;
          }
        }
      }
      if (!canBeMine) {
        const cell = group.cells.find((item) => item.flagged) ?? group.cells[0];
        return { cell, kind: "safe", reason };
      }
      if (!canBeSafe) {
        const cell = group.cells.find((item) => !item.flagged);
        if (cell) return { cell, kind: "mine", reason };
      }
      active = next;
    }
    possibleRemaining = nextRemaining;
  }
  return null;
}

function findSmartHint({ state, cells, mineTotal }) {
  if (state === "lost" || state === "won") return { message: "Start a new game to use Smart Help." };
  const problem = makeMineProblem(cells, mineTotal, (cell) => cell.number);
  const { covered, clues } = problem;
  if (state === "ready") {
    const cell = covered.find((item) => !item.flagged) ?? covered[0];
    return { cell, kind: "safe", reason: "Your first reveal is safe because it places the mines." };
  }

  const constraints = [...clues, { cells: covered, need: mineTotal, label: "the board’s mine total" }];
  const simpleHint = findSimpleHint(constraints);
  if (simpleHint) return simpleHint;

  const layouts = solveMineLayouts(problem);
  if (!layouts) return { message: "The visible clues are inconsistent with the mine total." };
  const exactHint = findExactHint(layouts, mineTotal);
  if (exactHint) return exactHint;

  const flagConflict = constraints.find(({ cells, need }) => cells.filter((cell) => cell.flagged).length > need);
  const flagWarning = flagConflict ? `Check the flags. There are more flags than mines allowed by ${flagConflict.label}.` : "";
  if (!covered.some((cell) => !cell.flagged)) {
    return { message: flagWarning || "Remove a flag to reveal a covered square." };
  }
  const guidance = "No certain move. You can safely reveal any unflagged square.";
  return { message: flagWarning ? `${guidance} ${flagWarning}` : guidance };
}

window.MinesweeperRules = Object.freeze({
  getNeighbors,
  generateMines,
  revealCell,
  toggleFlag,
  findSmartHint,
  canUndoTriggeredMine,
  undoTriggeredMine,
});
})();

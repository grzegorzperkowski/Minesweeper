const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "../js/app.js"), "utf8");

function openBoard() {
  const scale = 2.55;
  const viewport = Object.assign(new EventTarget(), { scale, width: 153, pageLeft: 89, pageTop: 544 });
  const noOp = () => {};
  const node = () => Object.assign(new EventTarget(), {
    dataset: {},
    style: { setProperty: noOp },
    getBoundingClientRect: () => ({ left: 0 }),
    setAttribute: noOp,
  });
  const scroller = Object.assign(node(), {
    scrollLeft: 0, scrollWidth: 1000, clientWidth: 323, clientLeft: 0,
    contains: () => true,
    classList: {
      toggle: noOp,
      contains: name => name === "is-zoomed-with-overflow",
    },
  });
  const nodes = new Map([["#board-scroll", scroller]]);
  const document = Object.assign(new EventTarget(), {
    documentElement: node(),
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
  });
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
    visualViewport: viewport,
    location: { href: "https://example.test/Minesweeper/" },
    scrollBy({ top }) { viewport.pageTop += top; },
    MinesweeperState: { createGame: () => ({ difficulty: { columns: 30 } }) },
    MinesweeperRules: { canUndoTriggeredMine: () => false },
    MinesweeperRenderer: { renderBoard: noOp, renderGameInfo: noOp, renderMode: noOp, renderStatus: noOp },
  });
  runInNewContext(source, { window, document, URL });
  scroller.scrollLeft = 297;

  function touch(type, dx, dy, cancelable = true) {
    const event = new Event(type, { cancelable });
    event.touches = [{ identifier: 1, target: scroller, clientX: dx, clientY: dy, screenY: dy * scale }];
    scroller.dispatchEvent(event);
    return event.defaultPrevented;
  }
  touch("touchstart", 0, 0);
  return {
    move: (dx, dy, cancelable) => touch("touchmove", dx, dy, cancelable),
    position: () => [scroller.scrollLeft, viewport.pageTop],
  };
}

test("a near-diagonal start that turns vertical scrolls the page without shifting columns", () => {
  const board = openBoard();
  assert.equal(board.move(-1.8, -1.2), false);
  assert.equal(board.move(-12.4, -12.2), true);
  board.move(-24, -36);
  assert.deepEqual(board.position(), [297, 580]);
});

test("a short horizontal swipe pans the board at high zoom", () => {
  const board = openBoard();
  assert.equal(board.move(-5, -1), true);
  assert.deepEqual(board.position(), [302, 544]);
});

test("the board stays still after the browser takes a vertical gesture", () => {
  const board = openBoard();
  assert.equal(board.move(-2, 5), false);
  assert.equal(board.move(-15, 10, false), false);
  assert.deepEqual(board.position(), [297, 544]);
});

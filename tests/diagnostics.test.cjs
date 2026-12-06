const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "../js/diagnostics.js"), "utf8");

function openPage(clock, storage, visualViewport) {
  let exported;
  const control = new EventTarget();
  control.parentElement = { hidden: true, style: {} };
  const board = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    scrollLeft: 0, scrollWidth: 300, clientWidth: 200,
    style: { getPropertyValue: () => "" },
  });
  const document = Object.assign(new EventTarget(), {
    querySelector: selector => ({ "#save-diagnostics": control, "#board-scroll": board })[selector],
  });
  const window = Object.assign(new EventTarget(), {
    visualViewport, innerHeight: 920, scrollX: 0, scrollY: 0,
    setTimeout() {},
    matchMedia: () => ({ matches: false }),
  });
  runInNewContext(source, {
    window, document, URL, File, performance,
    Date: class extends Date { static now() { return clock.now; } },
    location: new URL("https://example.test/Minesweeper/?unrelated=value"),
    sessionStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    navigator: {
      canShare: () => true,
      share: ({ files }) => { exported = files[0]; },
    },
  });
  return {
    record: window.MinesweeperDiagnostics.record,
    position: () => control.parentElement.style.transform,
    scroll: () => window.dispatchEvent(new Event("scroll")),
    hide: () => window.dispatchEvent(new Event("pagehide")),
    async export() {
      control.dispatchEvent(new Event("click"));
      assert.equal(exported.type, "application/json");
      return JSON.parse(await exported.text());
    },
  };
}

test("the log button follows document coordinates while zoomed and returns to the bottom at 1x", () => {
  const viewport = Object.assign(new EventTarget(), {
    scale: 4, pageLeft: 51, pageTop: 515, offsetLeft: 51, offsetTop: 22, height: 165,
  });
  const page = openPage({ now: 20_000 }, new Map(), viewport);
  assert.equal(page.position(), "translate(51px, 515px) scale(0.25)");

  viewport.pageTop = 550;
  page.scroll();
  assert.equal(page.position(), "translate(51px, 550px) scale(0.25)");

  Object.assign(viewport, { scale: 1, pageLeft: 0, pageTop: 350, height: 630 });
  viewport.dispatchEvent(new Event("resize"));
  assert.equal(page.position(), "translate(0px, 980px) scale(1) translateY(-100%)");
});

test("export keeps only the last ten seconds, including recent events before a reload", async () => {
  const clock = { now: 20_000 };
  const storage = new Map();
  const first = openPage(clock, storage);
  first.record("old-gesture");
  clock.now += 9_000;
  first.record("recent-gesture");
  first.hide();
  clock.now += 2_000;

  const report = await openPage(clock, storage).export();
  assert.equal(report.windowMs, 10_000);
  assert.equal(report.path, "/Minesweeper/");
  assert.deepEqual(report.events.map(event => event.type), ["recent-gesture", "page-hide", "page-load"]);
});

test("the trace is bounded even when many events occur in ten seconds", async () => {
  const page = openPage({ now: 20_000 }, new Map());
  for (let index = 0; index < 350; index++) page.record("gesture", { index });

  const report = await page.export();
  assert.equal(report.events.length, 300);
  assert.equal(report.events[0].index, 50);
  assert.equal(report.events.at(-1).index, 349);
});

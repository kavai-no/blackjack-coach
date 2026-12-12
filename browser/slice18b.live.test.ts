import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

/**
 * Slice 18b live page. Issue #48, rows U1–U6.
 * Real dist under /blackjack-coach/ with the shipped boot.js.
 * Hooks are pickSuitRandom (0 → spades) and read-only readTable.
 * U6 is the unit suites and the slice 8–18 browser suites in this same run.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
const WORD: Record<string, string> = {
  HIT: "rgb(23, 190, 112)",
  STAND: "rgb(220, 38, 38)",
  DOUBLE: "rgb(225, 29, 72)",
  SPLIT: "rgb(34, 153, 249)",
};
const RANK_KEYS: [string, string][] = [
  ["1", "A"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"],
  ["7", "7"], ["8", "8"], ["9", "9"], ["0", "10"], ["o", "J"], ["p", "Q"], ["[", "K"],
];
const NUMPAD: { code: string; key: string; keyCode: number; rank: string }[] = [
  { code: "Numpad1", key: "1", keyCode: 97, rank: "A" },
  { code: "Numpad5", key: "5", keyCode: 101, rank: "5" },
  { code: "Numpad0", key: "0", keyCode: 96, rank: "10" },
  { code: "NumpadDivide", key: "/", keyCode: 111, rank: "J" },
  { code: "NumpadMultiply", key: "*", keyCode: 106, rank: "Q" },
  { code: "NumpadSubtract", key: "-", keyCode: 109, rank: "K" },
];

type Viewport = {
  name: string;
  width: number;
  height: number;
  tall: boolean;
  bleed: boolean;
};

const NARROW: Viewport[] = [
  { name: "390x844", width: 390, height: 844, tall: true, bleed: true },
  { name: "375x667", width: 375, height: 667, tall: false, bleed: true },
  { name: "420x900", width: 420, height: 900, tall: true, bleed: true },
];
const WIDE: Viewport[] = [
  { name: "640x900", width: 640, height: 900, tall: true, bleed: false },
  { name: "768x1024", width: 768, height: 1024, tall: true, bleed: false },
  { name: "1280x800", width: 1280, height: 800, tall: true, bleed: false },
];
const ALL = [...NARROW, ...WIDE];

type Box = { x: number; y: number; width: number; height: number };

function contentType(file: string): string {
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  return "text/html; charset=utf-8";
}

function startServer(): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = decodeURIComponent(url.pathname);
    if (!(path.startsWith(`${BASE}/`) || path === BASE)) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    const relative = path === BASE || path === `${BASE}/` ? "index.html" : path.slice(BASE.length + 1);
    const file = normalize(join(dist, relative));
    if (!file.startsWith(dist + sep) && file !== join(dist, relative)) {
      response.writeHead(403);
      response.end("forbidden");
      return;
    }
    if (!existsSync(file)) {
      response.writeHead(404);
      response.end("missing");
      return;
    }
    response.writeHead(200, { "content-type": contentType(file) });
    response.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      resolve({ server, origin: `http://127.0.0.1:${address.port}` });
    });
  });
}

let origin = "";
let browser: Browser;
let server: Server;

test.before(async () => {
  execFileSync(process.execPath, ["scripts/build-pages.mjs"], { cwd: root, stdio: "inherit" });
  const started = await startServer();
  server = started.server;
  origin = started.origin;
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
});

test.after(async () => {
  await browser?.close();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

async function openContext(view: Viewport, touch: boolean): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "pickSuitRandom", {
      configurable: true,
      enumerable: false,
      writable: false,
      value: 0,
    });
  });
  page.on("dialog", (dialog) => {
    if (dialog.message() !== "Start fresh 8-deck shoe?") throw new Error(dialog.message());
    return dialog.accept();
  });
  return { context, page };
}

function near(actual: number, expected: number, label: string, tolerance = 1): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
}

async function openAt(page: Page): Promise<void> {
  await page.goto(`${origin}${BASE}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
  assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no box ${selector}`);
  return box;
}

function overlaps(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0.6 && height > 0.6;
}

async function history(page: Page): Promise<{ type: string; rank?: string; seat?: string; suit?: string }[]> {
  return page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read() as { type: string; rank?: string; seat?: string; suit?: string }[];
  });
}

async function tap(page: Page, selector: string): Promise<void> {
  const box = await boxOf(page, selector);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function dispatchKey(page: Page, key: string, code: string, keyCode: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    text: key,
    unmodifiedText: key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    location: code.startsWith("Numpad") ? 3 : 0,
  });
  await session.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode: keyCode,
  });
  await session.detach();
}

function columnWidth(view: Viewport): number {
  return Math.min(view.width, 480);
}

test("U1 unified layout at every viewport and the old desktop column is absent", async () => {
  for (const view of ALL) {
    const { context, page } = await openContext(view, false);
    try {
      await openAt(page);
      const chrome = await page.evaluate(() => {
        const read = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const style = getComputedStyle(element);
          return {
            display: style.display,
            position: style.position,
            visibility: style.visibility,
            background: style.backgroundColor,
          };
        };
        const app = document.querySelector("#app");
        const appStyle = app ? getComputedStyle(app) : null;
        const rank = document.querySelector('#cardsGrid button[data-rank="2"]');
        return {
          appDisplay: appStyle?.display ?? "",
          appWidth: app?.getBoundingClientRect().width ?? 0,
          topbar: read(".topbar"),
          strip: read("#lastCardStrip"),
          tiles: read(".count-tiles"),
          arc: read(".felt-arc"),
          keypad: read("#mobileKeypad"),
          info: read("#infoBar .info-top"),
          rank: rank ? getComputedStyle(rank).backgroundColor : "",
          shoe: (document.querySelector("#shuffleBtn")?.textContent ?? "").trim(),
          next: (document.querySelector("#nextHandBtn")?.textContent ?? "").trim(),
          rows: [...document.querySelectorAll("#cardsGrid button")].map((node) => node.getAttribute("data-rank")),
          order: Object.fromEntries([...document.querySelectorAll("#cardsGrid button")].map((node) => [
            node.getAttribute("data-rank") ?? "",
            getComputedStyle(node).order,
          ])),
        };
      });
      assert.equal(await page.locator("#lastCardStrip").isVisible(), true, view.name);
      assert.equal(await page.locator("#backspaceBtn").isVisible(), true, view.name);
      const leftTiles = await boxOf(page, ".tile-left");
      const rightTiles = await boxOf(page, ".tile-right");
      assert.ok(leftTiles.height > 40 && rightTiles.height > 40, `${view.name} tiles ${leftTiles.height}/${rightTiles.height}`);
      assert.equal(chrome.tiles?.display, "block", view.name);
      const arc = await boxOf(page, ".felt-arc");
      assert.ok(arc.width > 40 && arc.height > 8, `${view.name} arc ${arc.width}x${arc.height}`);
      assert.equal(chrome.arc?.display, "block", view.name);
      assert.equal(await page.locator("#shuffleBtn").isVisible(), true, view.name);
      assert.equal(await page.locator("#nextHandBtn").isVisible(), true, view.name);
      assert.equal(chrome.shoe, "NEW SHOE", view.name);
      assert.equal(chrome.next, "NEXT HAND", view.name);
      assert.equal(chrome.appDisplay, "block", view.name);
      near(chrome.appWidth, columnWidth(view), `${view.name} app`);
      assert.notEqual(Math.round(chrome.appWidth), 460, view.name);
      assert.equal(chrome.topbar?.position, "absolute", view.name);
      assert.equal(chrome.topbar?.display, "block", view.name);
      assert.equal(chrome.strip?.display, "flex", view.name);
      assert.equal(chrome.tiles?.display, "block", view.name);
      assert.equal(chrome.arc?.display, "block", view.name);
      assert.equal(chrome.keypad?.display, "block", view.name);
      assert.equal(chrome.info?.visibility, "hidden", view.name);
      assert.equal(chrome.rank, "rgb(29, 78, 216)", view.name);
      assert.deepEqual(chrome.rows, ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"], view.name);
      assert.equal(chrome.order["2"], "1", view.name);
      assert.equal(chrome.order["7"], "6", view.name);
      assert.equal(chrome.order["10"], "9", view.name);
      assert.equal(chrome.order.A, "13", view.name);
    } finally {
      await context.close();
    }
  }
});

test("U2 narrow viewports are full-bleed and keep the slice 18 contracts", async () => {
  for (const view of NARROW) {
    const { context, page } = await openContext(view, true);
    try {
      await openAt(page);
      const app = await boxOf(page, "#app");
      near(app.width, view.width, `${view.name} bleed width`);
      near(app.x, 0, `${view.name} bleed x`);
      await assertPhoneChrome(page, view);
      await assertPhoneJourney(page, view);
    } finally {
      await context.close();
    }
  }
});

test("U3 wide viewports centre a 480px column on #0d1117", async () => {
  for (const view of WIDE) {
    const { context, page } = await openContext(view, false);
    try {
      await openAt(page);
      const frame = await page.evaluate(() => {
        const app = document.querySelector("#app");
        if (!app) return null;
        const box = app.getBoundingClientRect();
        const body = getComputedStyle(document.body).backgroundColor;
        const gutter = document.elementFromPoint(2, Math.min(20, window.innerHeight / 2));
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          body,
          gutterInApp: gutter ? app.contains(gutter) : true,
        };
      });
      if (!frame) throw new Error("no app");
      near(frame.width, 480, `${view.name} width`);
      near(frame.height, frame.innerHeight, `${view.name} height`);
      near(frame.x, frame.innerWidth - frame.x - frame.width, `${view.name} gutters`);
      assert.equal(frame.body, "rgb(13, 17, 23)", view.name);
      assert.equal(frame.gutterInApp, false, view.name);
      const app = await boxOf(page, "#app");
      const selectors = [
        "#shuffleBtn", "#nextHandBtn", '[data-seat="D"] .seat-round',
        "#combinedChart", ".tile-left", ".tile-right", "#advice", "#lastCardStrip",
        "#backspaceBtn", "#mobileKeypad", ".felt-arc", "#cardsGrid", "#suitGrid",
      ];
      for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) selectors.push(`[data-seat="${seat}"] .seat-round`);
      for (const rank of RANKS) selectors.push(`#cardsGrid button[data-rank="${rank}"]`);
      for (const suit of SUITS) selectors.push(`#suitGrid button[data-suit="${suit}"]`);
      for (const selector of selectors) {
        const box = await boxOf(page, selector);
        assert.ok(box.x >= app.x - 1, `${view.name} ${selector} left ${box.x}`);
        assert.ok(box.x + box.width <= app.x + app.width + 1, `${view.name} ${selector} right`);
        assert.ok(box.y >= app.y - 1, `${view.name} ${selector} top ${box.y}`);
        assert.ok(box.y + box.height <= app.y + app.height + 1, `${view.name} ${selector} bottom`);
      }
    } finally {
      await context.close();
    }
  }
});

test("U4 keyboard and mouse match 88581ac, and 390 touch still deals", async () => {
  for (const view of [
    NARROW[2],
    WIDE[0],
    WIDE[2],
  ] as Viewport[]) {
    if (!view) continue;
    const { context, page } = await openContext(view, false);
    try {
      await keyboardAndMouse(page, view.name);
    } finally {
      await context.close();
    }
  }
  const phone = NARROW[0];
  if (!phone) throw new Error("missing 390");
  const touch = await openContext(phone, true);
  try {
    await touchJourney(touch.page);
  } finally {
    await touch.context.close();
  }
});

test("U5 no scroll, no overlap, and slice 18 text after a dealt hand", async () => {
  for (const view of ALL) {
    const { context, page } = await openContext(view, view.bleed);
    try {
      await openAt(page);
      if (view.bleed) await tap(page, "#shuffleBtn");
      else await page.locator("#shuffleBtn").click();
      await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
      if (view.bleed) {
        await tap(page, '[data-seat="D"] .seat-round');
        await tap(page, '#cardsGrid button[data-rank="6"]');
        await page.waitForTimeout(320);
        await tap(page, '[data-seat="1"] .seat-round');
        await tap(page, '#cardsGrid button[data-rank="5"]');
        await page.waitForTimeout(320);
        await tap(page, '[data-seat="1"] .seat-round');
        await tap(page, '#cardsGrid button[data-rank="4"]');
      } else {
        await page.locator('[data-seat="D"] .seat-round').click();
        await page.locator('#cardsGrid button[data-rank="6"]').click();
        await page.locator('[data-seat="1"] .seat-round').click();
        await page.locator('#cardsGrid button[data-rank="5"]').click();
        await page.locator('[data-seat="1"] .seat-round').click();
        await page.locator('#cardsGrid button[data-rank="4"]').click();
      }
      await page.locator('[data-seat="1"] .mini[data-rank="4"]').waitFor();
      const scroll = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        width: document.documentElement.scrollWidth,
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
      }));
      assert.ok(scroll.height <= scroll.innerHeight, `${view.name} ${JSON.stringify(scroll)}`);
      assert.ok(scroll.width <= scroll.innerWidth, `${view.name} ${JSON.stringify(scroll)}`);

      const names = [
        ["new shoe", "#shuffleBtn"],
        ["next hand", "#nextHandBtn"],
        ["dealer", '[data-seat="D"] .seat-round'],
        ["donut", "#combinedChart"],
        ["left", ".tile-left"],
        ["right", ".tile-right"],
        ["advice", "#advice"],
        ["strip", "#lastCardStrip"],
      ] as const;
      const boxes: { name: string; box: Box }[] = [];
      for (const [name, selector] of names) boxes.push({ name, box: await boxOf(page, selector) });
      for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) {
        boxes.push({ name: `seat ${seat}`, box: await boxOf(page, `[data-seat="${seat}"] .seat-round`) });
      }
      for (const rank of RANKS) boxes.push({ name: `rank ${rank}`, box: await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`) });
      for (const suit of SUITS) boxes.push({ name: `suit ${suit}`, box: await boxOf(page, `#suitGrid button[data-suit="${suit}"]`) });
      boxes.push({ name: "undo", box: await boxOf(page, "#backspaceBtn") });
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const left = boxes[i];
          const right = boxes[j];
          if (!left || !right) continue;
          if (
            (left.name === "strip" && right.name === "undo")
            || (left.name === "undo" && right.name === "strip")
          ) continue;
          assert.equal(overlaps(left.box, right.box), false, `${view.name} ${left.name} overlaps ${right.name}`);
        }
      }

      const strip = ((await page.locator("#lastCardStrip").innerText()) ?? "").replace(/\s+/g, " ");
      assert.match(strip, /4♠/, view.name);
      assert.match(strip, /on seat 1/, view.name);
      const chip = await page.locator("#advice .adv-chip").evaluate((element) => ({
        text: (element.textContent ?? "").trim(),
        className: element.className,
        color: getComputedStyle(element).color,
      }));
      assert.equal(chip.text, "DOUBLE", view.name);
      assert.equal(chip.className, "adv-chip adv-double", view.name);
      assert.equal(chip.color, WORD.DOUBLE, view.name);
      assert.equal(((await page.locator("#shuffleBtn").textContent()) ?? "").trim(), "NEW SHOE");
      assert.equal(((await page.locator("#nextHandBtn").textContent()) ?? "").trim(), "NEXT HAND");
      const shoeClass = await page.locator("#shuffleBtn").evaluate((element) => element.className);
      const nextClass = await page.locator("#nextHandBtn").evaluate((element) => element.className);
      assert.match(shoeClass, /\bshuffle\b/);
      assert.match(nextClass, /\bnext-hand\b/);
      const rc = ((await page.locator('[data-tile="hilo-rc"] .tile-value').textContent()) ?? "").trim();
      assert.notEqual(rc, "0", view.name);
      const ra = await page.locator('[data-tile="ra"] .tile-value').evaluate((element) => ({
        text: (element.textContent ?? "").trim(),
        color: getComputedStyle(element).color,
      }));
      assert.match(ra.text, /^-?\d/);
    } finally {
      await context.close();
    }
  }
});

test("U6 no test is skipped in the unit or browser suites", () => {
  const files = [
    ...readdirSync(join(root, "test")).filter((name) => name.endsWith(".ts")),
    ...readdirSync(join(root, "browser")).filter((name) => name.endsWith(".ts")),
  ];
  const skipped = (source: string) =>
    ["test", "it", "describe"].some((kind) => source.includes(`${kind}.${"skip"}(`));
  for (const name of files) {
    const dir = name.includes("live") ? "browser" : "test";
    const source = readFileSync(join(root, dir, name), "utf8");
    assert.equal(skipped(source), false, name);
    assert.equal(source.includes(`${"to"}${"do"}(`), false, name);
  }
});

async function assertPhoneChrome(page: Page, view: Viewport): Promise<void> {
  const tall = view.tall;
  const width = columnWidth(view);
  const advice = await boxOf(page, "#advice");
  near(advice.height, tall ? 92 : 74, `${view.name} advice`);
  assert.equal(((await page.locator("#lastCardStrip").innerText()) ?? "").includes("no card yet"), true);
  assert.equal(await page.locator("#cardsGrid button").count(), 13);
  assert.equal(await page.locator("#suitGrid button").count(), 4);
  const table = await boxOf(page, ".table-container");
  const keypad = await boxOf(page, "#mobileKeypad");
  near(keypad.height, tall ? 298 : 266, `${view.name} keypad`);
  near(table.height, view.height - (tall ? 104 : 84) - (tall ? 298 : 266), `${view.name} table`);
  const block = width - 16 - 76 - 6;
  const rows = tall
    ? { a: 50, b: 54, c: 64, d: 52, suit: 55 }
    : { a: 44, b: 46, c: 52, d: 46, suit: 47 };
  const expectWidth: Record<string, number> = { A: block };
  const expectHeight: Record<string, number> = { A: rows.d };
  for (const rank of ["2", "3", "4", "5", "6"]) {
    expectWidth[rank] = (block - 24) / 5;
    expectHeight[rank] = rows.a;
  }
  for (const rank of ["7", "8", "9"]) {
    expectWidth[rank] = (block - 12) / 3;
    expectHeight[rank] = rows.b;
  }
  for (const rank of ["10", "J", "Q", "K"]) {
    expectWidth[rank] = (block - 18) / 4;
    expectHeight[rank] = rows.c;
  }
  for (const rank of RANKS) {
    const key = await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`);
    assert.ok(key.width >= 44 && key.height >= 44, `${view.name} ${rank}`);
    near(key.width, expectWidth[rank] ?? 0, `${view.name} ${rank} width`);
    near(key.height, expectHeight[rank] ?? 0, `${view.name} ${rank} height`);
  }
  for (const suit of SUITS) {
    const key = await boxOf(page, `#suitGrid button[data-suit="${suit}"]`);
    near(key.width, 76, `${view.name} ${suit}`);
    near(key.height, rows.suit, `${view.name} ${suit} height`);
  }
  const undo = await boxOf(page, "#backspaceBtn");
  near(undo.width, 56, `${view.name} backspace`);
  near(undo.height, 44, `${view.name} backspace height`);
  const edgeTop = tall ? 180 : 158;
  const centreTop = tall ? 234 : 170;
  const order: number[] = [];
  for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) {
    const circle = await boxOf(page, `[data-seat="${seat}"] .seat-round`);
    near(circle.width, tall ? 44 : 42, `${view.name} seat ${seat}`);
    order.push(circle.x);
    if (seat === "7" || seat === "1") near(circle.y, edgeTop, `${view.name} seat ${seat} top`);
    if (seat === "4") near(circle.y, centreTop, `${view.name} centre`);
  }
  for (let index = 1; index < order.length; index += 1) {
    assert.ok((order[index] ?? 0) > (order[index - 1] ?? 0), view.name);
  }
  const donut = await boxOf(page, "#combinedChart");
  near(donut.width, tall ? 176 : 116, `${view.name} donut`);
  const tile = (width / 2) - (tall ? 176 : 116) / 2 - 12;
  near((await boxOf(page, ".tile-left")).width, tile, `${view.name} tiles`);
}

async function assertPhoneJourney(page: Page, view: Viewport): Promise<void> {
  await tap(page, "#shuffleBtn");
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  for (const rank of RANKS) await tap(page, `#cardsGrid button[data-rank="${rank}"]`);
  const dealt = (await history(page)).filter((event) => event.type === "card_observed");
  assert.deepEqual(dealt.map((event) => event.rank), RANKS, view.name);
  await tap(page, '[data-seat="1"] .seat-round');
  await page.waitForTimeout(320);
  await tap(page, '#cardsGrid button[data-rank="K"]');
  await page.locator('[data-seat="1"] .mini[data-rank="K"]').waitFor();
  const strip = ((await page.locator("#lastCardStrip").innerText()) ?? "").replace(/\s+/g, " ");
  assert.match(strip, /K♠/, view.name);
  for (const suit of SUITS) {
    await tap(page, `#suitGrid button[data-suit="${suit}"]`);
    const symbol = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" }[suit];
    await page.locator(`#hand-1 .mini[data-rank="K"][data-suit="${suit}"]`).waitFor();
    const face = ((await page.locator(".strip-face").textContent()) ?? "");
    assert.ok(face.includes(symbol ?? ""), `${view.name} ${face}`);
  }
  await tap(page, "#backspaceBtn");
  await page.locator('#hand-1 .mini[data-rank="K"]').waitFor({ state: "detached" });
  assert.equal((await history(page)).some((event) => event.type === "card_withdrawn"), true, view.name);

  await tap(page, "#shuffleBtn");
  await page.waitForFunction(() => document.querySelectorAll(".mini").length === 0);
  await dealTap(page, "D", "6");
  await dealTap(page, "1", "5");
  await dealTap(page, "1", "4");
  const single = ((await page.locator("#advice .adv-chip").first().textContent()) ?? "").trim();
  assert.equal(single, "DOUBLE", view.name);
  await tap(page, "#shuffleBtn");
  await page.waitForFunction(() => document.querySelectorAll(".mini").length === 0);
  await dealTap(page, "1", "8");
  await dealTap(page, "1", "8");
  const split = await boxOf(page, "#splitBtn-1");
  assert.ok(split.height >= 44, `${view.name} split ${split.height}`);
  await tap(page, "#splitBtn-1");
  await page.locator("#hand-1A").waitFor();
  await page.locator("#hand-1B").waitFor();
  const column = await boxOf(page, '[data-seat="1"]');
  for (const hand of ["A", "B"]) {
    const pile = await boxOf(page, `#hand-1${hand}`);
    assert.ok(pile.x >= column.x - 1 && pile.x + pile.width <= column.x + column.width + 1, `${view.name} ${hand}`);
  }
}

async function dealTap(page: Page, seat: string, rank: string): Promise<void> {
  await page.waitForTimeout(320);
  await tap(page, `[data-seat="${seat}"] .seat-round`);
  await tap(page, `#cardsGrid button[data-rank="${rank}"]`);
  await page.locator(`#hand-${seat} .mini[data-rank="${rank}"]`).last().waitFor();
}

async function focusText(page: Page): Promise<string> {
  return (await page.locator(".seat-round.active").innerText()).trim();
}

async function keyboardAndMouse(page: Page, name: string): Promise<void> {
  await openAt(page);
  await page.getByRole("button", { name: "NEW SHOE" }).click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  assert.deepEqual((await history(page)).map((event) => event.type), ["shoe_started"], name);

  await page.keyboard.press("ArrowLeft");
  assert.equal(await focusText(page), "2", name);
  await page.keyboard.press("ArrowRight");
  assert.equal(await focusText(page), "1", name);

  for (const [key, rank] of RANK_KEYS) {
    await page.locator('[data-seat="1"] .seat-round').click();
    await page.keyboard.press(key);
    await page.locator(`#hand-1 .mini[data-rank="${rank}"]`).waitFor();
    await page.keyboard.press("Backspace");
    await page.locator("#hand-1 .mini").waitFor({ state: "detached" });
  }
  for (const pad of NUMPAD) {
    await page.locator('[data-seat="1"] .seat-round').click();
    await dispatchKey(page, pad.key, pad.code, pad.keyCode);
    await page.locator(`#hand-1 .mini[data-rank="${pad.rank}"]`).waitFor();
    await page.keyboard.press("Backspace");
    await page.locator("#hand-1 .mini").waitFor({ state: "detached" });
  }

  await page.locator('[data-seat="1"] .seat-round').click();
  await page.keyboard.press("5");
  await page.locator('#hand-1 .mini[data-rank="5"]').waitFor();
  for (const [key, suit] of [["s", "spades"], ["d", "diamonds"], ["x", "hearts"], ["c", "clubs"]] as const) {
    await page.keyboard.press(key);
    await page.locator(`#hand-1 .mini[data-suit="${suit}"]`).waitFor();
    const last = (await history(page)).at(-1);
    assert.equal(last?.type, "card_suit_set", `${name} ${key}`);
    assert.equal(last?.suit, suit, name);
  }
  await page.keyboard.press("Backspace");
  await page.locator("#hand-1 .mini").waitFor({ state: "detached" });

  await page.locator('[data-seat="1"] .seat-round').click();
  await page.locator('#cardsGrid button[data-rank="K"]').click();
  await page.locator('#hand-1 .mini[data-rank="K"]').waitFor();
  await page.locator('#suitGrid button[data-suit="hearts"]').click();
  await page.locator('#hand-1 .mini[data-suit="hearts"]').waitFor();
  assert.match(((await page.locator("#lastCardStrip").innerText()) ?? "").replace(/\s+/g, " "), /K♥/, name);
  await page.locator("#backspaceBtn").click();
  await page.locator("#hand-1 .mini").waitFor({ state: "detached" });
  assert.equal((await history(page)).at(-1)?.type, "card_withdrawn", name);

  await page.locator('[data-seat="2"] .seat-round').click();
  await page.keyboard.press("Space");
  assert.equal(await page.locator('[data-seat="2"] .seat-round.disabled').count(), 1, name);
  const grey = await page.locator('[data-seat="2"] .seat-round').evaluate((element) => getComputedStyle(element).backgroundColor);
  assert.equal(grey, "rgb(102, 102, 102)", name);
  await page.locator('[data-seat="2"] .seat-round').click({ button: "right" });
  assert.equal(await page.locator('[data-seat="2"] .seat-round.disabled').count(), 0, name);

  await page.locator('[data-seat="4"] .seat-round').dblclick();
  assert.equal(await page.locator('[data-seat="4"] .seat-round.your-seat').count(), 1, name);

  await page.locator('[data-seat="1"] .seat-round').click();
  await page.locator('#cardsGrid button[data-rank="8"]').click();
  await page.locator('#hand-1 .mini[data-rank="8"]').waitFor();
  await page.locator('[data-seat="1"] .seat-round').click();
  await page.locator('#cardsGrid button[data-rank="8"]').click();
  await page.locator("#splitBtn-1").click();
  await page.locator("#hand-1A").waitFor();
  await page.locator("#hand-1B").click();
  assert.equal(((await page.locator(".split-hand.active .split-label").textContent()) ?? "").trim(), "B", name);
  assert.equal((await history(page)).some((event) => event.type === "hand_split"), true, name);

  await page.getByRole("button", { name: "NEXT HAND" }).click();
  await page.locator(".mini").waitFor({ state: "detached" });
  assert.equal((await history(page)).at(-1)?.type, "hand_completed", name);
  assert.equal(((await page.locator("#advice").textContent()) ?? "").trim(), "", name);
}

async function touchJourney(page: Page): Promise<void> {
  await openAt(page);
  await tap(page, "#shuffleBtn");
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  await dealTap(page, "1", "8");
  await dealTap(page, "1", "8");
  await tap(page, "#splitBtn-1");
  await page.locator("#hand-1B").waitFor();
  await tap(page, "#hand-1B");
  assert.equal(((await page.locator(".split-hand.active .split-label").textContent()) ?? "").trim(), "B");
  await tap(page, "#backspaceBtn");
  await page.locator("#hand-1B .mini").waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  await tap(page, '[data-seat="4"] .seat-round');
  await page.waitForTimeout(120);
  await tap(page, '[data-seat="4"] .seat-round');
  assert.equal(await page.locator('[data-seat="4"] .seat-round.your-seat').count(), 1);
  await tap(page, "#nextHandBtn");
  await page.locator(".mini").waitFor({ state: "detached" });
  assert.equal((await history(page)).at(-1)?.type, "hand_completed");
}

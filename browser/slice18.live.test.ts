import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

/**
 * Slice 18 live page. Issue #45, rows V1–V19 and D1–D3.
 * Real dist under /blackjack-coach/ with the shipped boot.js.
 * Hooks are pickSuitRandom (0 → spades) and read-only readTable.
 * Phone rows use touch taps. Desktop rows use the mouse and keyboard.
 * D3 is the existing slice 8–17b suites, run unchanged by `npm run test:browser`.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const control = join(root, "browser/fixtures/desktop-77d4b27");
const BASE = "/blackjack-coach";
const CONTROL = "/control";
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["clubs", "diamonds", "hearts", "spades"] as const;
const WORD: Record<string, string> = {
  HIT: "rgb(23, 190, 112)",
  STAND: "rgb(220, 38, 38)",
  DOUBLE: "rgb(225, 29, 72)",
  SPLIT: "rgb(34, 153, 249)",
};

type Profile = {
  name: string;
  width: number;
  height: number;
  tall: boolean;
};

const TALL: Profile = { name: "390x844", width: 390, height: 844, tall: true };
const COMPACT: Profile = { name: "375x667", width: 375, height: 667, tall: false };

function contentType(file: string): string {
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  return "text/html; charset=utf-8";
}

function startServer(): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = decodeURIComponent(url.pathname);
    const mount = path.startsWith(`${CONTROL}/`) || path === CONTROL
      ? { base: CONTROL, dir: control }
      : path.startsWith(`${BASE}/`) || path === BASE
        ? { base: BASE, dir: dist }
        : null;
    if (!mount) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    let relative = path === mount.base || path === `${mount.base}/` ? "index.html" : path.slice(mount.base.length + 1);
    const file = normalize(join(mount.dir, relative));
    if (!file.startsWith(mount.dir + sep) && file !== join(mount.dir, relative)) {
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
let acceptShoe = true;

async function newPhone(profile: { width: number; height: number }): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await arm(page);
  return { context, page };
}

async function newDesktop(width: number, height: number): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: false,
    isMobile: false,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await arm(page);
  return { context, page };
}

async function arm(page: Page): Promise<void> {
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
    return acceptShoe ? dialog.accept() : dialog.dismiss();
  });
}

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

function near(actual: number, expected: number, label: string, tolerance = 1): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
}

async function openAt(page: Page, base = BASE): Promise<void> {
  acceptShoe = true;
  await page.goto(`${origin}${base}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
  if (base === BASE) assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
}

async function shoe(page: Page): Promise<void> {
  await openAt(page);
  await tap(page, "#shuffleBtn");
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
}

async function tap(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`missing ${selector}`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function deal(page: Page, seat: string, rank: string): Promise<void> {
  await page.waitForTimeout(320);
  await tap(page, `[data-seat="${seat}"] .seat-round`);
  await tap(page, `#cardsGrid button[data-rank="${rank}"]`);
}

async function history(page: Page): Promise<{ type: string; rank?: string; seat?: string; suit?: string }[]> {
  return page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read() as { type: string; rank?: string; seat?: string; suit?: string }[];
  });
}

async function boxOf(page: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no box ${selector}`);
  return box;
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0.6 && height > 0.6;
}

async function chips(page: Page): Promise<string[]> {
  return page.locator("#advice .adv-chip").evaluateAll((nodes) =>
    nodes.map((node) => (node.textContent ?? "").trim()),
  );
}

const PHONES = [TALL, COMPACT];

for (const profile of PHONES) {
  test(`V1–V8 ${profile.name}`, async () => {
    const { context, page } = await newPhone(profile);
    try {
      await openAt(page);
      const seat1 = await page.locator('[data-seat="1"] .seat-round').evaluate((element) => getComputedStyle(element).backgroundColor);
      assert.equal(seat1, "rgb(22, 101, 52)");
      assert.equal(((await page.locator("#advice").textContent()) ?? "").trim(), "");
      const advice = await boxOf(page, "#advice");
      near(advice.height, profile.tall ? 92 : 74, "blank advice");
      assert.equal(((await page.locator("#lastCardStrip").innerText()) ?? "").includes("no card yet"), true);
      assert.equal(await page.locator("#cardsGrid button").count(), 13);
      assert.equal(await page.locator("#suitGrid button").count(), 4);
      assert.equal(await page.locator("#backspaceBtn").isVisible(), true);
      const full = await page.locator("#combinedChart .rank-label").evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim()));
      assert.ok(full.every((count) => count === "32"), full.join(","));

      const table = await boxOf(page, ".table-container");
      const keypad = await boxOf(page, "#mobileKeypad");
      near(table.height, profile.tall ? 442 : 317, "table");
      near(keypad.height, profile.tall ? 298 : 266, "keypad");
      near(keypad.y - (table.y + table.height), profile.tall ? 104 : 84, "advice band");

      const block = profile.width - 16 - 76 - 6;
      const rows = profile.tall
        ? { a: 50, b: 54, c: 64, d: 52, suit: 55, font: [22, 24, 28, 28] }
        : { a: 44, b: 46, c: 52, d: 46, suit: 47, font: [20, 22, 24, 24] };
      const expectWidth: Record<string, number> = {};
      for (const rank of ["2", "3", "4", "5", "6"]) expectWidth[rank] = (block - 24) / 5;
      for (const rank of ["7", "8", "9"]) expectWidth[rank] = (block - 12) / 3;
      for (const rank of ["10", "J", "Q", "K"]) expectWidth[rank] = (block - 18) / 4;
      expectWidth.A = block;
      const expectHeight: Record<string, number> = {};
      for (const rank of ["2", "3", "4", "5", "6"]) expectHeight[rank] = rows.a;
      for (const rank of ["7", "8", "9"]) expectHeight[rank] = rows.b;
      for (const rank of ["10", "J", "Q", "K"]) expectHeight[rank] = rows.c;
      expectHeight.A = rows.d;
      for (const rank of RANKS) {
        const key = await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`);
        assert.ok(key.width >= 44 && key.height >= 44, `${rank} ${key.width}x${key.height}`);
        near(key.width, expectWidth[rank] ?? 0, `rank ${rank} width`);
        near(key.height, expectHeight[rank] ?? 0, `rank ${rank} height`);
      }
      const fonts = await page.locator("#cardsGrid button").evaluateAll((nodes) => {
        const map: Record<string, number> = {};
        for (const node of nodes) {
          const rank = node.getAttribute("data-rank") ?? "";
          map[rank] = Number.parseFloat(getComputedStyle(node).fontSize);
        }
        return map;
      });
      for (const rank of ["2", "3", "4", "5", "6"]) near(fonts[rank] ?? 0, rows.font[0] ?? 0, `${rank} font`, 0.5);
      for (const rank of ["7", "8", "9"]) near(fonts[rank] ?? 0, rows.font[1] ?? 0, `${rank} font`, 0.5);
      for (const rank of ["10", "J", "Q", "K"]) near(fonts[rank] ?? 0, rows.font[2] ?? 0, `${rank} font`, 0.5);
      near(fonts.A ?? 0, rows.font[3] ?? 0, "A font", 0.5);
      for (const suit of SUITS) {
        const key = await boxOf(page, `#suitGrid button[data-suit="${suit}"]`);
        near(key.width, 76, `${suit} width`);
        near(key.height, rows.suit, `${suit} height`);
        assert.ok(key.width >= 44 && key.height >= 44, suit);
      }
      const undo = await boxOf(page, "#backspaceBtn");
      near(undo.width, 56, "backspace width");
      near(undo.height, 44, "backspace height");

      const seatSize = profile.tall ? 44 : 42;
      const dealerSize = profile.tall ? 40 : 38;
      const edgeTop = profile.tall ? 180 : 158;
      const centreTop = profile.tall ? 234 : 170;
      const order: number[] = [];
      for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) {
        const circle = await boxOf(page, `[data-seat="${seat}"] .seat-round`);
        near(circle.width, seatSize, `seat ${seat} width`);
        near(circle.height, seatSize, `seat ${seat} height`);
        order.push(circle.x);
        if (seat === "7" || seat === "1") near(circle.y, edgeTop, `seat ${seat} top`);
        if (seat === "4") near(circle.y, centreTop, "centre top");
      }
      for (let index = 1; index < order.length; index += 1) {
        assert.ok((order[index] ?? 0) > (order[index - 1] ?? 0), `order ${order.join(",")}`);
      }
      const dealer = await boxOf(page, '[data-seat="D"] .seat-round');
      near(dealer.width, dealerSize, "dealer width");
      near(dealer.height, dealerSize, "dealer height");

      const shoeBtn = await boxOf(page, "#shuffleBtn");
      const nextBtn = await boxOf(page, "#nextHandBtn");
      near(shoeBtn.width, 78, "new shoe width");
      near(shoeBtn.height, profile.tall ? 34 : 30, "new shoe height");
      near(nextBtn.width, 86, "next hand width");
      near(nextBtn.height, profile.tall ? 34 : 30, "next hand height");
      assert.ok(shoeBtn.x + shoeBtn.width < dealer.x, "shoe left of dealer");
      assert.ok(nextBtn.x > dealer.x + dealer.width, "next right of dealer");
      near(shoeBtn.y, nextBtn.y, "pills share a row", 1);
      const hit = await page.evaluate(() => {
        const button = document.querySelector("#shuffleBtn");
        if (!button) return 0;
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        let top = rect.top;
        let bottom = rect.bottom;
        for (let y = rect.top - 40; y <= rect.top; y += 1) {
          const target = document.elementFromPoint(x, y);
          if (target?.closest("#shuffleBtn")) {
            top = y;
            break;
          }
        }
        for (let y = rect.bottom + 40; y >= rect.bottom; y -= 1) {
          const target = document.elementFromPoint(x, y);
          if (target?.closest("#shuffleBtn")) {
            bottom = y;
            break;
          }
        }
        return bottom - top;
      });
      assert.ok(hit >= 44, `pill hit span ${hit}`);

      await tap(page, "#shuffleBtn");
      await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
      await deal(page, "D", "K");
      await deal(page, "D", "Q");
      await deal(page, "D", "J");
      await deal(page, "D", "10");
      const cards = await page.locator('[data-seat="D"] .mini').evaluateAll((nodes) => {
        const rects = nodes.map((node) => node.getBoundingClientRect());
        const left = Math.min(...rects.map((rect) => rect.left));
        const right = Math.max(...rects.map((rect) => rect.right));
        return { width: right - left, count: rects.length };
      });
      assert.equal(cards.count, 4);
      assert.ok(cards.width <= (profile.tall ? 67 : 60.5) + 0.5, `dealer cards ${cards.width}`);
      const nextEdge = (await boxOf(page, "#nextHandBtn")).x;
      const cardRight = await page.locator('[data-seat="D"] .mini').evaluateAll((nodes) =>
        Math.max(...nodes.map((node) => node.getBoundingClientRect().right)),
      );
      assert.ok(cardRight <= nextEdge - 6 + 0.5, `cards ${cardRight} pill ${nextEdge}`);

      const donut = await boxOf(page, "#combinedChart");
      near(donut.width, profile.tall ? 176 : 116, "donut");
      const leftCol = await boxOf(page, ".tile-left");
      const rightCol = await boxOf(page, ".tile-right");
      near(leftCol.width, profile.tall ? 95 : 117.5, "left tiles");
      near(rightCol.width, profile.tall ? 95 : 117.5, "right tiles");
      const tiles = await page.locator(".tile").evaluateAll((nodes) =>
        nodes.map((node) => ({
          name: node.getAttribute("data-tile"),
          text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
          color: getComputedStyle(node.querySelector(".tile-value") ?? node).color,
        })),
      );
      assert.equal(tiles.length, 9);
      const hiLo = (await page.locator("#hiLo").textContent()) ?? "";
      assert.match(hiLo, /Hi-Lo:/);
      const rc = tiles.find((tile) => tile.name === "hilo-rc");
      const tc = tiles.find((tile) => tile.name === "hilo-tc");
      assert.ok(rc && hiLo.includes(rc.text.replace("Hi-Lo RC", "").trim()), JSON.stringify(tiles));
      assert.ok(tc && hiLo.includes(tc.text.replace("Hi-Lo TC", "").trim()), JSON.stringify(tiles));
      const ra = tiles.find((tile) => tile.name === "ra");
      assert.ok(ra);
      const raValue = Number.parseFloat((ra?.text ?? "").replace("RA", ""));
      const raColor = raValue < 0 ? "rgb(239, 68, 68)" : "rgb(34, 197, 94)";
      assert.equal(ra?.color, raColor, ra?.text);

      const boxes: { name: string; box: { x: number; y: number; width: number; height: number } }[] = [
        { name: "new shoe", box: shoeBtn },
        { name: "next hand", box: nextBtn },
        { name: "dealer", box: await boxOf(page, '[data-seat="D"] .seat-round') },
        { name: "donut", box: donut },
        { name: "left", box: leftCol },
        { name: "right", box: rightCol },
        { name: "advice", box: await boxOf(page, "#advice") },
        { name: "strip", box: await boxOf(page, "#lastCardStrip") },
      ];
      for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) {
        boxes.push({ name: `seat ${seat}`, box: await boxOf(page, `[data-seat="${seat}"] .seat-round`) });
      }
      for (const rank of RANKS) {
        boxes.push({ name: `rank ${rank}`, box: await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`) });
      }
      for (const suit of SUITS) {
        boxes.push({ name: `suit ${suit}`, box: await boxOf(page, `#suitGrid button[data-suit="${suit}"]`) });
      }
      boxes.push({ name: "undo", box: await boxOf(page, "#backspaceBtn") });
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const left = boxes[i];
          const right = boxes[j];
          if (!left || !right) continue;
          // The backspace key is the strip's right-hand control (issue #45 §4.3).
          if (
            (left.name === "strip" && right.name === "undo")
            || (left.name === "undo" && right.name === "strip")
          ) continue;
          assert.equal(overlaps(left.box, right.box), false, `${left.name} overlaps ${right.name}`);
        }
      }

      for (let extra = 0; extra < 9; extra += 1) {
        await tap(page, '#cardsGrid button[data-rank="2"]');
      }
      const scroll = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        width: document.documentElement.scrollWidth,
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
      }));
      assert.ok(scroll.height <= scroll.innerHeight, JSON.stringify(scroll));
      assert.ok(scroll.width <= scroll.innerWidth, JSON.stringify(scroll));
    } finally {
      await context.close();
    }
  });

  test(`V9–V16 ${profile.name}`, async () => {
    const { context, page } = await newPhone(profile);
    try {
      await shoe(page);
      const before = await history(page);
      const beforeCount = await page.locator('#combinedChart .rank-label[data-chart-rank="5"]').textContent();
      await tap(page, '#cardsGrid button[data-rank="5"]');
      await page.locator('[data-seat="1"] .mini[data-rank="5"]').waitFor();
      const focus = (await page.locator(".seat-round.active").innerText()).trim();
      assert.notEqual(focus, "1");
      const afterCount = await page.locator('#combinedChart .rank-label[data-chart-rank="5"]').textContent();
      assert.notEqual(afterCount?.trim(), beforeCount?.trim());
      const rc = await page.locator('[data-tile="hilo-rc"] .tile-value').innerText();
      assert.notEqual(rc.trim(), "0");
      for (const rank of RANKS) {
        if (rank === "5") continue;
        await tap(page, `#cardsGrid button[data-rank="${rank}"]`);
      }
      const dealt = (await history(page)).filter((event) => event.type === "card_observed");
      assert.equal(dealt.length, before.filter((event) => event.type === "card_observed").length + 13);
      assert.deepEqual(dealt.map((event) => event.rank), ["5", ...RANKS.filter((rank) => rank !== "5")]);

      await shoe(page);
      await tap(page, '#cardsGrid button[data-rank="K"]');
      await page.locator('[data-seat="1"] .mini[data-rank="K"]').waitFor();
      const strip = (await page.locator("#lastCardStrip").innerText()).replace(/\s+/g, " ");
      assert.match(strip, /K♠/);
      assert.match(strip, /on seat 1/);
      assert.match(strip, /next: seat \S+/);
      await page.waitForTimeout(320);
      await tap(page, '[data-seat="1"] .seat-round');
      const manual = (await page.locator("#lastCardStrip").innerText()).replace(/\s+/g, " ");
      assert.match(manual, /on seat 1/);
      assert.match(manual, /K♠/);

      for (const suit of SUITS) {
        await tap(page, `#suitGrid button[data-suit="${suit}"]`);
        const symbol = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" }[suit];
        await page.locator(`[data-seat="1"] .mini[data-suit="${suit}"]`).waitFor();
        const face = await page.locator(".strip-face").evaluate((element) => ({
          text: element.textContent ?? "",
          color: getComputedStyle(element).color,
        }));
        assert.ok(face.text.includes(symbol ?? ""), face.text);
        const red = suit === "hearts" || suit === "diamonds";
        assert.equal(face.color, red ? "rgb(220, 38, 38)" : "rgb(0, 0, 0)");
      }

      const suited = await history(page);
      await tap(page, "#backspaceBtn");
      await page.locator('[data-seat="1"] .mini').waitFor({ state: "detached" });
      const withdrawn = await history(page);
      assert.equal(withdrawn.filter((event) => event.type === "card_withdrawn").length, 1);
      assert.match((await page.locator("#lastCardStrip").innerText()), /no card yet/);
      const idleEvents = withdrawn.length;
      await tap(page, "#backspaceBtn");
      assert.equal((await history(page)).length, idleEvents);

      await shoe(page);
      await tap(page, '#cardsGrid button[data-rank="Q"]');
      await page.locator('[data-seat="1"] .mini[data-rank="Q"]').waitFor();
      await page.keyboard.press("Backspace");
      await page.locator('[data-seat="1"] .mini').waitFor({ state: "detached" });
      const viaKey = (await history(page)).filter((event) => event.type === "card_withdrawn");
      assert.equal(viaKey.length, 1);
      assert.equal(viaKey[0]?.rank, "Q");
      assert.equal(viaKey[0]?.seat, "1");
      assert.equal(suited.some((event) => event.type === "card_suit_set"), true);

      await shoe(page);
      await deal(page, "1", "5");
      await deal(page, "1", "4");
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="1"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="1"] .seat-round');
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="3"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="3"] .seat-round');
      const marked = await page.locator(".seat-round.your-seat").evaluateAll((nodes) =>
        nodes.map((node) => node.textContent?.trim()),
      );
      assert.deepEqual(marked.sort(), ["3"]);
      acceptShoe = false;
      await tap(page, "#shuffleBtn");
      assert.equal(await page.locator('[data-seat="1"] .mini').count(), 2);
      acceptShoe = true;
      await tap(page, "#shuffleBtn");
      await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
      assert.equal(await page.locator(".mini").count(), 0);
      const kept = await page.locator(".seat-round.your-seat").evaluateAll((nodes) =>
        nodes.map((node) => node.textContent?.trim()),
      );
      assert.deepEqual(kept, ["3"]);
      await deal(page, "1", "10");
      await deal(page, "1", "2");
      await tap(page, "#nextHandBtn");
      assert.equal(await page.locator(".mini").count(), 0);
      const still = await page.locator(".seat-round.your-seat").evaluateAll((nodes) =>
        nodes.map((node) => node.textContent?.trim()),
      );
      assert.deepEqual(still, ["3"]);
    } finally {
      acceptShoe = true;
      await context.close();
    }
  });

  test(`V10–V12 V17–V18 ${profile.name}`, async () => {
    const { context, page } = await newPhone(profile);
    try {
      await shoe(page);
      await deal(page, "D", "6");
      await deal(page, "1", "5");
      await deal(page, "1", "4");
      await deal(page, "3", "10");
      await deal(page, "3", "2");
      await deal(page, "5", "8");
      await deal(page, "5", "8");
      await deal(page, "7", "10");
      await deal(page, "7", "7");
      for (const seat of ["3", "5", "7"]) {
        await page.waitForTimeout(400);
        await tap(page, `[data-seat="${seat}"] .seat-round`);
        await page.waitForTimeout(120);
        await tap(page, `[data-seat="${seat}"] .seat-round`);
      }
      const four = await page.locator("#advice .adv-chip:visible").evaluateAll((nodes) =>
        nodes.map((node) => (node.textContent ?? "").trim()),
      );
      assert.deepEqual(four, ["1: DOUBLE", "3: STAND", "5: SPLIT", "7: STAND"]);
      const advice = await boxOf(page, "#advice");
      for (const node of await page.locator("#advice .adv-chip:visible").all()) {
        const chip = await node.boundingBox();
        if (!chip) throw new Error("chip");
        assert.ok(chip.x >= advice.x - 0.5 && chip.x + chip.width <= advice.x + advice.width + 0.5, node.toString());
        assert.ok(chip.y >= advice.y - 0.5 && chip.y + chip.height <= advice.y + advice.height + 0.5);
        const word = /HIT|STAND|DOUBLE|SPLIT/.exec(await node.innerText())?.[0] ?? "";
        const color = await node.evaluate((element) => getComputedStyle(element).color);
        assert.equal(color, WORD[word], word);
      }

      await deal(page, "2", "10");
      await deal(page, "2", "7");
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="2"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="2"] .seat-round');
      const visible = await page.locator("#advice .adv-chip:visible").evaluateAll((nodes) =>
        nodes.map((node) => (node.textContent ?? "").trim()),
      );
      assert.deepEqual(visible, ["1: DOUBLE", "2: STAND", "3: STAND", "5: SPLIT"]);
      assert.equal((await page.locator("#advice .adv-more").innerText()).trim(), "+1");
      const more = await boxOf(page, "#advice .adv-more");
      assert.ok(more.x >= advice.x && more.x + more.width <= advice.x + advice.width + 1);
      const moreColor = await page.locator("#advice .adv-more").evaluate((element) => getComputedStyle(element).color);
      assert.equal(moreColor, "rgb(100, 116, 139)");

      const blankHeight = advice.height;
      for (const seat of ["1", "2", "3", "5", "7"]) {
        await page.waitForTimeout(400);
        await tap(page, `[data-seat="${seat}"] .seat-round`);
        await page.waitForTimeout(120);
        await tap(page, `[data-seat="${seat}"] .seat-round`);
      }
      assert.equal(((await page.locator("#advice").innerText()) ?? "").trim(), "");
      near((await boxOf(page, "#advice")).height, blankHeight, "blank stays full");

      await page.waitForTimeout(400);
      await tap(page, '[data-seat="1"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="1"] .seat-round');
      const single = await page.locator("#advice .adv-chip").evaluate((element) => ({
        text: (element.textContent ?? "").trim(),
        size: Number.parseFloat(getComputedStyle(element).fontSize),
      }));
      assert.equal(single.text, "DOUBLE");
      near(single.size, profile.tall ? 34 : 28, "single word", 0.5);

      await shoe(page);
      await deal(page, "D", "10");
      await deal(page, "1", "8");
      await deal(page, "1", "8");
      await tap(page, "#splitBtn-1");
      await page.locator("#hand-1A").waitFor();
      await tap(page, '#cardsGrid button[data-rank="8"]');
      await tap(page, "#hand-1B");
      await tap(page, '#cardsGrid button[data-rank="9"]');
      const piles = await page.locator("#advice .adv-chip").evaluateAll((nodes) =>
        nodes.map((node) => ({
          text: (node.textContent ?? "").trim(),
          size: Number.parseFloat(getComputedStyle(node).fontSize),
        })),
      );
      assert.deepEqual(piles.map((chip) => chip.text), ["HIT A", "STAND B"]);
      for (const chip of piles) near(chip.size, profile.tall ? 34 : 28, chip.text, 0.5);

      await shoe(page);
      await deal(page, "D", "6");
      await deal(page, "3", "8");
      await deal(page, "3", "8");
      const split = await boxOf(page, "#splitBtn-3");
      assert.ok(split.height >= 44, `${split.height}`);
      const total = await boxOf(page, '[data-seat="3"] .hand-total');
      assert.ok(split.y >= total.y + total.height - 1, `split ${split.y} total ${total.y}`);
      await tap(page, "#splitBtn-3");
      await page.locator("#hand-3A").waitFor();
      await page.locator("#hand-3B").waitFor();
      const column = await boxOf(page, '[data-seat="3"]');
      for (const hand of ["A", "B"]) {
        const pile = await boxOf(page, `#hand-3${hand}`);
        assert.ok(pile.x >= column.x - 1 && pile.x + pile.width <= column.x + column.width + 1, hand);
        assert.ok(pile.width >= 28 && pile.height >= 44, hand);
      }
      const ring = await page.locator("#split-3 .split-hand.active").evaluate((element) => getComputedStyle(element).borderTopColor);
      assert.equal(ring, "rgb(34, 197, 94)");
      await tap(page, "#hand-3B");
      assert.equal((await page.locator(".split-hand.active .split-label").innerText()).trim(), "B");

      await shoe(page);
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="4"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="4"] .seat-round');
      assert.equal(await page.locator('[data-seat="4"] .seat-round.your-seat').count(), 1);
      assert.equal((await page.locator(".seat-round.active").innerText()).trim(), "4");
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="4"] .seat-round');
      await page.waitForTimeout(400);
      await tap(page, '[data-seat="4"] .seat-round');
      assert.equal(await page.locator('[data-seat="4"] .seat-round.your-seat').count(), 1);
      assert.equal((await page.locator(".seat-round.active").innerText()).trim(), "4");
      const dealerMarks = await page.locator('[data-seat="D"] .seat-round.your-seat').count();
      await tap(page, '[data-seat="D"] .seat-round');
      await page.waitForTimeout(120);
      await tap(page, '[data-seat="D"] .seat-round');
      assert.equal(await page.locator('[data-seat="D"] .seat-round.your-seat').count(), dealerMarks);
      await page.locator('[data-seat="2"] .seat-round').click({ button: "right" });
      const grey = await page.locator('[data-seat="2"] .seat-round').evaluate((element) => getComputedStyle(element).backgroundColor);
      assert.equal(grey, "rgb(102, 102, 102)");
    } finally {
      await context.close();
    }
  });
}

test("V19 360x740 supporting width", async () => {
  const { context, page } = await newPhone({ width: 360, height: 740 });
  try {
    await openAt(page);
    const scroll = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.ok(scroll.width <= scroll.innerWidth, JSON.stringify(scroll));
    for (const rank of RANKS) {
      const key = await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`);
      assert.ok(key.width >= 44 && key.height >= 44, rank);
    }
    for (const suit of SUITS) {
      const key = await boxOf(page, `#suitGrid button[data-suit="${suit}"]`);
      assert.ok(key.width >= 44 && key.height >= 44, suit);
    }
    const undo = await boxOf(page, "#backspaceBtn");
    assert.ok(undo.width >= 44 && undo.height >= 44);
    const edge = await boxOf(page, '[data-seat="7"] .seat-round');
    const centre = await boxOf(page, '[data-seat="4"] .seat-round');
    near(edge.width, 42, "edge seat");
    near(edge.y, 158, "edge top");
    near(centre.y, 170, "centre top");
    const boxes = [
      await boxOf(page, "#shuffleBtn"),
      await boxOf(page, "#nextHandBtn"),
      await boxOf(page, '[data-seat="D"] .seat-round'),
      await boxOf(page, "#combinedChart"),
      await boxOf(page, ".tile-left"),
      await boxOf(page, ".tile-right"),
      await boxOf(page, "#advice"),
      await boxOf(page, "#lastCardStrip"),
    ];
    for (const seat of ["7", "6", "5", "4", "3", "2", "1"]) boxes.push(await boxOf(page, `[data-seat="${seat}"] .seat-round`));
    for (const rank of RANKS) boxes.push(await boxOf(page, `#cardsGrid button[data-rank="${rank}"]`));
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const left = boxes[i];
        const right = boxes[j];
        if (!left || !right) continue;
        assert.equal(overlaps(left, right), false, `${i} overlaps ${j}`);
      }
    }
  } finally {
    await context.close();
  }
});

test("D1 desktop geometry matches 77d4b27", async () => {
  for (const size of [{ width: 1280, height: 800 }, { width: 768, height: 1024 }]) {
    const live = await newDesktop(size.width, size.height);
    const old = await newDesktop(size.width, size.height);
    try {
      await openAt(live.page);
      await openAt(old.page, CONTROL);
      const liveSnap = await snapshot(live.page);
      const oldSnap = await snapshot(old.page);
      assert.deepEqual(liveSnap, oldSnap, `${size.width}x${size.height}`);
    } finally {
      await live.context.close();
      await old.context.close();
    }
  }
});

test("D2 strip hidden above 480 and in landscape", async () => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 844, height: 390 },
  ]) {
    const { context, page } = await newDesktop(size.width, size.height);
    try {
      await openAt(page);
      assert.equal(await page.locator("#lastCardStrip").isVisible(), false, `${size.width}`);
      assert.equal(await page.locator("#backspaceBtn").isVisible(), false, `${size.width}`);
      const display = await page.locator("#lastCardStrip").evaluate((element) => getComputedStyle(element).display);
      assert.equal(display, "none");
    } finally {
      await context.close();
    }
  }
});

test("built styles.css has the 480px query and the 800px height class", async () => {
  const css = readFileSync(join(dist, "styles.css"), "utf8");
  assert.match(css, /max-width:\s*480px/);
  assert.match(css, /min-height:\s*800px/);
});

async function snapshot(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const props = [
      "display", "position", "width", "height", "margin-top", "margin-right", "margin-bottom", "margin-left",
      "padding-top", "padding-right", "padding-bottom", "padding-left", "border-top-width", "border-top-style",
      "border-top-color", "background-color", "color", "font-size", "font-weight", "flex-grow", "flex-direction",
      "overflow-x", "overflow-y", "box-sizing", "top", "left", "right", "bottom", "transform", "gap",
      "border-radius", "box-shadow", "min-height", "max-width", "align-items", "justify-content", "line-height",
      "text-align", "z-index", "visibility", "white-space",
    ];
    const read = (element: Element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const computed: Record<string, string> = {};
      for (const prop of props) computed[prop] = style.getPropertyValue(prop);
      const round = (value: number) => Math.round(value * 100) / 100;
      return {
        x: round(rect.x),
        y: round(rect.y),
        width: round(rect.width),
        height: round(rect.height),
        computed,
      };
    };
    const one = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? read(element) : null;
    };
    return {
      shuffle: one("#shuffleBtn"),
      next: one("#nextHandBtn"),
      ranks: one("#cardsGrid"),
      suits: one("#suitGrid"),
      table: one("#table"),
      seats: [...document.querySelectorAll(".seat-round")].map((element) => read(element)),
      advice: one("#advice"),
      info: one("#infoBar"),
      donut: one("#combinedChart"),
    };
  });
}

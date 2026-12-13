import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

/**
 * Slice 18c live page. Issue #50.
 * Readable card stacks, SPLIT below the cards, unsplit total on the seat circle.
 * Real dist under /blackjack-coach/ with the shipped boot.js.
 * Hooks are pickSuitRandom (0 → spades) and read-only readTable.
 * No command, event, or DOM change: CSS only.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";

type Viewport = { name: string; width: number; height: number; touch: boolean };

const VIEWS: Viewport[] = [
  { name: "375x667", width: 375, height: 667, touch: true },
  { name: "390x844", width: 390, height: 844, touch: true },
  { name: "420x900", width: 420, height: 900, touch: true },
  { name: "640x900", width: 640, height: 900, touch: false },
  { name: "768x1024", width: 768, height: 1024, touch: false },
  { name: "1280x800", width: 1280, height: 800, touch: false },
];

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

async function openContext(view: Viewport): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    hasTouch: view.touch,
    isMobile: view.touch,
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

function overlaps(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0.5 && height > 0.5;
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no box ${selector}`);
  return box;
}

async function boxesOf(page: Page, selector: string): Promise<Box[]> {
  const count = await page.locator(selector).count();
  const boxes: Box[] = [];
  for (let index = 0; index < count; index += 1) {
    const box = await page.locator(selector).nth(index).boundingBox();
    if (!box) throw new Error(`no box ${selector} ${index}`);
    boxes.push(box);
  }
  return boxes;
}

async function history(page: Page): Promise<{ type: string; seat?: string }[]> {
  return page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read() as { type: string; seat?: string }[];
  });
}

async function press(page: Page, selector: string, touch: boolean): Promise<void> {
  if (touch) {
    const box = await boxOf(page, selector);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    return;
  }
  await page.locator(selector).click();
}

async function openAt(page: Page): Promise<void> {
  await page.goto(`${origin}${BASE}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
}

async function newShoe(page: Page, touch: boolean): Promise<void> {
  await press(page, "#shuffleBtn", touch);
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".mini").length === 0);
}

async function dealSeat(page: Page, seat: string, rank: string, touch: boolean): Promise<void> {
  await page.waitForTimeout(350);
  await press(page, `[data-seat="${seat}"] .seat-round`, touch);
  await press(page, `#cardsGrid button[data-rank="${rank}"]`, touch);
  await page.locator(`#hand-${seat} .mini[data-rank="${rank}"][data-suit="spades"]`).last().waitFor();
}

async function dealPile(page: Page, handId: string, rank: string, touch: boolean): Promise<void> {
  await page.waitForTimeout(350);
  await press(page, `#${handId}`, touch);
  await press(page, `#cardsGrid button[data-rank="${rank}"]`, touch);
  await page.locator(`#${handId} .mini[data-rank="${rank}"][data-suit="spades"]`).last().waitFor();
}

/** Underlying rank and suit glyphs end at or above the next card. Tops step 20px. */
async function assertReadableStack(page: Page, selector: string, label: string): Promise<void> {
  const cards = page.locator(selector);
  const count = await cards.count();
  assert.ok(count >= 3, `${label} cards ${count}`);
  for (let index = 0; index < count - 1; index += 1) {
    const card = await cards.nth(index).boundingBox();
    const next = await cards.nth(index + 1).boundingBox();
    assert.ok(card && next, label);
    if (!card || !next) return;
    near(next.y - card.y, 20, `${label} step ${index}`);
    near(next.x, card.x, `${label} x ${index}`);
    for (const part of [".corner.top-left", ".suit.top-right"]) {
      const glyph = await cards.nth(index).locator(part).boundingBox();
      assert.ok(glyph, `${label} ${part}`);
      if (!glyph) return;
      assert.ok(
        glyph.y + glyph.height <= next.y,
        `${label} ${part} bottom ${glyph.y + glyph.height} vs next ${next.y}`,
      );
    }
  }
}

async function assertNotClipped(page: Page, hand: string, label: string): Promise<void> {
  const clip = await boxOf(page, hand);
  const table = await boxOf(page, ".table-container");
  const advice = await boxOf(page, "#advice");
  const cards = await boxesOf(page, `${hand} .mini`);
  assert.ok(cards.length >= 2, label);
  for (const [index, card] of cards.entries()) {
    const bottom = card.y + card.height;
    assert.ok(bottom <= clip.y + clip.height + 0.5, `${label} card ${index} clipped by hand ${bottom} > ${clip.y + clip.height}`);
    assert.ok(bottom <= table.y + table.height + 0.5, `${label} card ${index} below table ${bottom} > ${table.y + table.height}`);
    assert.ok(bottom <= advice.y + 0.5, `${label} card ${index} touches advice ${bottom} vs ${advice.y}`);
  }
}

test("18c readable stacks, SPLIT below the cards, seat total on the circle", async () => {
  for (const view of VIEWS) {
    const { context, page } = await openContext(view);
    try {
      await openAt(page);
      await newShoe(page, view.touch);
      for (const rank of ["2", "3", "4", "5"]) await dealSeat(page, "4", rank, view.touch);
      await assertReadableStack(page, "#hand-4 .mini", `${view.name} single`);
      await assertNotClipped(page, "#hand-4", `${view.name} 4-card`);
      const singleTotal = await boxOf(page, '[data-seat="4"] > .hand-total');
      const circle = await boxOf(page, '[data-seat="4"] .seat-round');
      const seatText = await page.locator('[data-seat="4"] .seat-round').evaluate((element) => {
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(element);
        const rect = range.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      assert.ok(singleTotal.y >= circle.y - 0.5, `${view.name} total above circle`);
      assert.ok(
        singleTotal.y + singleTotal.height <= circle.y + circle.height + 0.5,
        `${view.name} total below circle ${singleTotal.y + singleTotal.height} vs ${circle.y + circle.height}`,
      );
      near(singleTotal.y + singleTotal.height, circle.y + circle.height, `${view.name} total on circle bottom`);
      assert.equal(overlaps(singleTotal, seatText), false, `${view.name} total covers seat number`);
      assert.equal(overlaps(singleTotal, circle), true, `${view.name} total misses the circle`);

      await newShoe(page, view.touch);
      await dealSeat(page, "4", "8", view.touch);
      await dealSeat(page, "4", "8", view.touch);
      const split = page.locator("#splitBtn-4");
      assert.equal(await split.count(), 1, view.name);
      const splitBox = await boxOf(page, "#splitBtn-4");
      const position = await split.evaluate((element) => getComputedStyle(element).position);
      assert.equal(position, "static", view.name);
      assert.ok(splitBox.width >= 44 && splitBox.height >= 44, `${view.name} split ${splitBox.width}x${splitBox.height}`);
      const pairCards = await boxesOf(page, "#hand-4 .mini");
      const lastCard = pairCards[pairCards.length - 1];
      assert.ok(lastCard, view.name);
      if (!lastCard) return;
      assert.ok(splitBox.y >= lastCard.y + lastCard.height - 0.5, `${view.name} split ${splitBox.y} vs card ${lastCard.y + lastCard.height}`);
      const advice = await boxOf(page, "#advice");
      const table = await boxOf(page, ".table-container");
      assert.equal(overlaps(splitBox, advice), false, `${view.name} split overlaps advice`);
      assert.ok(splitBox.y + splitBox.height <= table.y + table.height + 0.5, `${view.name} split below table`);
      assert.ok(splitBox.y + splitBox.height <= advice.y + 0.5, `${view.name} split touches advice`);
      await assertNotClipped(page, "#hand-4", `${view.name} pair`);
      for (const mini of await boxesOf(page, ".mini")) {
        assert.equal(overlaps(splitBox, mini), false, `${view.name} split overlaps a card`);
      }
      for (const total of await boxesOf(page, ".hand-total")) {
        assert.equal(overlaps(splitBox, total), false, `${view.name} split overlaps a total`);
      }
      for (const seat of ["D", "1", "2", "3", "4", "5", "6", "7"]) {
        const round = await boxOf(page, `[data-seat="${seat}"] .seat-round`);
        assert.equal(overlaps(splitBox, round), false, `${view.name} split overlaps seat ${seat}`);
      }

      await press(page, "#splitBtn-4", view.touch);
      await page.locator('#app[data-screen="felt_split"]').waitFor();
      await page.locator("#hand-4A .mini").waitFor();
      await page.locator("#hand-4B .mini").waitFor();
      const events = await history(page);
      assert.equal(events.at(-1)?.type, "hand_split", view.name);
      assert.equal(events.at(-1)?.seat, "4", view.name);
      assert.equal(await page.locator('[data-seat="4"] > .hand-total').count(), 0, view.name);
      assert.equal(await page.locator("#splitBtn-4").count(), 0, view.name);
      await dealPile(page, "hand-4A", "3", view.touch);
      await dealPile(page, "hand-4A", "2", view.touch);
      await assertReadableStack(page, "#hand-4A .mini", `${view.name} pile A`);
      for (const hand of ["A", "B"]) {
        const total = await boxOf(page, `#hand-4${hand} .hand-total`);
        const first = await boxOf(page, `#hand-4${hand} .mini >> nth=0`);
        assert.ok(
          total.y + total.height <= first.y + 0.5,
          `${view.name} pile ${hand} total ${total.y + total.height} vs card ${first.y}`,
        );
        assert.equal(overlaps(total, first), false, `${view.name} pile ${hand} total covers a card`);
      }
    } finally {
      await context.close();
    }
  }
});

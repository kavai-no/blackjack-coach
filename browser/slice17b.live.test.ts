import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Live Pages entry for slice 17b. Serves dist/ under /blackjack-coach/
 * with the shipped boot.js. pickSuitRandom is 0 (spades). Hooks are
 * pickSuitRandom and read-only readTable. Real clicks, double-clicks,
 * right-clicks and touchend taps only. Issue #43.
 *
 * A header click repaints, so the browser never delivers dblclick on the
 * same node. The second click of a double-click arrives with detail >= 2
 * and that is the toggle. Touch uses two touchend events.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";
const GREEN = "rgb(22, 101, 52)";
const GREY = "rgb(102, 102, 102)";
const WHITE = "rgb(255, 255, 255)";
const GOLD = "rgb(255, 212, 63)";
const WORD: Record<string, string> = {
  HIT: "rgb(23, 190, 112)",
  STAND: "rgb(220, 38, 38)",
  DOUBLE: "rgb(225, 29, 72)",
  SPLIT: "rgb(34, 153, 249)",
};
const TOP: Record<string, string> = {
  A: "1",
  "2": "2",
  "3": "3",
  "4": "4",
  "5": "5",
  "6": "6",
  "7": "7",
  "8": "8",
  "9": "9",
  "10": "0",
  J: "o",
  Q: "p",
  K: "[",
};

type How = "mouse" | "touch";

function contentType(file: string): string {
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  return "text/html; charset=utf-8";
}

function startServer(): Promise<{ server: Server; origin: string }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    let path = decodeURIComponent(url.pathname);
    if (path === BASE || path === `${BASE}/`) path = `${BASE}/index.html`;
    if (!path.startsWith(`${BASE}/`)) {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    const relative = path.slice(BASE.length + 1);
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

let built = false;
function buildDist(): void {
  if (built) return;
  execFileSync(process.execPath, ["scripts/build-pages.mjs"], { cwd: root, stdio: "inherit" });
  built = true;
}

let origin = "";
let page: Page;
let browser: Browser;
let server: Server;

test.before(async () => {
  buildDist();
  const started = await startServer();
  server = started.server;
  origin = started.origin;
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, hasTouch: true });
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
});

test.after(async () => {
  await browser?.close();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

async function layout(how: How): Promise<void> {
  await page.setViewportSize(how === "mouse" ? { width: 1280, height: 900 } : { width: 380, height: 700 });
}

async function openIdle(): Promise<void> {
  await page.goto(`${origin}${BASE}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
  assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
  await page.locator("#advice").waitFor();
}

async function shoe(): Promise<void> {
  await openIdle();
  await page.getByRole("button", { name: "NEW SHOE" }).click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
}

async function pressRank(rank: string): Promise<void> {
  const key = TOP[rank];
  if (!key) throw new Error(rank);
  await page.keyboard.press(key);
}

async function deal(seat: string, rank: string): Promise<void> {
  await page.locator(`[data-seat="${seat}"] .seat-round`).click();
  await pressRank(rank);
}

async function tap(seat: string): Promise<void> {
  const box = await page.locator(`[data-seat="${seat}"] .seat-round`).boundingBox();
  if (!box) throw new Error(`no header ${seat}`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function toggle(seat: string, how: How): Promise<void> {
  if (how === "mouse") await page.locator(`[data-seat="${seat}"] .seat-round`).dblclick();
  else {
    // A tap sooner than 300ms after the previous one on this header is
    // another toggle (R14). Wait so this double-tap is one toggle.
    await page.waitForTimeout(350);
    await tap(seat);
    await page.waitForTimeout(250);
    await tap(seat);
  }
}

async function right(seat: string): Promise<void> {
  await page.locator(`[data-seat="${seat}"] .seat-round`).click({ button: "right" });
}

async function chips(): Promise<string[]> {
  return page.locator("#advice .adv-chip").evaluateAll((nodes) =>
    nodes.map((node) => (node.textContent ?? "").trim()),
  );
}

async function assertChips(expected: string[]): Promise<void> {
  const texts = await chips();
  assert.deepEqual(texts, expected);
  for (let index = 0; index < texts.length; index += 1) {
    const text = texts[index] ?? "";
    const word = /HIT|STAND|DOUBLE|SPLIT/.exec(text)?.[0];
    assert.ok(word, text);
    const color = await page.locator("#advice .adv-chip").nth(index).evaluate((element) => getComputedStyle(element).color);
    assert.equal(color, WORD[word], text);
  }
}

async function header(seat: string): Promise<{ className: string; background: string; color: string }> {
  return page.locator(`[data-seat="${seat}"] .seat-round`).evaluate((element) => {
    const style = getComputedStyle(element);
    return { className: element.className, background: style.backgroundColor, color: style.color };
  });
}

async function assertGreen(seats: string[]): Promise<void> {
  for (const seat of ["1", "2", "3", "4", "5", "6", "7"]) {
    const painted = await header(seat);
    if (seats.includes(seat)) {
      assert.ok(painted.className.includes("your-seat"), `${seat} ${painted.className}`);
      assert.ok(!painted.className.includes("disabled"), seat);
      assert.equal(painted.background, GREEN, seat);
      assert.equal(painted.color, WHITE, seat);
    } else {
      assert.ok(!painted.className.includes("your-seat"), `${seat} ${painted.className}`);
    }
  }
}

async function assertGrey(seat: string): Promise<void> {
  const painted = await header(seat);
  assert.ok(painted.className.includes("your-seat"), painted.className);
  assert.ok(painted.className.includes("disabled"), painted.className);
  assert.equal(painted.background, GREY, seat);
}

async function focus(): Promise<string> {
  const seat = (await page.locator(".seat-round.active").innerText()).trim();
  const pile = page.locator(".split-hand.active .split-label");
  if ((await pile.count()) > 0) return seat + (await pile.first().innerText()).trim();
  return seat;
}

async function boxChrome(): Promise<{ background: string; borderWidth: string; borderColor: string; height: number }> {
  return page.locator("#advice").evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      borderWidth: style.borderTopWidth,
      borderColor: style.borderTopColor,
      height: element.getBoundingClientRect().height,
    };
  });
}

async function split(seat: string): Promise<void> {
  const button = page.locator(`#splitBtn-${seat}`);
  await button.waitFor();
  await button.click();
}

async function history(): Promise<{ type: string; seat?: string; rank?: string }[]> {
  return page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read() as { type: string; seat?: string; rank?: string }[];
  });
}

for (const how of ["mouse", "touch"] as const) {
  test(`17b ${how}: idle seat 1, reload, and every header toggles`, async () => {
    await layout(how);
    await openIdle();
    const idleHeight = (await boxChrome()).height;
    const chrome = await boxChrome();
    assert.equal(chrome.background, WHITE);
    // Issue #45 §4.2: 380px touch is inside max-width 480px (border 4px).
    // Desktop mouse at 1280 stays 5px.
    assert.equal(chrome.borderWidth, how === "touch" ? "4px" : "5px");
    assert.equal(chrome.borderColor, GOLD);
    await assertChips([]);
    await assertGreen(["1"]);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    await shoe();
    await assertGreen(["1"]);
    await assertChips([]);
    for (const seat of ["2", "3", "4", "5", "6", "7", "1"]) await toggle(seat, how);
    await assertGreen(["2", "3", "4", "5", "6", "7"]);
    assert.equal(await focus(), "1");
    await toggle("D", how);
    await assertGreen(["2", "3", "4", "5", "6", "7"]);
    assert.equal(await focus(), "D");
    assert.ok(!(await header("D")).className.includes("your-seat"));
    for (const seat of ["2", "3", "4", "5", "6", "7"]) await toggle(seat, how);
    await assertGreen([]);
    await page.reload();
    await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
    await assertGreen(["1"]);
    await assertChips([]);
    const reloaded = (await boxChrome()).height;
    assert.ok(Math.abs(reloaded - idleHeight) < 1, `${reloaded} vs ${idleHeight}`);
  });

  test(`17b ${how}: matrix marks, labels, disabled, split piles, order`, async () => {
    await layout(how);
    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await assertChips(["DOUBLE"]);
    await assertGreen(["1"]);

    await deal("3", "10");
    await deal("3", "2");
    await toggle("3", how);
    assert.equal(await focus(), "3");
    await assertChips(["1: DOUBLE", "3: STAND"]);
    await assertGreen(["1", "3"]);

    await toggle("3", how);
    assert.equal(await focus(), "3");
    await assertChips(["DOUBLE"]);
    await assertGreen(["1"]);

    await toggle("1", how);
    assert.equal(await focus(), "1");
    await assertChips([]);
    await assertGreen([]);
    await toggle("3", how);
    assert.equal(await focus(), "3");
    await assertChips(["STAND"]);
    await assertGreen(["3"]);

    await toggle("D", how);
    assert.equal(await focus(), "D");
    await assertChips(["STAND"]);
    await assertGreen(["3"]);

    await toggle("1", how);
    await right("3");
    await assertGrey("3");
    await assertChips(["1: DOUBLE"]);
    await right("3");
    await assertGreen(["1", "3"]);
    await assertChips(["1: DOUBLE", "3: STAND"]);

    await toggle("3", how);
    await right("1");
    await assertGrey("1");
    await assertChips([]);
    await right("1");
    await right("3");
    await toggle("3", how);
    assert.equal(await focus(), "4");
    await assertGrey("3");
    await assertChips(["1: DOUBLE"]);

    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await assertGreen(["1", "3"]);
    await assertChips(["1: DOUBLE", "3: STAND"]);

    await right("3");
    await page.getByRole("button", { name: "NEXT HAND" }).click();
    await deal("D", "7");
    await deal("1", "10");
    await deal("1", "2");
    await assertGrey("3");
    await assertChips(["1: HIT"]);
    const events = await history();
    assert.equal(events.some((event) => JSON.stringify(event).includes("playing")), false);

    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "8");
    await deal("3", "8");
    await split("3");
    await pressRank("3");
    await pressRank("10");
    await toggle("3", how);
    assert.equal(await focus(), "3A");
    await assertChips(["1: DOUBLE", "3A: DOUBLE", "3B: STAND"]);
    await page.locator("#hand-3B").click();
    assert.equal(await focus(), "3B");
    await assertChips(["1: DOUBLE", "3A: DOUBLE", "3B: STAND"]);
    await page.locator("#hand-3A").click();
    assert.equal(await focus(), "3A");
    await assertChips(["1: DOUBLE", "3A: DOUBLE", "3B: STAND"]);

    await right("3");
    await assertGrey("3");
    await assertChips(["1: DOUBLE"]);
    await right("3");
    await toggle("1", how);
    await page.locator('[data-seat="2"] .seat-round').click();
    assert.equal(await focus(), "2");
    await assertChips(["DOUBLE A", "STAND B"]);
    await page.locator("#hand-3B").click();
    assert.equal(await focus(), "3B");
    await assertChips(["DOUBLE A", "STAND B"]);
  });

  test(`17b ${how}: one-card pile, blanks, order, next hand keeps marks`, async () => {
    await layout(how);
    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "8");
    await deal("3", "8");
    await split("3");
    await pressRank("3");
    await toggle("3", how);
    assert.equal(await focus(), "3A");
    await assertChips(["1: DOUBLE", "3A: DOUBLE"]);

    await page.getByRole("button", { name: "NEXT HAND" }).click();
    await deal("D", "7");
    await deal("1", "10");
    await deal("1", "2");
    await deal("3", "10");
    await deal("3", "8");
    await assertGreen(["1", "3"]);
    await assertChips(["1: HIT", "3: STAND"]);

    await toggle("1", how);
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await deal("D", "7");
    await deal("1", "10");
    await deal("1", "2");
    await deal("3", "10");
    await deal("3", "8");
    await assertGreen(["3"]);
    await assertChips(["STAND"]);

    await shoe();
    await deal("D", "6");
    await deal("2", "10");
    await deal("2", "2");
    await deal("5", "5");
    await deal("5", "4");
    await deal("7", "8");
    await deal("7", "8");
    await toggle("1", how);
    await toggle("7", how);
    await toggle("2", how);
    await toggle("5", how);
    assert.equal(await focus(), "5");
    await assertGreen(["2", "5", "7"]);
    await assertChips(["2: STAND", "5: DOUBLE", "7: SPLIT"]);

    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("2", "10");
    await deal("2", "6");
    await deal("2", "K");
    await deal("4", "A");
    await deal("4", "K");
    await deal("6", "5");
    await deal("6", "4");
    await deal("6", "2");
    await deal("6", "10");
    await deal("7", "10");
    await deal("7", "2");
    for (const seat of ["2", "4", "6", "7"]) await toggle(seat, how);
    await assertGreen(["1", "2", "4", "6", "7"]);
    await assertChips(["1: DOUBLE", "7: STAND"]);

    await shoe();
    const emptyBox = (await boxChrome()).height;
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await toggle("3", how);
    const full = (await boxChrome()).height;
    await deal("D", "10");
    await assertChips([]);
    await assertGreen(["1", "3"]);
    const blank = (await boxChrome()).height;
    assert.ok(Math.abs(blank - emptyBox) < 2, `blank ${blank} empty ${emptyBox} full ${full}`);
    const chrome = await boxChrome();
    assert.equal(chrome.background, WHITE);
    assert.equal(chrome.borderWidth, how === "touch" ? "4px" : "5px");
    assert.equal(chrome.borderColor, GOLD);

    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("4", "10");
    await deal("4", "2");
    await toggle("4", how);
    await toggle("1", how);
    assert.equal(await focus(), "1");
    await assertGreen(["4"]);
    await assertChips(["STAND"]);
    await toggle("5", how);
    await assertChips(["4: STAND"]);
  });

  test(`17b ${how}: touch gaps 250 and 400, and a third tap`, async () => {
    await layout(how);
    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await tap("3");
    await page.waitForTimeout(250);
    await tap("3");
    assert.equal(await focus(), "3");
    await assertChips(["1: DOUBLE", "3: STAND"]);
    await assertGreen(["1", "3"]);
    await page.waitForTimeout(200);
    await tap("3");
    await assertChips(["DOUBLE"]);
    await assertGreen(["1"]);
    await page.waitForTimeout(400);
    await tap("3");
    await page.waitForTimeout(400);
    await tap("3");
    await assertChips(["DOUBLE"]);
    await assertGreen(["1"]);
    assert.equal(await focus(), "3");
  });

  test(`17b ${how}: twelve scenarios through real entry`, async () => {
    await layout(how);
    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await deal("5", "8");
    await deal("5", "8");
    await toggle("3", how);
    await toggle("5", how);
    await assertChips(["1: DOUBLE", "3: STAND", "5: SPLIT"]);
    await assertGreen(["1", "3", "5"]);

    await shoe();
    await deal("D", "6");
    await deal("4", "9");
    await deal("4", "2");
    await toggle("4", how);
    await toggle("1", how);
    await assertChips(["DOUBLE"]);
    await assertGreen(["4"]);

    await shoe();
    await deal("D", "6");
    await deal("3", "8");
    await deal("3", "8");
    await split("3");
    await pressRank("3");
    await toggle("3", how);
    await toggle("1", how);
    await assertChips(["DOUBLE A"]);

    await shoe();
    await deal("D", "6");
    await deal("1", "8");
    await deal("1", "8");
    await split("1");
    await pressRank("3");
    await pressRank("10");
    await deal("3", "9");
    await deal("3", "9");
    await split("3");
    await pressRank("2");
    await toggle("3", how);
    await assertChips(["1A: DOUBLE", "1B: STAND", "3A: DOUBLE"]);

    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("2", "10");
    await deal("2", "6");
    await deal("2", "K");
    await deal("4", "A");
    await deal("4", "K");
    await deal("6", "5");
    await deal("6", "4");
    await deal("6", "2");
    await deal("6", "10");
    await deal("7", "10");
    await deal("7", "2");
    for (const seat of ["2", "4", "6", "7"]) await toggle(seat, how);
    await assertChips(["1: DOUBLE", "7: STAND"]);

    await shoe();
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await toggle("3", how);
    await deal("D", "10");
    await assertChips([]);
    await assertGreen(["1", "3"]);

    await shoe();
    await deal("1", "5");
    await deal("1", "4");
    await deal("3", "10");
    await deal("3", "2");
    await toggle("3", how);
    await assertChips([]);

    await shoe();
    await deal("D", "6");
    await deal("3", "5");
    await deal("3", "4");
    await deal("3", "2");
    await toggle("3", how);
    await toggle("1", how);
    await assertChips(["HIT"]);
    await page.locator('[data-seat="3"] .seat-round').click();
    await page.keyboard.press("Backspace");
    await assertChips(["DOUBLE"]);

    await shoe();
    await deal("D", "6");
    await deal("3", "8");
    await deal("3", "8");
    await split("3");
    await pressRank("8");
    await toggle("3", how);
    await toggle("1", how);
    await assertChips(["STAND A"]);

    await shoe();
    await deal("D", "6");
    await deal("3", "8");
    await deal("3", "8");
    await split("3");
    await page.keyboard.press("ArrowLeft");
    await pressRank("10");
    await page.locator("#hand-3A").click();
    await pressRank("3");
    await toggle("3", how);
    await toggle("1", how);
    await page.locator("#hand-3B").click();
    await assertChips(["DOUBLE A", "STAND B"]);
    await page.locator('[data-seat="2"] .seat-round').click();
    await assertChips(["DOUBLE A", "STAND B"]);

    const marked = await chips();
    await page.getByRole("button", { name: "NEXT HAND" }).click();
    await assertChips([]);
    await assertGreen(["3"]);
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await assertChips([]);
    await assertGreen(["3"]);
    assert.notDeepEqual(marked, []);
    const dealt = (await history()).filter((event) => event.type === "card_observed");
    assert.ok(dealt.length > 0);
  });

  test(`17b ${how}: chips wrap and the blank box keeps its height`, async () => {
    await layout(how);
    await openIdle();
    const empty = (await boxChrome()).height;
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    const still = (await boxChrome()).height;
    assert.ok(Math.abs(still - empty) < 1, `${still} vs ${empty}`);
    await deal("D", "6");
    await deal("1", "5");
    await deal("1", "4");
    await deal("2", "10");
    await deal("2", "7");
    await deal("3", "10");
    await deal("3", "6");
    await deal("5", "9");
    await deal("5", "2");
    await deal("7", "8");
    await deal("7", "8");
    for (const seat of ["2", "3", "5", "7"]) await toggle(seat, how);
    const texts = await chips();
    assert.deepEqual(texts, ["1: DOUBLE", "2: STAND", "3: STAND", "5: DOUBLE", "7: SPLIT"]);
    if (how === "mouse") {
      const tops = await page.locator("#advice .adv-chip").evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().top),
      );
      assert.ok(Math.max(...tops) - Math.min(...tops) > 8, `tops ${tops.join(",")}`);
      const grown = (await boxChrome()).height;
      assert.ok(grown > empty + 8, `grown ${grown} empty ${empty}`);
    } else {
      // Issue #45 §4.2 supersedes the 380px wrap: fixed box height, first four
      // chips, and a grey +N. The five chip texts stay in the DOM.
      const visible = await page.locator("#advice .adv-chip:visible").evaluateAll((nodes) =>
        nodes.map((node) => (node.textContent ?? "").trim()),
      );
      assert.deepEqual(visible, ["1: DOUBLE", "2: STAND", "3: STAND", "5: DOUBLE"]);
      assert.equal((await page.locator("#advice .adv-more").innerText()).trim(), "+1");
      const stayed = (await boxChrome()).height;
      assert.ok(Math.abs(stayed - empty) < 2, `stayed ${stayed} empty ${empty}`);
    }
    await deal("D", "10");
    await assertChips([]);
    const blank = (await boxChrome()).height;
    assert.ok(Math.abs(blank - empty) < 2, `blank ${blank} empty ${empty}`);
    const chrome = await boxChrome();
    assert.equal(chrome.background, WHITE);
    assert.equal(chrome.borderWidth, how === "touch" ? "4px" : "5px");
    assert.equal(chrome.borderColor, GOLD);
  });
}

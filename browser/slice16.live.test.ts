import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Live Pages entry for slice 16. Serves `dist/` under `/blackjack-coach/`
 * with the shipped boot.js. Helpers are copied for this file only.
 * `pickSuitRandom` is 0, so a rank's auto-suit is spades.
 * Hooks are pickSuitRandom and readTable. No injected DOM.
 * Issue #39. Expectations from slice16-expectations-2026-12-03.json.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
const YELLOW = "rgb(255, 212, 63)";
const RED = "rgb(239, 68, 68)";
const SUIT_NAME: Record<string, string> = {
  "♠": "spades",
  "♣": "clubs",
  "♥": "hearts",
  "♦": "diamonds",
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
const PAD: Record<string, string> = {
  A: "Numpad1",
  "2": "Numpad2",
  "3": "Numpad3",
  "4": "Numpad4",
  "5": "Numpad5",
  "6": "Numpad6",
  "7": "Numpad7",
  "8": "Numpad8",
  "9": "Numpad9",
  "10": "Numpad0",
  J: "NumpadDivide",
  Q: "NumpadMultiply",
  K: "NumpadSubtract",
};

type LiveEvent = { type: string; position: number; rank?: string; seat?: string; suit?: string };
type Path = "top" | "pad";
type Bar = Record<string, string>;
type Shown = { bar: Bar; ranks: Record<string, string>; suits: Record<string, string> };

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

const NUMPAD_ON: Record<string, { key: string; code: string; keyCode: number }> = {
  Numpad0: { key: "0", code: "Numpad0", keyCode: 96 },
  Numpad1: { key: "1", code: "Numpad1", keyCode: 97 },
  Numpad2: { key: "2", code: "Numpad2", keyCode: 98 },
  Numpad3: { key: "3", code: "Numpad3", keyCode: 99 },
  Numpad4: { key: "4", code: "Numpad4", keyCode: 100 },
  Numpad5: { key: "5", code: "Numpad5", keyCode: 101 },
  Numpad6: { key: "6", code: "Numpad6", keyCode: 102 },
  Numpad7: { key: "7", code: "Numpad7", keyCode: 103 },
  Numpad8: { key: "8", code: "Numpad8", keyCode: 104 },
  Numpad9: { key: "9", code: "Numpad9", keyCode: 105 },
  NumpadDivide: { key: "/", code: "NumpadDivide", keyCode: 111 },
  NumpadMultiply: { key: "*", code: "NumpadMultiply", keyCode: 106 },
  NumpadSubtract: { key: "-", code: "NumpadSubtract", keyCode: 109 },
};

async function dispatchKey(page: Page, key: string, code: string, keyCode: number): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const text = key.length === 1 ? { text: key, unmodifiedText: key } : {};
  await session.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    ...text,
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

async function pressKey(page: Page, key: string): Promise<void> {
  const numpad = NUMPAD_ON[key];
  if (numpad) {
    await dispatchKey(page, numpad.key, numpad.code, numpad.keyCode);
    return;
  }
  try {
    await page.keyboard.press(key);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Unknown key")) throw error;
    await dispatchKey(page, key, "BracketRight", 221);
  }
}

async function readHistory(page: Page): Promise<LiveEvent[]> {
  return page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read();
  });
}

async function infoBar(page: Page): Promise<Bar> {
  const bar = {
    p: ((await page.locator("#penetration").textContent()) ?? "").trim(),
    d: ((await page.locator("#decksLeft").textContent()) ?? "").trim(),
    ra: ((await page.locator("#ra").textContent()) ?? "").trim(),
    hilo: ((await page.locator("#hiLo").textContent()) ?? "").trim(),
    apc: ((await page.locator("#apcTC").textContent()) ?? "").trim(),
    zen: ((await page.locator("#zenTC").textContent()) ?? "").trim(),
    omega: ((await page.locator("#omegaIITC").textContent()) ?? "").trim(),
    ace: ((await page.locator("#aceTC").textContent()) ?? "").trim(),
  };
  assert.equal(/[+]/.test(Object.values(bar).join(" ")), false);
  for (const value of [bar.p, bar.d, bar.ra, bar.hilo, bar.apc, bar.zen, bar.omega, bar.ace]) {
    assert.match(value, /\d\.\d{2}/);
  }
  return bar;
}

async function rightClick(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.isVisible(), true);
  await header.click({ button: "right" });
}

async function clickSeat(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.isVisible(), true);
  await header.click();
}

async function assertRing(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.evaluate((element) => element.classList.contains("active")), true, seat);
  assert.equal(await page.locator(".seat-round.active").count(), 1);
  assert.equal((await page.locator(".seat-round.active").innerText()).trim(), seat);
}

async function assertGrey(page: Page, seats: readonly string[]): Promise<void> {
  const found = await page.locator(".seat-round.disabled").evaluateAll((nodes) =>
    nodes.map((node) => (node.textContent ?? "").trim()),
  );
  assert.deepEqual(found.sort(), [...seats].sort());
}

async function assertCard(page: Page, seat: string, rank: string): Promise<void> {
  await page.locator(`#hand-${seat} .mini[data-rank="${rank}"][data-suit="spades"]`).last().waitFor();
}

async function ranksOf(page: Page, seat: string): Promise<string[]> {
  return page.locator(`#hand-${seat} .mini`).evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-rank") ?? ""),
  );
}

async function seatTotal(page: Page, seat: string): Promise<{ text: string; colour: string }> {
  const label = page.locator(`[data-seat="${seat}"] > .hand-total`);
  return {
    text: (await label.innerText()).trim(),
    colour: await label.evaluate((element) => {
    const painted = getComputedStyle(element).color;
    if (painted !== "rgb(238, 238, 238)") throw new Error("hand total painted " + painted);
    if (!(element instanceof HTMLElement)) throw new Error("hand total node");
    const probe = element.ownerDocument.createElement("span");
    probe.style.color = element.style.color;
    element.ownerDocument.body.appendChild(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }),
  };
}

function rankKey(rank: string, path: Path): string {
  const key = path === "top" ? TOP[rank] : PAD[rank];
  if (!key) throw new Error(`no key for ${rank} ${path}`);
  return key;
}

async function dealRank(page: Page, rank: string, path: Path): Promise<void> {
  await pressKey(page, rankKey(rank, path));
}

async function play(page: Page, rank: string, seat: string, path: Path, ring: string): Promise<void> {
  await dealRank(page, rank, path);
  await assertCard(page, seat, rank);
  await assertRing(page, ring);
}

function shown(info: string, donut: string, tips: string): Shown {
  const keys = ["p", "d", "ra", "hilo", "apc", "zen", "omega", "ace"] as const;
  const parts = info.split("; ");
  assert.equal(parts.length, keys.length);
  const bar: Bar = {};
  keys.forEach((key, index) => {
    const part = parts[index];
    if (!part) throw new Error(info);
    bar[key] = part;
  });
  const ranks: Record<string, string> = {};
  for (const token of donut.split(" ")) {
    const [rank, count] = token.split("=");
    if (!rank || !count) throw new Error(token);
    ranks[rank] = count;
  }
  const suits: Record<string, string> = {};
  for (const tip of tips.split(", ")) {
    const splitAt = tip.indexOf(": ");
    const symbol = tip.slice(0, splitAt);
    const count = tip.slice(splitAt + 2);
    const suit = SUIT_NAME[symbol];
    if (!suit || !count) throw new Error(tip);
    suits[suit] = `${symbol}: ${count}`;
  }
  return { bar, ranks, suits };
}

async function readShown(page: Page): Promise<Shown> {
  const bar = await infoBar(page);
  const ranks: Record<string, string> = {};
  for (const rank of RANKS) {
    ranks[rank] = (await page.locator(`#combinedChart .rank-label[data-chart-rank="${rank}"]`).textContent())?.trim() ?? "";
  }
  const suits: Record<string, string> = {};
  for (const suit of ["spades", "clubs", "hearts", "diamonds"]) {
    await page.locator(`#combinedChart .suit-slice[data-suit="${suit}"]`).hover();
    suits[suit] = (await page.locator("#combinedChart .d3-tooltip").innerText()).trim();
  }
  return { bar, ranks, suits };
}

async function assertShown(page: Page, expected: Shown): Promise<void> {
  assert.deepEqual(await readShown(page), expected);
  const ra = page.locator("#ra");
  assert.equal(await ra.getAttribute("class"), "negative");
  assert.equal(await ra.evaluate((element) => getComputedStyle(element).color), RED);
}

async function assertCleared(page: Page): Promise<void> {
  assert.equal(await page.locator(".mini").count(), 0);
  assert.equal(await page.locator(".hand-total").count(), 0);
  assert.equal(await page.locator(".split-container").count(), 0);
}

async function nextHand(page: Page, grey: readonly string[], ring: string): Promise<void> {
  const before = await readShown(page);
  await page.getByRole("button", { name: "NEXT HAND" }).click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  await assertCleared(page);
  assert.deepEqual(await readShown(page), before);
  await assertGrey(page, grey);
  await assertRing(page, ring);
  assert.equal((await readHistory(page)).at(-1)?.type, "hand_completed");
}

async function assertStream(
  page: Page,
  cards: { rank: string; seat: string }[],
  handCompleted: number,
  shoeStarted: number,
): Promise<void> {
  const history = await readHistory(page);
  const observed = history.filter((event) => event.type === "card_observed");
  assert.deepEqual(
    observed.map((event) => ({ rank: event.rank, seat: event.seat })),
    cards,
  );
  const suits = history.filter((event) => event.type === "card_suit_set");
  assert.equal(suits.length, cards.length);
  for (const event of suits) assert.equal(event.suit, "spades");
  assert.equal(history.filter((event) => event.type === "hand_completed").length, handCompleted);
  assert.equal(history.filter((event) => event.type === "shoe_started").length, shoeStarted);
  assert.equal(history.some((event) => /disable|toggle/i.test(event.type)), false);
  for (const event of history) assert.equal(JSON.stringify(event).includes("disabled"), false);
}

const STAY = shown(
  "P: 0.96%; D: 7.92; RA: -0.87; Hi-Lo: 4 / 0.50; APC: 0.88; Zen: 0.76; Omega II: 0.76; Ace: 0.04",
  "A=32 2=31 3=31 4=31 5=32 6=31 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 100, ♣: 104, ♥: 104, ♦: 104",
);
const SEVERAL = shown(
  "P: 2.16%; D: 7.83; RA: -0.88; Hi-Lo: 2 / 0.26; APC: 1.15; Zen: 0.77; Omega II: 0.77; Ace: -0.04",
  "A=31 2=32 3=32 4=31 5=30 6=31 7=31 8=31 9=31 10=31 J=32 Q=32 K=32",
  "♠: 95, ♣: 104, ♥: 104, ♦: 104",
);
const NEW_SHOE = shown(
  "P: 0.48%; D: 7.96; RA: -0.87; Hi-Lo: 2 / 0.25; APC: 0.50; Zen: 0.50; Omega II: 0.50; Ace: 0.02",
  "A=32 2=32 3=32 4=31 5=32 6=31 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 102, ♣: 104, ♥: 104, ♦: 104",
);
const ROUND = shown(
  "P: 2.88%; D: 7.77; RA: -0.87; Hi-Lo: 1 / 0.13; APC: 0.00; Zen: 0.13; Omega II: 0.00; Ace: 0.12",
  "A=32 2=31 3=31 4=31 5=31 6=31 7=31 8=31 9=31 10=32 J=31 Q=31 K=30",
  "♠: 92, ♣: 104, ♥: 104, ♦: 104",
);
const REENABLE = shown(
  "P: 0.96%; D: 7.92; RA: -0.87; Hi-Lo: 4 / 0.50; APC: 1.01; Zen: 0.88; Omega II: 0.88; Ace: 0.04",
  "A=32 2=31 3=32 4=31 5=31 6=31 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 100, ♣: 104, ♥: 104, ♦: 104",
);
const RELOAD = shown(
  "P: 0.72%; D: 7.94; RA: -0.87; Hi-Lo: 3 / 0.38; APC: 0.63; Zen: 0.50; Omega II: 0.50; Ace: 0.03",
  "A=32 2=31 3=31 4=31 5=32 6=32 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 101, ♣: 104, ♥: 104, ♦: 104",
);
const SEAT_ONE = shown(
  "P: 1.20%; D: 7.90; RA: -0.87; Hi-Lo: 5 / 0.63; APC: 1.27; Zen: 1.01; Omega II: 1.01; Ace: 0.05",
  "A=32 2=31 3=31 4=31 5=31 6=31 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 99, ♣: 104, ♥: 104, ♦: 104",
);
const NAV = shown(
  "P: 0.48%; D: 7.96; RA: -0.87; Hi-Lo: 1 / 0.13; APC: 0.38; Zen: 0.25; Omega II: 0.25; Ace: 0.02",
  "A=32 2=31 3=32 4=32 5=32 6=32 7=31 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 102, ♣: 104, ♥: 104, ♦: 104",
);
const IDLE = shown(
  "P: 0.96%; D: 7.92; RA: -0.87; Hi-Lo: 4 / 0.50; APC: 1.01; Zen: 0.76; Omega II: 0.76; Ace: 0.04",
  "A=32 2=31 3=31 4=31 5=31 6=32 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 100, ♣: 104, ♥: 104, ♦: 104",
);
const FRESH = shown(
  "P: 0.00%; D: 8.00; RA: -0.88; Hi-Lo: 0 / 0.00; APC: 0.00; Zen: 0.00; Omega II: 0.00; Ace: 0.00",
  "A=32 2=32 3=32 4=32 5=32 6=32 7=32 8=32 9=32 10=32 J=32 Q=32 K=32",
  "♠: 104, ♣: 104, ♥: 104, ♦: 104",
);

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
let acceptShoe = true;

test.before(async () => {
  buildDist();
  const started = await startServer();
  server = started.server;
  origin = started.origin;
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  page = await browser.newPage();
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
});

test.after(async () => {
  await browser?.close();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

async function openEntry(screen: string): Promise<void> {
  acceptShoe = true;
  await page.goto(`${origin}${BASE}/`);
  await page.locator(`#app[data-screen="${screen}"]`).waitFor();
  assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
}

async function shoe(): Promise<void> {
  await openEntry("felt_idle_no_events");
  const button = page.getByRole("button", { name: "NEW SHOE" });
  assert.equal(await button.isVisible(), true);
  assert.equal(await button.isEnabled(), true);
  await button.click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  await assertRing(page, "1");
  await assertGrey(page, []);
}

test("disabled_seat_stays_after_next_hand", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "2");
    await rightClick(page, "5");
    await assertGrey(page, ["2", "5"]);
    await assertRing(page, "1");
    await play(page, "2", "1", path, "3");
    await play(page, "3", "3", path, "4");
    await nextHand(page, ["2", "5"], "1");
    await play(page, "4", "1", path, "3");
    await play(page, "6", "3", path, "4");
    assert.equal(await page.locator("#hand-2 .mini").count(), 0);
    await assertGrey(page, ["2", "5"]);
    await assertShown(page, STAY);
    await assertStream(page, [
      { rank: "2", seat: "1" },
      { rank: "3", seat: "3" },
      { rank: "4", seat: "1" },
      { rank: "6", seat: "3" },
    ], 1, 1);
  }
});

test("disabled_seat_stays_across_several_hands", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await assertGrey(page, ["3"]);
    await assertRing(page, "1");
    await play(page, "5", "1", path, "2");
    await play(page, "6", "2", path, "4");
    await nextHand(page, ["3"], "1");
    await play(page, "7", "1", path, "2");
    await play(page, "8", "2", path, "4");
    await nextHand(page, ["3"], "1");
    await play(page, "9", "1", path, "2");
    await play(page, "10", "2", path, "4");
    await nextHand(page, ["3"], "1");
    await play(page, "A", "1", path, "2");
    await play(page, "4", "2", path, "4");
    await play(page, "5", "4", path, "5");
    assert.equal(await page.locator("#hand-3 .mini").count(), 0);
    await assertGrey(page, ["3"]);
    await assertShown(page, SEVERAL);
    await assertStream(page, [
      { rank: "5", seat: "1" },
      { rank: "6", seat: "2" },
      { rank: "7", seat: "1" },
      { rank: "8", seat: "2" },
      { rank: "9", seat: "1" },
      { rank: "10", seat: "2" },
      { rank: "A", seat: "1" },
      { rank: "4", seat: "2" },
      { rank: "5", seat: "4" },
    ], 3, 1);
  }
});

test("disabled_seats_cleared_by_new_shoe_only", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "2");
    await rightClick(page, "4");
    await assertGrey(page, ["2", "4"]);
    await assertRing(page, "1");
    await play(page, "K", "1", path, "3");
    await nextHand(page, ["2", "4"], "1");
    await play(page, "Q", "1", path, "3");
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    await assertGrey(page, []);
    await assertRing(page, "1");
    await assertCleared(page);
    await assertShown(page, FRESH);
    const mid = (await readHistory(page)).map((event) => event.type);
    assert.deepEqual(mid.slice(-2), ["hand_completed", "shoe_started"]);
    await play(page, "4", "1", path, "2");
    await play(page, "6", "2", path, "3");
    await assertGrey(page, []);
    await assertShown(page, NEW_SHOE);
    await assertStream(page, [
      { rank: "K", seat: "1" },
      { rank: "Q", seat: "1" },
      { rank: "4", seat: "1" },
      { rank: "6", seat: "2" },
    ], 2, 2);
  }
});

test("disabled_seats_persisted_dealing_round_skips_them", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await rightClick(page, "7");
    await assertGrey(page, ["3", "7"]);
    await assertRing(page, "1");
    await play(page, "K", "1", path, "2");
    await nextHand(page, ["3", "7"], "1");
    await play(page, "2", "1", path, "2");
    await play(page, "3", "2", path, "4");
    await play(page, "5", "4", path, "5");
    await play(page, "6", "5", path, "6");
    await play(page, "9", "6", path, "D");
    await play(page, "K", "D", path, "1");
    await play(page, "8", "1", path, "2");
    await play(page, "7", "2", path, "4");
    await play(page, "Q", "4", path, "5");
    await play(page, "J", "5", path, "6");
    await play(page, "4", "6", path, "1");
    await assertGrey(page, ["3", "7"]);
    assert.equal(await page.locator("#hand-3 .mini").count(), 0);
    assert.equal(await page.locator("#hand-7 .mini").count(), 0);
    assert.equal(await page.locator('[data-seat="3"] .hand-total').count(), 0);
    assert.equal(await page.locator('[data-seat="7"] .hand-total').count(), 0);
    assert.deepEqual(await ranksOf(page, "1"), ["2", "8"]);
    assert.deepEqual(await ranksOf(page, "2"), ["3", "7"]);
    assert.deepEqual(await ranksOf(page, "4"), ["5", "Q"]);
    assert.deepEqual(await ranksOf(page, "5"), ["6", "J"]);
    assert.deepEqual(await ranksOf(page, "6"), ["9", "4"]);
    assert.deepEqual(await ranksOf(page, "D"), ["K"]);
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 10", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "2"), { text: "Total: 10", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "4"), { text: "Total: 15", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "5"), { text: "Total: 16", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "6"), { text: "Total: 13", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "D"), { text: "Total: 10", colour: YELLOW });
    await assertShown(page, ROUND);
    await assertStream(page, [
      { rank: "K", seat: "1" },
      { rank: "2", seat: "1" },
      { rank: "3", seat: "2" },
      { rank: "5", seat: "4" },
      { rank: "6", seat: "5" },
      { rank: "9", seat: "6" },
      { rank: "K", seat: "D" },
      { rank: "8", seat: "1" },
      { rank: "7", seat: "2" },
      { rank: "Q", seat: "4" },
      { rank: "J", seat: "5" },
      { rank: "4", seat: "6" },
    ], 1, 1);
  }
});

test("reenable_persisted_seat_by_right_click_and_toggle_still_works", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await rightClick(page, "5");
    await assertGrey(page, ["3", "5"]);
    await assertRing(page, "1");
    await play(page, "2", "1", path, "2");
    await nextHand(page, ["3", "5"], "1");
    await rightClick(page, "3");
    await assertGrey(page, ["5"]);
    await assertRing(page, "1");
    await play(page, "4", "1", path, "2");
    await play(page, "5", "2", path, "3");
    await rightClick(page, "3");
    await assertGrey(page, ["3", "5"]);
    await assertRing(page, "3");
    await page.keyboard.press("Space");
    await assertGrey(page, ["5"]);
    await assertRing(page, "3");
    await play(page, "6", "3", path, "4");
    await assertGrey(page, ["5"]);
    await assertShown(page, REENABLE);
    await assertStream(page, [
      { rank: "2", seat: "1" },
      { rank: "4", seat: "1" },
      { rank: "5", seat: "2" },
      { rank: "6", seat: "3" },
    ], 1, 1);
  }
});

test("disabled_seat_not_kept_on_reload_mid_shoe", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await assertGrey(page, ["3"]);
    await assertRing(page, "1");
    await play(page, "9", "1", path, "2");
    await nextHand(page, ["3"], "1");
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    await page.reload();
    await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
    assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
    await assertGrey(page, []);
    assert.equal(await page.locator(".mini").count(), 0);
    assert.equal(await page.locator(".seat-round.active").count(), 0);
    assert.deepEqual(await readHistory(page), []);
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    await assertGrey(page, []);
    await assertRing(page, "1");
    await play(page, "2", "1", path, "2");
    await play(page, "3", "2", path, "3");
    await play(page, "4", "3", path, "4");
    await assertGrey(page, []);
    await assertShown(page, RELOAD);
    await assertStream(page, [
      { rank: "2", seat: "1" },
      { rank: "3", seat: "2" },
      { rank: "4", seat: "3" },
    ], 0, 1);
  }
});

test("disabled_seat_one_after_next_hand_ring_and_first_card_on_first_active_seat", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "2");
    await rightClick(page, "1");
    await assertGrey(page, ["1"]);
    await assertRing(page, "2");
    await rightClick(page, "3");
    await assertGrey(page, ["1", "3"]);
    await assertRing(page, "2");
    await play(page, "2", "2", path, "4");
    await play(page, "3", "4", path, "5");
    await nextHand(page, ["1", "3"], "2");
    assert.equal(
      await page.locator('[data-seat="1"] .seat-round').evaluate((element) => element.classList.contains("active")),
      false,
    );
    await play(page, "4", "2", path, "4");
    await rightClick(page, "2");
    await assertGrey(page, ["1", "2", "3"]);
    await assertRing(page, "4");
    await play(page, "5", "4", path, "5");
    await nextHand(page, ["1", "2", "3"], "4");
    assert.equal(
      await page.locator('[data-seat="3"] .seat-round').evaluate((element) => element.classList.contains("active")),
      false,
    );
    await play(page, "6", "4", path, "5");
    await assertGrey(page, ["1", "2", "3"]);
    await assertShown(page, SEAT_ONE);
    await assertStream(page, [
      { rank: "2", seat: "2" },
      { rank: "3", seat: "4" },
      { rank: "4", seat: "2" },
      { rank: "5", seat: "4" },
      { rank: "6", seat: "4" },
    ], 2, 1);
  }
});

test("persisted_disabled_seats_navigation_after_next_hand", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await rightClick(page, "5");
    await assertGrey(page, ["3", "5"]);
    await assertRing(page, "1");
    await play(page, "2", "1", path, "2");
    await nextHand(page, ["3", "5"], "1");
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "2");
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "4");
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "6");
    await page.keyboard.press("ArrowRight");
    await assertRing(page, "4");
    await page.keyboard.press("ArrowRight");
    await assertRing(page, "2");
    await clickSeat(page, "5");
    await assertRing(page, "6");
    await clickSeat(page, "3");
    await assertRing(page, "4");
    await page.keyboard.press("Space");
    await assertGrey(page, ["3", "4", "5"]);
    await assertRing(page, "6");
    await play(page, "7", "6", path, "7");
    await assertGrey(page, ["3", "4", "5"]);
    await assertShown(page, NAV);
    await assertStream(page, [
      { rank: "2", seat: "1" },
      { rank: "7", seat: "6" },
    ], 1, 1);
  }
});

test("disabled_seat_set_on_idle_page_cleared_by_first_new_shoe", async () => {
  for (const path of ["top", "pad"] as const) {
    await openEntry("felt_idle_no_events");
    await assertGrey(page, []);
    assert.equal(await page.locator(".seat-round.active").count(), 0);
    assert.deepEqual(await readHistory(page), []);
    await rightClick(page, "4");
    await assertGrey(page, ["4"]);
    assert.equal(await page.locator(".seat-round.active").count(), 0);
    assert.deepEqual(await readHistory(page), []);
    acceptShoe = false;
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
    await assertGrey(page, ["4"]);
    assert.deepEqual(await readHistory(page), []);
    acceptShoe = true;
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    await assertGrey(page, []);
    await assertRing(page, "1");
    assert.deepEqual((await readHistory(page)).map((event) => event.type), ["shoe_started"]);
    await play(page, "2", "1", path, "2");
    await play(page, "3", "2", path, "3");
    await play(page, "4", "3", path, "4");
    await play(page, "5", "4", path, "5");
    await assertGrey(page, []);
    await assertShown(page, IDLE);
    await assertStream(page, [
      { rank: "2", seat: "1" },
      { rank: "3", seat: "2" },
      { rank: "4", seat: "3" },
      { rank: "5", seat: "4" },
    ], 0, 1);
  }
});

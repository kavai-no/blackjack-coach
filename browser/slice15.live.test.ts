import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Live Pages entry for slice 15. Serves `dist/` under `/blackjack-coach/`
 * with the shipped boot.js. Helpers are copied for this file only.
 * `pickSuitRandom` is 0, so a rank's auto-suit is spades.
 * Hooks are pickSuitRandom and readTable. No injected DOM.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
const YELLOW = "rgb(255, 212, 63)";
const CYAN = "rgb(0, 255, 245)";
const RED = "rgb(239, 68, 68)";
const GREEN = "rgb(34, 197, 94)";

const DEALING_BAR = {
  p: "P: 3.61%",
  d: "D: 7.71",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: 3 / 0.39",
  apc: "APC: 0.26",
  zen: "Zen: 0.52",
  omega: "Omega II: 0.26",
  ace: "Ace: 0.15",
};
const DISABLED_BAR = {
  p: "P: 2.16%",
  d: "D: 7.83",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: 1 / 0.13",
  apc: "APC: -0.13",
  zen: "Zen: 0.00",
  omega: "Omega II: -0.13",
  ace: "Ace: 0.09",
};
const TWENTY_ONE_PRE_BAR = {
  p: "P: 1.20%",
  d: "D: 7.90",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: 0 / 0.00",
  apc: "APC: 0.25",
  zen: "Zen: 0.13",
  omega: "Omega II: 0.00",
  ace: "Ace: 0.05",
};
const TWENTY_ONE_BAR = {
  p: "P: 1.44%",
  d: "D: 7.88",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: 1 / 0.13",
  apc: "APC: 0.51",
  zen: "Zen: 0.38",
  omega: "Omega II: 0.25",
  ace: "Ace: 0.06",
};
const BUST_PRE_BAR = {
  p: "P: 0.48%",
  d: "D: 7.96",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: -1 / -0.13",
  apc: "APC: -0.25",
  zen: "Zen: -0.25",
  omega: "Omega II: -0.25",
  ace: "Ace: 0.02",
};
const BUST_BAR = {
  p: "P: 0.72%",
  d: "D: 7.94",
  ra: "RA: -0.87",
  hilo: "Hi-Lo: 0 / 0.00",
  apc: "APC: 0.13",
  zen: "Zen: 0.00",
  omega: "Omega II: 0.00",
  ace: "Ace: 0.03",
};

const FULL_RANKS: Record<string, string> = {
  A: "32", "2": "32", "3": "32", "4": "32", "5": "32", "6": "32", "7": "32",
  "8": "32", "9": "32", "10": "32", J: "32", Q: "32", K: "32",
};
const DEALING_RANKS: Record<string, string> = {
  ...FULL_RANKS, "2": "30", "3": "31", "4": "30", "5": "31", "6": "31", "7": "31",
  "8": "31", "9": "30", "10": "31", J: "31", Q: "31", K: "31",
};
const DISABLED_RANKS: Record<string, string> = {
  ...FULL_RANKS, "2": "31", "3": "31", "5": "31", "6": "31", "8": "31", "9": "31", J: "31", Q: "31", K: "31",
};
const TWENTY_ONE_PRE_RANKS: Record<string, string> = {
  ...FULL_RANKS, "5": "31", "7": "31", "8": "31", "9": "31", "10": "31",
};
const TWENTY_ONE_RANKS: Record<string, string> = { ...TWENTY_ONE_PRE_RANKS, "6": "31" };
const BUST_PRE_RANKS: Record<string, string> = { ...FULL_RANKS, "8": "31", "10": "31" };
const BUST_RANKS: Record<string, string> = { ...BUST_PRE_RANKS, "5": "31" };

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

async function infoBar(page: Page): Promise<Record<string, string>> {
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

async function clickSeat(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.isVisible(), true);
  await header.click();
}

async function rightClick(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.isVisible(), true);
  await header.click({ button: "right" });
}

async function assertRing(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.evaluate((element) => element.classList.contains("active")), true, seat);
  assert.equal(await page.locator(".seat-round.active").count(), 1);
}

async function assertPile(page: Page, seat: string, hand: "A" | "B"): Promise<void> {
  await assertRing(page, seat);
  const pileA = page.locator(`#split-${seat} .split-hand`).nth(0);
  const pileB = page.locator(`#split-${seat} .split-hand`).nth(1);
  const active = hand === "A" ? pileA : pileB;
  const idle = hand === "A" ? pileB : pileA;
  assert.equal(await active.evaluate((element) => element.classList.contains("active")), true);
  assert.equal(await idle.evaluate((element) => element.classList.contains("active")), false);
  assert.equal((await page.locator(`#split-${seat} .split-label`).nth(0).innerText()).trim(), "A");
  assert.equal((await page.locator(`#split-${seat} .split-label`).nth(1).innerText()).trim(), "B");
}

async function pileText(page: Page, seat: string, hand: "A" | "B"): Promise<{ text: string; colour: string }> {
  const label = page.locator(`#hand-${seat}${hand} .hand-total`);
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

async function focusSeat(page: Page): Promise<string> {
  return (await page.locator(".seat-round.active").innerText()).trim();
}

async function ranksOf(page: Page, seat: string): Promise<string[]> {
  return page.locator(`#hand-${seat} .mini`).evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-rank") ?? ""),
  );
}

async function assertAllSpades(page: Page): Promise<void> {
  const suits = await page.locator(".mini").evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-suit")),
  );
  assert.ok(suits.length > 0);
  for (const suit of suits) assert.equal(suit, "spades");
}

async function assertSeatOrder(page: Page): Promise<void> {
  assert.deepEqual(
    await page.locator("#table .seat").evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-seat")),
    ),
    ["D", "7", "6", "5", "4", "3", "2", "1"],
  );
}

async function assertRaRed(page: Page): Promise<void> {
  assert.equal(
    await page.locator("#ra").evaluate((element) => getComputedStyle(element).color),
    RED,
  );
}

async function assertInfoLayout(page: Page): Promise<void> {
  assert.deepEqual(
    await page.locator("#infoBar .info-top span").evaluateAll((nodes) => nodes.map((node) => node.id)),
    ["penetration", "decksLeft", "ra"],
  );
  assert.deepEqual(
    await page.locator("#infoBar .counts span").evaluateAll((nodes) => nodes.map((node) => node.id)),
    ["hiLo", "apcTC", "zenTC", "omegaIITC", "aceTC"],
  );
}

async function hoverSuit(page: Page, suit: string, tip: string): Promise<void> {
  await page.locator(`#combinedChart .suit-slice[data-suit="${suit}"]`).hover();
  assert.equal((await page.locator("#combinedChart .d3-tooltip").innerText()).trim(), tip);
}

async function assertDonut(page: Page, ranks: Record<string, string>, spades: string): Promise<void> {
  for (const rank of RANKS) {
    const label = (await page.locator(`#combinedChart .rank-label[data-chart-rank="${rank}"]`).textContent())?.trim();
    assert.equal(label, ranks[rank], rank);
  }
  await hoverSuit(page, "spades", `♠: ${spades}`);
  await hoverSuit(page, "clubs", "♣: 104");
  await hoverSuit(page, "hearts", "♥: 104");
  await hoverSuit(page, "diamonds", "♦: 104");
}

async function assertShown(
  page: Page,
  bar: Record<string, string>,
  ranks: Record<string, string>,
  spades: string,
): Promise<void> {
  assert.deepEqual(await infoBar(page), bar);
  await assertRaRed(page);
  await assertDonut(page, ranks, spades);
}

async function pressArrow(page: Page, direction: "left" | "right", how: "key" | "numpad"): Promise<void> {
  if (how === "key") {
    await page.keyboard.press(direction === "left" ? "ArrowLeft" : "ArrowRight");
    return;
  }
  if (direction === "left") await dispatchKey(page, "ArrowLeft", "Numpad4", 37);
  else await dispatchKey(page, "ArrowRight", "Numpad6", 39);
}

function rankKey(rank: string, path: "top" | "pad"): string {
  const key = path === "top" ? TOP[rank] : PAD[rank];
  if (!key) throw new Error(`no key for ${rank} ${path}`);
  return key;
}

async function dealRank(page: Page, rank: string, path: "top" | "pad"): Promise<void> {
  await pressKey(page, rankKey(rank, path));
}

async function clickSplit(page: Page, seat: string): Promise<void> {
  const split = page.locator(`#splitBtn-${seat}`);
  assert.equal(await split.isVisible(), true, seat);
  assert.equal(await split.isEnabled(), true, seat);
  await split.click();
  await page.locator(`#hand-${seat}A .mini`).waitFor();
  await assertPile(page, seat, "A");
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
    return dialog.accept();
  });
});

test.after(async () => {
  await browser?.close();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

async function shoe(): Promise<void> {
  await page.goto(`${origin}${BASE}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
  const script = page.locator('script[src="./boot.js"]');
  assert.equal(await script.count(), 1);
  const button = page.getByRole("button", { name: "NEW SHOE" });
  assert.equal(await button.isVisible(), true);
  assert.equal(await button.isEnabled(), true);
  await button.click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
  await assertRing(page, "1");
}

async function splitSeat(seat: string): Promise<void> {
  await clickSeat(page, seat);
  await pressKey(page, "8");
  await page.locator(`#hand-${seat} .mini[data-rank="8"]`).waitFor();
  await clickSeat(page, seat);
  await pressKey(page, "8");
  await page.locator(`#hand-${seat} .mini`).nth(1).waitFor();
  const split = page.locator(`#splitBtn-${seat}`);
  assert.equal(await split.isVisible(), true);
  assert.equal(await split.isEnabled(), true);
  await split.click();
  await page.locator(`#hand-${seat}A .mini`).waitFor();
  await page.locator(`#hand-${seat}B .mini`).waitFor();
  await assertPile(page, seat, "A");
}

test("keyboard_mouse_interchangeable_across_seats", async () => {
  const keyboardFirst = async (path: "top" | "pad") => {
    await shoe();
    await clickSeat(page, "1");
    await assertRing(page, "1");
    await dealRank(page, "K", path);
    await page.locator('#hand-1 .mini[data-rank="K"][data-suit="spades"]').waitFor();
    await assertRing(page, "2");
    await clickSeat(page, "3");
    await assertRing(page, "3");
    await page.locator('#cardsGrid button[data-rank="5"]').click();
    await page.locator('#hand-3 .mini[data-rank="5"][data-suit="spades"]').waitFor();
    assert.notEqual(await page.locator('#hand-3 .mini').getAttribute("data-suit"), "clubs");
    await assertRing(page, "4");
    await dealRank(page, "2", path);
    await page.locator('#hand-4 .mini[data-rank="2"][data-suit="spades"]').waitFor();
    await assertRing(page, "5");
  };
  await keyboardFirst("top");
  await keyboardFirst("pad");

  await shoe();
  await clickSeat(page, "1");
  await assertRing(page, "1");
  await page.locator('#cardsGrid button[data-rank="K"]').click();
  await page.locator('#hand-1 .mini[data-rank="K"][data-suit="spades"]').waitFor();
  await assertRing(page, "2");
  await clickSeat(page, "3");
  await assertRing(page, "3");
  await dealRank(page, "5", "pad");
  await page.locator('#hand-3 .mini[data-rank="5"][data-suit="spades"]').waitFor();
  await assertRing(page, "4");
  await dealRank(page, "2", "top");
  await page.locator('#hand-4 .mini[data-rank="2"][data-suit="spades"]').waitFor();
  await assertRing(page, "5");
});

test("rank entry uses the top row and the numpad for every rank", async () => {
  const painted = (rank: string) => (rank === "10" ? "T" : rank);
  const total = (rank: string) =>
    rank === "A" ? "11" : rank === "10" || rank === "J" || rank === "Q" || rank === "K" ? "10" : rank;
  for (const rank of RANKS) {
    for (const key of [TOP[rank], PAD[rank]]) {
      await shoe();
      await clickSeat(page, "1");
      await pressKey(page, key ?? "");
      const card = page.locator("#hand-1 .mini");
      await card.waitFor();
      assert.equal((await page.locator("#hand-1 .corner.top-left").innerText()).trim(), painted(rank), key);
      assert.equal(await card.getAttribute("data-suit"), "spades", key);
      assert.deepEqual(await seatTotal(page, "1"), { text: `Total: ${total(rank)}`, colour: YELLOW }, key);
      await assertRing(page, "2");
    }
  }
  await shoe();
  await clickSeat(page, "1");
  await pressKey(page, "å");
  await page.locator('#hand-1 .mini[data-rank="K"]').waitFor();
  assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 10", colour: YELLOW });
  await assertRing(page, "2");
  const suits = [
    { key: "d", suit: "diamonds", symbol: "♦" },
    { key: "x", suit: "hearts", symbol: "♥" },
    { key: "c", suit: "clubs", symbol: "♣" },
    { key: "s", suit: "spades", symbol: "♠" },
  ] as const;
  for (const step of suits) {
    await page.keyboard.press(step.key);
    const card = page.locator(`#hand-1 .mini[data-rank="K"][data-suit="${step.suit}"]`);
    await card.waitFor();
    assert.equal((await page.locator("#hand-1 .suit.top-right").innerText()).trim(), step.symbol, step.key);
    await assertRing(page, "2");
    const last = (await readHistory(page)).at(-1);
    assert.equal(last?.type, "card_suit_set", step.key);
    assert.equal(last?.suit, step.suit, step.key);
    assert.equal(last?.seat, "1", step.key);
  }
});

test("keyboard_mouse_alternating_in_split", async () => {
  await shoe();
  await clickSeat(page, "1");
  await pressKey(page, "8");
  await clickSeat(page, "1");
  const eight = page.locator('#cardsGrid button[data-rank="8"]');
  assert.equal(await eight.isEnabled(), true);
  await eight.click();
  await page.locator("#splitBtn-1").click();
  await assertPile(page, "1", "A");
  await pressKey(page, "3");
  await page.locator('#hand-1A .mini[data-rank="3"]').waitFor();
  await assertPile(page, "1", "B");
  assert.deepEqual(await pileText(page, "1", "A"), { text: "Total: 11", colour: YELLOW });
  await clickSeat(page, "1");
  await assertPile(page, "1", "A");
  await page.locator('#cardsGrid button[data-rank="2"]').click();
  await page.locator('#hand-1A .mini[data-rank="2"]').waitFor();
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "1", "B");
  await pressKey(page, "Numpad6");
  await page.locator('#hand-1B .mini[data-rank="6"]').waitFor();
  assert.deepEqual(await pileText(page, "1", "B"), { text: "Total: 14", colour: YELLOW });
  assert.deepEqual(await pileText(page, "1", "A"), { text: "Total: 13", colour: YELLOW });
});

test("keyboard_bust_advance_backspace_returns_focus", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await dealRank(page, "10", path);
    await assertRing(page, "2");
    await clickSeat(page, "1");
    await dealRank(page, "8", path);
    await page.locator('#hand-1 .mini[data-rank="8"]').waitFor();
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 18", colour: GREEN });
    await assertRing(page, "2");
    await assertShown(page, BUST_PRE_BAR, BUST_PRE_RANKS, "102");

    if (path === "top") await clickSeat(page, "1");
    else await page.keyboard.press("ArrowRight");
    await assertRing(page, "1");
    await dealRank(page, "5", path);
    await page.locator('#hand-1 .mini[data-rank="5"]').waitFor();
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 23", colour: RED });
    await assertRing(page, "2");
    await assertShown(page, BUST_BAR, BUST_RANKS, "101");

    await page.keyboard.press("Backspace");
    await page.locator('#hand-1 .mini[data-rank="5"]').waitFor({ state: "detached" });
    await assertRing(page, "1");
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 18", colour: GREEN });
    assert.equal((await readHistory(page)).at(-1)?.type, "card_withdrawn");
    assert.equal((await readHistory(page)).at(-1)?.rank, "5");
    assert.equal((await readHistory(page)).at(-1)?.seat, "1");
    await assertShown(page, BUST_PRE_BAR, BUST_PRE_RANKS, "102");
  }
});

test("keyboard_split_a_then_b_then_next_seat", async () => {
  await shoe();
  await splitSeat("1");
  await pressKey(page, "3");
  await page.locator('#hand-1A .mini[data-rank="3"]').waitFor();
  await assertPile(page, "1", "B");
  assert.equal(await page.locator("#hand-1B .mini").count(), 1);
  await pressKey(page, "4");
  await page.locator('#hand-1B .mini[data-rank="4"]').waitFor();
  await assertRing(page, "2");
  assert.equal(await page.locator("#split-1 .split-hand.active").count(), 0);
  assert.deepEqual(await pileText(page, "1", "A"), { text: "Total: 11", colour: YELLOW });
  assert.deepEqual(await pileText(page, "1", "B"), { text: "Total: 12", colour: YELLOW });
});

test("keyboard_dealing_round_skips_dealer", async () => {
  const keys = {
    top: ["2", "3", "4", "5", "6", "7", "0", "[", "8", "9", "2", "p", "o", "4", "9"],
    pad: [
      "Numpad2", "Numpad3", "Numpad4", "Numpad5", "Numpad6", "Numpad7", "Numpad0", "NumpadSubtract",
      "Numpad8", "Numpad9", "Numpad2", "NumpadMultiply", "NumpadDivide", "Numpad4", "Numpad9",
    ],
  };
  const focus = ["2", "3", "4", "5", "6", "7", "D", "1", "2", "3", "4", "5", "6", "7", "1"];
  for (const path of ["top", "pad"] as const) {
    await shoe();
    const seen: string[] = [];
    for (const key of keys[path]) {
      await pressKey(page, key);
      seen.push(await focusSeat(page));
    }
    assert.deepEqual(seen, focus, path);
    await assertRing(page, "1");
    assert.deepEqual(await ranksOf(page, "D"), ["K"]);
    assert.deepEqual(await ranksOf(page, "7"), ["10", "9"]);
    assert.deepEqual(await ranksOf(page, "6"), ["7", "4"]);
    assert.deepEqual(await ranksOf(page, "5"), ["6", "J"]);
    assert.deepEqual(await ranksOf(page, "4"), ["5", "Q"]);
    assert.deepEqual(await ranksOf(page, "3"), ["4", "2"]);
    assert.deepEqual(await ranksOf(page, "2"), ["3", "9"]);
    assert.deepEqual(await ranksOf(page, "1"), ["2", "8"]);
    assert.deepEqual(await seatTotal(page, "D"), { text: "Total: 10", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "7"), { text: "Total: 19", colour: GREEN });
    assert.deepEqual(await seatTotal(page, "6"), { text: "Total: 11", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "5"), { text: "Total: 16", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "4"), { text: "Total: 15", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "3"), { text: "Total: 6", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "2"), { text: "Total: 12", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 10", colour: YELLOW });
    assert.equal(await page.locator(".split-btn").count(), 0);
    assert.equal(await page.locator(".split-hand").count(), 0);
    await assertAllSpades(page);
    await assertSeatOrder(page);
    await assertInfoLayout(page);
    // felt_table_keyboard_dealing_round and counts_keyboard_dealing_round
    await assertShown(page, DEALING_BAR, DEALING_RANKS, "89");
  }
});

test("keyboard_twenty_one_auto_advances", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    for (const seat of ["3", "4", "5", "6", "7"]) await rightClick(page, seat);
    await assertRing(page, "1");
    const seen: string[] = [];
    for (const rank of ["10", "9", "8", "5", "7"]) {
      await dealRank(page, rank, path);
      seen.push(await focusSeat(page));
    }
    assert.deepEqual(seen, ["2", "D", "1", "2", "1"], path);
    assert.deepEqual(await ranksOf(page, "1"), ["10", "5"]);
    assert.deepEqual(await ranksOf(page, "2"), ["9", "7"]);
    assert.deepEqual(await ranksOf(page, "D"), ["8"]);
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 15", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "2"), { text: "Total: 16", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "D"), { text: "Total: 8", colour: YELLOW });
    await assertAllSpades(page);
    await assertShown(page, TWENTY_ONE_PRE_BAR, TWENTY_ONE_PRE_RANKS, "99");

    await dealRank(page, "6", path);
    await page.locator('#hand-1 .mini[data-rank="6"]').waitFor();
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 21", colour: CYAN });
    await assertRing(page, "2");
    await assertShown(page, TWENTY_ONE_BAR, TWENTY_ONE_RANKS, "98");
  }
});

test("keyboard_arrows_manual_focus", async () => {
  await shoe();
  const left = ["1"];
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press("ArrowLeft");
    const active = await page.locator(".seat-round.active").innerText();
    left.push(active.trim());
  }
  assert.deepEqual(left, ["1", "2", "3", "4", "5", "6", "7", "D", "1"]);
  const right = ["1"];
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press("ArrowRight");
    right.push((await page.locator(".seat-round.active").innerText()).trim());
  }
  assert.deepEqual(right, ["1", "D", "7", "6", "5", "4", "3", "2", "1"]);
});

test("keyboard_split_arrows_follow_screen_position", async () => {
  await shoe();
  await splitSeat("1");
  const box = async (hand: "A" | "B") => {
    const found = await page.locator(`#hand-1${hand}`).locator("xpath=ancestor::div[contains(@class,'split-hand')]").boundingBox();
    if (!found) throw new Error(`no box ${hand}`);
    return found;
  };
  const a = await box("A");
  const b = await box("B");
  // Issue #48 paints A left of B. Arrow order is unchanged from 88581ac.
  assert.ok(a.x < b.x, `A ${a.x} should sit left of B ${b.x}`);
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "1", "B");
  await page.keyboard.press("ArrowRight");
  await assertPile(page, "1", "A");
  await page.keyboard.press("ArrowRight");
  await assertRing(page, "D");
});

test("keyboard_arrow_sets_manual_focus_for_backspace", async () => {
  await shoe();
  await pressKey(page, "5");
  await assertRing(page, "2");
  await pressKey(page, "[");
  await page.locator('#hand-2 .mini[data-rank="K"]').waitFor();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await assertRing(page, "1");
  const before = (await readHistory(page)).length;
  await page.keyboard.press("Backspace");
  await page.locator("#hand-1 .mini").waitFor({ state: "detached" });
  assert.equal(await page.locator("#hand-2 .mini").count(), 1);
  await assertRing(page, "1");
  const last = (await readHistory(page)).at(-1);
  assert.equal(last?.type, "card_withdrawn");
  assert.equal(last?.seat, "1");
  assert.equal(last?.rank, "5");
  assert.equal((await readHistory(page)).length, before + 1);
});

test("keyboard_split_header_click_follows_due_pile", async () => {
  await shoe();
  await splitSeat("1");
  await clickSeat(page, "1");
  await assertPile(page, "1", "A");
  await clickSeat(page, "1");
  await assertPile(page, "1", "A");
  await pressKey(page, "3");
  await clickSeat(page, "1");
  await pressKey(page, "[");
  await page.locator('#hand-1A .mini[data-rank="K"]').waitFor();
  assert.deepEqual(await pileText(page, "1", "A"), { text: "Total: 21", colour: CYAN });
  await clickSeat(page, "1");
  await assertPile(page, "1", "B");
  await clickSeat(page, "1");
  await assertPile(page, "1", "B");
});

test("keyboard_seat_toggle_space_and_right_click", async () => {
  for (const five of ["5", "Numpad5"] as const) {
    await shoe();
    const before = await readHistory(page);
    await rightClick(page, "3");
    await assertRing(page, "1");
    assert.equal(
      await page.locator('[data-seat="3"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    assert.equal(
      await page.locator('[data-seat="3"] .seat-round').evaluate((element) => getComputedStyle(element).backgroundColor),
      "rgb(102, 102, 102)",
    );
    await rightClick(page, "D");
    await assertRing(page, "1");
    assert.equal(await page.locator('[data-seat="D"] .seat-round.disabled').count(), 0);
    await page.keyboard.press("ArrowRight");
    await assertRing(page, "D");
    await page.keyboard.press("Space");
    await assertRing(page, "D");
    assert.equal(await page.locator('[data-seat="D"] .seat-round.disabled').count(), 0);
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "1");
    await page.keyboard.press("Space");
    await assertRing(page, "2");
    assert.equal(
      await page.locator('[data-seat="1"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    await page.keyboard.press("ArrowRight");
    await assertRing(page, "D");
    await page.keyboard.press("ArrowLeft");
    await assertRing(page, "2");
    await rightClick(page, "1");
    await assertRing(page, "2");
    assert.equal(
      await page.locator('[data-seat="1"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      false,
    );
    await page.keyboard.press("Space");
    await assertRing(page, "4");
    assert.equal(
      await page.locator('[data-seat="2"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    await rightClick(page, "4");
    await assertRing(page, "4");
    assert.equal(
      await page.locator('[data-seat="4"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    await page.keyboard.press("Space");
    await assertRing(page, "4");
    assert.equal(
      await page.locator('[data-seat="4"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      false,
    );
    await pressKey(page, five);
    await page.locator('#hand-4 .mini[data-rank="5"][data-suit="spades"]').waitFor();
    await assertRing(page, "5");
    for (const seat of ["2", "3"]) {
      assert.equal(
        await page.locator(`[data-seat="${seat}"] .seat-round`).evaluate((element) => element.classList.contains("disabled")),
        true,
        seat,
      );
    }
    assert.equal(await page.locator(".seat-round.disabled").count(), 2);
    const added = (await readHistory(page)).slice(before.length);
    assert.ok(added.every((event) => event.type === "card_observed" || event.type === "card_suit_set"));
    assert.equal(added.some((event) => /disable|toggle/i.test(event.type)), false);
  }
});

test("keyboard_click_disabled_seat_goes_to_next_active", async () => {
  for (const seven of ["7", "Numpad7"] as const) {
    await shoe();
    await rightClick(page, "3");
    await rightClick(page, "4");
    await assertRing(page, "1");
    await clickSeat(page, "3");
    await assertRing(page, "5");
    await pressKey(page, seven);
    await page.locator('#hand-5 .mini[data-rank="7"][data-suit="spades"]').waitFor();
    await assertRing(page, "6");
  }
});

test("keyboard_disabled_seats_clear_on_next_hand_and_new_shoe", async () => {
  // Issue #39 section B. NEXT HAND no longer clears disabled seats (the
  // 2026-11-12 hand-start lock is superseded by slice 16). After NEXT HAND
  // seats 2 and 5 stay grey and 9 on seat 1 leaves the ring on 3, so the
  // right-click on 3 greys the focused seat and the ring stays on 3.
  // Accepted NEW SHOE still clears them. No info-bar or donut numbers:
  // the HCL gives none for this scenario.
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "2");
    await rightClick(page, "5");
    await assertRing(page, "1");
    assert.equal(await page.locator(".seat-round.disabled").count(), 2);
    await dealRank(page, "K", path);
    await page.locator('#hand-1 .mini[data-rank="K"][data-suit="spades"]').waitFor();
    await assertRing(page, "3");
    await page.getByRole("button", { name: "NEXT HAND" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    assert.equal(await page.locator(".mini").count(), 0);
    assert.equal(await page.locator(".hand-total").count(), 0);
    assert.equal(
      await page.locator('[data-seat="2"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    assert.equal(
      await page.locator('[data-seat="5"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    assert.equal(await page.locator(".seat-round.disabled").count(), 2);
    await assertRing(page, "1");
    await dealRank(page, "9", path);
    await page.locator('#hand-1 .mini[data-rank="9"][data-suit="spades"]').waitFor();
    await assertRing(page, "3");
    await rightClick(page, "3");
    await assertRing(page, "3");
    assert.equal(
      await page.locator('[data-seat="3"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    await rightClick(page, "4");
    await assertRing(page, "3");
    assert.equal(
      await page.locator('[data-seat="4"] .seat-round').evaluate((element) => element.classList.contains("disabled")),
      true,
    );
    assert.equal(await page.locator(".seat-round.disabled").count(), 4);
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    assert.equal(await page.locator(".seat-round.disabled").count(), 0);
    await assertRing(page, "1");
    await dealRank(page, "4", path);
    await page.locator('#hand-1 .mini[data-rank="4"][data-suit="spades"]').waitFor();
    await assertRing(page, "2");
    await dealRank(page, "6", path);
    await page.locator('#hand-2 .mini[data-rank="6"][data-suit="spades"]').waitFor();
    await assertRing(page, "3");
    await dealRank(page, "8", path);
    await page.locator('#hand-3 .mini[data-rank="8"][data-suit="spades"]').waitFor();
    assert.equal(await page.locator("#hand-3 .mini").count(), 1);
    const types = (await readHistory(page)).map((event) => event.type);
    assert.equal(types.filter((type) => type === "hand_completed").length, 2);
    assert.equal(types.filter((type) => type === "shoe_started").length, 2);
    assert.equal(types.some((type) => /disable|toggle/i.test(type)), false);
  }
});

test("keyboard_disabled_seat_not_kept_on_reload", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await dealRank(page, "K", path);
    await page.locator('#hand-1 .mini[data-rank="K"]').waitFor();
    await assertRing(page, "2");
    await rightClick(page, "3");
    await assertRing(page, "2");
    assert.equal(await page.locator(".seat-round.disabled").count(), 1);
    assert.equal((await readHistory(page)).some((event) => /disable|toggle/i.test(event.type)), false);
    await page.reload();
    await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
    assert.equal(await page.locator(".seat-round.disabled").count(), 0);
    assert.equal(await page.locator(".mini").count(), 0);
    assert.deepEqual(await readHistory(page), []);
    await page.getByRole("button", { name: "NEW SHOE" }).click();
    await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    assert.equal(await page.locator(".seat-round.disabled").count(), 0);
    await assertRing(page, "1");
    await dealRank(page, "2", path);
    await page.locator('#hand-1 .mini[data-rank="2"][data-suit="spades"]').waitFor();
    await assertRing(page, "2");
    await dealRank(page, "3", path);
    await page.locator('#hand-2 .mini[data-rank="3"][data-suit="spades"]').waitFor();
    await assertRing(page, "3");
    await dealRank(page, "4", path);
    await page.locator('#hand-3 .mini[data-rank="4"][data-suit="spades"]').waitFor();
    assert.equal(await page.locator("#hand-3 .mini").count(), 1);
    await assertRing(page, "4");
  }
});

test("keyboard_dealing_round_skips_disabled_and_last_active", async () => {
  const keys = {
    top: ["2", "3", "5", "6", "[", "8", "9", "p", "o"],
    pad: ["Numpad2", "Numpad3", "Numpad5", "Numpad6", "NumpadSubtract", "Numpad8", "Numpad9", "NumpadMultiply", "NumpadDivide"],
  };
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await rightClick(page, "3");
    await rightClick(page, "6");
    await rightClick(page, "7");
    await assertRing(page, "1");
    const seen: string[] = [];
    for (const key of keys[path]) {
      await pressKey(page, key);
      seen.push(await focusSeat(page));
    }
    assert.deepEqual(seen, ["2", "4", "5", "D", "1", "2", "4", "5", "1"], path);
    assert.deepEqual(await ranksOf(page, "1"), ["2", "8"]);
    assert.deepEqual(await ranksOf(page, "2"), ["3", "9"]);
    assert.deepEqual(await ranksOf(page, "4"), ["5", "Q"]);
    assert.deepEqual(await ranksOf(page, "5"), ["6", "J"]);
    assert.deepEqual(await ranksOf(page, "D"), ["K"]);
    for (const seat of ["3", "6", "7"]) {
      assert.equal(await page.locator(`#hand-${seat} .mini`).count(), 0, seat);
      assert.equal(
        await page.locator(`[data-seat="${seat}"] .seat-round`).evaluate((element) => element.classList.contains("disabled")),
        true,
        seat,
      );
    }
    assert.deepEqual(await seatTotal(page, "1"), { text: "Total: 10", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "2"), { text: "Total: 12", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "4"), { text: "Total: 15", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "5"), { text: "Total: 16", colour: YELLOW });
    assert.deepEqual(await seatTotal(page, "D"), { text: "Total: 10", colour: YELLOW });
    await assertAllSpades(page);
    await assertSeatOrder(page);
    assert.equal(await page.locator(".split-hand").count(), 0);
    await assertShown(page, DISABLED_BAR, DISABLED_RANKS, "95");
    const history = await readHistory(page);
    assert.deepEqual(
      history.map((event) => event.type),
      [
        "shoe_started",
        ...Array.from({ length: 9 }, () => ["card_observed", "card_suit_set"]).flat(),
      ],
    );
    assert.deepEqual(
      history.filter((event) => event.type === "card_observed").map((event) => event.seat),
      ["1", "2", "4", "5", "D", "1", "2", "4", "5"],
    );
    for (const event of history) {
      assert.equal(Object.hasOwn(event, "disabled"), false);
      assert.equal(JSON.stringify(event).includes("disabled"), false);
    }
  }
});

test("keyboard_split_header_click_both_done_lands_on_a", async () => {
  await shoe();
  await splitSeat("1");
  await pressKey(page, "3");
  await clickSeat(page, "1");
  await pressKey(page, "[");
  await page.locator('#hand-1A .mini[data-rank="K"]').waitFor();
  await clickSeat(page, "1");
  await pressKey(page, "3");
  await page.locator('#hand-1B .mini[data-rank="3"]').waitFor();
  await clickSeat(page, "1");
  await pressKey(page, "[");
  await page.locator('#hand-1B .mini[data-rank="K"]').waitFor();
  assert.deepEqual(await pileText(page, "1", "A"), { text: "Total: 21", colour: CYAN });
  assert.deepEqual(await pileText(page, "1", "B"), { text: "Total: 21", colour: CYAN });
  await clickSeat(page, "2");
  await clickSeat(page, "1");
  await assertPile(page, "1", "A");
  await clickSeat(page, "1");
  await assertPile(page, "1", "A");
});

test("keyboard_split_layout_flip_observable", async () => {
  await shoe();
  await splitSeat("1");
  const hands = page.locator("#split-1 .split-hand");
  const a = await hands.nth(0).boundingBox();
  const b = await hands.nth(1).boundingBox();
  if (!a || !b) throw new Error("split boxes missing");
  // Issue #48: 3C-3e paints A then B left to right (no row-reverse, no -11px overlap).
  // Arrow focus stays the 88581ac order (ArrowLeft from A lands on B). That is
  // input parity, not a pixel walk, and is covered by keyboard_split_arrows_follow_screen_position.
  assert.ok(a.x < b.x, `A ${a.x} should sit left of B ${b.x}`);
  assert.ok(Math.abs(a.x + a.width - b.x) <= 1, `gap ${a.x + a.width - b.x}`);
  assert.ok(Math.abs(a.width - 28) <= 1 && Math.abs(b.width - 28) <= 1, `${a.width} ${b.width}`);
  const margin = await hands.nth(1).evaluate((element) => getComputedStyle(element).marginRight);
  assert.equal(margin, "0px");
});

test("keyboard_split_arrowleft_from_a_to_b_or_next_seat", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await dealRank(page, "K", path);
    await clickSeat(page, "1");
    await dealRank(page, "K", path);
    await page.locator("#hand-1 .mini").nth(1).waitFor();
    await clickSplit(page, "1");
    await assertPile(page, "1", "A");
    await pressArrow(page, "left", "key");
    await assertPile(page, "1", "B");
    await page.keyboard.press("Backspace");
    await page.locator("#hand-1B .mini").waitFor({ state: "detached" });
    await assertPile(page, "1", "B");
    assert.deepEqual(await pileText(page, "1", "B"), { text: "Total: 10", colour: YELLOW });
    assert.equal(await page.locator("#hand-1B .mini").count(), 0);
    await pressArrow(page, "right", "key");
    await assertPile(page, "1", "A");
    await pressArrow(page, "right", "key");
    await assertRing(page, "D");
    await clickSeat(page, "1");
    await assertPile(page, "1", "A");
    await pressArrow(page, "left", "key");
    await assertRing(page, "2");
    assert.equal(await page.locator("#split-1 .split-hand.active").count(), 0);
    await dealRank(page, "9", path);
    await page.locator('#hand-2 .mini[data-rank="9"][data-suit="spades"]').waitFor();
  }
});

test("keyboard_arrow_enters_split_seat_nearest_pile", async () => {
  for (const path of ["top", "pad"] as const) {
    const how = path === "top" ? "key" : "numpad";
    await shoe();
    await dealRank(page, "4", path);
    assert.equal(await focusSeat(page), "2");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "3");
    await clickSeat(page, "1");
    await dealRank(page, "4", path);
    assert.equal(await focusSeat(page), "2");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "3");
    await clickSplit(page, "2");
    await clickSplit(page, "1");
    await clickSeat(page, "7");
    await dealRank(page, "9", path);
    assert.equal(await focusSeat(page), "D");
    await clickSeat(page, "7");
    await dealRank(page, "9", path);
    await assertPile(page, "1", "A");
    // The pair on 7 is split so the later arrows can enter 7A and 7B.
    // The Q5 landing above is asserted first; SPLIT then moves focus to 7A.
    await clickSplit(page, "7");
    await clickSeat(page, "3");
    await assertRing(page, "3");
    await pressArrow(page, "right", how);
    await assertPile(page, "2", "B");
    await pressArrow(page, "right", how);
    await assertPile(page, "2", "A");
    await pressArrow(page, "right", how);
    await assertPile(page, "1", "B");
    await pressArrow(page, "right", how);
    await assertPile(page, "1", "A");
    await pressArrow(page, "right", how);
    await assertRing(page, "D");
    await pressArrow(page, "right", how);
    await assertPile(page, "7", "B");
    await pressArrow(page, "right", how);
    await assertPile(page, "7", "A");
    await pressArrow(page, "right", how);
    await assertRing(page, "6");
    await pressArrow(page, "left", how);
    await assertPile(page, "7", "A");
    await pressArrow(page, "left", how);
    await assertPile(page, "7", "B");
    await pressArrow(page, "left", how);
    await assertRing(page, "D");
    await pressArrow(page, "left", how);
    await assertPile(page, "1", "A");
    await pressArrow(page, "left", how);
    await assertPile(page, "1", "B");
    await pressArrow(page, "left", how);
    await assertPile(page, "2", "A");
    await dealRank(page, "2", path);
    await page.locator('#hand-2A .mini[data-rank="2"][data-suit="spades"]').waitFor();
  }
});

test("keyboard_click_disabled_seat_7_goes_to_dealer", async () => {
  await shoe();
  await rightClick(page, "7");
  await clickSeat(page, "7");
  await assertRing(page, "D");
  assert.equal(
    await page.locator('[data-seat="7"] .seat-round').evaluate((element) => element.classList.contains("active")),
    false,
  );
});

test("keyboard_arrow_enters_split_seat_nearest_pile_empty", async () => {
  await shoe();
  await splitSeat("2");
  await page.keyboard.press("Backspace");
  await page.locator("#hand-2A .mini").waitFor({ state: "detached" });
  await clickSeat(page, "3");
  await page.keyboard.press("ArrowRight");
  await assertPile(page, "2", "B");
  await clickSeat(page, "1");
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "2", "B");
});

test("keyboard_arrow_enters_split_seat_done_piles", async () => {
  await shoe();
  await splitSeat("2");
  await pressKey(page, "3");
  await clickSeat(page, "2");
  await pressKey(page, "[");
  await clickSeat(page, "2");
  await pressKey(page, "3");
  await clickSeat(page, "2");
  await pressKey(page, "[");
  await page.locator('#hand-2B .mini[data-rank="K"]').waitFor();
  assert.deepEqual(await pileText(page, "2", "A"), { text: "Total: 21", colour: CYAN });
  assert.deepEqual(await pileText(page, "2", "B"), { text: "Total: 21", colour: CYAN });
  await clickSeat(page, "1");
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "2", "A");
  await clickSeat(page, "3");
  await page.keyboard.press("ArrowRight");
  await assertPile(page, "2", "B");
});

test("keyboard_arrow_enters_split_seat_nearest_empty_other_21", async () => {
  await shoe();
  await splitSeat("2");
  await page.keyboard.press("Backspace");
  await page.locator("#hand-2A .mini").waitFor({ state: "detached" });
  await clickSeat(page, "3");
  await page.keyboard.press("ArrowRight");
  await pressKey(page, "[");
  await clickSeat(page, "3");
  await page.keyboard.press("ArrowRight");
  await pressKey(page, "3");
  await page.locator('#hand-2B .mini[data-rank="3"]').waitFor();
  assert.deepEqual(await pileText(page, "2", "B"), { text: "Total: 21", colour: CYAN });
  await clickSeat(page, "1");
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "2", "A");
  await clickSeat(page, "3");
  await page.keyboard.press("ArrowRight");
  await assertPile(page, "2", "B");
});

test("keyboard_auto_advance_onto_split_seat_due_pile", async () => {
  for (const path of ["top", "pad"] as const) {
    await shoe();
    await clickSeat(page, "2");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "3");
    await clickSeat(page, "2");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "3");
    await clickSplit(page, "2");
    await clickSeat(page, "4");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "5");
    await clickSeat(page, "4");
    await dealRank(page, "8", path);
    assert.equal(await focusSeat(page), "5");
    await clickSplit(page, "4");
    await dealRank(page, "K", path);
    await page.locator('#hand-4A .mini[data-rank="K"]').waitFor();
    await assertPile(page, "4", "B");
    await clickSeat(page, "4");
    await assertPile(page, "4", "A");
    await dealRank(page, "3", path);
    await page.locator('#hand-4A .mini[data-rank="3"]').waitFor();
    assert.deepEqual(await pileText(page, "4", "A"), { text: "Total: 21", colour: CYAN });
    await assertPile(page, "4", "B");
    await dealRank(page, "K", path);
    await page.locator('#hand-4B .mini[data-rank="K"]').waitFor();
    await assertRing(page, "5");
    await clickSeat(page, "4");
    await assertPile(page, "4", "B");
    await dealRank(page, "K", path);
    await page.locator('#hand-4B .mini[data-rank="K"]').nth(1).waitFor();
    assert.deepEqual(await pileText(page, "4", "B"), { text: "Total: 28", colour: RED });
    await assertRing(page, "5");

    await clickSeat(page, "1");
    await dealRank(page, "5", path);
    await page.locator('#hand-1 .mini[data-rank="5"]').waitFor();
    await assertPile(page, "2", "A");
    await dealRank(page, "K", path);
    await page.locator('#hand-2A .mini[data-rank="K"]').waitFor();
    await assertPile(page, "2", "B");
    await clickSeat(page, "2");
    await assertPile(page, "2", "A");
    await dealRank(page, "3", path);
    await page.locator('#hand-2A .mini[data-rank="3"]').waitFor();
    assert.deepEqual(await pileText(page, "2", "A"), { text: "Total: 21", colour: CYAN });
    await assertPile(page, "2", "B");
    await clickSeat(page, "1");
    await dealRank(page, "6", path);
    await page.locator('#hand-1 .mini[data-rank="6"]').waitFor();
    await assertPile(page, "2", "B");
    await clickSeat(page, "3");
    await dealRank(page, "7", path);
    await page.locator('#hand-3 .mini[data-rank="7"][data-suit="spades"]').waitFor();
    await assertRing(page, "5");
    assert.equal(await page.locator("#split-4 .split-hand.active").count(), 0);
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Live Pages entry for slice 17a. Serves dist/ under /blackjack-coach/
 * with the shipped boot.js. Helpers are copied for this file only.
 * pickSuitRandom is 0, so every rank gesture auto-picks spades.
 * Hooks are pickSuitRandom and read-only readTable. Nothing else injected.
 * Issue #41.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const BASE = "/blackjack-coach";
const GOLD = "rgb(255, 212, 63)";
const WHITE = "rgb(255, 255, 255)";
const WORD_COLOUR: Record<string, string> = {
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

type Path = "top" | "pad";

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
  await page.keyboard.press(key);
}

function rankKey(rank: string, path: Path): string {
  const key = path === "top" ? TOP[rank] : PAD[rank];
  if (!key) throw new Error(`no key for ${rank} ${path}`);
  return key;
}

async function adviceText(page: Page): Promise<string> {
  // Chromium innerText omits the CSS middot. Read chip text and the
  // specified `.adv-chip + .adv-chip::before` content so the join is the box.
  return page.locator("#advice").evaluate((element) => {
    const chips = [...element.querySelectorAll(".adv-chip")];
    if (chips.length === 0) return (element.textContent ?? "").replace(/\s+/g, " ").trim();
    return chips
      .map((chip, index) => {
        const raw = getComputedStyle(chip, "::before").content;
        const dot = index > 0 && raw !== "none" ? raw.replace(/^['"]|['"]$/g, "") : "";
        return dot + (chip.textContent ?? "").trim();
      })
      .join("");
  });
}

async function assertAdvice(page: Page, text: string): Promise<void> {
  assert.equal(await adviceText(page), text);
}

async function clickSeat(page: Page, seat: string): Promise<void> {
  const header = page.locator(`[data-seat="${seat}"] .seat-round`);
  assert.equal(await header.isVisible(), true, seat);
  await header.click();
}

async function pressRank(page: Page, rank: string, path: Path): Promise<void> {
  await pressKey(page, rankKey(rank, path));
}

async function dealTo(page: Page, seat: string, rank: string, path: Path): Promise<void> {
  await clickSeat(page, seat);
  await pressRank(page, rank, path);
}

async function split(page: Page): Promise<void> {
  const button = page.locator("#splitBtn-1");
  await button.waitFor();
  assert.equal(await button.isEnabled(), true);
  await button.click();
}

async function assertPile(page: Page, hand: "A" | "B"): Promise<void> {
  assert.equal((await page.locator(".split-hand.active .split-label").innerText()).trim(), hand);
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
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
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

async function openIdle(): Promise<void> {
  await page.goto(`${origin}${BASE}/`);
  await page.locator('#app[data-screen="felt_idle_no_events"]').waitFor();
  assert.equal(await page.locator('script[src="./boot.js"]').count(), 1);
  await page.locator("#advice").waitFor();
}

async function shoe(): Promise<void> {
  await openIdle();
  const button = page.getByRole("button", { name: "NEW SHOE" });
  assert.equal(await button.isVisible(), true);
  assert.equal(await button.isEnabled(), true);
  await button.click();
  await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
}

async function pair88(path: Path): Promise<void> {
  await dealTo(page, "D", "6", path);
  await dealTo(page, "1", "8", path);
  await dealTo(page, "1", "8", path);
}

const SCENARIOS: { name: string; text: string; run: (path: Path) => Promise<void> }[] = [
  {
    name: "advice_5_4_v_6_double",
    text: "DOUBLE",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
    },
  },
  {
    name: "advice_8_8_v_6_split",
    text: "SPLIT",
    run: async (path) => {
      await pair88(path);
    },
  },
  {
    name: "advice_three_cards_double_cell_falls_back_to_hit",
    text: "HIT",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "2", path);
      await dealTo(page, "1", "3", path);
      await dealTo(page, "1", "4", path);
    },
  },
  {
    name: "advice_bust_is_empty",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "10", path);
      await dealTo(page, "1", "K", path);
      await dealTo(page, "1", "6", path);
      await dealTo(page, "1", "9", path);
    },
  },
  {
    name: "advice_blackjack_is_empty",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "A", path);
      await dealTo(page, "1", "K", path);
    },
  },
  {
    name: "advice_dealer_second_card_empties_every_entry",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
      await assertAdvice(page, "DOUBLE");
      await dealTo(page, "D", "3", path);
    },
  },
  {
    name: "advice_hand_split_two_one_card_piles_empty",
    text: "",
    run: async (path) => {
      await pair88(path);
      await assertAdvice(page, "SPLIT");
      await split(page);
    },
  },
  {
    name: "advice_split_pile_a_second_card_gets_word_b_stays_empty",
    text: "DOUBLE A",
    run: async (path) => {
      await pair88(path);
      await split(page);
      await pressRank(page, "3", path);
      await assertPile(page, "B");
      // 17b R8: the pile with a word stays on the box when the ring is on the other pile.
      await assertAdvice(page, "DOUBLE A");
      await page.keyboard.press("ArrowRight");
      await assertPile(page, "A");
    },
  },
  {
    name: "advice_pair_on_split_pile_is_plain_total_stand",
    text: "STAND B",
    run: async (path) => {
      await pair88(path);
      await split(page);
      await page.keyboard.press("ArrowLeft");
      await assertPile(page, "B");
      await pressRank(page, "8", path);
    },
  },
  {
    name: "advice_withdraw_recomputes",
    text: "HIT",
    run: async (path) => {
      await dealTo(page, "D", "10", path);
      await dealTo(page, "1", "K", path);
      await dealTo(page, "1", "6", path);
      await dealTo(page, "1", "9", path);
      await assertAdvice(page, "");
      await page.keyboard.press("Backspace");
    },
  },
  {
    name: "advice_dealer_has_two_wins_over_bust",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "10", path);
      await dealTo(page, "1", "K", path);
      await dealTo(page, "1", "6", path);
      await dealTo(page, "1", "9", path);
      await dealTo(page, "D", "3", path);
    },
  },
  {
    name: "advice_zero_card_entry_while_dealer_has_two",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "D", "3", path);
    },
  },
  {
    name: "advice_21_on_split_pile_is_21_not_blackjack",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "10", path);
      await dealTo(page, "1", "10", path);
      await split(page);
      await pressRank(page, "A", path);
      await assertPile(page, "B");
    },
  },
  {
    name: "advice_three_card_21_is_21_not_blackjack",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "A", path);
      await dealTo(page, "1", "4", path);
      await dealTo(page, "1", "6", path);
    },
  },
  {
    name: "advice_both_piles_non_null_latest_card_has_highest_seq",
    text: "DOUBLE A·DOUBLE B",
    run: async (path) => {
      await pair88(path);
      await split(page);
      await pressRank(page, "3", path);
      await assertAdvice(page, "DOUBLE A");
      await pressRank(page, "2", path);
    },
  },
  {
    name: "advice_withdraw_on_split_pile_recomputes",
    text: "DOUBLE A",
    run: async (path) => {
      await pair88(path);
      await split(page);
      await pressRank(page, "3", path);
      await page.keyboard.press("ArrowRight");
      await assertPile(page, "A");
      await pressRank(page, "2", path);
      await assertAdvice(page, "STAND A");
      await page.keyboard.press("Backspace");
    },
  },
  {
    name: "advice_withdraw_back_to_split_card_last_card_seq_null",
    text: "",
    run: async (path) => {
      await pair88(path);
      await split(page);
      await pressRank(page, "3", path);
      await assertPile(page, "B");
      await page.keyboard.press("Backspace");
    },
  },
  {
    name: "advice_dealer_card_only_seat_has_no_card",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
    },
  },
  {
    name: "advice_one_card_on_seat_one_is_empty",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "9", path);
    },
  },
  {
    name: "advice_seat_one_cards_but_no_dealer_card",
    text: "",
    run: async (path) => {
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
    },
  },
  {
    name: "advice_two_cards_hit",
    text: "HIT",
    run: async (path) => {
      await dealTo(page, "D", "2", path);
      await dealTo(page, "1", "10", path);
      await dealTo(page, "1", "2", path);
    },
  },
  {
    name: "advice_two_cards_stand",
    text: "STAND",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "10", path);
      await dealTo(page, "1", "7", path);
    },
  },
  {
    name: "advice_soft_18_three_cards_stand",
    text: "STAND",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "A", path);
      await dealTo(page, "1", "2", path);
      await dealTo(page, "1", "5", path);
    },
  },
  {
    name: "advice_ace_ace_split",
    text: "SPLIT",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "A", path);
      await dealTo(page, "1", "A", path);
    },
  },
  {
    name: "advice_dealer_withdraw_back_to_one_card_gives_word",
    text: "DOUBLE",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
      await dealTo(page, "D", "10", path);
      await assertAdvice(page, "");
      await page.keyboard.press("Backspace");
    },
  },
  {
    name: "advice_cards_on_other_seats_change_nothing",
    text: "DOUBLE",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "2", "10", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "3", "K", path);
      await dealTo(page, "1", "4", path);
      await dealTo(page, "7", "9", path);
    },
  },
  {
    name: "advice_hand_completed_clears",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
      await assertAdvice(page, "DOUBLE");
      await page.getByRole("button", { name: "NEXT HAND" }).click();
    },
  },
  {
    name: "advice_shoe_started_clears",
    text: "",
    run: async (path) => {
      await dealTo(page, "D", "6", path);
      await dealTo(page, "1", "5", path);
      await dealTo(page, "1", "4", path);
      await page.getByRole("button", { name: "NEW SHOE" }).click();
      await page.locator('#app[data-screen="felt_new_shoe"]').waitFor();
    },
  },
];

for (const path of ["top", "pad"] as const) {
  for (const scenario of SCENARIOS) {
    test(`live ${scenario.name} via ${path}`, async () => {
      await shoe();
      await scenario.run(path);
      await assertAdvice(page, scenario.text);
      assert.equal((await adviceText(page)).includes("Waiting"), false);
    });
  }
}

test("idle box is present and blank before any event", async () => {
  await openIdle();
  await assertAdvice(page, "");
  const order = await page.evaluate(() => {
    const app = document.querySelector("#app");
    const table = document.querySelector(".table-container");
    const advice = document.getElementById("advice");
    const info = document.getElementById("infoBar");
    if (!app || !table || !advice || !info) return "";
    const kids = [...app.children];
    return `${kids.indexOf(table)},${kids.indexOf(advice)},${kids.indexOf(info)}`;
  });
  const [table, advice, info] = order.split(",").map(Number);
  assert.equal(advice, (table ?? -2) + 1);
  assert.equal(info, (advice ?? -2) + 1);
  const box = await boxStyle(page);
  assert.equal(box.background, WHITE);
  assert.equal(box.borderWidth, "5px");
  assert.equal(box.borderColor, GOLD);
  assert.equal(await page.locator("#advice").isVisible(), true);
});

test("ring moves do not change an unsplit seat 1 word", async () => {
  await shoe();
  await dealTo(page, "D", "6", "top");
  await dealTo(page, "1", "5", "top");
  await dealTo(page, "1", "4", "top");
  await assertAdvice(page, "DOUBLE");
  await page.keyboard.press("ArrowLeft");
  await assertAdvice(page, "DOUBLE");
  await clickSeat(page, "D");
  await assertAdvice(page, "DOUBLE");
});

test("split lists both piles; the ring does not pick one", async () => {
  // 17b R8 replaces the 17a ring pick. One marked seat (the default, seat 1)
  // shows every pile that has a word, A before B.
  await shoe();
  await pair88("top");
  await split(page);
  await pressRank(page, "3", "top");
  await assertPile(page, "B");
  await assertAdvice(page, "DOUBLE A");
  await page.keyboard.press("ArrowRight");
  await assertPile(page, "A");
  await assertAdvice(page, "DOUBLE A");
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "B");
  await pressRank(page, "2", "top");
  await assertAdvice(page, "DOUBLE A·DOUBLE B");
  await clickSeat(page, "D");
  await assertAdvice(page, "DOUBLE A·DOUBLE B");

  await page.getByRole("button", { name: "NEXT HAND" }).click();
  await pair88("top");
  await split(page);
  await page.keyboard.press("ArrowLeft");
  await assertPile(page, "B");
  await pressRank(page, "3", "top");
  await clickSeat(page, "1");
  await assertPile(page, "A");
  await pressRank(page, "2", "top");
  await assertPile(page, "B");
  await assertAdvice(page, "DOUBLE A·DOUBLE B");
  await clickSeat(page, "2");
  await assertAdvice(page, "DOUBLE A·DOUBLE B");
});

test("seat 1 disabled blanks the box; other seats do not", async () => {
  await shoe();
  await dealTo(page, "D", "6", "top");
  await dealTo(page, "1", "5", "top");
  await dealTo(page, "1", "4", "top");
  await assertAdvice(page, "DOUBLE");
  await page.locator('[data-seat="2"] .seat-round').click({ button: "right" });
  await assertAdvice(page, "DOUBLE");
  await page.locator('[data-seat="1"] .seat-round').click({ button: "right" });
  await assertAdvice(page, "");
  await page.locator('[data-seat="1"] .seat-round').click({ button: "right" });
  await assertAdvice(page, "DOUBLE");
  await clickSeat(page, "1");
  await page.keyboard.press("Space");
  await assertAdvice(page, "");
  await page.locator('[data-seat="1"] .seat-round').click({ button: "right" });
  await assertAdvice(page, "DOUBLE");
});

test("word colours, gold border, empty box height, and no waiting text", async () => {
  await openIdle();
  const emptyHeight = await page.locator("#advice").evaluate((element) => element.getBoundingClientRect().height);
  await page.getByRole("button", { name: "NEW SHOE" }).click();
  const cases: { word: string; deal: () => Promise<void> }[] = [
    {
      word: "HIT",
      deal: async () => {
        await dealTo(page, "D", "2", "top");
        await dealTo(page, "1", "10", "top");
        await dealTo(page, "1", "2", "top");
      },
    },
    {
      word: "STAND",
      deal: async () => {
        await dealTo(page, "D", "6", "pad");
        await dealTo(page, "1", "10", "pad");
        await dealTo(page, "1", "7", "pad");
      },
    },
    {
      word: "DOUBLE",
      deal: async () => {
        await dealTo(page, "D", "6", "top");
        await dealTo(page, "1", "5", "top");
        await dealTo(page, "1", "4", "top");
      },
    },
    {
      word: "SPLIT",
      deal: async () => {
        await pair88("top");
      },
    },
  ];
  for (const item of cases) {
    if ((await adviceText(page)) !== "") {
      await page.getByRole("button", { name: "NEXT HAND" }).click();
    }
    await item.deal();
    await assertAdvice(page, item.word);
    const style = await boxStyle(page);
    assert.equal(style.color, "rgb(0, 0, 0)", item.word);
    assert.equal(style.background, WHITE);
    assert.equal(style.borderWidth, "5px");
    assert.equal(style.borderColor, GOLD);
    // 17b: the word colour sits on the chip, not on the box.
    assert.equal(style.chipClass, `adv-chip adv-${item.word.toLowerCase()}`);
    assert.equal(style.chipColor, WORD_COLOUR[item.word], item.word);
    const height = await page.locator("#advice").evaluate((element) => element.getBoundingClientRect().height);
    assert.ok(Math.abs(height - emptyHeight) < 1, `${item.word} ${height} vs empty ${emptyHeight}`);
  }
  const history = await page.evaluate(() => {
    const read = Reflect.get(globalThis, "readTable");
    if (typeof read !== "function") throw new Error("readTable missing");
    return read() as { type: string; suit?: string }[];
  });
  assert.equal(history.some((event) => event.type === "card_suit_set" && event.suit === "spades"), true);
  assert.equal(history.some((event) => event.type === "card_suit_set" && event.suit !== "spades"), false);
});

test("mobile viewport shows the same word and box", async () => {
  await page.setViewportSize({ width: 380, height: 700 });
  try {
    await shoe();
    await dealTo(page, "D", "6", "top");
    await dealTo(page, "1", "5", "top");
    await dealTo(page, "1", "4", "top");
    await assertAdvice(page, "DOUBLE");
    assert.equal(await page.locator("#advice").isVisible(), true);
    const style = await boxStyle(page);
    assert.equal(style.chipColor, WORD_COLOUR.DOUBLE);
    assert.equal(style.background, WHITE);
    // Issue #45 §4.2: at most 480px the advice border is 4px, not the desktop 5px.
    assert.equal(style.borderWidth, "4px");
    assert.equal(style.borderColor, GOLD);
  } finally {
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

async function boxStyle(page: Page): Promise<{
  color: string;
  background: string;
  borderWidth: string;
  borderColor: string;
  className: string;
  chipClass: string;
  chipColor: string;
}> {
  return page.locator("#advice").evaluate((element) => {
    const style = getComputedStyle(element);
    const chip = element.querySelector(".adv-chip");
    const chipStyle = chip ? getComputedStyle(chip) : null;
    return {
      color: style.color,
      background: style.backgroundColor,
      borderWidth: style.borderTopWidth,
      borderColor: style.borderTopColor,
      className: element.className,
      chipClass: chip?.className ?? "",
      chipColor: chipStyle?.color ?? "",
    };
  });
}

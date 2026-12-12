import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Rank, Suit } from "../src/counting/maps.ts";
import { projectFeltTable } from "../src/read/felt-table.ts";
import type { PlayAdviceEntry } from "../src/read/play-advice.ts";
import { selectAdviceChips, selectAdviceGrid } from "../src/ui/advice-box.ts";
import {
  selectLastCardStrip,
  selectWithdrawTarget,
  type RegisteredCard,
} from "../src/ui/mobile-presentation.ts";
import type { CardSeat, DomainEvent } from "../src/write/events.ts";

/**
 * Slice 18. Pure presentation. Issue #45.
 * Strip target is the withdraw target. The grid sits on the 17b selector.
 * No new command, event, or readmodel.
 */

const root = fileURLToPath(new URL("..", import.meta.url));

function entry(
  seat: PlayAdviceEntry["seat"],
  pile: PlayAdviceEntry["pile"],
  advice: PlayAdviceEntry["advice"],
): PlayAdviceEntry {
  return {
    seat,
    pile,
    card_count: 2,
    advice,
    empty_reason: advice === "" ? "one_card" : "",
    last_card_seq: 1,
  };
}

function shoe(): DomainEvent {
  return { type: "shoe_started", decks: 8 };
}
function seen(rank: Rank, seat: CardSeat): DomainEvent {
  return { type: "card_observed", rank, seat };
}
function painted(suitName: Suit, seat: CardSeat): DomainEvent {
  return { type: "card_suit_set", suit: suitName, seat };
}

test("strip: nothing registered is empty, and a focus with no card stays empty", () => {
  assert.equal(selectWithdrawTarget("observation", null, []), undefined);
  assert.deepEqual(selectLastCardStrip({
    provenance: "observation",
    focus: null,
    registered: [],
    felt: null,
  }), { kind: "empty", nextLabel: null });

  const felt = projectFeltTable([shoe()]);
  const manual = selectLastCardStrip({
    provenance: "manual",
    focus: "3A",
    registered: [{ rank: "K", seat: "1" }],
    felt,
  });
  assert.deepEqual(manual, { kind: "empty", nextLabel: "3A" });
});

test("strip: observation shows the last registered card, face from the felt", () => {
  const events: DomainEvent[] = [
    shoe(),
    seen("5", "1"),
    painted("spades", "1"),
    seen("K", "2"),
    painted("hearts", "2"),
  ];
  const felt = projectFeltTable(events);
  const registered: RegisteredCard[] = [
    { rank: "5", seat: "1" },
    { rank: "K", seat: "2" },
  ];
  assert.deepEqual(selectWithdrawTarget("observation", "3", registered), { rank: "K", seat: "2" });
  assert.deepEqual(selectLastCardStrip({
    provenance: "observation",
    focus: "3",
    registered,
    felt,
  }), {
    kind: "card",
    seatLabel: "2",
    nextLabel: "3",
    rank: "K",
    suit: "hearts",
    symbol: "♥",
    color: "#dc2626",
    painted: "K",
  });
});

test("strip: manual focus shows that pile's last card, not a later registration", () => {
  const events: DomainEvent[] = [
    shoe(),
    seen("5", "1"),
    painted("clubs", "1"),
    seen("9", "1"),
    painted("diamonds", "1"),
    seen("K", "2"),
    painted("spades", "2"),
  ];
  const felt = projectFeltTable(events);
  const registered: RegisteredCard[] = [
    { rank: "5", seat: "1" },
    { rank: "9", seat: "1" },
    { rank: "K", seat: "2" },
  ];
  assert.deepEqual(selectWithdrawTarget("manual", "1", registered), { rank: "9", seat: "1" });
  const strip = selectLastCardStrip({
    provenance: "manual",
    focus: "1",
    registered,
    felt,
  });
  assert.equal(strip.kind, "card");
  if (strip.kind !== "card") return;
  assert.equal(strip.painted, "9");
  assert.equal(strip.symbol, "♦");
  assert.equal(strip.color, "#dc2626");
  assert.equal(strip.seatLabel, "1");
  assert.equal(strip.nextLabel, "1");
});

test("strip: a suit change on the felt repaints the face", () => {
  const registered: RegisteredCard[] = [{ rank: "Q", seat: "D" }];
  const before = projectFeltTable([shoe(), seen("Q", "D"), painted("clubs", "D")]);
  const after = projectFeltTable([shoe(), seen("Q", "D"), painted("hearts", "D")]);
  const clubs = selectLastCardStrip({
    provenance: "observation",
    focus: "1",
    registered,
    felt: before,
  });
  const hearts = selectLastCardStrip({
    provenance: "observation",
    focus: "1",
    registered,
    felt: after,
  });
  assert.equal(clubs.kind === "card" && clubs.symbol, "♣");
  assert.equal(hearts.kind === "card" && hearts.symbol, "♥");
  assert.equal(hearts.kind === "card" && hearts.color, "#dc2626");
});

test("advice grid: blanks, one word, one split seat, four chips, and +N", () => {
  assert.deepEqual(selectAdviceGrid([]), { mode: "blank", shown: [], overflow: 0 });
  assert.deepEqual(selectAdviceGrid(selectAdviceChips([], new Set(["1"]), new Set())), {
    mode: "blank",
    shown: [],
    overflow: 0,
  });

  const one = selectAdviceChips(
    [entry("1", "none", "DOUBLE"), entry("3", "none", "STAND")],
    new Set(["1"]),
    new Set(),
  );
  assert.deepEqual(selectAdviceGrid(one), {
    mode: "single",
    shown: [{ text: "DOUBLE", word: "DOUBLE" }],
    overflow: 0,
  });

  const split = selectAdviceChips(
    [entry("3", "A", "HIT"), entry("3", "B", "STAND"), entry("1", "none", "DOUBLE")],
    new Set(["3"]),
    new Set(),
  );
  assert.deepEqual(split.map((chip) => chip.text), ["HIT A", "STAND B"]);
  assert.equal(selectAdviceGrid(split).mode, "single");
  assert.equal(selectAdviceGrid(split).overflow, 0);

  const four = selectAdviceChips(
    [
      entry("1", "none", "DOUBLE"),
      entry("3", "none", "STAND"),
      entry("5", "none", "SPLIT"),
      entry("7", "none", "HIT"),
    ],
    new Set(["1", "3", "5", "7"]),
    new Set(),
  );
  const grid = selectAdviceGrid(four);
  assert.equal(grid.mode, "grid");
  assert.deepEqual(grid.shown.map((chip) => chip.text), ["1: DOUBLE", "3: STAND", "5: SPLIT", "7: HIT"]);
  assert.equal(grid.overflow, 0);

  const five = selectAdviceChips(
    [
      entry("1", "none", "DOUBLE"),
      entry("2", "none", "STAND"),
      entry("3", "none", "STAND"),
      entry("4", "none", "HIT"),
      entry("5", "none", "SPLIT"),
    ],
    new Set(["1", "2", "3", "4", "5"]),
    new Set(),
  );
  const overflow = selectAdviceGrid(five);
  assert.deepEqual(overflow.shown.map((chip) => chip.text), ["1: DOUBLE", "2: STAND", "3: STAND", "4: HIT"]);
  assert.equal(overflow.overflow, 1);
});

test("built styles.css keeps 3C-3e ungated and the 800px height class", () => {
  execFileSync(process.execPath, ["scripts/build-pages.mjs"], { cwd: root, stdio: "inherit" });
  const css = readFileSync(fileURLToPath(new URL("../dist/styles.css", import.meta.url)), "utf8");
  // Issue #48: the 3C-3e rules are not inside a max-width: 480px gate.
  assert.doesNotMatch(css, /@media\s*\([^)]*max-width\s*:\s*480px/);
  assert.doesNotMatch(css, /\.mobile-only\s*\{\s*display:\s*none/);
  assert.doesNotMatch(css, /\.count-tiles\s*\{\s*display:\s*none/);
  assert.doesNotMatch(css, /\.felt-arc\s*\{\s*display:\s*none/);
  assert.match(css, /@media\s*\(\s*min-height:\s*800px\s*\)/);
  assert.match(css, /#app\s*\{[^}]*max-width:\s*480px/);
  assert.match(css, /\.count-tiles\s*\{\s*display:\s*block/);
});

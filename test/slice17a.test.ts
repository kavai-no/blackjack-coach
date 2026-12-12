import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Rank } from "../src/counting/maps.ts";
import { handleHttp, PLAY_ADVICE_PATH, START_SHOE_PATH } from "../src/http/handle.ts";
import { BASIC_STRATEGY_CHART_TEXT } from "../src/read/basic-strategy-chart.ts";
import {
  projectPlayAdvice,
  type AdviceEvent,
  type AdviceWord,
  type PlayAdvice,
  type PlayAdviceEntry,
} from "../src/read/play-advice.ts";
import { selectAdviceChips } from "../src/ui/advice-box.ts";
import { TABLE_STREAM, createInMemoryEventStore } from "../src/write/in-memory-store.ts";

/**
 * Slice 17a. The chart fixture is issue #41's normative chart, parsed here.
 * The implementation parses its own copy of that text. This file does not
 * import the implementation's parser. Dealer events use seat `D`: that is
 * the seat key slices 1-7 store. The issue writes `dealer` for that seat.
 * `observe-card` rejects the string "dealer" (slice 9).
 */

const fixturePath = fileURLToPath(new URL("./fixtures/advice-17a-chart.txt", import.meta.url));
const UPCARDS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"] as const;
type Col = (typeof UPCARDS)[number];
type Mark = "H" | "S" | "D" | "P";
type Row = Record<Col, Mark>;

const WORD: Record<Mark, Exclude<AdviceWord, "">> = {
  H: "HIT",
  S: "STAND",
  D: "DOUBLE",
  P: "SPLIT",
};

function parseFixture(text: string): { hard: Map<number, Row>; soft: Map<number, Row>; pairs: Map<string, Row> } {
  const hard = new Map<number, Row>();
  const soft = new Map<number, Row>();
  const pairs = new Map<string, Row>();
  for (const line of text.split("\n")) {
    const hardMatch = /^\s*hard\s+(\d+)\s*\|\s*(.+)\s*$/.exec(line);
    const softMatch = /^\s*soft\s+(\d+)\s*\|\s*(.+)\s*$/.exec(line);
    const pairMatch = /^\s*([A0-9]+),([A0-9]+)\s*\|\s*(.+)\s*$/.exec(line);
    const body = hardMatch?.[2] ?? softMatch?.[2] ?? pairMatch?.[3];
    if (!body) continue;
    const tokens = body.trim().split(/\s+/);
    assert.equal(tokens.length, 10, line);
    const row = {} as Row;
    UPCARDS.forEach((up, index) => {
      const token = tokens[index];
      assert.ok(token === "H" || token === "S" || token === "D" || token === "P", token);
      row[up] = token;
    });
    if (hardMatch?.[1]) hard.set(Number(hardMatch[1]), row);
    else if (softMatch?.[1]) soft.set(Number(softMatch[1]), row);
    else if (pairMatch?.[1] && pairMatch[2]) pairs.set(`${pairMatch[1]},${pairMatch[2]}`, row);
  }
  return { hard, soft, pairs };
}

function shoe(): AdviceEvent {
  return { type: "shoe_started", decks: 8 };
}
function seen(rank: Rank, seat: "D" | "1" | "1A" | "1B" | "2" | "3" | "7"): AdviceEvent {
  return { type: "card_observed", rank, seat };
}
function taken(rank: Rank, seat: "D" | "1" | "1A" | "1B"): AdviceEvent {
  return { type: "card_withdrawn", rank, seat };
}
const split1: AdviceEvent = { type: "hand_split", seat: "1" };
const completed: AdviceEvent = { type: "hand_completed" };

function rankOf(n: number): Rank {
  if (n === 10) return "10";
  return String(n) as Rank;
}

function adviceOf(events: readonly AdviceEvent[], pile: "none" | "A" | "B" = "none"): AdviceWord {
  const entry = projectPlayAdvice(events).entries.find((item) => item.pile === pile);
  assert.ok(entry, pile);
  return entry.advice;
}

function unsplit(a: Rank, b: Rank, up: Rank): AdviceWord {
  return adviceOf([shoe(), seen(up, "D"), seen(a, "1"), seen(b, "1")]);
}

function onPile(first: Rank, second: Rank, up: Rank): AdviceWord {
  return adviceOf(
    [shoe(), seen(up, "D"), seen(first, "1"), seen(first, "1"), split1, seen(second, "1A")],
    "A",
  );
}

function three(ranks: readonly Rank[], up: Rank): AdviceWord {
  return adviceOf([shoe(), seen(up, "D"), ...ranks.map((rank) => seen(rank, "1"))]);
}

function upRanks(col: Col): Rank[] {
  return col === "10" ? ["10", "J", "Q", "K"] : [col];
}

test("chart fixture is the issue text the implementation ships", () => {
  const fixture = readFileSync(fixturePath, "utf8");
  assert.equal(BASIC_STRATEGY_CHART_TEXT, fixture);
  assert.match(fixture, /^NORMATIVE CHART, 17a/);
  assert.match(fixture, /NO surrender/);
});

test("every chart cell, the 39 double fallbacks, and the empty box", () => {
  const chart = parseFixture(readFileSync(fixturePath, "utf8"));
  assert.equal(chart.hard.size, 14);
  assert.equal(chart.soft.size, 9);
  assert.equal(chart.pairs.size, 10);

  let cells = 0;
  let doubles = 0;

  for (const [total, row] of chart.hard) {
    for (const col of UPCARDS) {
      const word = WORD[row[col]];
      for (const up of upRanks(col)) {
        if (total === 4) {
          assert.equal(onPile("2", "2", up), word, `hard 4 vs ${up}`);
        } else {
          const low = total <= 12 ? 2 : total === 17 ? 7 : total - 10;
          const high = total - low;
          assert.equal(unsplit(rankOf(low), rankOf(high), up), word, `hard ${total} vs ${up}`);
          if (total === 16) assert.equal(onPile("8", "8", up), word, `pile 8,8 vs ${up}`);
          else if (total <= 12) assert.equal(onPile("2", rankOf(total - 2), up), word, `pile hard ${total} vs ${up}`);
          else assert.equal(onPile(rankOf(total - 10), "10", up), word, `pile hard ${total} vs ${up}`);
        }
      }
      if (row[col] === "D") {
        doubles += 1;
        const ranks: Rank[] =
          total === 9 ? ["2", "3", "4"] : total === 10 ? ["2", "3", "5"] : ["2", "3", "6"];
        assert.equal(three(ranks, col === "A" ? "A" : rankOf(Number(col) || 10)), "HIT", `3+ hard ${total} vs ${col}`);
      }
      cells += 1;
    }
  }

  for (const [total, row] of chart.soft) {
    for (const col of UPCARDS) {
      const word = WORD[row[col]];
      for (const up of upRanks(col)) {
        if (total === 12) {
          assert.equal(onPile("A", "A", up), word, `soft 12 vs ${up}`);
        } else {
          const other = rankOf(total - 11);
          assert.equal(unsplit("A", other, up), word, `soft ${total} vs ${up}`);
          assert.equal(onPile("A", other, up), word, `pile soft ${total} vs ${up}`);
        }
      }
      if (row[col] === "D") {
        doubles += 1;
        const ranks: Rank[] =
          total === 13 ? ["A", "A", "A"] : total === 14 ? ["A", "A", "2"] : ["A", "2", rankOf(total - 13)];
        const expected = total === 18 ? "STAND" : "HIT";
        assert.equal(three(ranks, col === "A" ? "A" : rankOf(Number(col) || 10)), expected, `3+ soft ${total} vs ${col}`);
      }
      cells += 1;
    }
  }

  const pairHands: Record<string, [Rank, Rank]> = {
    "A,A": ["A", "A"],
    "10,10": ["K", "Q"],
    "9,9": ["9", "9"],
    "8,8": ["8", "8"],
    "7,7": ["7", "7"],
    "6,6": ["6", "6"],
    "5,5": ["5", "5"],
    "4,4": ["4", "4"],
    "3,3": ["3", "3"],
    "2,2": ["2", "2"],
  };
  for (const [key, row] of chart.pairs) {
    const hands = pairHands[key];
    assert.ok(hands, key);
    for (const col of UPCARDS) {
      const word = WORD[row[col]];
      for (const up of upRanks(col)) {
        assert.equal(unsplit(hands[0], hands[1], up), word, `${key} vs ${up}`);
      }
      cells += 1;
    }
  }

  assert.equal(cells, 330);
  assert.equal(doubles, 39);
  assert.equal(unsplit("10", "10", "6"), "STAND");
  assert.equal(onPile("10", "10", "6"), "STAND");
  assert.equal(onPile("K", "Q", "A"), "STAND");

  assert.equal(unsplit("A", "2", "5"), "DOUBLE");
  assert.equal(unsplit("A", "4", "4"), "DOUBLE");
  assert.equal(unsplit("10", "6", "9"), "HIT");
  assert.equal(unsplit("10", "6", "10"), "HIT");
  assert.equal(unsplit("10", "6", "A"), "HIT");
  assert.equal(unsplit("10", "5", "10"), "HIT");
  assert.equal(unsplit("4", "6", "10"), "HIT");
  assert.equal(unsplit("4", "6", "A"), "HIT");
  assert.equal(unsplit("5", "6", "A"), "HIT");
  assert.equal(unsplit("5", "5", "6"), "DOUBLE");
  assert.equal(unsplit("5", "5", "10"), "HIT");
  assert.notEqual(unsplit("5", "5", "6"), "SPLIT");
  assert.equal(unsplit("A", "7", "2"), "STAND");
  assert.equal(unsplit("A", "7", "A"), "HIT");
  assert.equal(unsplit("10", "8", "6"), "STAND");
  assert.equal(three(["A", "2", "2", "3"], "6"), "STAND");

  const bust = projectPlayAdvice([shoe(), seen("10", "D"), seen("K", "1"), seen("6", "1"), seen("9", "1")]);
  assert.equal(bust.entries[0]?.advice, "");
  assert.equal(bust.entries[0]?.empty_reason, "bust");
  const twentyOne = projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("4", "1"), seen("6", "1")]);
  assert.equal(twentyOne.entries[0]?.empty_reason, "21");
  const blackjack = projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("K", "1")]);
  assert.equal(blackjack.entries[0]?.empty_reason, "blackjack");
  const one = projectPlayAdvice([shoe(), seen("6", "D"), seen("9", "1")]);
  assert.equal(one.entries[0]?.empty_reason, "one_card");
  const noDealer = projectPlayAdvice([shoe(), seen("5", "1"), seen("4", "1")]);
  assert.equal(noDealer.dealer_upcard, null);
  assert.equal(noDealer.entries[0]?.empty_reason, "nothing_to_advise");
  const twoDealer = projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), seen("3", "D")]);
  assert.equal(twoDealer.entries[0]?.empty_reason, "dealer_has_two");
  // 17b (issue #43): a seat with no cards has no entry. 17a kept a zero-card seat-1 row.
  assert.deepEqual(projectPlayAdvice([]).entries, []);
  assert.deepEqual(projectPlayAdvice([shoe()]).entries, []);
  const cleared = projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), completed]);
  assert.equal(cleared.dealer_card_count, 0);
  assert.deepEqual(cleared.entries, []);
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), completed, shoe()]),
    cleared,
  );

  const dealt = projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")]);
  // Default marks are {1}. Disabling seat 1 blanks. The ring does not change an unsplit word.
  assert.equal(boxText(dealt, true, "2"), "");
  assert.equal(boxText(dealt, true, "1"), "");
  assert.equal(boxText(dealt, false, "7"), "DOUBLE");
});

function boxText(view: PlayAdvice, seat1Disabled: boolean, focus: string | null): string {
  return selectAdviceChips(
    view.entries,
    new Set(["1"]),
    seat1Disabled ? new Set(["1"]) : new Set(),
    focus,
  )
    .map((chip) => chip.text)
    .join(" · ");
}

function entry(
  pile: PlayAdviceEntry["pile"],
  card_count: number,
  advice: AdviceWord,
  empty_reason: PlayAdviceEntry["empty_reason"],
  last_card_seq: number | null,
): PlayAdviceEntry {
  return { seat: "1", pile, card_count, advice, empty_reason, last_card_seq };
}

function expectView(
  dealer_upcard: Rank | null,
  dealer_card_count: number,
  entries: PlayAdviceEntry[],
): PlayAdvice {
  return { dealer_upcard, dealer_card_count, entries };
}

test("advice_5_4_v_6_double", () => {
  const events = [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")];
  assert.deepEqual(
    projectPlayAdvice(events),
    expectView("6", 1, [entry("none", 2, "DOUBLE", "", 4)]),
  );
  const store = createInMemoryEventStore();
  store.append(TABLE_STREAM, events);
  const response = handleHttp(store, { method: "GET", path: PLAY_ADVICE_PATH });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, projectPlayAdvice(store.read(TABLE_STREAM)));
  assert.deepEqual(response.body, projectPlayAdvice(events));
  assert.equal(START_SHOE_PATH, "/commands/start-shoe");
});

test("advice_8_8_v_6_split", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("8", "1"), seen("8", "1")]),
    expectView("6", 1, [entry("none", 2, "SPLIT", "", 4)]),
  );
});

test("advice_three_cards_double_cell_falls_back_to_hit", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("2", "1"), seen("3", "1"), seen("4", "1")]),
    expectView("6", 1, [entry("none", 3, "HIT", "", 5)]),
  );
});

test("advice_bust_is_empty", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("10", "D"), seen("K", "1"), seen("6", "1"), seen("9", "1")]),
    expectView("10", 1, [entry("none", 3, "", "bust", 5)]),
  );
});

test("advice_blackjack_is_empty", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("K", "1")]),
    expectView("6", 1, [entry("none", 2, "", "blackjack", 4)]),
  );
});

test("advice_dealer_second_card_empties_every_entry", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), seen("3", "D")]),
    expectView("6", 2, [entry("none", 2, "", "dealer_has_two", 4)]),
  );
});

test("advice_hand_split_two_one_card_piles_empty", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("8", "1"), seen("8", "1"), split1]),
    expectView("6", 1, [entry("A", 1, "", "one_card", null), entry("B", 1, "", "one_card", null)]),
  );
});

test("advice_split_pile_a_second_card_gets_word_b_stays_empty", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("8", "1"), seen("8", "1"), split1, seen("3", "1A")]),
    expectView("6", 1, [entry("A", 2, "DOUBLE", "", 6), entry("B", 1, "", "one_card", null)]),
  );
});

test("advice_pair_on_split_pile_is_plain_total_stand", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("8", "1"), seen("8", "1"), split1, seen("8", "1B")]),
    expectView("6", 1, [entry("A", 1, "", "one_card", null), entry("B", 2, "STAND", "", 6)]),
  );
});

test("advice_withdraw_recomputes", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("10", "D"),
      seen("K", "1"),
      seen("6", "1"),
      seen("9", "1"),
      taken("9", "1"),
    ]),
    expectView("10", 1, [entry("none", 2, "HIT", "", 4)]),
  );
});

test("advice_dealer_has_two_wins_over_bust", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("10", "D"),
      seen("K", "1"),
      seen("6", "1"),
      seen("9", "1"),
      seen("3", "D"),
    ]),
    expectView("10", 2, [entry("none", 3, "", "dealer_has_two", 5)]),
  );
});

test("advice_zero_card_entry_while_dealer_has_two", () => {
  // 17b: no player cards means no entry. Dealer fields stay.
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("3", "D")]),
    expectView("6", 2, []),
  );
});

test("advice_21_on_split_pile_is_21_not_blackjack", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("10", "1"), seen("10", "1"), split1, seen("A", "1A")]),
    expectView("6", 1, [entry("A", 2, "", "21", 6), entry("B", 1, "", "one_card", null)]),
  );
});

test("advice_three_card_21_is_21_not_blackjack", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("4", "1"), seen("6", "1")]),
    expectView("6", 1, [entry("none", 3, "", "21", 5)]),
  );
});

test("advice_both_piles_non_null_latest_card_has_highest_seq", () => {
  const view = projectPlayAdvice([
    shoe(),
    seen("6", "D"),
    seen("8", "1"),
    seen("8", "1"),
    split1,
    seen("3", "1A"),
    seen("2", "1B"),
  ]);
  assert.deepEqual(
    view,
    expectView("6", 1, [entry("A", 2, "DOUBLE", "", 6), entry("B", 2, "DOUBLE", "", 7)]),
  );
  assert.equal(boxText(view, false, "2"), "DOUBLE A · DOUBLE B");
  assert.equal(boxText(view, false, "D"), "DOUBLE A · DOUBLE B");
  assert.equal(boxText(view, false, "1A"), "DOUBLE A · DOUBLE B");
  assert.equal(boxText(view, false, "1B"), "DOUBLE A · DOUBLE B");
  assert.ok((view.entries[0]?.last_card_seq ?? 0) < (view.entries[1]?.last_card_seq ?? 0));
});

test("advice_withdraw_on_split_pile_recomputes", () => {
  const before = projectPlayAdvice([
    shoe(),
    seen("6", "D"),
    seen("8", "1"),
    seen("8", "1"),
    split1,
    seen("3", "1A"),
    seen("2", "1A"),
  ]);
  // 8+3+2 is hard 13 vs 6, which the chart stands.
  assert.equal(before.entries[0]?.advice, "STAND");
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("8", "1"),
      seen("8", "1"),
      split1,
      seen("3", "1A"),
      seen("2", "1A"),
      taken("2", "1A"),
    ]),
    expectView("6", 1, [entry("A", 2, "DOUBLE", "", 6), entry("B", 1, "", "one_card", null)]),
  );
});

test("advice_withdraw_back_to_split_card_last_card_seq_null", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("8", "1"),
      seen("8", "1"),
      split1,
      seen("3", "1A"),
      taken("3", "1A"),
    ]),
    expectView("6", 1, [entry("A", 1, "", "one_card", null), entry("B", 1, "", "one_card", null)]),
  );
});

test("advice_dealer_card_only_seat_has_no_card", () => {
  // 17b: dealer alone does not invent a zero-card seat-1 entry.
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D")]),
    expectView("6", 1, []),
  );
});

test("advice_one_card_on_seat_one_is_empty", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("9", "1")]),
    expectView("6", 1, [entry("none", 1, "", "one_card", 3)]),
  );
});

test("advice_seat_one_cards_but_no_dealer_card", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("5", "1"), seen("4", "1")]),
    expectView(null, 0, [entry("none", 2, "", "nothing_to_advise", 3)]),
  );
});

test("advice_two_cards_hit", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("2", "D"), seen("10", "1"), seen("2", "1")]),
    expectView("2", 1, [entry("none", 2, "HIT", "", 4)]),
  );
});

test("advice_two_cards_stand", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("10", "1"), seen("7", "1")]),
    expectView("6", 1, [entry("none", 2, "STAND", "", 4)]),
  );
});

test("advice_soft_18_three_cards_stand", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("2", "1"), seen("5", "1")]),
    expectView("6", 1, [entry("none", 3, "STAND", "", 5)]),
  );
});

test("advice_ace_ace_split", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("A", "1"), seen("A", "1")]),
    expectView("6", 1, [entry("none", 2, "SPLIT", "", 4)]),
  );
});

test("advice_dealer_withdraw_back_to_one_card_gives_word", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "D"),
      taken("10", "D"),
    ]),
    expectView("6", 1, [entry("none", 2, "DOUBLE", "", 4)]),
  );
});

test("advice_cards_on_other_seats_change_nothing", () => {
  // 17b: each seat with cards has its own entry. Seat 1's word is unchanged.
  // Seats 2, 3 and 7 hold one card, so those entries are empty (one_card).
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("10", "2"),
      seen("5", "1"),
      seen("K", "3"),
      seen("4", "1"),
      seen("9", "7"),
    ]),
    expectView("6", 1, [
      entry("none", 2, "DOUBLE", "", 6),
      { seat: "2", pile: "none", card_count: 1, advice: "", empty_reason: "one_card", last_card_seq: 3 },
      { seat: "3", pile: "none", card_count: 1, advice: "", empty_reason: "one_card", last_card_seq: 5 },
      { seat: "7", pile: "none", card_count: 1, advice: "", empty_reason: "one_card", last_card_seq: 7 },
    ]),
  );
});

test("advice_hand_completed_clears", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), completed]),
    expectView(null, 0, []),
  );
});

test("advice_shoe_started_clears", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), completed, shoe()]),
    expectView(null, 0, []),
  );
});

test("card_suit_set does not change the word and last_card_seq stays ordered", () => {
  const withSuits: AdviceEvent[] = [
    shoe(),
    seen("6", "D"),
    { type: "card_suit_set", suit: "spades", seat: "D" },
    seen("5", "1"),
    { type: "card_suit_set", suit: "hearts", seat: "1" },
    seen("4", "1"),
    { type: "card_suit_set", suit: "clubs", seat: "1" },
  ];
  const view = projectPlayAdvice(withSuits);
  assert.equal(view.entries[0]?.advice, "DOUBLE");
  assert.equal(view.entries[0]?.last_card_seq, 6);
  assert.ok((view.entries[0]?.last_card_seq ?? 0) > 4);
});

test("UI pick: unsplit ignores the ring, split lists both piles, disabled blanks", () => {
  // 17b R8: default marks are {1}. An unsplit seat 1 is the plain word.
  // A split seat 1 lists both piles that have a word, A before B. The ring
  // no longer picks one pile. Issue #43 replaces the 17a ring pick.
  const unsplitView = projectPlayAdvice([shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")]);
  assert.equal(boxText(unsplitView, false, "1"), "DOUBLE");
  assert.equal(boxText(unsplitView, false, "D"), "DOUBLE");
  assert.equal(boxText(unsplitView, false, null), "DOUBLE");
  assert.equal(boxText(unsplitView, true, "1"), "");

  const splitView = projectPlayAdvice([
    shoe(),
    seen("6", "D"),
    seen("8", "1"),
    seen("8", "1"),
    split1,
    seen("3", "1A"),
    seen("9", "1B"),
  ]);
  assert.equal(boxText(splitView, false, "1A"), "DOUBLE A · STAND B");
  assert.equal(boxText(splitView, false, "1B"), "DOUBLE A · STAND B");
  assert.equal(boxText(splitView, false, "7"), "DOUBLE A · STAND B");
  assert.equal(boxText(splitView, true, "1A"), "");

  const freshSplit = projectPlayAdvice([shoe(), seen("6", "D"), seen("8", "1"), seen("8", "1"), split1]);
  assert.equal(boxText(freshSplit, false, "2"), "");
  assert.equal(boxText(freshSplit, false, "1A"), "");

  const flipped = projectPlayAdvice([
    shoe(),
    seen("6", "D"),
    seen("8", "1"),
    seen("8", "1"),
    split1,
    seen("3", "1B"),
    seen("2", "1A"),
  ]);
  assert.equal(boxText(flipped, false, "D"), "DOUBLE A · DOUBLE B");
  assert.equal(boxText(flipped, false, "1B"), "DOUBLE A · DOUBLE B");
});

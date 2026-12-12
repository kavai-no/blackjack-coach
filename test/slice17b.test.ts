import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Rank } from "../src/counting/maps.ts";
import { handleHttp, PLAY_ADVICE_PATH } from "../src/http/handle.ts";
import {
  projectPlayAdvice,
  type AdviceEvent,
  type AdviceWord,
  type PlayAdviceEntry,
} from "../src/read/play-advice.ts";
import { selectAdviceChips } from "../src/ui/advice-box.ts";
import { createNewShoeShell, type NewShoeShell } from "../src/ui/new-shoe-shell.ts";
import {
  initialMarkState,
  playingHeaderLook,
  reducePlayingMarks,
  type MarkAction,
} from "../src/ui/playing-seats.ts";
import { presentNewShoeFragment } from "../src/pages/new-shoe-page.ts";
import type { CardSeat, PlayerSeat } from "../src/write/events.ts";
import { PLAYER_SEATS } from "../src/write/events.ts";
import { TABLE_STREAM, createInMemoryEventStore } from "../src/write/in-memory-store.ts";

/**
 * Slice 17b. Issue #43. The chart fixture is the 17a normative chart.
 * Dealer events use seat `D` (the shipped seat). The issue writes `dealer`.
 * Playing-seat marks are UI-only. 17b drops the zero-card seat-1 entry and
 * the ring-based pile pick (R8).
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
function seen(rank: Rank, seat: CardSeat): AdviceEvent {
  return { type: "card_observed", rank, seat };
}
function taken(rank: Rank, seat: CardSeat): AdviceEvent {
  return { type: "card_withdrawn", rank, seat };
}
function split(seat: PlayerSeat): AdviceEvent {
  return { type: "hand_split", seat };
}
const completed: AdviceEvent = { type: "hand_completed" };

function rankOf(n: number): Rank {
  if (n === 10) return "10";
  return String(n) as Rank;
}

function pileOf(seat: PlayerSeat, hand: "A" | "B"): CardSeat {
  return `${seat}${hand}` as CardSeat;
}

function wordAt(
  events: readonly AdviceEvent[],
  seat: PlayerSeat,
  pile: PlayAdviceEntry["pile"] = "none",
): AdviceWord {
  const entry = projectPlayAdvice(events).entries.find((item) => item.seat === seat && item.pile === pile);
  assert.ok(entry, `${seat} ${pile}`);
  return entry.advice;
}

test("seats_three_players_each_get_own_entry", () => {
  const events = [
    shoe(),
    seen("6", "D"),
    seen("5", "1"),
    seen("4", "1"),
    seen("10", "3"),
    seen("2", "3"),
    seen("8", "5"),
    seen("8", "5"),
  ];
  assert.deepEqual(projectPlayAdvice(events), {
    dealer_upcard: "6",
    dealer_card_count: 1,
    entries: [
      row("1", "none", 2, "DOUBLE", "", 4),
      row("3", "none", 2, "STAND", "", 6),
      row("5", "none", 2, "SPLIT", "", 8),
    ],
  });
  const store = createInMemoryEventStore();
  store.append(TABLE_STREAM, events);
  const response = handleHttp(store, { method: "GET", path: PLAY_ADVICE_PATH });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, projectPlayAdvice(store.read(TABLE_STREAM)));
});

test("seats_only_seats_with_cards_have_entries", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("6", "D"), seen("9", "4"), seen("2", "4")]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [row("4", "none", 2, "DOUBLE", "", 4)],
    },
  );
});

test("seats_split_seat_three_gives_pile_entries_a_and_b", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("3", pileOf("3", "A")),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [
        row("3", "A", 2, "DOUBLE", "", 6),
        row("3", "B", 1, "", "one_card", null),
      ],
    },
  );
});

test("seats_split_on_two_seats_orders_piles_per_seat", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("8", "1"),
      seen("8", "1"),
      split("1"),
      seen("3", pileOf("1", "A")),
      seen("10", pileOf("1", "B")),
      seen("9", "3"),
      seen("9", "3"),
      split("3"),
      seen("2", pileOf("3", "A")),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [
        row("1", "A", 2, "DOUBLE", "", 6),
        row("1", "B", 2, "STAND", "", 7),
        row("3", "A", 2, "DOUBLE", "", 11),
        row("3", "B", 1, "", "one_card", null),
      ],
    },
  );
});

test("seats_bust_21_blackjack_empty_per_seat", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "2"),
      seen("6", "2"),
      seen("K", "2"),
      seen("A", "4"),
      seen("K", "4"),
      seen("5", "6"),
      seen("4", "6"),
      seen("2", "6"),
      seen("10", "6"),
      seen("10", "7"),
      seen("2", "7"),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [
        row("1", "none", 2, "DOUBLE", "", 4),
        row("2", "none", 3, "", "bust", 7),
        row("4", "none", 2, "", "blackjack", 9),
        row("6", "none", 4, "", "21", 13),
        row("7", "none", 2, "STAND", "", 15),
      ],
    },
  );
});

test("seats_dealer_second_card_empties_every_seat", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "3"),
      seen("2", "3"),
      seen("10", "D"),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 2,
      entries: [
        row("1", "none", 2, "", "dealer_has_two", 4),
        row("3", "none", 2, "", "dealer_has_two", 6),
      ],
    },
  );
});

test("seats_no_dealer_card_nothing_to_advise", () => {
  assert.deepEqual(
    projectPlayAdvice([shoe(), seen("5", "1"), seen("4", "1"), seen("10", "3"), seen("2", "3")]),
    {
      dealer_upcard: null,
      dealer_card_count: 0,
      entries: [
        row("1", "none", 2, "", "nothing_to_advise", 3),
        row("3", "none", 2, "", "nothing_to_advise", 5),
      ],
    },
  );
});

test("seats_withdraw_recomputes_seat_three", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "3"),
      seen("4", "3"),
      seen("2", "3"),
      taken("2", "3"),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [row("3", "none", 2, "DOUBLE", "", 4)],
    },
  );
});

test("seats_pair_on_pile_of_seat_three_is_plain_total", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("8", pileOf("3", "A")),
    ]),
    {
      dealer_upcard: "6",
      dealer_card_count: 1,
      entries: [
        row("3", "A", 2, "STAND", "", 6),
        row("3", "B", 1, "", "one_card", null),
      ],
    },
  );
});

test("seats_split_seat_three_both_piles_latest_card_seq", () => {
  const view = projectPlayAdvice([
    shoe(),
    seen("6", "D"),
    seen("8", "3"),
    seen("8", "3"),
    split("3"),
    seen("10", pileOf("3", "B")),
    seen("3", pileOf("3", "A")),
  ]);
  assert.deepEqual(view, {
    dealer_upcard: "6",
    dealer_card_count: 1,
    entries: [
      row("3", "A", 2, "DOUBLE", "", 7),
      row("3", "B", 2, "STAND", "", 6),
    ],
  });
  assert.ok((view.entries[0]?.last_card_seq ?? 0) > (view.entries[1]?.last_card_seq ?? 0));
});

test("seats_hand_completed_clears", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "3"),
      seen("2", "3"),
      completed,
    ]),
    { dealer_upcard: null, dealer_card_count: 0, entries: [] },
  );
});

test("seats_shoe_started_clears", () => {
  assert.deepEqual(
    projectPlayAdvice([
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "3"),
      seen("2", "3"),
      completed,
      shoe(),
    ]),
    { dealer_upcard: null, dealer_card_count: 0, entries: [] },
  );
});

test("every chart cell on every seat 1-7", () => {
  const chart = parseFixture(readFileSync(fixturePath, "utf8"));
  assert.equal(chart.hard.size, 14);
  assert.equal(chart.soft.size, 9);
  assert.equal(chart.pairs.size, 10);
  for (const seat of PLAYER_SEATS) {
    let cells = 0;
    let doubles = 0;
    const unsplit = (a: Rank, b: Rank, up: Rank) =>
      wordAt([shoe(), seen(up, "D"), seen(a, seat), seen(b, seat)], seat);
    const onPile = (first: Rank, second: Rank, up: Rank) =>
      wordAt(
        [shoe(), seen(up, "D"), seen(first, seat), seen(first, seat), split(seat), seen(second, pileOf(seat, "A"))],
        seat,
        "A",
      );
    const three = (ranks: readonly Rank[], up: Rank) =>
      wordAt([shoe(), seen(up, "D"), ...ranks.map((rank) => seen(rank, seat))], seat);

    for (const [total, line] of chart.hard) {
      for (const col of UPCARDS) {
        const word = WORD[line[col]];
        for (const up of upRanks(col)) {
          if (total === 4) {
            assert.equal(onPile("2", "2", up), word, `${seat} hard 4 vs ${up}`);
          } else {
            const low = total <= 12 ? 2 : total === 17 ? 7 : total - 10;
            const high = total - low;
            assert.equal(unsplit(rankOf(low), rankOf(high), up), word, `${seat} hard ${total} vs ${up}`);
            if (total === 16) assert.equal(onPile("8", "8", up), word, `${seat} pile 8,8 vs ${up}`);
            else if (total <= 12) assert.equal(onPile("2", rankOf(total - 2), up), word, `${seat} pile hard ${total} vs ${up}`);
            else assert.equal(onPile(rankOf(total - 10), "10", up), word, `${seat} pile hard ${total} vs ${up}`);
          }
        }
        if (line[col] === "D") {
          doubles += 1;
          const ranks: Rank[] =
            total === 9 ? ["2", "3", "4"] : total === 10 ? ["2", "3", "5"] : ["2", "3", "6"];
          assert.equal(three(ranks, col === "A" ? "A" : rankOf(Number(col) || 10)), "HIT", `${seat} 3+ hard ${total} vs ${col}`);
        }
        cells += 1;
      }
    }

    for (const [total, line] of chart.soft) {
      for (const col of UPCARDS) {
        const word = WORD[line[col]];
        for (const up of upRanks(col)) {
          if (total === 12) {
            assert.equal(onPile("A", "A", up), word, `${seat} soft 12 vs ${up}`);
          } else {
            const other = rankOf(total - 11);
            assert.equal(unsplit("A", other, up), word, `${seat} soft ${total} vs ${up}`);
            assert.equal(onPile("A", other, up), word, `${seat} pile soft ${total} vs ${up}`);
          }
        }
        if (line[col] === "D") {
          doubles += 1;
          const ranks: Rank[] =
            total === 13 ? ["A", "A", "A"] : total === 14 ? ["A", "A", "2"] : ["A", "2", rankOf(total - 13)];
          const expected = total === 18 ? "STAND" : "HIT";
          assert.equal(three(ranks, col === "A" ? "A" : rankOf(Number(col) || 10)), expected, `${seat} 3+ soft ${total} vs ${col}`);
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
    for (const [key, line] of chart.pairs) {
      const hands = pairHands[key];
      assert.ok(hands, key);
      for (const col of UPCARDS) {
        const word = WORD[line[col]];
        for (const up of upRanks(col)) {
          assert.equal(unsplit(hands[0], hands[1], up), word, `${seat} ${key} vs ${up}`);
        }
        cells += 1;
      }
    }
    assert.equal(cells, 330, seat);
    assert.equal(doubles, 39, seat);
  }
});

function upRanks(col: Col): Rank[] {
  return col === "10" ? ["10", "J", "Q", "K"] : [col];
}

function row(
  seat: PlayerSeat,
  pile: PlayAdviceEntry["pile"],
  card_count: number,
  advice: AdviceWord,
  empty_reason: PlayAdviceEntry["empty_reason"],
  last_card_seq: number | null,
): PlayAdviceEntry {
  return { seat, pile, card_count, advice, empty_reason, last_card_seq };
}

type Gesture =
  | { type: "double_click"; seat: string }
  | { type: "touchend"; seat: string; at: number }
  | { type: "next_hand" }
  | { type: "new_shoe" }
  | { type: "reload" };

const handA = [
  shoe(),
  seen("6", "D"),
  seen("5", "1"),
  seen("4", "1"),
  seen("10", "3"),
  seen("2", "3"),
];
const handB = [
  shoe(),
  seen("6", "D"),
  seen("5", "1"),
  seen("4", "1"),
  seen("10", "3"),
  seen("2", "3"),
  completed,
  shoe(),
  seen("7", "D"),
  seen("10", "1"),
  seen("2", "1"),
  seen("10", "3"),
  seen("8", "3"),
];

const rows: {
  name: string;
  events: AdviceEvent[];
  gestures: Gesture[];
  disabled: string[];
  marks: string[];
  chips: string[];
  green: string[];
  grey: string[];
}[] = [
  {
    name: "box_default_seat_one_is_playing_single_word",
    events: [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")],
    gestures: [],
    disabled: [],
    marks: ["1"],
    chips: ["DOUBLE"],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_idle_page_seat_one_marked_blank",
    events: [],
    gestures: [],
    disabled: [],
    marks: ["1"],
    chips: [],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_double_click_second_seat_marks_it_and_labels_entries",
    events: handA,
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_double_click_marked_seat_unmarks_back_to_single_word",
    events: handA,
    gestures: [
      { type: "double_click", seat: "3" },
      { type: "double_click", seat: "3" },
    ],
    disabled: [],
    marks: ["1"],
    chips: ["DOUBLE"],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_unmark_last_playing_seat_gives_zero_and_blank",
    events: handA,
    gestures: [{ type: "double_click", seat: "1" }],
    disabled: [],
    marks: [],
    chips: [],
    green: [],
    grey: [],
  },
  {
    name: "box_zero_playing_then_mark_another_seat_shows_clean_word",
    events: handA,
    gestures: [
      { type: "double_click", seat: "1" },
      { type: "double_click", seat: "3" },
    ],
    disabled: [],
    marks: ["3"],
    chips: ["STAND"],
    green: ["3"],
    grey: [],
  },
  {
    name: "box_dealer_double_click_ignored",
    events: handA,
    gestures: [{ type: "double_click", seat: "D" }],
    disabled: [],
    marks: ["1"],
    chips: ["DOUBLE"],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_double_tap_under_300ms_marks_like_double_click",
    events: handA,
    gestures: [
      { type: "touchend", seat: "3", at: 1_000 },
      { type: "touchend", seat: "3", at: 1_250 },
    ],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_two_slow_taps_only_move_focus",
    events: handA,
    gestures: [
      { type: "touchend", seat: "3", at: 1_000 },
      { type: "touchend", seat: "3", at: 1_400 },
    ],
    disabled: [],
    marks: ["1"],
    chips: ["DOUBLE"],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_next_hand_keeps_playing_seats",
    events: [
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      completed,
      seen("7", "D"),
      seen("10", "1"),
      seen("2", "1"),
      seen("10", "3"),
      seen("8", "3"),
    ],
    gestures: [{ type: "double_click", seat: "3" }, { type: "next_hand" }],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: HIT", "3: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_new_shoe_keeps_playing_seats_including_unmarked_seat_one",
    events: handB,
    gestures: [
      { type: "double_click", seat: "3" },
      { type: "double_click", seat: "1" },
      { type: "new_shoe" },
    ],
    disabled: [],
    marks: ["3"],
    chips: ["STAND"],
    green: ["3"],
    grey: [],
  },
  {
    name: "box_page_reload_resets_to_seat_one",
    events: [shoe()],
    gestures: [
      { type: "double_click", seat: "1" },
      { type: "double_click", seat: "3" },
      { type: "double_click", seat: "5" },
      { type: "reload" },
    ],
    disabled: [],
    marks: ["1"],
    chips: [],
    green: ["1"],
    grey: [],
  },
  {
    name: "box_disabled_playing_seat_is_grey_and_skipped",
    events: handA,
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: ["3"],
    marks: ["1", "3"],
    chips: ["1: DOUBLE"],
    green: ["1"],
    grey: ["3"],
  },
  {
    name: "box_reenabled_playing_seat_is_green_and_advised_again",
    events: handA,
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_only_playing_seat_disabled_gives_blank",
    events: [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")],
    gestures: [],
    disabled: ["1"],
    marks: ["1"],
    chips: [],
    green: [],
    grey: ["1"],
  },
  {
    name: "box_double_click_on_disabled_seat_toggles_mark_focus_goes_next_active",
    events: [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")],
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: ["3"],
    marks: ["1", "3"],
    chips: ["1: DOUBLE"],
    green: ["1"],
    grey: ["3"],
  },
  {
    name: "box_two_playing_seats_split_piles_listed_a_before_b",
    events: [
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("3", pileOf("3", "A")),
      seen("10", pileOf("3", "B")),
    ],
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3A: DOUBLE", "3B: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_two_playing_seats_one_card_pile_omitted",
    events: [
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("3", pileOf("3", "A")),
    ],
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3A: DOUBLE"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_single_playing_seat_split_lists_both_piles_ring_on_pile",
    events: [
      shoe(),
      seen("6", "D"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("10", pileOf("3", "B")),
      seen("3", pileOf("3", "A")),
    ],
    gestures: [
      { type: "double_click", seat: "1" },
      { type: "double_click", seat: "3" },
    ],
    disabled: [],
    marks: ["3"],
    chips: ["DOUBLE A", "STAND B"],
    green: ["3"],
    grey: [],
  },
  {
    name: "box_single_playing_seat_split_lists_both_piles_ring_elsewhere",
    events: [
      shoe(),
      seen("6", "D"),
      seen("8", "3"),
      seen("8", "3"),
      split("3"),
      seen("10", pileOf("3", "B")),
      seen("3", pileOf("3", "A")),
    ],
    gestures: [
      { type: "double_click", seat: "1" },
      { type: "double_click", seat: "3" },
    ],
    disabled: [],
    marks: ["3"],
    chips: ["DOUBLE A", "STAND B"],
    green: ["3"],
    grey: [],
  },
  {
    name: "box_single_playing_seat_other_than_one_gets_clean_word",
    events: [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1"), seen("10", "4"), seen("2", "4")],
    gestures: [
      { type: "double_click", seat: "4" },
      { type: "double_click", seat: "1" },
    ],
    disabled: [],
    marks: ["4"],
    chips: ["STAND"],
    green: ["4"],
    grey: [],
  },
  {
    name: "box_blank_entries_are_skipped_per_playing_seat",
    events: [
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "2"),
      seen("6", "2"),
      seen("K", "2"),
      seen("A", "4"),
      seen("K", "4"),
      seen("5", "6"),
      seen("4", "6"),
      seen("2", "6"),
      seen("10", "6"),
      seen("10", "7"),
      seen("2", "7"),
    ],
    gestures: ["2", "4", "6", "7"].map((seat) => ({ type: "double_click" as const, seat })),
    disabled: [],
    marks: ["1", "2", "4", "6", "7"],
    chips: ["1: DOUBLE", "7: STAND"],
    green: ["1", "2", "4", "6", "7"],
    grey: [],
  },
  {
    name: "box_dealer_second_card_blanks_every_playing_seat",
    events: [...handA, seen("10", "D")],
    gestures: [{ type: "double_click", seat: "3" }],
    disabled: [],
    marks: ["1", "3"],
    chips: [],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_marked_seat_without_cards_is_skipped",
    events: [shoe(), seen("6", "D"), seen("5", "1"), seen("4", "1")],
    gestures: [{ type: "double_click", seat: "5" }],
    disabled: [],
    marks: ["1", "5"],
    chips: ["1: DOUBLE"],
    green: ["1", "5"],
    grey: [],
  },
  {
    name: "box_playing_seats_listed_in_seat_order_not_toggle_order",
    events: [
      shoe(),
      seen("6", "D"),
      seen("10", "2"),
      seen("2", "2"),
      seen("5", "5"),
      seen("4", "5"),
      seen("8", "7"),
      seen("8", "7"),
    ],
    gestures: ["1", "7", "2", "5"].map((seat) => ({ type: "double_click" as const, seat })),
    disabled: [],
    marks: ["2", "5", "7"],
    chips: ["2: STAND", "5: DOUBLE", "7: SPLIT"],
    green: ["2", "5", "7"],
    grey: [],
  },
  {
    name: "box_new_shoe_clears_disabled_so_playing_seat_is_green_again",
    events: [
      ...handA,
      completed,
      shoe(),
      seen("6", "D"),
      seen("5", "1"),
      seen("4", "1"),
      seen("10", "3"),
      seen("2", "3"),
    ],
    gestures: [
      { type: "double_click", seat: "3" },
      { type: "new_shoe" },
    ],
    disabled: [],
    marks: ["1", "3"],
    chips: ["1: DOUBLE", "3: STAND"],
    green: ["1", "3"],
    grey: [],
  },
  {
    name: "box_next_hand_keeps_disabled_playing_seat_grey",
    events: [
      shoe(),
      seen("6", "D"),
      completed,
      seen("7", "D"),
      seen("10", "1"),
      seen("2", "1"),
      seen("10", "3"),
      seen("8", "3"),
    ],
    gestures: [{ type: "double_click", seat: "3" }, { type: "next_hand" }],
    disabled: ["3"],
    marks: ["1", "3"],
    chips: ["1: HIT"],
    green: ["1"],
    grey: ["3"],
  },
];

for (const item of rows) {
  test(item.name, () => {
    let state = initialMarkState();
    for (const gesture of item.gestures) state = reducePlayingMarks(state, gesture);
    assert.deepEqual([...state.marks].sort(), [...item.marks].sort(), item.name);
    const disabled = new Set(item.disabled);
    const entries = projectPlayAdvice(item.events).entries;
    for (const focus of [null, "D", "3B", "2"]) {
      assert.deepEqual(
        selectAdviceChips(entries, state.marks, disabled, focus).map((chip) => chip.text),
        item.chips,
        `${item.name} ${focus}`,
      );
    }
    for (const seat of ["1", "2", "3", "4", "5", "6", "7"]) {
      const look = playingHeaderLook(seat, state.marks, disabled);
      if (item.grey.includes(seat)) assert.equal(look, "grey", seat);
      else if (item.green.includes(seat)) assert.equal(look, "green", seat);
      else assert.equal(look, "plain", seat);
    }
  });
}

test("128 marked subsets against an independent selector oracle", () => {
  const entries: PlayAdviceEntry[] = [
    row("1", "none", 2, "DOUBLE", "", 1),
    row("2", "A", 2, "HIT", "", 2),
    row("2", "B", 1, "", "one_card", null),
    row("3", "A", 2, "STAND", "", 3),
    row("3", "B", 2, "DOUBLE", "", 4),
    row("4", "none", 3, "", "bust", 5),
    row("6", "none", 2, "HIT", "", 6),
    row("7", "A", 2, "STAND", "", 7),
    row("7", "B", 2, "HIT", "", 8),
  ];
  const seats = ["1", "2", "3", "4", "5", "6", "7"];
  for (let mask = 0; mask < 128; mask += 1) {
    const marked = new Set(seats.filter((_, index) => (mask & (1 << index)) !== 0));
    const disabledCases: string[][] = [
      [],
      ...seats.map((seat) => [seat]),
      [...marked],
    ];
    const focuses = ["D", "2", marked.has("3") ? "3A" : "1A"];
    for (const off of disabledCases) {
      const disabled = new Set(off);
      const expected = oracle(entries, marked, disabled);
      for (const focus of focuses) {
        assert.deepEqual(
          selectAdviceChips(entries, marked, disabled, focus).map((chip) => chip.text),
          expected,
          `M=${[...marked].join("")} D=${off.join("")} F=${focus}`,
        );
      }
    }
  }
});

/**
 * Written from the issue #43 selector rules, not from selectAdviceChips.
 * Zero marks: blank. One mark: that seat disabled is blank; unsplit is the
 * bare word; split is `WORD A` then `WORD B` for piles that have a word.
 * Two or more marks: labelled chips in entry order, disabled seats skipped.
 */
function oracle(
  entries: readonly PlayAdviceEntry[],
  marked: ReadonlySet<string>,
  disabled: ReadonlySet<string>,
): string[] {
  const marks = ["1", "2", "3", "4", "5", "6", "7"].filter((seat) => marked.has(seat));
  if (marks.length === 0) return [];
  if (marks.length === 1) {
    const only = marks[0] ?? "";
    if (disabled.has(only)) return [];
    const owned = entries.filter((entry) => entry.seat === only);
    const piles = owned.filter((entry) => entry.pile === "A" || entry.pile === "B");
    if (piles.length === 0) {
      const open = owned.find((entry) => entry.pile === "none" && entry.advice !== "");
      return open ? [open.advice] : [];
    }
    const texts: string[] = [];
    for (const pile of ["A", "B"] as const) {
      const open = owned.find((entry) => entry.pile === pile && entry.advice !== "");
      if (open) texts.push(`${open.advice} ${pile}`);
    }
    return texts;
  }
  const texts: string[] = [];
  for (const entry of entries) {
    if (entry.advice === "") continue;
    if (!marked.has(entry.seat)) continue;
    if (disabled.has(entry.seat)) continue;
    texts.push(`${entry.pile === "none" ? entry.seat : entry.seat + entry.pile}: ${entry.advice}`);
  }
  return texts;
}

test("playing-mark reducer: gaps, dealer, next hand, new shoe, reload", () => {
  let state = initialMarkState();
  assert.deepEqual([...state.marks], ["1"]);
  state = reducePlayingMarks(state, { type: "double_click", seat: "D" });
  assert.deepEqual([...state.marks], ["1"]);
  state = reducePlayingMarks(state, { type: "touchend", seat: "D", at: 10 });
  state = reducePlayingMarks(state, { type: "touchend", seat: "D", at: 20 });
  assert.deepEqual([...state.marks], ["1"]);
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 100 });
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 100 });
  assert.deepEqual(sorted(state.marks), ["1"]);
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 500 });
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 750 });
  assert.deepEqual(sorted(state.marks), ["1", "4"]);
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 1_200 });
  assert.deepEqual(sorted(state.marks), ["1", "4"]);
  state = reducePlayingMarks(state, { type: "touchend", seat: "4", at: 1_400 });
  assert.deepEqual(sorted(state.marks), ["1"]);
  const kept = sorted(state.marks);
  state = reducePlayingMarks(state, { type: "next_hand" });
  state = reducePlayingMarks(state, { type: "new_shoe" });
  assert.deepEqual(sorted(state.marks), kept);
  state = reducePlayingMarks(state, { type: "double_click", seat: "6" });
  state = reducePlayingMarks(state, { type: "reload" });
  assert.deepEqual([...state.marks], ["1"]);
  assert.equal(state.lastTapAt, null);

  let spec = specInitial();
  let actual = initialMarkState();
  const rand = mulberry32(17);
  for (let step = 0; step < 400; step += 1) {
    const action = randomAction(rand, step);
    spec = specReduce(spec, action);
    actual = reducePlayingMarks(actual, action);
    assert.deepEqual(sorted(actual.marks), spec.marks, `${step} ${action.type}`);
  }
});

type Spec = { marks: string[]; lastSeat: string | null; lastAt: number | null };

function specInitial(): Spec {
  return { marks: ["1"], lastSeat: null, lastAt: null };
}

function specReduce(state: Spec, action: MarkAction): Spec {
  if (action.type === "reload") return specInitial();
  if (action.type === "next_hand" || action.type === "new_shoe") {
    return { marks: [...state.marks], lastSeat: state.lastSeat, lastAt: state.lastAt };
  }
  if (action.type === "double_click") {
    return { marks: specToggle(state.marks, action.seat), lastSeat: state.lastSeat, lastAt: state.lastAt };
  }
  const gap =
    state.lastSeat === action.seat && state.lastAt !== null ? action.at - state.lastAt : null;
  const marks = gap !== null && gap > 0 && gap < 300 ? specToggle(state.marks, action.seat) : [...state.marks];
  return { marks, lastSeat: action.seat, lastAt: action.at };
}

function specToggle(marks: readonly string[], seat: string): string[] {
  if (!["1", "2", "3", "4", "5", "6", "7"].includes(seat)) return [...marks];
  return marks.includes(seat) ? marks.filter((item) => item !== seat) : [...marks, seat].sort();
}

function randomAction(rand: () => number, step: number): MarkAction {
  const roll = rand();
  const seat = String(1 + Math.floor(rand() * 8));
  const picked = seat === "8" ? "D" : seat;
  if (roll < 0.15) return { type: "double_click", seat: picked };
  if (roll < 0.7) return { type: "touchend", seat: picked, at: step * 100 + Math.floor(rand() * 500) };
  if (roll < 0.8) return { type: "next_hand" };
  if (roll < 0.9) return { type: "new_shoe" };
  return { type: "reload" };
}

function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function sorted(marks: ReadonlySet<string>): string[] {
  return [...marks].sort();
}

function boot(): NewShoeShell {
  const store = createInMemoryEventStore();
  const shell = createNewShoeShell((request) => handleHttp(store, request), () => true);
  const started = shell.pressNewShoe();
  if (started.cancelled) throw new Error("new shoe cancelled");
  return shell;
}

function deal(shell: NewShoeShell, seat: string, rank: string): void {
  shell.pressSeat(seat);
  const pressed = shell.pressRank(rank);
  if (pressed.rejected) throw new Error(`rank ${rank} rejected on ${seat} focus ${shell.focusKey()}`);
  const suit = shell.pressSuit("spades");
  if (suit.rejected) throw new Error(`suit rejected on ${seat}`);
  shell.advanceFocus();
}

function dealFocused(shell: NewShoeShell, rank: string): void {
  const pressed = shell.pressRank(rank);
  if (pressed.rejected) throw new Error(`focused rank ${rank} rejected at ${shell.focusKey()}`);
  const suit = shell.pressSuit("spades");
  if (suit.rejected) throw new Error("focused suit rejected");
  shell.advanceFocus();
}

function chipTexts(html: string): string[] {
  return [...html.matchAll(/class="adv-chip adv-(?:hit|stand|double|split)">([^<]*)</g)].map((match) => match[1] ?? "");
}

function classes(html: string, seat: string): string {
  return new RegExp(`data-seat="${seat}"><div class="([^"]*)"`).exec(html)?.[1] ?? "";
}

test("idle fragment paints seat 1 green and a blank advice box", () => {
  const store = createInMemoryEventStore();
  const shell = createNewShoeShell((request) => handleHttp(store, request), () => true);
  const html = presentNewShoeFragment(shell.html(), shell.focusKey(), new Set(), new Set(shell.playingSeats()));
  assert.match(classes(html, "1"), /your-seat/);
  assert.doesNotMatch(classes(html, "2"), /your-seat/);
  assert.equal(chipTexts(html).length, 0);
  assert.match(html, /<div id="advice"><\/div>/);
});

test("shell: double-click marks, labels, and moves focus", () => {
  const shell = boot();
  deal(shell, "D", "6");
  deal(shell, "1", "5");
  deal(shell, "1", "4");
  deal(shell, "3", "10");
  deal(shell, "3", "2");
  assert.deepEqual(chipTexts(shell.html()), ["DOUBLE"]);
  shell.pressDoubleSeat("3");
  assert.deepEqual(shell.playingSeats(), ["1", "3"]);
  assert.equal(shell.focusKey(), "3");
  assert.match(classes(shell.html(), "1"), /your-seat/);
  assert.match(classes(shell.html(), "3"), /your-seat/);
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE", "3: STAND"]);
  shell.pressDoubleSeat("3");
  assert.deepEqual(shell.playingSeats(), ["1"]);
  assert.equal(shell.focusKey(), "3");
  assert.deepEqual(chipTexts(shell.html()), ["DOUBLE"]);
  shell.pressDoubleSeat("1");
  assert.deepEqual(shell.playingSeats(), []);
  assert.equal(shell.focusKey(), "1");
  assert.deepEqual(chipTexts(shell.html()), []);
  shell.pressDoubleSeat("3");
  assert.deepEqual(chipTexts(shell.html()), ["STAND"]);
  shell.pressDoubleSeat("D");
  assert.deepEqual(shell.playingSeats(), ["3"]);
  assert.equal(shell.focusKey(), "D");
  assert.doesNotMatch(classes(shell.html(), "D"), /your-seat/);
});

test("shell: disabled mark stays grey, skips advice, returns after enable and new shoe", () => {
  const shell = boot();
  deal(shell, "D", "6");
  deal(shell, "1", "5");
  deal(shell, "1", "4");
  deal(shell, "3", "10");
  deal(shell, "3", "2");
  shell.pressDoubleSeat("3");
  shell.pressToggleSeat("3");
  assert.match(classes(shell.html(), "3"), /your-seat/);
  assert.match(classes(shell.html(), "3"), /disabled/);
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE"]);
  shell.pressToggleSeat("3");
  assert.doesNotMatch(classes(shell.html(), "3"), /disabled/);
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE", "3: STAND"]);
  shell.pressDoubleSeat("3");
  assert.deepEqual(shell.playingSeats(), ["1"]);
  shell.pressToggleSeat("1");
  assert.deepEqual(chipTexts(shell.html()), []);
  shell.pressToggleSeat("1");
  shell.pressToggleSeat("3");
  shell.pressDoubleSeat("3");
  assert.equal(shell.focusKey(), "4");
  assert.deepEqual(shell.playingSeats(), ["1", "3"]);
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE"]);
  shell.pressNewShoe();
  deal(shell, "D", "6");
  deal(shell, "1", "5");
  deal(shell, "1", "4");
  deal(shell, "3", "10");
  deal(shell, "3", "2");
  assert.deepEqual(shell.disabledSeats(), []);
  assert.doesNotMatch(classes(shell.html(), "3"), /disabled/);
  assert.match(classes(shell.html(), "3"), /your-seat/);
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE", "3: STAND"]);
});

test("shell: split piles, order, next hand, and touch gaps", () => {
  const shell = boot();
  deal(shell, "D", "6");
  deal(shell, "1", "5");
  deal(shell, "1", "4");
  deal(shell, "3", "8");
  deal(shell, "3", "8");
  const splitPress = shell.pressSplit("3");
  if (splitPress.rejected) throw new Error("split rejected");
  dealFocused(shell, "3");
  dealFocused(shell, "10");
  shell.pressDoubleSeat("3");
  assert.equal(shell.focusKey(), "3A");
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE", "3A: DOUBLE", "3B: STAND"]);
  shell.pressPile("3B");
  assert.equal(shell.focusKey(), "3B");
  assert.deepEqual(chipTexts(shell.html()), ["1: DOUBLE", "3A: DOUBLE", "3B: STAND"]);
  shell.pressDoubleSeat("1");
  shell.pressSeat("2");
  assert.equal(shell.focusKey(), "2");
  assert.deepEqual(chipTexts(shell.html()), ["DOUBLE A", "STAND B"]);
  shell.pressNextHand();
  assert.deepEqual(shell.playingSeats(), ["3"]);
  deal(shell, "D", "7");
  deal(shell, "1", "10");
  deal(shell, "1", "2");
  deal(shell, "3", "10");
  deal(shell, "3", "8");
  shell.pressDoubleSeat("1");
  assert.deepEqual(chipTexts(shell.html()), ["1: HIT", "3: STAND"]);
  const again = boot();
  deal(again, "D", "6");
  deal(again, "2", "10");
  deal(again, "2", "2");
  deal(again, "5", "5");
  deal(again, "5", "4");
  deal(again, "7", "8");
  deal(again, "7", "8");
  again.pressDoubleSeat("1");
  again.pressDoubleSeat("7");
  again.pressDoubleSeat("2");
  again.pressDoubleSeat("5");
  assert.deepEqual(again.playingSeats(), ["2", "5", "7"]);
  assert.equal(again.focusKey(), "5");
  assert.deepEqual(chipTexts(again.html()), ["2: STAND", "5: DOUBLE", "7: SPLIT"]);
  again.pressTouchEnd("4", 0);
  again.pressTouchEnd("4", 0);
  assert.deepEqual(again.playingSeats(), ["2", "5", "7"]);
  again.pressTouchEnd("4", 1_000);
  again.pressTouchEnd("4", 1_400);
  assert.deepEqual(again.playingSeats(), ["2", "5", "7"]);
  again.pressTouchEnd("4", 2_000);
  again.pressTouchEnd("4", 2_250);
  again.pressTouchEnd("4", 2_450);
  assert.deepEqual(again.playingSeats(), ["2", "5", "7"]);
});

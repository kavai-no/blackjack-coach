import type { Rank } from "../counting/maps.ts";
import { splitValue } from "../felt/split-value.ts";
import type { CardSeat, DomainEvent, Seat } from "../write/events.ts";
import {
  hardMark,
  pairMark,
  softMark,
  type ChartMark,
} from "./basic-strategy-chart.ts";

export type AdviceWord = "" | "HIT" | "STAND" | "DOUBLE" | "SPLIT";

export type EmptyReason =
  | ""
  | "dealer_has_two"
  | "nothing_to_advise"
  | "one_card"
  | "bust"
  | "blackjack"
  | "21";

export type AdvicePile = "none" | "A" | "B";

export type PlayAdviceEntry = {
  seat: "1";
  pile: AdvicePile;
  card_count: number;
  advice: AdviceWord;
  empty_reason: EmptyReason;
  /** Stream position of the latest card_observed on this entry, or null. Order only. */
  last_card_seq: number | null;
};

export type PlayAdvice = {
  dealer_upcard: Rank | null;
  dealer_card_count: number;
  entries: PlayAdviceEntry[];
};

export type AdviceEvent = DomainEvent & { position?: number };

type Tracked = { rank: Rank; seq: number | null };

type State = {
  dealer: Tracked[];
  split: boolean;
  cards: Tracked[];
  pileA: Tracked[];
  pileB: Tracked[];
};

const WORD: Record<ChartMark, Exclude<AdviceWord, "">> = {
  H: "HIT",
  S: "STAND",
  D: "DOUBLE",
  P: "SPLIT",
};

/**
 * play_advice. Existing events only. Stores nothing and rejects nothing.
 * Seat 1 is the playing seat. `card_suit_set` is not read. Seats 2-7 are not.
 * The shipped dealer seat is `D` (slices 1-7). Issue notation `dealer` is that seat.
 */
export function projectPlayAdvice(events: readonly AdviceEvent[]): PlayAdvice {
  let state = fresh();
  events.forEach((event, index) => {
    const seq = typeof event.position === "number" ? event.position : index + 1;
    if (event.type === "shoe_started" || event.type === "hand_completed") {
      state = fresh();
    } else if (event.type === "card_observed") {
      observe(state, event.seat, event.rank, seq);
    } else if (event.type === "card_withdrawn") {
      withdraw(state, event.seat, event.rank);
    } else if (event.type === "hand_split") {
      split(state, event.seat);
    }
  });
  return finish(state);
}

function fresh(): State {
  return { dealer: [], split: false, cards: [], pileA: [], pileB: [] };
}

function dealerSeat(seat: string): boolean {
  return seat === "D" || seat === "dealer";
}

function observe(state: State, seat: CardSeat | "dealer", rank: Rank, seq: number): void {
  if (dealerSeat(seat)) {
    state.dealer.push({ rank, seq });
    return;
  }
  if (seat === "1" && !state.split) {
    state.cards.push({ rank, seq });
    return;
  }
  if (seat === "1A" && state.split) {
    state.pileA.push({ rank, seq });
    return;
  }
  if (seat === "1B" && state.split) {
    state.pileB.push({ rank, seq });
  }
}

function withdraw(state: State, seat: CardSeat | "dealer", rank: Rank): void {
  const pile = pileFor(state, seat);
  if (!pile) return;
  const last = pile.at(-1);
  if (!last || last.rank !== rank) {
    throw new Error("card_withdrawn is not the last card on that play-advice pile");
  }
  pile.pop();
}

function pileFor(state: State, seat: string): Tracked[] | undefined {
  if (dealerSeat(seat)) return state.dealer;
  if (seat === "1" && !state.split) return state.cards;
  if (seat === "1A" && state.split) return state.pileA;
  if (seat === "1B" && state.split) return state.pileB;
  return undefined;
}

function split(state: State, seat: Seat | "dealer"): void {
  if (seat !== "1" || state.split) return;
  const [first, second] = state.cards;
  if (state.cards.length !== 2 || !first || !second) {
    throw new Error("hand_split on seat 1 is not two cards");
  }
  state.split = true;
  state.pileA = [{ rank: first.rank, seq: null }];
  state.pileB = [{ rank: second.rank, seq: null }];
  state.cards = [];
}

function finish(state: State): PlayAdvice {
  const dealer_card_count = state.dealer.length;
  const dealer_upcard = state.dealer[0]?.rank ?? null;
  const entries = state.split
    ? [entry("A", state.pileA, dealer_upcard, dealer_card_count, true), entry("B", state.pileB, dealer_upcard, dealer_card_count, true)]
    : [entry("none", state.cards, dealer_upcard, dealer_card_count, false)];
  return { dealer_upcard, dealer_card_count, entries };
}

function entry(
  pile: AdvicePile,
  cards: readonly Tracked[],
  upcard: Rank | null,
  dealerCount: number,
  splitPile: boolean,
): PlayAdviceEntry {
  const last = [...cards].reverse().find((card) => card.seq !== null);
  const base = {
    seat: "1" as const,
    pile,
    card_count: cards.length,
    last_card_seq: last?.seq ?? null,
  };
  if (dealerCount >= 2) {
    return { ...base, advice: "", empty_reason: "dealer_has_two" };
  }
  if (dealerCount === 0 || cards.length === 0 || upcard === null) {
    return { ...base, advice: "", empty_reason: "nothing_to_advise" };
  }
  if (cards.length === 1) {
    return { ...base, advice: "", empty_reason: "one_card" };
  }
  const ranks = cards.map((card) => card.rank);
  const shape = handTotal(ranks);
  if (shape.total > 21) {
    return { ...base, advice: "", empty_reason: "bust" };
  }
  if (shape.total === 21 && !splitPile && ranks.length === 2) {
    return { ...base, advice: "", empty_reason: "blackjack" };
  }
  if (shape.total === 21) {
    return { ...base, advice: "", empty_reason: "21" };
  }
  return {
    ...base,
    advice: advise(ranks, shape, splitPile, upcard),
    empty_reason: "",
  };
}

function handTotal(ranks: readonly Rank[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const rank of ranks) {
    if (rank === "A") {
      total += 11;
      aces += 1;
    } else if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") {
      total += 10;
    } else {
      total += Number(rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return { total, soft: aces > 0 };
}

function advise(
  ranks: readonly Rank[],
  shape: { total: number; soft: boolean },
  splitPile: boolean,
  upcard: Rank,
): Exclude<AdviceWord, ""> {
  const pair =
    !splitPile &&
    ranks.length === 2 &&
    splitValue(ranks[0] as Rank) === splitValue(ranks[1] as Rank);
  let mark: ChartMark;
  if (pair) {
    mark = pairMark(pairKey(ranks[0] as Rank), upcard);
  } else if (shape.soft) {
    mark = shape.total >= 19 ? "S" : softMark(shape.total, upcard);
  } else if (shape.total >= 18) {
    mark = "S";
  } else {
    mark = hardMark(shape.total, upcard);
  }
  if (ranks.length >= 3 && mark === "D") {
    mark = shape.soft && shape.total === 18 ? "S" : "H";
  }
  return WORD[mark];
}

function pairKey(rank: Rank): string {
  const value = splitValue(rank);
  if (value === 11) return "A,A";
  if (value === 10) return "10,10";
  return `${value},${value}`;
}

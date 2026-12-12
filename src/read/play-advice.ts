import type { Rank } from "../counting/maps.ts";
import { splitValue } from "../felt/split-value.ts";
import type { CardSeat, DomainEvent, PlayerSeat, Seat } from "../write/events.ts";
import { PLAYER_SEATS } from "../write/events.ts";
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
  seat: PlayerSeat;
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

type SeatHand = {
  split: boolean;
  cards: Tracked[];
  pileA: Tracked[];
  pileB: Tracked[];
};

type State = {
  dealer: Tracked[];
  seats: Record<PlayerSeat, SeatHand>;
};

const WORD: Record<ChartMark, Exclude<AdviceWord, "">> = {
  H: "HIT",
  S: "STAND",
  D: "DOUBLE",
  P: "SPLIT",
};

/**
 * play_advice_seats (issue #43). Existing events only. Stores nothing and
 * rejects nothing. Every player seat 1-7 and its piles. `card_suit_set` is
 * not read. A seat with no cards has no entry (17a kept a zero-card seat-1
 * entry; 17b does not). A split seat has A and B and no unsplit entry.
 * The shipped dealer seat is `D` (slices 1-7). Issue notation `dealer` is that seat.
 *
 * Inconsistent withdraw / split throws, same as seat 1 in 17a and the same
 * cases `projectFeltTable` throws on (`src/read/felt-table.ts`). Widened to
 * seats 2-7 rather than swallowing the event: a bad fold must not paint a
 * lie, and felt already fails the GET. N4, PR #42.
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

/** Issue #43 name for the same fold. */
export const projectPlayAdviceSeats = projectPlayAdvice;

function freshSeat(): SeatHand {
  return { split: false, cards: [], pileA: [], pileB: [] };
}

function fresh(): State {
  const seats = {} as Record<PlayerSeat, SeatHand>;
  for (const seat of PLAYER_SEATS) seats[seat] = freshSeat();
  return { dealer: [], seats };
}

function dealerSeat(seat: string): boolean {
  return seat === "D" || seat === "dealer";
}

function isPlayer(seat: string): seat is PlayerSeat {
  return (PLAYER_SEATS as readonly string[]).includes(seat);
}

function observe(state: State, seat: CardSeat | "dealer", rank: Rank, seq: number): void {
  if (dealerSeat(seat)) {
    state.dealer.push({ rank, seq });
    return;
  }
  if (isPlayer(seat)) {
    const hand = state.seats[seat];
    if (!hand.split) hand.cards.push({ rank, seq });
    return;
  }
  if (seat.length !== 2) return;
  const base = seat[0] ?? "";
  const pile = seat[1];
  if (!isPlayer(base) || (pile !== "A" && pile !== "B")) return;
  const hand = state.seats[base];
  if (!hand.split) return;
  (pile === "A" ? hand.pileA : hand.pileB).push({ rank, seq });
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
  if (isPlayer(seat)) {
    const hand = state.seats[seat];
    if (!hand.split) return hand.cards;
    return undefined;
  }
  if (seat.length !== 2) return undefined;
  const base = seat[0] ?? "";
  const pile = seat[1];
  if (!isPlayer(base) || (pile !== "A" && pile !== "B")) return undefined;
  const hand = state.seats[base];
  if (!hand.split) return undefined;
  return pile === "A" ? hand.pileA : hand.pileB;
}

function split(state: State, seat: Seat | "dealer"): void {
  if (!isPlayer(seat)) return;
  const hand = state.seats[seat];
  if (hand.split) return;
  const [first, second] = hand.cards;
  if (hand.cards.length !== 2 || !first || !second) {
    throw new Error(`hand_split on seat ${seat} is not two cards`);
  }
  hand.split = true;
  hand.pileA = [{ rank: first.rank, seq: null }];
  hand.pileB = [{ rank: second.rank, seq: null }];
  hand.cards = [];
}

function finish(state: State): PlayAdvice {
  const dealer_card_count = state.dealer.length;
  const dealer_upcard = state.dealer[0]?.rank ?? null;
  const entries: PlayAdviceEntry[] = [];
  for (const seat of PLAYER_SEATS) {
    const hand = state.seats[seat];
    if (hand.split) {
      entries.push(entry(seat, "A", hand.pileA, dealer_upcard, dealer_card_count, true));
      entries.push(entry(seat, "B", hand.pileB, dealer_upcard, dealer_card_count, true));
    } else if (hand.cards.length > 0) {
      entries.push(entry(seat, "none", hand.cards, dealer_upcard, dealer_card_count, false));
    }
  }
  return { dealer_upcard, dealer_card_count, entries };
}

function entry(
  seat: PlayerSeat,
  pile: AdvicePile,
  cards: readonly Tracked[],
  upcard: Rank | null,
  dealerCount: number,
  splitPile: boolean,
): PlayAdviceEntry {
  const last = [...cards].reverse().find((card) => card.seq !== null);
  const base = {
    seat,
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

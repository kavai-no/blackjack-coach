import { RANKS, SUITS, type Rank, type Suit } from "../counting/maps.ts";
import { projectCountsInfoBar } from "../read/counts-info-bar.ts";
import { projectFeltTable } from "../read/felt-table.ts";
import { projectPlayAdvice } from "../read/play-advice.ts";
import { projectRemainingComposition } from "../read/remaining-composition.ts";
import { PLAYER_SEATS, SEATS, type CardSeat, type Seat } from "../write/events.ts";
import {
  TABLE_STREAM,
  type InMemoryEventStore,
} from "../write/in-memory-store.ts";
import { completeHand } from "../write/complete-hand.ts";
import { observeCard } from "../write/observe-card.ts";
import { setSuit } from "../write/set-suit.ts";
import { splitHand } from "../write/split-hand.ts";
import { startShoe } from "../write/start-shoe.ts";
import { withdrawCard } from "../write/withdraw-card.ts";

/** Pages-friendly command/query boundary. No network server. */
export const START_SHOE_PATH = "/commands/start-shoe";
export const OBSERVE_CARD_PATH = "/commands/observe-card";
export const SET_SUIT_PATH = "/commands/set-suit";
export const SPLIT_HAND_PATH = "/commands/split-hand";
export const WITHDRAW_CARD_PATH = "/commands/withdraw-card";
export const COMPLETE_HAND_PATH = "/commands/complete-hand";
export const FELT_PATH = "/views/felt";
export const COUNTS_PATH = "/views/counts";
export const REMAINING_PATH = "/views/remaining";
export const PLAY_ADVICE_PATH = "/views/play-advice";

export type HttpRequest = {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
};

export type HttpResponse = {
  status: number;
  body: unknown;
};

/**
 * POST start shoe / observe card / set suit / split hand / withdraw card /
 * complete hand → `{ ack, events, position }` only.
 * GET felt / counts / remaining / play-advice → the existing projections.
 */
export function handleHttp(
  store: InMemoryEventStore,
  request: HttpRequest,
): HttpResponse {
  if (request.method === "POST" && request.path === START_SHOE_PATH) {
    const decks = readDecks(request.body);
    if (decks === undefined) {
      return { status: 400, body: { error: "decks_required" } };
    }
    const result = startShoe(store, { decks });
    return {
      status: 200,
      body: {
        ack: result.ack,
        events: result.events,
        position: result.position,
      },
    };
  }

  if (request.method === "POST" && request.path === OBSERVE_CARD_PATH) {
    const command = readObserveCard(request.body);
    if (!command) {
      return { status: 400, body: { error: "rank_and_seat_required" } };
    }
    const result = observeCard(store, command);
    return {
      status: 200,
      body: {
        ack: result.ack,
        events: result.events,
        position: result.position,
      },
    };
  }

  if (request.method === "POST" && request.path === SET_SUIT_PATH) {
    const command = readSetSuit(request.body);
    if (!command) {
      return { status: 400, body: { error: "suit_and_seat_required" } };
    }
    const result = setSuit(store, command);
    return {
      status: 200,
      body: {
        ack: result.ack,
        events: result.events,
        position: result.position,
      },
    };
  }

  if (request.method === "POST" && request.path === SPLIT_HAND_PATH) {
    const command = readSplitHand(request.body);
    if (!command) {
      return { status: 400, body: { error: "seat_required" } };
    }
    const result = splitHand(store, command);
    return {
      status: 200,
      body: {
        ack: result.ack,
        events: result.events,
        position: result.position,
      },
    };
  }

  if (request.method === "POST" && request.path === WITHDRAW_CARD_PATH) {
    const command = readObserveCard(request.body);
    if (!command) {
      return { status: 400, body: { error: "rank_and_seat_required" } };
    }
    try {
      const result = withdrawCard(store, command);
      return {
        status: 200,
        body: {
          ack: result.ack,
          events: result.events,
          position: result.position,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (
        message.includes("requires a registered card") ||
        message.includes("targets the last registered card")
      ) {
        return { status: 400, body: { error: "not_last_registered" } };
      }
      throw error;
    }
  }

  if (request.method === "POST" && request.path === COMPLETE_HAND_PATH) {
    const result = completeHand(store);
    return {
      status: 200,
      body: {
        ack: result.ack,
        events: result.events,
        position: result.position,
      },
    };
  }

  const events = store.read(TABLE_STREAM);
  if (request.method === "GET" && request.path === FELT_PATH) {
    return { status: 200, body: projectFeltTable(events) };
  }
  if (request.method === "GET" && request.path === COUNTS_PATH) {
    return { status: 200, body: projectCountsInfoBar(events) };
  }
  if (request.method === "GET" && request.path === REMAINING_PATH) {
    return { status: 200, body: projectRemainingComposition(events) };
  }
  if (request.method === "GET" && request.path === PLAY_ADVICE_PATH) {
    return { status: 200, body: projectPlayAdvice(events) };
  }

  return { status: 404, body: { error: "not_found" } };
}

function readDecks(body: unknown): number | undefined {
  if (typeof body !== "object" || body === null || !("decks" in body)) {
    return undefined;
  }
  const decks = (body as { decks: unknown }).decks;
  if (typeof decks !== "number") return undefined;
  return decks;
}

/** Rank and seat only. Extra fields (suit) are not forwarded. */
function readObserveCard(body: unknown): { rank: Rank; seat: CardSeat } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("rank" in body) || !("seat" in body)) return undefined;
  const rank = (body as { rank: unknown }).rank;
  const seat = (body as { seat: unknown }).seat;
  if (!isRank(rank) || !isCardSeat(seat)) return undefined;
  return { rank, seat };
}

/** Suit and seat only. Extra fields (rank) are not forwarded. */
function readSetSuit(body: unknown): { suit: Suit; seat: CardSeat } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("suit" in body) || !("seat" in body)) return undefined;
  const suit = (body as { suit: unknown }).suit;
  const seat = (body as { seat: unknown }).seat;
  if (!isSuit(suit) || !isCardSeat(seat)) return undefined;
  return { suit, seat };
}

/** Seat only. Extra fields (rank, hand) are not forwarded. */
function readSplitHand(body: unknown): { seat: Seat } | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  if (!("seat" in body)) return undefined;
  const seat = (body as { seat: unknown }).seat;
  if (!isSeat(seat)) return undefined;
  return { seat };
}

function isRank(value: unknown): value is Rank {
  return typeof value === "string" && (RANKS as readonly string[]).includes(value);
}

function isSuit(value: unknown): value is Suit {
  return typeof value === "string" && (SUITS as readonly string[]).includes(value);
}

function isSeat(value: unknown): value is Seat {
  return typeof value === "string" && (SEATS as readonly string[]).includes(value);
}

function isPlayerSeat(value: string): boolean {
  return (PLAYER_SEATS as readonly string[]).includes(value);
}

/** Table seat, or a player split pile key such as `1A`. Dealer piles are not seats. */
function isCardSeat(value: unknown): value is CardSeat {
  if (isSeat(value)) return true;
  if (typeof value !== "string" || value.length !== 2) return false;
  const hand = value[1];
  if (hand !== "A" && hand !== "B") return false;
  const base = value[0];
  return base !== undefined && isPlayerSeat(base);
}

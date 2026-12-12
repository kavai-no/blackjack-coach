import type { Rank, Suit } from "../counting/maps.ts";
import { SUIT_SYMBOL, displayRank } from "../felt/mini-card-face.ts";
import type { CountsInfoBar } from "../read/counts-info-bar.ts";
import type { FeltTable } from "../read/felt-table.ts";

/**
 * Slice 18 presentation only. Not a command, event, or readmodel.
 * The strip shows the card Backspace would remove (issue #45, 4.3).
 */

export type StripProvenance = "manual" | "observation";

export type RegisteredCard = {
  rank: Rank;
  seat: string;
};

export type WithdrawTarget = {
  rank: Rank;
  seat: string;
};

/** Same rule as the shell's Backspace target (focus_sources_for_withdraw). */
export function selectWithdrawTarget(
  provenance: StripProvenance,
  focus: string | null,
  registered: readonly RegisteredCard[],
): WithdrawTarget | undefined {
  if (provenance === "manual") {
    if (!focus) return undefined;
    for (let index = registered.length - 1; index >= 0; index -= 1) {
      const card = registered[index];
      if (card && card.seat === focus) return { rank: card.rank, seat: card.seat };
    }
    return undefined;
  }
  const last = registered.at(-1);
  return last ? { rank: last.rank, seat: last.seat } : undefined;
}

export type LastCardStrip =
  | {
      kind: "empty";
      nextLabel: string | null;
    }
  | {
      kind: "card";
      seatLabel: string;
      nextLabel: string | null;
      rank: Rank;
      suit: Suit | null;
      symbol: string | null;
      color: "#dc2626" | "#000";
      painted: string;
    };

export function selectLastCardStrip(input: {
  provenance: StripProvenance;
  focus: string | null;
  registered: readonly RegisteredCard[];
  felt: FeltTable | null;
}): LastCardStrip {
  const nextLabel = input.focus;
  const target = selectWithdrawTarget(input.provenance, input.focus, input.registered);
  if (!target) return { kind: "empty", nextLabel };
  const card = feltCard(input.felt, target.seat, target.rank);
  const suit = card?.suit ?? null;
  return {
    kind: "card",
    seatLabel: target.seat,
    nextLabel,
    rank: target.rank,
    suit,
    symbol: suit ? SUIT_SYMBOL[suit] : null,
    color: suit === "hearts" || suit === "diamonds" ? "#dc2626" : "#000",
    painted: displayRank(target.rank),
  };
}

function feltCard(
  felt: FeltTable | null,
  seat: string,
  rank: Rank,
): { suit: Suit | null } | undefined {
  if (!felt) return undefined;
  const cards = cardsOn(felt, seat);
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    const card = cards[index];
    if (card && card.rank === rank) return card;
  }
  return cards.at(-1);
}

function cardsOn(felt: FeltTable, seat: string): { rank: Rank; suit: Suit | null }[] {
  if (seat.length === 2 && (seat.endsWith("A") || seat.endsWith("B"))) {
    const hand = seat.endsWith("A") ? "A" : "B";
    const base = seat.slice(0, 1);
    return (
      felt.split_piles.find((pile) => pile.seat === base && pile.hand === hand)?.cards ?? []
    );
  }
  return felt.seat_piles.find((pile) => pile.seat === seat)?.cards ?? [];
}

export function renderLastCardStrip(strip: LastCardStrip): string {
  const left =
    strip.kind === "empty"
      ? `<span class="strip-empty">no card yet</span>`
      : `<span class="strip-face" data-rank="${strip.rank}" data-suit="${strip.suit ?? ""}" style="color:${strip.color}">${strip.painted}${strip.symbol ?? ""}</span><span class="strip-on">on seat ${strip.seatLabel}</span>`;
  const next = strip.nextLabel
    ? `<span class="strip-next">next: seat ${strip.nextLabel}</span>`
    : `<span class="strip-next"></span>`;
  return `<div id="lastCardStrip" class="mobile-only"><div class="strip-main">${left}${next}</div><button type="button" id="backspaceBtn" aria-label="undo last card">⌫</button></div>`;
}

function afterColon(text: string): string {
  const index = text.indexOf(":");
  return index < 0 ? text : text.slice(index + 1).trim();
}

/** Nine tiles from the existing counts readmodel. The spans stay as they are. */
export function renderCountTiles(counts: CountsInfoBar): string {
  const rc = String(counts.hilo_rc);
  const tc = counts.hilo_tc;
  const decks = afterColon(counts.decks_left);
  const penetration = afterColon(counts.penetration);
  const tile = (
    name: string,
    value: string,
    label: string,
    extra = "",
  ): string =>
    `<div class="tile" data-tile="${name}"><span class="tile-value"${extra}>${value}</span><span class="tile-label">${label}</span></div>`;
  return `<div class="count-tiles"><div class="tile-col tile-left">${tile("hilo-rc", rc, "Hi-Lo RC")}${tile("hilo-tc", tc, "Hi-Lo TC")}<div class="tile-pair">${tile("decks", decks, "Decks")}${tile("penetration", penetration, "P")}</div></div><div class="tile-col tile-right">${tile("ra", counts.ra.value, "RA", ` style="color:${counts.ra.colour}"`)}${tile("apc", afterColon(counts.apc_tc), "APC")}${tile("zen", afterColon(counts.zen_tc), "Zen")}${tile("omega", afterColon(counts.omega_ii_tc), "Omega II")}${tile("ace", afterColon(counts.ace_tc), "Ace")}</div></div>`;
}

import type { AdviceWord, PlayAdvice, PlayAdviceEntry } from "../read/play-advice.ts";

export type AdviceDisplay = {
  text: string;
  word: AdviceWord;
};

/**
 * Screen pick. Not part of the view.
 * Seat 1 disabled and, only while seat 1 is split, the ring, are UI-only.
 */
export function shownAdvice(
  view: PlayAdvice,
  focus: string | null,
  seat1Disabled: boolean,
): AdviceDisplay {
  if (seat1Disabled) return { text: "", word: "" };
  const entry = pickEntry(view, focus);
  if (entry.advice === "") return { text: "", word: "" };
  const suffix = entry.pile === "A" ? " A" : entry.pile === "B" ? " B" : "";
  return { text: `${entry.advice}${suffix}`, word: entry.advice };
}

export function renderAdviceBox(display: AdviceDisplay): string {
  if (!display.word) return `<div id="advice"></div>`;
  return `<div id="advice" class="adv-${display.word.toLowerCase()}">${display.text}</div>`;
}

function pickEntry(view: PlayAdvice, focus: string | null): PlayAdviceEntry {
  const unsplit = view.entries.find((entry) => entry.pile === "none");
  const piles = view.entries.filter((entry) => entry.pile !== "none");
  if (unsplit && piles.length > 0) {
    throw new Error("play_advice mixed unsplit and split entries");
  }
  if (unsplit) return unsplit;
  const pileA = view.entries.find((entry) => entry.pile === "A");
  const pileB = view.entries.find((entry) => entry.pile === "B");
  if (!pileA || !pileB) throw new Error("play_advice split entries missing");
  if (focus === "1A") return pileA;
  if (focus === "1B") return pileB;
  return later(pileA, pileB);
}

function later(pileA: PlayAdviceEntry, pileB: PlayAdviceEntry): PlayAdviceEntry {
  if (pileA.last_card_seq === null) return pileB.last_card_seq === null ? pileA : pileB;
  if (pileB.last_card_seq === null) return pileA;
  return pileA.last_card_seq >= pileB.last_card_seq ? pileA : pileB;
}

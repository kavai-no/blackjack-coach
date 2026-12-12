import type { AdviceWord, PlayAdviceEntry } from "../read/play-advice.ts";

export type AdviceChip = {
  text: string;
  word: Exclude<AdviceWord, "">;
};

const PLAYERS = ["1", "2", "3", "4", "5", "6", "7"];

/**
 * UI selector. Not a view and not an event.
 * Inputs: play_advice_seats entries, marked seats M, disabled seats D, focus F.
 * F does not change the box (R8). The label rule follows how many seats are
 * marked, not how many chips are shown.
 */
export function selectAdviceChips(
  entries: readonly PlayAdviceEntry[],
  marked: ReadonlySet<string>,
  disabled: ReadonlySet<string>,
  focus: string | null = null,
): AdviceChip[] {
  void focus;
  const marks = PLAYERS.filter((seat) => marked.has(seat));
  if (marks.length === 0) return [];
  if (marks.length === 1) {
    const seat = marks[0] ?? "";
    if (disabled.has(seat)) return [];
    const mine = entries.filter((entry) => entry.seat === seat);
    const split = mine.some((entry) => entry.pile !== "none");
    if (!split) {
      const hit = mine.find((entry) => entry.pile === "none" && entry.advice !== "");
      return hit && hit.advice !== "" ? [{ text: hit.advice, word: hit.advice }] : [];
    }
    const chips: AdviceChip[] = [];
    for (const pile of ["A", "B"] as const) {
      const hit = mine.find((entry) => entry.pile === pile && entry.advice !== "");
      if (hit && hit.advice !== "") chips.push({ text: `${hit.advice} ${pile}`, word: hit.advice });
    }
    return chips;
  }
  const chips: AdviceChip[] = [];
  for (const entry of entries) {
    if (entry.advice === "") continue;
    if (!marked.has(entry.seat) || disabled.has(entry.seat)) continue;
    const label = entry.pile === "none" ? entry.seat : `${entry.seat}${entry.pile}`;
    chips.push({ text: `${label}: ${entry.advice}`, word: entry.advice });
  }
  return chips;
}

export function renderAdviceBox(chips: readonly AdviceChip[]): string {
  if (chips.length === 0) return `<div id="advice"></div>`;
  const body = chips
    .map((chip) => `<span class="adv-chip adv-${chip.word.toLowerCase()}">${chip.text}</span>`)
    .join("");
  return `<div id="advice">${body}</div>`;
}

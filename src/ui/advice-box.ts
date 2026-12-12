import type { AdviceWord, PlayAdviceEntry } from "../read/play-advice.ts";

export type AdviceChip = {
  text: string;
  word: Exclude<AdviceWord, "">;
};

export type AdviceGrid = {
  mode: "blank" | "single" | "grid";
  /** Chips the phone grid shows. Desktop still paints every chip. */
  shown: AdviceChip[];
  overflow: number;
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

/**
 * Phone advice grid over the 17b selector (issue #45, 4.2).
 * One chip, or one marked split seat (`HIT A` / `STAND B`, no colon), stays
 * a single centred word. Two or more labelled entries are a 2x2 grid.
 * Past four, the rest are `+N` and are not dropped.
 */
export function selectAdviceGrid(chips: readonly AdviceChip[]): AdviceGrid {
  if (chips.length === 0) return { mode: "blank", shown: [], overflow: 0 };
  if (chips.length === 1) return { mode: "single", shown: [...chips], overflow: 0 };
  if (chips.length === 2 && chips.every((chip) => !chip.text.includes(":"))) {
    return { mode: "single", shown: [...chips], overflow: 0 };
  }
  const shown = chips.slice(0, 4);
  return { mode: "grid", shown, overflow: chips.length - shown.length };
}

export function renderAdviceBox(chips: readonly AdviceChip[]): string {
  if (chips.length === 0) return `<div id="advice"></div>`;
  const grid = selectAdviceGrid(chips);
  const body = chips
    .map((chip) => `<span class="adv-chip adv-${chip.word.toLowerCase()}">${chip.text}</span>`)
    .join("");
  const more = grid.overflow > 0 ? `<span class="adv-more">+${grid.overflow}</span>` : "";
  return `<div id="advice" data-advice-mode="${grid.mode}">${body}${more}</div>`;
}

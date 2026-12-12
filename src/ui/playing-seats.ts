/**
 * Playing-seat marks. UI only: no command and no event (Kristoffer
 * 2026-12-12, issue #43). Resets to seat 1 when the page shell is created.
 */

const PLAYERS = ["1", "2", "3", "4", "5", "6", "7"] as const;

export type MarkState = {
  marks: ReadonlySet<string>;
  lastTapSeat: string | null;
  lastTapAt: number | null;
};

export type MarkAction =
  | { type: "double_click"; seat: string }
  | { type: "touchend"; seat: string; at: number }
  | { type: "next_hand" }
  | { type: "new_shoe" }
  | { type: "reload" };

export function initialMarkState(): MarkState {
  return { marks: new Set(["1"]), lastTapSeat: null, lastTapAt: null };
}

function copyMarks(marks: ReadonlySet<string>): Set<string> {
  return new Set(marks);
}

function toggle(marks: ReadonlySet<string>, seat: string): Set<string> {
  const next = copyMarks(marks);
  if (!(PLAYERS as readonly string[]).includes(seat)) return next;
  if (next.has(seat)) next.delete(seat);
  else next.add(seat);
  return next;
}

/**
 * R1–R6, R14. Dealer never changes the set. NEXT HAND and NEW SHOE keep it.
 * Reload is a new shell (seat 1). A touch gap above 0 and under 300 ms on
 * the same header toggles; 0 ms and 400 ms do not. A later tap within 300 ms
 * of that second tap toggles again.
 */
export function reducePlayingMarks(state: MarkState, action: MarkAction): MarkState {
  if (action.type === "reload") return initialMarkState();
  if (action.type === "next_hand" || action.type === "new_shoe") {
    return {
      marks: copyMarks(state.marks),
      lastTapSeat: state.lastTapSeat,
      lastTapAt: state.lastTapAt,
    };
  }
  if (action.type === "double_click") {
    return {
      marks: toggle(state.marks, action.seat),
      lastTapSeat: state.lastTapSeat,
      lastTapAt: state.lastTapAt,
    };
  }
  const same = state.lastTapSeat === action.seat && state.lastTapAt !== null;
  const gap = same ? action.at - (state.lastTapAt as number) : null;
  const toggled = gap !== null && gap > 0 && gap < 300;
  return {
    marks: toggled ? toggle(state.marks, action.seat) : copyMarks(state.marks),
    lastTapSeat: action.seat,
    lastTapAt: action.at,
  };
}

export function playingSeatList(marks: ReadonlySet<string>): string[] {
  return PLAYERS.filter((seat) => marks.has(seat));
}

export type HeaderLook = "green" | "grey" | "plain";

/** Marked is green. Marked and disabled is grey (grey wins). Unmarked is plain. */
export function playingHeaderLook(
  seat: string,
  marked: ReadonlySet<string>,
  disabled: ReadonlySet<string>,
): HeaderLook {
  if (!marked.has(seat)) return "plain";
  if (disabled.has(seat)) return "grey";
  return "green";
}

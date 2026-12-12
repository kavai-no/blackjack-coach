import { handleHttp, type HttpRequest } from "../http/handle.ts";
import { pickSuit, type RankSuitCount } from "../felt/pick-suit.ts";
import { createNewShoeShell, type NewShoeShell } from "../ui/new-shoe-shell.ts";
import { SEATS as IDLE_SEATS } from "../write/events.ts";
import {
  TABLE_STREAM,
  createInMemoryEventStore,
  type InMemoryEventStore,
} from "../write/in-memory-store.ts";

export type Confirm = (message: string) => boolean;

/**
 * Kristoffer 2026-11-15 23:08, felt_withdraw.
 * "Normal keyboard: 1-0=A-10, o=J, p=Q, å/[=K. Numeric pad: 1-9=A-9, 0=10, /=J, *=Q, -=K. s=spades, d=diamonds, x=hearts, c=clubs".
 * 'a'/'A', 't'/'T' and 'Å' are not ranks. Match e.key (NumLock on), never e.code.
 * Top-row digits and numpad digits share e.key.
 */
const RANK_BY_KEY: Record<string, string> = {
  "1": "A",
  "2": "2",
  "3": "3",
  "4": "4",
  "5": "5",
  "6": "6",
  "7": "7",
  "8": "8",
  "9": "9",
  "0": "10",
  o: "J",
  p: "Q",
  "[": "K",
  "å": "K",
  "/": "J",
  "*": "Q",
  "-": "K",
};

const SUIT_BY_KEY: Record<string, string> = {
  s: "spades",
  d: "diamonds",
  x: "hearts",
  c: "clubs",
};

type ClassList = {
  add(token: string): void;
  remove(token: string): void;
};

type BoundNode = {
  classList: ClassList;
  hidden?: boolean;
  textContent: string | null;
  getAttribute(name: string): string | null;
  querySelector?(selector: string): BoundNode | null;
  addEventListener(
    type: string,
    listener: (event?: { preventDefault?: () => void; timeStamp?: number; detail?: number }) => void,
    options?: { passive?: boolean },
  ): void;
};

type AppRoot = {
  innerHTML: string;
  querySelector(selector: string): BoundNode | null;
  querySelectorAll(selector: string): ArrayLike<BoundNode>;
  setAttribute(name: string, value: string): void;
};

type PageDocument = {
  querySelector(selector: string): AppRoot | null;
  addEventListener?(
    type: string,
    listener: (event: { key?: string; preventDefault?: () => void }) => void,
  ): void;
};

/** Last phone key outline. UI only, not an event. Lost on reload. */
let lastTappedKey: string | null = null;

function applyTapped(root: AppRoot, token: string | null): void {
  if (!token) return;
  const splitAt = token.indexOf(":");
  const kind = splitAt < 0 ? token : token.slice(0, splitAt);
  const value = splitAt < 0 ? "" : token.slice(splitAt + 1);
  const selector =
    kind === "rank"
      ? `#cardsGrid button[data-rank="${value}"]`
      : kind === "suit"
        ? `#suitGrid button[data-suit="${value}"]`
        : "#backspaceBtn";
  root.querySelector(selector)?.classList.add("tapped");
}
function idleSeatChrome(
  focus: string | null,
  disabled: ReadonlySet<string>,
  playing: ReadonlySet<string>,
): string {
  return IDLE_SEATS.map((seat) => {
    const classes = ["seat-round"];
    if (disabled.has(seat)) classes.push("disabled");
    if (seat === focus) classes.push("active");
    if (playing.has(seat)) classes.push("your-seat");
    return `<section class="seat" data-seat="${seat}"><div class="${classes.join(" ")}">${seat}</div><div class="hand" id="hand-${seat}"></div></section>`;
  }).join("");
}

/**
 * NEW SHOE / NEXT HAND screen. `#cardsGrid` and `#suitGrid` stay mounted.
 * This page does not strip either pad.
 */
export function presentNewShoeFragment(
  fragment: string,
  focus: string | null = null,
  disabled: ReadonlySet<string> = new Set(),
  playing: ReadonlySet<string> = new Set(["1"]),
): string {
  return fragment
    .replace(
      '<button id="shuffleBtn" type="button">NEW SHOE</button>\n<button id="nextHandBtn" type="button">NEXT HAND</button>',
      '<div class="topbar"><button class="btn shuffle" id="shuffleBtn" type="button">NEW SHOE</button><button class="btn next-hand" id="nextHandBtn" type="button">NEXT HAND</button></div>',
    )
    .replace(
      '<div id="table">',
      '<div class="table-container"><div class="table" id="table">',
    )
    .replace(
      '</div>\n<div id="advice"',
      '</div></div>\n<div id="advice"',
    )
    .replace(
      /<div id="combinedChart">[\s\S]*?<\/div>/,
      (host) =>
        `<div class="bottom"><div class="charts-grid">${host}</div></div>`,
    )
    .replace(
      '<div class="table" id="table"></div>',
      `<div class="table" id="table"><div class="felt-arc" aria-hidden="true"></div>${idleSeatChrome(focus, disabled, playing)}</div>`,
    );
}

/** Mount the existing shell. Confirm and POST stay inside the shell. */
export function mountNewShoePage(
  document: PageDocument,
  confirm: Confirm,
): InMemoryEventStore {
  const root = document.querySelector("#app");
  if (!root) {
    throw new Error("#app missing");
  }
  const store = createInMemoryEventStore();
  const shell = createNewShoeShell(
    (request: HttpRequest) => handleHttp(store, request),
    confirm,
  );
  // Same store the shell writes. Read-only copy of the table stream; no append.
  publishTableRead(store);
  // `globalThis.pickSuitRandom` is the unit-interval fixture (a number).
  // Read once at mount, which is boot.js startup. Unset → Math.random.
  const random = readPickSuitRandom();

  let screen = "felt_idle_no_events";
  const paint = () => {
    root.innerHTML = presentNewShoeFragment(
      shell.html(),
      shell.focusKey(),
      new Set(shell.disabledSeats()),
      new Set(shell.playingSeats()),
    );
    applyTapped(root, lastTappedKey);
    root.querySelector("#shuffleBtn")?.addEventListener("click", () => {
      const result = shell.pressNewShoe();
      if (!result.cancelled) {
        screen = "felt_new_shoe";
        paint();
      }
    });
    root.querySelector("#nextHandBtn")?.addEventListener("click", () => {
      const result = shell.pressNextHand();
      if (!result.rejected) paint();
    });
    bindRankPad(root, shell, paint, random);
    bindSuitPad(root, shell, paint);
    bindBackspace(root, shell, paint);
    bindSplit(root, shell, paint, () => {
      screen = "felt_split";
    });
    bindFocus(root, shell, paint);
    bindChartTips(root);
    root.setAttribute("data-screen", screen);
  };

  document.addEventListener?.("keydown", (event) => {
    const key = event.key ?? "";
    if (key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault?.();
      shell.pressArrow(key === "ArrowLeft" ? "left" : "right");
      paint();
      return;
    }
    if (key === " ") {
      event.preventDefault?.();
      shell.pressSpace();
      paint();
      return;
    }
    if (key === "Backspace") {
      event.preventDefault?.();
      const result = shell.pressWithdraw();
      if (!result.rejected) paint();
      return;
    }
    if (Object.hasOwn(RANK_BY_KEY, key)) {
      const rank = RANK_BY_KEY[key];
      if (!rank) return;
      event.preventDefault?.();
      playRank(shell, paint, random, rank, false);
      return;
    }
    if (Object.hasOwn(SUIT_BY_KEY, key)) {
      const suit = SUIT_BY_KEY[key];
      if (!suit) return;
      event.preventDefault?.();
      const result = shell.pressSuit(suit);
      if (!result.rejected) paint();
    }
  });

  paint();
  return store;
}

/** `store.read` of the mounted table stream. Copies only — no writer, no second store. */
function publishTableRead(store: InMemoryEventStore): void {
  const readTable = () =>
    store.read(TABLE_STREAM).map((event) => ({ ...event }));
  Object.defineProperty(globalThis, "readTable", {
    configurable: true,
    enumerable: false,
    writable: false,
    value: readTable,
  });
}

/**
 * `globalThis.pickSuitRandom`: unit interval in `[0, 1)`.
 * Set before `boot.js` runs. Absent in production.
 */
function readPickSuitRandom(): () => number {
  const fixture = Reflect.get(globalThis, "pickSuitRandom");
  if (typeof fixture === "number" && Number.isFinite(fixture)) {
    return () => fixture;
  }
  return Math.random;
}

/** Rank pad and the 23:08 rank keys → observe-card, then set-suit from pickSuit. */
function bindRankPad(
  root: AppRoot,
  shell: NewShoeShell,
  paint: () => void,
  random: () => number,
): void {
  for (const button of Array.from(root.querySelectorAll("#cardsGrid button"))) {
    button.addEventListener("click", () => {
      const rank = button.getAttribute("data-rank");
      if (!rank) return;
      playRank(shell, paint, random, rank, true);
    });
  }
}

function playRank(
  shell: NewShoeShell,
  paint: () => void,
  random: () => number,
  rank: string,
  tapped: boolean,
): void {
  const observed = shell.pressRank(rank);
  if (observed.rejected) return;
  const suit = pickSuit(rank, rankSuitCells(observed.html), random);
  shell.pressSuit(suit);
  shell.advanceFocus();
  if (tapped) lastTappedKey = `rank:${rank}`;
  paint();
}

/** Rank×suit counts from the remaining view the shell just painted. */
function rankSuitCells(html: string): RankSuitCount[] {
  const match = /id="combinedChart-data">([^<]*)<\/script>/.exec(html);
  const json = match?.[1];
  if (!json) throw new Error("remaining view missing");
  const view = JSON.parse(json) as { remaining_by_rank_suit?: RankSuitCount[] };
  return view.remaining_by_rank_suit ?? [];
}

/** Every `#splitBtn-<seat>` → split hand on that seat. A button is absent unless felt shows it. */
function bindSplit(
  root: AppRoot,
  shell: NewShoeShell,
  paint: () => void,
  showSplit: () => void,
): void {
  for (const button of Array.from(root.querySelectorAll(".split-btn"))) {
    const seat = button.getAttribute("id")?.replace(/^splitBtn-/, "");
    if (!seat) continue;
    button.addEventListener("click", () => {
      const result = shell.pressSplit(seat);
      if (!result.rejected) {
        showSplit();
        paint();
      }
    });
  }
}

/** Phone backspace key. Same entry as the Backspace key: `pressWithdraw`. */
function bindBackspace(root: AppRoot, shell: NewShoeShell, paint: () => void): void {
  root.querySelector("#backspaceBtn")?.addEventListener("click", () => {
    const result = shell.pressWithdraw();
    if (result.rejected) return;
    lastTappedKey = "back";
    paint();
  });
}

/** Suit pad → POST set-suit on the focus seat. Rejected when no card is there. */
function bindSuitPad(root: AppRoot, shell: NewShoeShell, paint: () => void): void {
  for (const button of Array.from(root.querySelectorAll("#suitGrid button"))) {
    button.addEventListener("click", () => {
      const suit = button.getAttribute("data-suit");
      if (!suit) return;
      const result = shell.pressSuit(suit);
      if (result.rejected) return;
      lastTappedKey = `suit:${suit}`;
      paint();
    });
  }
}

/** Focus ring is UI chrome. A header click tells the shell the withdraw pile. Right-click toggles the seat and does not move focus. Double-click toggles the playing-seat mark. */
function bindFocus(root: AppRoot, shell: NewShoeShell, paint: () => void): void {
  const rounds = Array.from(root.querySelectorAll(".seat-round"));
  const seats = IDLE_SEATS;
  for (let index = 0; index < rounds.length; index += 1) {
    const round = rounds[index];
    const seat = seats[index];
    if (!round || !seat) continue;
    round.addEventListener("click", (event) => {
      // A paint replaces the header, so the browser's dblclick never lands
      // on the same node. The second click still arrives with detail >= 2
      // (a third quick click is detail 3 and toggles again).
      if ((event?.detail ?? 1) >= 2) shell.pressDoubleSeat(seat);
      else shell.pressSeat(seat);
      paint();
    });
    round.addEventListener(
      "touchend",
      (event) => {
        event?.preventDefault?.();
        shell.pressTouchEnd(seat, event?.timeStamp ?? 0);
        paint();
      },
      { passive: false },
    );
    round.addEventListener("contextmenu", (event) => {
      event?.preventDefault?.();
      shell.pressToggleSeat(seat);
      paint();
    });
  }
  for (const hand of Array.from(root.querySelectorAll(".split-hand"))) {
    const id = hand.querySelector?.(".hand")?.getAttribute("id") ?? "";
    const match = /^hand-([1-7][AB])$/.exec(id);
    const key = match?.[1];
    if (!key) continue;
    hand.addEventListener("click", () => {
      shell.pressPile(key);
      paint();
    });
  }
}

/** Rank or suit slice hover shows the projection tooltip. No command. */
function bindChartTips(root: AppRoot): void {
  const tip = root.querySelector(".d3-tooltip");
  if (!tip) return;
  const slices = [
    ...Array.from(root.querySelectorAll(".rank-path")),
    ...Array.from(root.querySelectorAll(".suit-slice")),
  ];
  for (const slice of slices) {
    slice.addEventListener("mouseenter", () => {
      tip.textContent = slice.getAttribute("data-tip");
      tip.hidden = false;
    });
    slice.addEventListener("mouseleave", () => {
      tip.hidden = true;
    });
  }
}

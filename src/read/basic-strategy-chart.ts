import type { Rank } from "../counting/maps.ts";

/**
 * Normative 17a chart, committed verbatim from issue #41.
 * The unit test parses test/fixtures/advice-17a-chart.txt on its own
 * and checks this string is that file.
 */
export const BASIC_STRATEGY_CHART_TEXT = "NORMATIVE CHART, 17a (dealer upcard across; H hit, S stand, D double, P split; 10 means any 10-value card). Rules: 8 decks, dealer stands on soft 17, double after split, double on any first two cards, dealer peeks, NO surrender, no resplit.\nHARD totals (no ace counted as 11):\n            |  2  3  4  5  6  7  8  9 10  A\n  hard 4     |  H  H  H  H  H  H  H  H  H  H\n  hard 5     |  H  H  H  H  H  H  H  H  H  H\n  hard 6     |  H  H  H  H  H  H  H  H  H  H\n  hard 7     |  H  H  H  H  H  H  H  H  H  H\n  hard 8     |  H  H  H  H  H  H  H  H  H  H\n  hard 9     |  H  D  D  D  D  H  H  H  H  H\n  hard 10    |  D  D  D  D  D  D  D  D  H  H\n  hard 11    |  D  D  D  D  D  D  D  D  D  H\n  hard 12    |  H  H  S  S  S  H  H  H  H  H\n  hard 13    |  S  S  S  S  S  H  H  H  H  H\n  hard 14    |  S  S  S  S  S  H  H  H  H  H\n  hard 15    |  S  S  S  S  S  H  H  H  H  H\n  hard 16    |  S  S  S  S  S  H  H  H  H  H\n  hard 17    |  S  S  S  S  S  S  S  S  S  S\nSOFT totals (an ace counted as 11; soft 12 is A,A on a split pile, plain total):\n            |  2  3  4  5  6  7  8  9 10  A\n  soft 12   |  H  H  H  H  H  H  H  H  H  H\n  soft 13   |  H  H  H  D  D  H  H  H  H  H\n  soft 14   |  H  H  H  D  D  H  H  H  H  H\n  soft 15   |  H  H  D  D  D  H  H  H  H  H\n  soft 16   |  H  H  D  D  D  H  H  H  H  H\n  soft 17   |  H  D  D  D  D  H  H  H  H  H\n  soft 18   |  S  D  D  D  D  S  S  H  H  H\n  soft 19   |  S  S  S  S  S  S  S  S  S  S\n  soft 20   |  S  S  S  S  S  S  S  S  S  S\nPAIRS (an unsplit two-card pair of the same point value; only these rows can say SPLIT; K,Q is 10,10 and stands):\n            |  2  3  4  5  6  7  8  9 10  A\n  A,A        |  P  P  P  P  P  P  P  P  P  P\n  10,10      |  S  S  S  S  S  S  S  S  S  S\n  9,9        |  P  P  P  P  P  S  P  P  S  S\n  8,8        |  P  P  P  P  P  P  P  P  P  P\n  7,7        |  P  P  P  P  P  P  H  H  H  H\n  6,6        |  P  P  P  P  P  H  H  H  H  H\n  5,5        |  D  D  D  D  D  D  D  D  H  H\n  4,4        |  H  H  H  P  P  H  H  H  H  H\n  3,3        |  P  P  P  P  P  P  H  H  H  H\n  2,2        |  P  P  P  P  P  P  H  H  H  H\nSPLIT PILE 1A or 1B holding a pair again (no resplit): use the HARD or SOFT row of its total (2,2 is hard 4, 8,8 is hard 16, A,A is soft 12), never the PAIRS rows.\n3 OR MORE CARDS (ruling_17a_three_plus_cards_no_double_fallback): a cell that says D shows H instead, except soft 18 which shows S. A cell that says P cannot occur (a pair needs exactly two cards, unsplit).\nEMPTY BOX instead of any cell: total is bust, 21 or blackjack; fewer than 2 cards on the seat or pile; no dealer card or dealer has 2 or more cards; seat 1 disabled; idle page or just after NEXT HAND or NEW SHOE.\nNO-SURRENDER CELLS (ruling_17a_no_surrender_best_other_move): hard 16 vs 9, 10, A and hard 15 vs 10 show H (the chart's late-surrender cells; 15 vs A and 16 vs 8 are H in this chart anyway).\nOTHER CELLS WORTH A SECOND LOOK (peek assumed): hard 10 vs 10 and A, hard 11 vs A (S17) all H; 5,5 is the hard 10 row, never SPLIT; A,7 vs 2 S and vs A H.\n";

export const CHART_UPCARDS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"] as const;
export type ChartUpcard = (typeof CHART_UPCARDS)[number];
export type ChartMark = "H" | "S" | "D" | "P";

type Row = Record<ChartUpcard, ChartMark>;

type Chart = {
  hard: Map<number, Row>;
  soft: Map<number, Row>;
  pairs: Map<string, Row>;
};

function parseChart(text: string): Chart {
  const hard = new Map<number, Row>();
  const soft = new Map<number, Row>();
  const pairs = new Map<string, Row>();
  for (const line of text.split("\n")) {
    const hardMatch = /^\s*hard\s+(\d+)\s*\|\s*(.+)\s*$/.exec(line);
    const softMatch = /^\s*soft\s+(\d+)\s*\|\s*(.+)\s*$/.exec(line);
    const pairMatch = /^\s*([A0-9]+),([A0-9]+)\s*\|\s*(.+)\s*$/.exec(line);
    if (hardMatch?.[1] && hardMatch[2]) {
      hard.set(Number(hardMatch[1]), marks(hardMatch[2]));
    } else if (softMatch?.[1] && softMatch[2]) {
      soft.set(Number(softMatch[1]), marks(softMatch[2]));
    } else if (pairMatch?.[1] && pairMatch[2] && pairMatch[3]) {
      pairs.set(`${pairMatch[1]},${pairMatch[2]}`, marks(pairMatch[3]));
    }
  }
  if (hard.size !== 14 || soft.size !== 9 || pairs.size !== 10) {
    throw new Error(`chart rows hard=${hard.size} soft=${soft.size} pairs=${pairs.size}`);
  }
  return { hard, soft, pairs };
}

function marks(body: string): Row {
  const tokens = body.trim().split(/\s+/);
  if (tokens.length !== CHART_UPCARDS.length) {
    throw new Error(`chart cell count ${tokens.length}`);
  }
  const row = {} as Row;
  CHART_UPCARDS.forEach((up, index) => {
    const token = tokens[index];
    if (token !== "H" && token !== "S" && token !== "D" && token !== "P") {
      throw new Error(`chart mark ${token}`);
    }
    row[up] = token;
  });
  return row;
}

const CHART = parseChart(BASIC_STRATEGY_CHART_TEXT);

/** Dealer upcard column. J, Q and K are the 10 column. */
export function chartUpcard(rank: Rank): ChartUpcard {
  if (rank === "A") return "A";
  if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") return "10";
  return rank as ChartUpcard;
}

export function hardMark(total: number, upcard: Rank): ChartMark {
  const row = CHART.hard.get(total);
  if (!row) throw new Error(`no hard ${total} row`);
  return row[chartUpcard(upcard)];
}

export function softMark(total: number, upcard: Rank): ChartMark {
  const row = CHART.soft.get(total);
  if (!row) throw new Error(`no soft ${total} row`);
  return row[chartUpcard(upcard)];
}

export function pairMark(key: string, upcard: Rank): ChartMark {
  const row = CHART.pairs.get(key);
  if (!row) throw new Error(`no pair ${key} row`);
  return row[chartUpcard(upcard)];
}

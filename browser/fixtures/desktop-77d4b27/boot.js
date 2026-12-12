"use strict";
(() => {
  // src/counting/maps.ts
  var RANKS = [
    "A",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "J",
    "Q",
    "K"
  ];
  var SUITS = ["spades", "hearts", "diamonds", "clubs"];
  var COUNT_SYSTEMS = ["HiLo", "APC", "Zen", "OmegaII"];
  var COUNT_MAPS = {
    HiLo: {
      A: -1,
      "2": 1,
      "3": 1,
      "4": 1,
      "5": 1,
      "6": 1,
      "7": 0,
      "8": 0,
      "9": 0,
      "10": -1,
      J: -1,
      Q: -1,
      K: -1
    },
    APC: {
      A: 0,
      "2": 1,
      "3": 2,
      "4": 2,
      "5": 3,
      "6": 2,
      "7": 2,
      "8": 1,
      "9": -1,
      "10": -3,
      J: -3,
      Q: -3,
      K: -3
    },
    Zen: {
      A: -1,
      "2": 1,
      "3": 1,
      "4": 2,
      "5": 2,
      "6": 2,
      "7": 1,
      "8": 0,
      "9": 0,
      "10": -2,
      J: -2,
      Q: -2,
      K: -2
    },
    OmegaII: {
      A: 0,
      "2": 1,
      "3": 1,
      "4": 2,
      "5": 2,
      "6": 2,
      "7": 1,
      "8": 0,
      "9": -1,
      "10": -2,
      J: -2,
      Q: -2,
      K: -2
    }
  };
  function countTag(system, rank) {
    return COUNT_MAPS[system][rank];
  }

  // src/counting/running-ace.ts
  function runningAce(acesLeft, decksLeft) {
    const expAces = 32 * decksLeft;
    return expAces > 0 ? acesLeft / expAces - 1 : 0;
  }

  // src/read/counts-info-bar.ts
  var SHOE_DECKS = 8;
  var CARDS_PER_DECK = 52;
  var ACES_PER_DECK = 4;
  var PANEL_CHROME = {
    id: "#infoBar",
    bg: "linear-gradient(#1e293b,#161b22)",
    padding: "12px",
    radius: "10px",
    font: "0.85rem",
    info_top: "flex space-evenly",
    counts_grid: "3-col center"
  };
  var LAYOUT_ORDER = "row1: P, D, RA; row2 grid: Hi-Lo RC/TC, APC TC, Zen TC, Omega II TC, Ace TC";
  function zeroRc() {
    return { HiLo: 0, APC: 0, Zen: 0, OmegaII: 0 };
  }
  function aceLabel(excess) {
    return `Ace: ${excess.toFixed(2)}`;
  }
  function present(fold) {
    const decksLeft = Math.max(fold.totalRemaining / CARDS_PER_DECK, 0.01);
    const penetration = ((1 - fold.totalRemaining / (fold.decks * CARDS_PER_DECK)) * 100).toFixed(2);
    const tc = (rc) => decksLeft > 0.01 ? rc / decksLeft : 0;
    const hiloTc = tc(fold.rc.HiLo);
    const ra = runningAce(fold.acesLeft, decksLeft);
    const negative = ra < 0;
    return {
      layout_order: LAYOUT_ORDER,
      penetration: `P: ${penetration}%`,
      decks_left: `D: ${decksLeft.toFixed(2)}`,
      decksLeft,
      acesLeft: fold.acesLeft,
      ra: {
        label: "RA:",
        value: ra.toFixed(2),
        numeric: ra,
        colour: negative ? "#ef4444" : "#22c55e",
        className: negative ? "negative" : ""
      },
      hilo_rc: fold.rc.HiLo,
      hilo_tc: hiloTc.toFixed(2),
      hilo_display: `Hi-Lo: ${fold.rc.HiLo} / ${hiloTc.toFixed(2)}`,
      apc_tc: `APC: ${tc(fold.rc.APC).toFixed(2)}`,
      zen_tc: `Zen: ${tc(fold.rc.Zen).toFixed(2)}`,
      omega_ii_tc: `Omega II: ${tc(fold.rc.OmegaII).toFixed(2)}`,
      ace_tc: aceLabel(aceExcess(fold.acesLeft, decksLeft)),
      panel_chrome: PANEL_CHROME
    };
  }
  function projectCountsInfoBar(events) {
    let fold;
    for (const event of events) {
      if (event.type === "shoe_started") {
        fold = {
          decks: event.decks,
          totalRemaining: event.decks * CARDS_PER_DECK,
          acesLeft: event.decks * ACES_PER_DECK,
          rc: zeroRc()
        };
      } else if (event.type === "card_observed" && fold) {
        fold.totalRemaining -= 1;
        for (const system of COUNT_SYSTEMS) {
          fold.rc[system] += countTag(system, event.rank);
        }
        if (event.rank === "A") {
          fold.acesLeft -= 1;
        }
      } else if (event.type === "card_withdrawn" && fold) {
        fold.totalRemaining += 1;
        for (const system of COUNT_SYSTEMS) {
          fold.rc[system] -= countTag(system, event.rank);
        }
        if (event.rank === "A") {
          fold.acesLeft += 1;
        }
      }
    }
    if (!fold) {
      throw new Error("counts info bar requires shoe_started");
    }
    return present(fold);
  }
  function aceExcess(acesLeft, decksLeft) {
    return decksLeft > 0.01 ? acesLeft / decksLeft - 4 : 0;
  }
  function freshShoeCountsInfoBar() {
    return projectCountsInfoBar([{ type: "shoe_started", decks: SHOE_DECKS }]);
  }

  // src/felt/mini-card-face.ts
  var SUIT_SYMBOL = {
    spades: "\u2660",
    hearts: "\u2665",
    diamonds: "\u2666",
    clubs: "\u2663"
  };
  var MINI_SUIT_COLOR = {
    hearts: "#dc2626",
    diamonds: "#dc2626",
    spades: "#000000",
    clubs: "#000000"
  };
  var MINI_CHROME = {
    className: "mini",
    width: "35px",
    height: "46px",
    borderRadius: "8px",
    margin: "0 auto -25px auto",
    flexShrink: "0",
    boxShadow: "0 4px 12px #0008,inset 0 0 20px rgba(255,255,255,0.1)",
    background: "linear-gradient(135deg,#fff,#f0f0f0)",
    border: "2px solid #333",
    position: "relative"
  };
  function displayRank(rank) {
    return rank === "10" ? "T" : rank;
  }
  function miniCardFace(rank, suit) {
    const painted = displayRank(rank);
    const symbol = SUIT_SYMBOL[suit];
    return {
      rank,
      suit,
      face: `${painted}${symbol}`,
      className: "mini",
      dataset: { val: rank, suit },
      corners: { topLeft: painted, bottomRight: painted },
      suits: { topRight: symbol, bottomLeft: symbol },
      color: MINI_SUIT_COLOR[suit],
      chrome: MINI_CHROME
    };
  }

  // src/felt/piled-card.ts
  function piledCard(rank, suit) {
    return {
      rank,
      suit,
      mini_card_face: miniCardFace(rank, suit)
    };
  }

  // src/felt/split-value.ts
  function splitValue(rank) {
    if (rank === "A") return 11;
    if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") return 10;
    return Number(rank);
  }
  function sameSplitValue(first, second) {
    return splitValue(first) === splitValue(second);
  }

  // src/write/events.ts
  var PLAYER_SEAT_COUNT = 7;
  var PLAYER_SEATS = Array.from(
    { length: PLAYER_SEAT_COUNT },
    (_, index) => `${index + 1}`
  );
  var SEATS = ["D", ...[...PLAYER_SEATS].reverse()];

  // src/read/felt-table.ts
  function emptyFelt() {
    return {
      seat_order: "D,7,6,5,4,3,2,1",
      seat_piles: SEATS.map((seat) => ({ seat, cards: [] })),
      split_piles: [],
      hand_totals: [],
      screen: {
        focus_seat: "1",
        hero_seat: "1",
        split_ready_seats: [],
        active_split: null,
        new_shoe: "start_shoe",
        next_hand: "complete_hand"
      }
    };
  }
  function computeTotal(ranks) {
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
    return total;
  }
  function totalColour(total) {
    if (total > 21) return "#ef4444";
    if (total === 21) return "rgb(0 255 245)";
    if (total >= 17) return "#22c55e";
    return "#ffd43f";
  }
  function withHandTotals(table, stale) {
    const hand_totals = [];
    for (const pile of table.seat_piles) {
      if (pile.cards.length > 0) {
        const total = computeTotal(pile.cards.map((card) => card.rank));
        hand_totals.push({
          seat: pile.seat,
          total,
          colour: totalColour(total),
          label: `Total: ${total}`
        });
      } else {
        const mark = stale.get(pile.seat);
        if (mark) {
          hand_totals.push({
            seat: pile.seat,
            total: mark.total,
            colour: mark.colour,
            label: mark.label,
            stale: true,
            card_total: 0
          });
        }
      }
      for (const split2 of table.split_piles) {
        if (split2.seat !== pile.seat) continue;
        if (split2.cards.length > 0) {
          const total = computeTotal(split2.cards.map((card) => card.rank));
          hand_totals.push({
            seat: split2.seat,
            hand: split2.hand,
            total,
            colour: totalColour(total),
            label: `Total: ${total}`
          });
        } else {
          const mark = stale.get(`${split2.seat}${split2.hand}`);
          if (mark) {
            hand_totals.push({
              seat: split2.seat,
              hand: split2.hand,
              total: mark.total,
              colour: mark.colour,
              label: mark.label,
              stale: true,
              card_total: 0
            });
          }
        }
      }
    }
    return {
      ...table,
      hand_totals,
      screen: {
        ...table.screen,
        split_ready_seats: splitReadySeats(table)
      }
    };
  }
  function splitReadySeats(table) {
    return table.seat_piles.filter((pile) => pile.seat !== "D").filter((pile) => !table.split_piles.some((split2) => split2.seat === pile.seat)).filter((pile) => {
      const [first, second] = pile.cards;
      return pile.cards.length === 2 && first !== void 0 && second !== void 0 && sameSplitValue(first.rank, second.rank);
    }).map((pile) => pile.seat);
  }
  function projectFeltTable(events) {
    let seenShoe = false;
    let table;
    const live = [];
    const stale = /* @__PURE__ */ new Map();
    for (const event of events) {
      if (event.type === "shoe_started") {
        seenShoe = true;
        live.length = 0;
        stale.clear();
        table = emptyFelt();
      } else if (event.type === "hand_completed" && seenShoe) {
        live.length = 0;
        stale.clear();
        table = emptyFelt();
      } else if (event.type === "card_observed" && table) {
        const decoded = decodeCardSeat(event.seat);
        if (decoded.hand === "main") {
          const pile = table.seat_piles.find((seat) => seat.seat === decoded.seat);
          if (!pile) {
            throw new Error(`no felt pile for seat ${event.seat}`);
          }
          pile.cards.push({ rank: event.rank, suit: null });
          stale.delete(event.seat);
          live.push({ seat: event.seat, pile: "main" });
        } else {
          let split2 = table.split_piles.find(
            (pile) => pile.seat === decoded.seat && pile.hand === decoded.hand
          );
          if (!split2) {
            split2 = { seat: decoded.seat, hand: decoded.hand, cards: [] };
            table.split_piles = [...table.split_piles, split2];
          }
          split2.cards.push({ rank: event.rank, suit: null });
          stale.delete(event.seat);
          live.push({ seat: event.seat, pile: decoded.hand });
          if (table.screen.active_split === event.seat && split2.cards.length >= 2) {
            table.screen = {
              ...table.screen,
              active_split: null,
              focus_seat: seatToTheLeft(decoded.seat)
            };
          }
        }
      } else if (event.type === "card_suit_set" && table) {
        const cards = cardsForSeat(table, event.seat);
        const index = cards.length - 1;
        const card = cards[index];
        if (!card) {
          throw new Error(`no observed card on seat ${event.seat}`);
        }
        cards[index] = piledCard(card.rank, event.suit);
      } else if (event.type === "hand_split" && table) {
        const pile = table.seat_piles.find((seat) => seat.seat === event.seat);
        if (!pile) {
          throw new Error(`no felt pile for seat ${event.seat}`);
        }
        if (table.split_piles.some((split2) => split2.seat === event.seat)) {
          throw new Error(`hand_split on seat ${event.seat} is already split`);
        }
        const [first, second] = pile.cards;
        if (pile.cards.length !== 2 || first === void 0 || second === void 0 || !sameSplitValue(first.rank, second.rank)) {
          throw new Error(`hand_split on seat ${event.seat} is not a pair`);
        }
        pile.cards = [];
        table.split_piles = [
          ...table.split_piles,
          { seat: event.seat, hand: "A", cards: [first] },
          { seat: event.seat, hand: "B", cards: [second] }
        ];
        const pending = live.filter(
          (card) => card.seat === event.seat && card.pile === "main"
        );
        const [left, right] = pending;
        if (pending.length !== 2 || left === void 0 || right === void 0) {
          throw new Error(`hand_split on seat ${event.seat} lost its cards`);
        }
        left.pile = "A";
        right.pile = "B";
        table.screen = {
          ...table.screen,
          active_split: `${event.seat}A`
        };
        stale.delete(event.seat);
      } else if (event.type === "card_withdrawn" && table) {
        const cards = cardsForSeat(table, event.seat);
        const card = cards.at(-1);
        if (!card || card.rank !== event.rank) {
          throw new Error(
            card ? "card_withdrawn is not the last registered card of that pile" : "card_withdrawn with no registered card"
          );
        }
        if (cards.length === 1) {
          const total = computeTotal(cards.map((item) => item.rank));
          stale.set(event.seat, {
            total,
            colour: totalColour(total),
            label: `Total: ${total}`
          });
        }
        cards.pop();
        if (!takeLive(live, event.seat)) {
          throw new Error("card_withdrawn with no registered card");
        }
      }
    }
    if (!table) {
      throw new Error("felt table requires shoe_started");
    }
    return withHandTotals(table, stale);
  }
  function decodeCardSeat(seat) {
    if (seat.length === 2 && (seat.endsWith("A") || seat.endsWith("B"))) {
      return {
        seat: seat.slice(0, 1),
        hand: seat.endsWith("A") ? "A" : "B"
      };
    }
    return { seat, hand: "main" };
  }
  function seatToTheLeft(seat) {
    const index = SEATS.indexOf(seat);
    return SEATS[index - 1] ?? seat;
  }
  function takeLive(live, seat) {
    const want = decodeCardSeat(seat);
    for (let index = live.length - 1; index >= 0; index -= 1) {
      const item = live[index];
      if (!item) continue;
      const base = decodeCardSeat(item.seat).seat;
      const hand = item.pile === "main" ? "main" : item.pile;
      if (base === want.seat && hand === want.hand) {
        live.splice(index, 1);
        return true;
      }
    }
    return false;
  }
  function cardsForSeat(table, seat) {
    const decoded = decodeCardSeat(seat);
    if (decoded.hand === "main") {
      const pile = table.seat_piles.find((item) => item.seat === decoded.seat);
      if (!pile) {
        throw new Error(`no felt pile for seat ${seat}`);
      }
      return pile.cards;
    }
    const split2 = table.split_piles.find(
      (pile) => pile.seat === decoded.seat && pile.hand === decoded.hand
    );
    if (!split2) {
      throw new Error(`no split pile ${decoded.hand} for seat ${decoded.seat}`);
    }
    return split2.cards;
  }

  // src/read/basic-strategy-chart.ts
  var BASIC_STRATEGY_CHART_TEXT = "NORMATIVE CHART, 17a (dealer upcard across; H hit, S stand, D double, P split; 10 means any 10-value card). Rules: 8 decks, dealer stands on soft 17, double after split, double on any first two cards, dealer peeks, NO surrender, no resplit.\nHARD totals (no ace counted as 11):\n            |  2  3  4  5  6  7  8  9 10  A\n  hard 4     |  H  H  H  H  H  H  H  H  H  H\n  hard 5     |  H  H  H  H  H  H  H  H  H  H\n  hard 6     |  H  H  H  H  H  H  H  H  H  H\n  hard 7     |  H  H  H  H  H  H  H  H  H  H\n  hard 8     |  H  H  H  H  H  H  H  H  H  H\n  hard 9     |  H  D  D  D  D  H  H  H  H  H\n  hard 10    |  D  D  D  D  D  D  D  D  H  H\n  hard 11    |  D  D  D  D  D  D  D  D  D  H\n  hard 12    |  H  H  S  S  S  H  H  H  H  H\n  hard 13    |  S  S  S  S  S  H  H  H  H  H\n  hard 14    |  S  S  S  S  S  H  H  H  H  H\n  hard 15    |  S  S  S  S  S  H  H  H  H  H\n  hard 16    |  S  S  S  S  S  H  H  H  H  H\n  hard 17    |  S  S  S  S  S  S  S  S  S  S\nSOFT totals (an ace counted as 11; soft 12 is A,A on a split pile, plain total):\n            |  2  3  4  5  6  7  8  9 10  A\n  soft 12   |  H  H  H  H  H  H  H  H  H  H\n  soft 13   |  H  H  H  D  D  H  H  H  H  H\n  soft 14   |  H  H  H  D  D  H  H  H  H  H\n  soft 15   |  H  H  D  D  D  H  H  H  H  H\n  soft 16   |  H  H  D  D  D  H  H  H  H  H\n  soft 17   |  H  D  D  D  D  H  H  H  H  H\n  soft 18   |  S  D  D  D  D  S  S  H  H  H\n  soft 19   |  S  S  S  S  S  S  S  S  S  S\n  soft 20   |  S  S  S  S  S  S  S  S  S  S\nPAIRS (an unsplit two-card pair of the same point value; only these rows can say SPLIT; K,Q is 10,10 and stands):\n            |  2  3  4  5  6  7  8  9 10  A\n  A,A        |  P  P  P  P  P  P  P  P  P  P\n  10,10      |  S  S  S  S  S  S  S  S  S  S\n  9,9        |  P  P  P  P  P  S  P  P  S  S\n  8,8        |  P  P  P  P  P  P  P  P  P  P\n  7,7        |  P  P  P  P  P  P  H  H  H  H\n  6,6        |  P  P  P  P  P  H  H  H  H  H\n  5,5        |  D  D  D  D  D  D  D  D  H  H\n  4,4        |  H  H  H  P  P  H  H  H  H  H\n  3,3        |  P  P  P  P  P  P  H  H  H  H\n  2,2        |  P  P  P  P  P  P  H  H  H  H\nSPLIT PILE 1A or 1B holding a pair again (no resplit): use the HARD or SOFT row of its total (2,2 is hard 4, 8,8 is hard 16, A,A is soft 12), never the PAIRS rows.\n3 OR MORE CARDS (ruling_17a_three_plus_cards_no_double_fallback): a cell that says D shows H instead, except soft 18 which shows S. A cell that says P cannot occur (a pair needs exactly two cards, unsplit).\nEMPTY BOX instead of any cell: total is bust, 21 or blackjack; fewer than 2 cards on the seat or pile; no dealer card or dealer has 2 or more cards; seat 1 disabled; idle page or just after NEXT HAND or NEW SHOE.\nNO-SURRENDER CELLS (ruling_17a_no_surrender_best_other_move): hard 16 vs 9, 10, A and hard 15 vs 10 show H (the chart's late-surrender cells; 15 vs A and 16 vs 8 are H in this chart anyway).\nOTHER CELLS WORTH A SECOND LOOK (peek assumed): hard 10 vs 10 and A, hard 11 vs A (S17) all H; 5,5 is the hard 10 row, never SPLIT; A,7 vs 2 S and vs A H.\n";
  var CHART_UPCARDS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"];
  function parseChart(text) {
    const hard = /* @__PURE__ */ new Map();
    const soft = /* @__PURE__ */ new Map();
    const pairs = /* @__PURE__ */ new Map();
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
  function marks(body) {
    const tokens = body.trim().split(/\s+/);
    if (tokens.length !== CHART_UPCARDS.length) {
      throw new Error(`chart cell count ${tokens.length}`);
    }
    const row = {};
    CHART_UPCARDS.forEach((up, index) => {
      const token = tokens[index];
      if (token !== "H" && token !== "S" && token !== "D" && token !== "P") {
        throw new Error(`chart mark ${token}`);
      }
      row[up] = token;
    });
    return row;
  }
  var CHART = parseChart(BASIC_STRATEGY_CHART_TEXT);
  function chartUpcard(rank) {
    if (rank === "A") return "A";
    if (rank === "10" || rank === "J" || rank === "Q" || rank === "K") return "10";
    return rank;
  }
  function hardMark(total, upcard) {
    const row = CHART.hard.get(total);
    if (!row) throw new Error(`no hard ${total} row`);
    return row[chartUpcard(upcard)];
  }
  function softMark(total, upcard) {
    const row = CHART.soft.get(total);
    if (!row) throw new Error(`no soft ${total} row`);
    return row[chartUpcard(upcard)];
  }
  function pairMark(key, upcard) {
    const row = CHART.pairs.get(key);
    if (!row) throw new Error(`no pair ${key} row`);
    return row[chartUpcard(upcard)];
  }

  // src/read/play-advice.ts
  var WORD = {
    H: "HIT",
    S: "STAND",
    D: "DOUBLE",
    P: "SPLIT"
  };
  function projectPlayAdvice(events) {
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
  function freshSeat() {
    return { split: false, cards: [], pileA: [], pileB: [] };
  }
  function fresh() {
    const seats = {};
    for (const seat of PLAYER_SEATS) seats[seat] = freshSeat();
    return { dealer: [], seats };
  }
  function dealerSeat(seat) {
    return seat === "D" || seat === "dealer";
  }
  function isPlayer(seat) {
    return PLAYER_SEATS.includes(seat);
  }
  function observe(state, seat, rank, seq) {
    if (dealerSeat(seat)) {
      state.dealer.push({ rank, seq });
      return;
    }
    if (isPlayer(seat)) {
      const hand2 = state.seats[seat];
      if (!hand2.split) hand2.cards.push({ rank, seq });
      return;
    }
    if (seat.length !== 2) return;
    const base = seat[0] ?? "";
    const pile = seat[1];
    if (!isPlayer(base) || pile !== "A" && pile !== "B") return;
    const hand = state.seats[base];
    if (!hand.split) return;
    (pile === "A" ? hand.pileA : hand.pileB).push({ rank, seq });
  }
  function withdraw(state, seat, rank) {
    const pile = pileFor(state, seat);
    if (!pile) return;
    const last = pile.at(-1);
    if (!last || last.rank !== rank) {
      throw new Error("card_withdrawn is not the last card on that play-advice pile");
    }
    pile.pop();
  }
  function pileFor(state, seat) {
    if (dealerSeat(seat)) return state.dealer;
    if (isPlayer(seat)) {
      const hand2 = state.seats[seat];
      if (!hand2.split) return hand2.cards;
      return void 0;
    }
    if (seat.length !== 2) return void 0;
    const base = seat[0] ?? "";
    const pile = seat[1];
    if (!isPlayer(base) || pile !== "A" && pile !== "B") return void 0;
    const hand = state.seats[base];
    if (!hand.split) return void 0;
    return pile === "A" ? hand.pileA : hand.pileB;
  }
  function split(state, seat) {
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
  function finish(state) {
    const dealer_card_count = state.dealer.length;
    const dealer_upcard = state.dealer[0]?.rank ?? null;
    const entries = [];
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
  function entry(seat, pile, cards, upcard, dealerCount, splitPile) {
    const last = [...cards].reverse().find((card) => card.seq !== null);
    const base = {
      seat,
      pile,
      card_count: cards.length,
      last_card_seq: last?.seq ?? null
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
      empty_reason: ""
    };
  }
  function handTotal(ranks) {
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
  function advise(ranks, shape, splitPile, upcard) {
    const pair = !splitPile && ranks.length === 2 && splitValue(ranks[0]) === splitValue(ranks[1]);
    let mark;
    if (pair) {
      mark = pairMark(pairKey(ranks[0]), upcard);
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
  function pairKey(rank) {
    const value = splitValue(rank);
    if (value === 11) return "A,A";
    if (value === 10) return "10,10";
    return `${value},${value}`;
  }

  // src/read/remaining-composition.ts
  var SUIT_DRAW = [
    { suit: "spades", symbol: "\u2660", colour: "#000" },
    { suit: "clubs", symbol: "\u2663", colour: "#006400" },
    { suit: "hearts", symbol: "\u2665", colour: "#dc2626" },
    { suit: "diamonds", symbol: "\u2666", colour: "#00008b" }
  ];
  var RANK_COLOURS = [
    "#ef4444",
    "#f97316",
    "#facc15",
    "#a3e635",
    "#22c55e",
    "#14b8a6",
    "#3b82f6",
    "#8b5cf6",
    "#ec4899",
    "#6366f1",
    "#1e40af",
    "#dc2626",
    "#991b1b"
  ];
  var PRESENTATION = {
    outer_rank_ring: {
      order: "A,2,3,4,5,6,7,8,9,10,J,Q,K",
      label: "slice label = remaining count",
      colours: RANK_COLOURS,
      geometry: "donut ring: outerRadius\u22480.8\xB7half, innerRadiusBase\u22480.5\xB7outer"
    },
    inner_suit_pie: {
      draw_order: "spades, clubs, hearts, diamonds",
      symbols: ["\u2660", "\u2663", "\u2665", "\u2666"],
      colours: ["#000", "#006400", "#dc2626", "#00008b"],
      geometry: "pie from center to innerRadiusBase; label = suit symbol"
    },
    tooltip: {
      format: "{label}: {value}",
      on: "hover rank or suit slice",
      style: "dark rgba tooltip .d3-tooltip"
    },
    chart_host: {
      id: "#combinedChart",
      note: "D3 render is implement detail; ResizeObserver re-renders on size change"
    }
  };
  function fullShoe(decks) {
    return {
      remaining_by_rank: RANKS.map((rank) => ({ rank, count: decks * 4 })),
      remaining_by_suit: SUIT_DRAW.map((entry2) => ({
        suit: entry2.suit,
        count: decks * 13
      })),
      remaining_by_rank_suit: RANKS.flatMap(
        (rank) => SUIT_DRAW.map((entry2) => ({
          rank,
          suit: entry2.suit,
          count: decks
        }))
      ),
      ...PRESENTATION
    };
  }
  function projectRemainingComposition(events) {
    let composition;
    let tracked = emptyTracked();
    for (const event of events) {
      if (event.type === "shoe_started") {
        composition = fullShoe(event.decks);
        tracked = emptyTracked();
      } else if (event.type === "hand_completed") {
        tracked = emptyTracked();
      } else if (event.type === "card_observed" && composition) {
        const slice = composition.remaining_by_rank.find(
          (row) => row.rank === event.rank
        );
        if (!slice) {
          throw new Error(`no remaining slice for rank ${event.rank}`);
        }
        slice.count -= 1;
        const card = {
          rank: event.rank,
          suit: null,
          seat: event.seat
        };
        cardsOn(tracked, event.seat).push(card);
      } else if (event.type === "card_suit_set" && composition) {
        const card = cardsOn(tracked, event.seat).at(-1);
        if (!card) {
          throw new Error(`no observed card on seat ${event.seat}`);
        }
        moveSuit(composition, card.rank, card.suit, event.suit);
        card.suit = event.suit;
      } else if (event.type === "hand_split" && composition) {
        const pile = cardsOn(tracked, event.seat);
        const [first, second] = pile;
        if (pile.length !== 2 || first === void 0 || second === void 0) {
          throw new Error(`hand_split on seat ${event.seat} lost its cards`);
        }
        const a = `${event.seat}A`;
        const b = `${event.seat}B`;
        first.seat = a;
        second.seat = b;
        tracked[a] = [first];
        tracked[b] = [second];
        tracked[event.seat] = [];
      } else if (event.type === "card_withdrawn" && composition) {
        const seatCards = cardsOn(tracked, event.seat);
        const card = seatCards.at(-1);
        if (!card) {
          throw new Error("card_withdrawn with no registered card");
        }
        if (card.rank !== event.rank) {
          throw new Error("card_withdrawn is not the last registered card of that pile");
        }
        seatCards.pop();
        const slice = composition.remaining_by_rank.find(
          (row) => row.rank === card.rank
        );
        if (!slice) {
          throw new Error(`no remaining slice for rank ${card.rank}`);
        }
        slice.count += 1;
        if (card.suit) {
          const restored = suitCell(composition, card.rank, card.suit);
          restored.bySuit.count += 1;
          restored.byRankSuit.count += 1;
        }
      }
    }
    if (!composition) {
      throw new Error("remaining composition requires shoe_started");
    }
    return composition;
  }
  function freshShoeRemaining() {
    return projectRemainingComposition([
      { type: "shoe_started", decks: SHOE_DECKS }
    ]);
  }
  function emptyTracked() {
    return {};
  }
  function cardsOn(tracked, seat) {
    const list = tracked[seat] ?? [];
    tracked[seat] = list;
    return list;
  }
  function moveSuit(composition, rank, from, to) {
    if (from === to) return;
    if (from) {
      const previous = suitCell(composition, rank, from);
      previous.bySuit.count += 1;
      previous.byRankSuit.count += 1;
    }
    const next = suitCell(composition, rank, to);
    next.byRankSuit.count -= 1;
    if (next.byRankSuit.count < 0) {
      next.byRankSuit.count = 0;
    } else {
      next.bySuit.count -= 1;
    }
  }
  function suitCell(composition, rank, suit) {
    const bySuit = composition.remaining_by_suit.find((row) => row.suit === suit);
    const byRankSuit = composition.remaining_by_rank_suit.find(
      (row) => row.rank === rank && row.suit === suit
    );
    if (!bySuit || !byRankSuit) {
      throw new Error(`no remaining cell for ${rank} of ${suit}`);
    }
    return { bySuit, byRankSuit };
  }

  // src/write/in-memory-store.ts
  var TABLE_STREAM = "table";
  function createInMemoryEventStore() {
    const streams = /* @__PURE__ */ new Map();
    return {
      read(streamId) {
        return streams.get(streamId) ?? [];
      },
      append(streamId, events) {
        const current = streams.get(streamId) ?? [];
        const recorded = events.map((event, index) => ({
          ...event,
          position: current.length + index + 1
        }));
        streams.set(streamId, [...current, ...recorded]);
        return recorded;
      }
    };
  }

  // src/write/complete-hand.ts
  function completeHand(store, streamId = TABLE_STREAM) {
    const events = store.append(streamId, [{ type: "hand_completed" }]);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("complete_hand appended no events");
    }
    return { ack: true, events, position };
  }

  // src/write/observe-card.ts
  function observeCard(store, command, streamId = TABLE_STREAM) {
    const events = store.append(streamId, [
      {
        type: "card_observed",
        rank: command.rank,
        seat: command.seat
      }
    ]);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("observe_card appended no events");
    }
    return { ack: true, events, position };
  }

  // src/write/set-suit.ts
  function setSuit(store, command, streamId = TABLE_STREAM) {
    const events = store.append(streamId, [
      {
        type: "card_suit_set",
        suit: command.suit,
        seat: command.seat
      }
    ]);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("set_suit appended no events");
    }
    return { ack: true, events, position };
  }

  // src/write/split-hand.ts
  var DEALER_SEAT = "D";
  function splitHand(store, command, streamId = TABLE_STREAM) {
    assertCanSplit(store.read(streamId), command.seat);
    const events = store.append(streamId, [
      { type: "hand_split", seat: command.seat }
    ]);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("split_hand appended no events");
    }
    return { ack: true, events, position };
  }
  function assertCanSplit(history, seat) {
    if (seat === DEALER_SEAT) {
      throw new Error("split_hand rejected: the dealer cannot split");
    }
    if (!PLAYER_SEATS.includes(seat)) {
      throw new Error("split_hand rejected: a split pile cannot be split again");
    }
    let shoe = false;
    let split2 = false;
    const ranks = [];
    for (const event of history) {
      if (event.type === "shoe_started") {
        shoe = true;
        split2 = false;
        ranks.length = 0;
      } else if (event.type === "hand_completed") {
        split2 = false;
        ranks.length = 0;
      } else if (event.type === "card_observed" && event.seat === seat) {
        ranks.push(event.rank);
      } else if (event.type === "card_withdrawn" && event.seat === seat) {
        const removed = ranks.pop();
        if (removed !== event.rank) {
          throw new Error("card_withdrawn is not the last registered card");
        }
      } else if (event.type === "hand_split" && event.seat === seat) {
        split2 = true;
        ranks.length = 0;
      }
    }
    if (!shoe) {
      throw new Error("split_hand requires a shoe");
    }
    if (split2) {
      throw new Error("split_hand rejected: seat is already split");
    }
    const [first, second] = ranks;
    if (ranks.length !== 2 || first === void 0 || second === void 0) {
      throw new Error("split_hand rejected: split is only allowed on the first two cards");
    }
    if (!sameSplitValue(first, second)) {
      throw new Error("split_hand rejected: cards must have the same point value");
    }
  }

  // src/write/start-shoe.ts
  function startShoe(store, command, streamId = TABLE_STREAM) {
    const shoeInProgress = store.read(streamId).some((event) => event.type === "shoe_started");
    const toAppend = shoeInProgress ? [
      { type: "hand_completed" },
      { type: "shoe_started", decks: command.decks }
    ] : [{ type: "shoe_started", decks: command.decks }];
    const events = store.append(streamId, toAppend);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("start_shoe appended no events");
    }
    return { ack: true, events, position };
  }

  // src/write/withdraw-card.ts
  function withdrawCard(store, command, streamId = TABLE_STREAM) {
    const pile = pilesFrom(store.read(streamId)).get(command.seat) ?? [];
    const last = pile.at(-1);
    if (!last) {
      throw new Error("withdraw_card requires a registered card");
    }
    if (last.rank !== command.rank) {
      throw new Error("withdraw_card targets the last registered card of that pile");
    }
    const events = store.append(streamId, [
      {
        type: "card_withdrawn",
        rank: command.rank,
        seat: command.seat
      }
    ]);
    const position = events.at(-1)?.position;
    if (position === void 0) {
      throw new Error("withdraw_card appended no events");
    }
    return { ack: true, events, position };
  }
  function pilesFrom(history) {
    const piles = /* @__PURE__ */ new Map();
    const pile = (seat) => {
      const found = piles.get(seat);
      if (found) return found;
      const created = [];
      piles.set(seat, created);
      return created;
    };
    for (const event of history) {
      if (event.type === "shoe_started" || event.type === "hand_completed") {
        piles.clear();
      } else if (event.type === "card_observed") {
        pile(event.seat).push({ rank: event.rank });
      } else if (event.type === "hand_split") {
        moveSplit(piles, event.seat);
      } else if (event.type === "card_withdrawn") {
        const cards = pile(event.seat);
        const removed = cards.at(-1);
        if (!removed || removed.rank !== event.rank) {
          throw new Error("card_withdrawn is not the last registered card of that pile");
        }
        cards.pop();
      }
    }
    return piles;
  }
  function moveSplit(piles, seat) {
    const cards = piles.get(seat) ?? [];
    const [first, second] = cards;
    if (cards.length !== 2 || first === void 0 || second === void 0) {
      throw new Error(`hand_split on seat ${seat} lost its cards`);
    }
    piles.set(seat, []);
    piles.set(`${seat}A`, [first]);
    piles.set(`${seat}B`, [second]);
  }

  // src/http/handle.ts
  var START_SHOE_PATH = "/commands/start-shoe";
  var OBSERVE_CARD_PATH = "/commands/observe-card";
  var SET_SUIT_PATH = "/commands/set-suit";
  var SPLIT_HAND_PATH = "/commands/split-hand";
  var WITHDRAW_CARD_PATH = "/commands/withdraw-card";
  var COMPLETE_HAND_PATH = "/commands/complete-hand";
  var FELT_PATH = "/views/felt";
  var COUNTS_PATH = "/views/counts";
  var REMAINING_PATH = "/views/remaining";
  var PLAY_ADVICE_PATH = "/views/play-advice";
  function handleHttp(store, request) {
    if (request.method === "POST" && request.path === START_SHOE_PATH) {
      const decks = readDecks(request.body);
      if (decks === void 0) {
        return { status: 400, body: { error: "decks_required" } };
      }
      const result = startShoe(store, { decks });
      return {
        status: 200,
        body: {
          ack: result.ack,
          events: result.events,
          position: result.position
        }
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
          position: result.position
        }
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
          position: result.position
        }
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
          position: result.position
        }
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
            position: result.position
          }
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (message.includes("requires a registered card") || message.includes("targets the last registered card")) {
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
          position: result.position
        }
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
  function readDecks(body) {
    if (typeof body !== "object" || body === null || !("decks" in body)) {
      return void 0;
    }
    const decks = body.decks;
    if (typeof decks !== "number") return void 0;
    return decks;
  }
  function readObserveCard(body) {
    if (typeof body !== "object" || body === null) return void 0;
    if (!("rank" in body) || !("seat" in body)) return void 0;
    const rank = body.rank;
    const seat = body.seat;
    if (!isRank(rank) || !isCardSeat(seat)) return void 0;
    return { rank, seat };
  }
  function readSetSuit(body) {
    if (typeof body !== "object" || body === null) return void 0;
    if (!("suit" in body) || !("seat" in body)) return void 0;
    const suit = body.suit;
    const seat = body.seat;
    if (!isSuit(suit) || !isCardSeat(seat)) return void 0;
    return { suit, seat };
  }
  function readSplitHand(body) {
    if (typeof body !== "object" || body === null) return void 0;
    if (!("seat" in body)) return void 0;
    const seat = body.seat;
    if (!isSeat(seat)) return void 0;
    return { seat };
  }
  function isRank(value) {
    return typeof value === "string" && RANKS.includes(value);
  }
  function isSuit(value) {
    return typeof value === "string" && SUITS.includes(value);
  }
  function isSeat(value) {
    return typeof value === "string" && SEATS.includes(value);
  }
  function isPlayerSeat(value) {
    return PLAYER_SEATS.includes(value);
  }
  function isCardSeat(value) {
    if (isSeat(value)) return true;
    if (typeof value !== "string" || value.length !== 2) return false;
    const hand = value[1];
    if (hand !== "A" && hand !== "B") return false;
    const base = value[0];
    return base !== void 0 && isPlayerSeat(base);
  }

  // src/felt/pick-suit.ts
  function pickSuit(rank, remainingByRankSuit, random) {
    let total = 0;
    const counts = SUITS.map((suit) => {
      const count = remainingByRankSuit.find(
        (cell) => cell.rank === rank && cell.suit === suit
      )?.count ?? 0;
      total += count;
      return count;
    });
    const first = SUITS[0];
    if (total === 0) return first;
    let rand = random() * total;
    for (let index = 0; index < SUITS.length; index += 1) {
      rand -= counts[index] ?? 0;
      if (rand <= 0) return SUITS[index] ?? first;
    }
    return first;
  }

  // src/ui/advice-box.ts
  var PLAYERS = ["1", "2", "3", "4", "5", "6", "7"];
  function selectAdviceChips(entries, marked, disabled, focus = null) {
    void focus;
    const marks2 = PLAYERS.filter((seat) => marked.has(seat));
    if (marks2.length === 0) return [];
    if (marks2.length === 1) {
      const seat = marks2[0] ?? "";
      if (disabled.has(seat)) return [];
      const mine = entries.filter((entry2) => entry2.seat === seat);
      const split2 = mine.some((entry2) => entry2.pile !== "none");
      if (!split2) {
        const hit = mine.find((entry2) => entry2.pile === "none" && entry2.advice !== "");
        return hit && hit.advice !== "" ? [{ text: hit.advice, word: hit.advice }] : [];
      }
      const chips2 = [];
      for (const pile of ["A", "B"]) {
        const hit = mine.find((entry2) => entry2.pile === pile && entry2.advice !== "");
        if (hit && hit.advice !== "") chips2.push({ text: `${hit.advice} ${pile}`, word: hit.advice });
      }
      return chips2;
    }
    const chips = [];
    for (const entry2 of entries) {
      if (entry2.advice === "") continue;
      if (!marked.has(entry2.seat) || disabled.has(entry2.seat)) continue;
      const label = entry2.pile === "none" ? entry2.seat : `${entry2.seat}${entry2.pile}`;
      chips.push({ text: `${label}: ${entry2.advice}`, word: entry2.advice });
    }
    return chips;
  }
  function renderAdviceBox(chips) {
    if (chips.length === 0) return `<div id="advice"></div>`;
    const body = chips.map((chip) => `<span class="adv-chip adv-${chip.word.toLowerCase()}">${chip.text}</span>`).join("");
    return `<div id="advice">${body}</div>`;
  }

  // src/ui/playing-seats.ts
  var PLAYERS2 = ["1", "2", "3", "4", "5", "6", "7"];
  function initialMarkState() {
    return { marks: /* @__PURE__ */ new Set(["1"]), lastTapSeat: null, lastTapAt: null };
  }
  function copyMarks(marks2) {
    return new Set(marks2);
  }
  function toggle(marks2, seat) {
    const next = copyMarks(marks2);
    if (!PLAYERS2.includes(seat)) return next;
    if (next.has(seat)) next.delete(seat);
    else next.add(seat);
    return next;
  }
  function reducePlayingMarks(state, action) {
    if (action.type === "reload") return initialMarkState();
    if (action.type === "next_hand" || action.type === "new_shoe") {
      return {
        marks: copyMarks(state.marks),
        lastTapSeat: state.lastTapSeat,
        lastTapAt: state.lastTapAt
      };
    }
    if (action.type === "double_click") {
      return {
        marks: toggle(state.marks, action.seat),
        lastTapSeat: state.lastTapSeat,
        lastTapAt: state.lastTapAt
      };
    }
    const same = state.lastTapSeat === action.seat && state.lastTapAt !== null;
    const gap = same ? action.at - state.lastTapAt : null;
    const toggled = gap !== null && gap > 0 && gap < 300;
    return {
      marks: toggled ? toggle(state.marks, action.seat) : copyMarks(state.marks),
      lastTapSeat: action.seat,
      lastTapAt: action.at
    };
  }
  function playingSeatList(marks2) {
    return PLAYERS2.filter((seat) => marks2.has(seat));
  }

  // src/ui/new-shoe-shell.ts
  var NEW_SHOE_CONFIRM = "Start fresh 8-deck shoe?";
  function createNewShoeShell(handle, confirm = () => true) {
    let page = renderIdle();
    let shoeLive = false;
    let focusHasCard = false;
    const splitReady = /* @__PURE__ */ new Set();
    let uiFocus = null;
    const disabled = /* @__PURE__ */ new Set();
    let markState = initialMarkState();
    let returnPile = null;
    let provenance = "observation";
    const splitBases = /* @__PURE__ */ new Set();
    let openSeat = "1";
    const registered = [];
    let feltNow = null;
    let countsNow = null;
    let remainingNow = null;
    let adviceNow = projectPlayAdvice([]);
    let lastDeal = null;
    return {
      html() {
        return page;
      },
      focusKey() {
        return uiFocus;
      },
      disabledSeats() {
        return [...disabled];
      },
      playingSeats() {
        return playingSeatList(markState.marks);
      },
      pressNewShoe() {
        if (!confirm(NEW_SHOE_CONFIRM)) return { cancelled: true };
        const post = handle({
          method: "POST",
          path: START_SHOE_PATH,
          body: { decks: SHOE_DECKS }
        });
        if (post.status !== 200) {
          throw new Error(`start_shoe HTTP ${post.status}`);
        }
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        shoeLive = true;
        registered.length = 0;
        focusHasCard = false;
        openSeat = "1";
        uiFocus = "1";
        disabled.clear();
        markState = reducePlayingMarks(markState, { type: "new_shoe" });
        returnPile = null;
        provenance = "observation";
        lastDeal = null;
        rememberViews(felt, counts, remaining);
        draw();
        return { cancelled: false, post, html: page };
      },
      pressRank(rank) {
        if (!shoeLive || !isPadRank(rank)) return { rejected: true };
        returnPile = null;
        retargetDisabledFocus();
        const seat = uiFocus ?? "1";
        const post = handle({
          method: "POST",
          path: OBSERVE_CARD_PATH,
          body: { rank, seat }
        });
        if (post.status !== 200) {
          throw new Error(`observe_card HTTP ${post.status}`);
        }
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        rememberViews(felt, counts, remaining);
        registered.push({ rank, seat });
        openSeat = seat;
        focusHasCard = true;
        lastDeal = { seat, length: pileLength(felt, seat) };
        draw();
        return { rejected: false, post, html: page };
      },
      pressSuit(suit) {
        if (!shoeLive || !focusHasCard || !isPadSuit(suit)) return { rejected: true };
        const post = handle({
          method: "POST",
          path: SET_SUIT_PATH,
          body: { suit, seat: openSeat }
        });
        if (post.status !== 200) {
          throw new Error(`set_suit HTTP ${post.status}`);
        }
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        rememberViews(felt, counts, remaining);
        draw();
        return { rejected: false, post, html: page };
      },
      pressSplit(seat) {
        if (!shoeLive || !splitReady.has(seat)) return { rejected: true };
        const post = handle({
          method: "POST",
          path: SPLIT_HAND_PATH,
          body: { seat }
        });
        if (post.status !== 200) {
          throw new Error(`split_hand HTTP ${post.status}`);
        }
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        rekeySplit(seat);
        uiFocus = `${seat}A`;
        provenance = "manual";
        returnPile = null;
        rememberViews(felt, counts, remaining);
        draw();
        return { rejected: false, post, html: page };
      },
      pressSeat(seat) {
        focusHeader(seat);
      },
      pressDoubleSeat(seat) {
        markState = reducePlayingMarks(markState, { type: "double_click", seat });
        focusHeader(seat);
      },
      pressTouchEnd(seat, at) {
        markState = reducePlayingMarks(markState, { type: "touchend", seat, at });
        focusHeader(seat);
      },
      pressPile(key) {
        const match = /^([1-7])([AB])$/.exec(key);
        if (!match) return;
        const seat = match[1] ?? "";
        const hand = match[2] ?? "";
        returnPile = null;
        if (disabled.has(seat)) {
          const dest = walkActive(moveLeft(seat));
          uiFocus = splitBases.has(dest) ? `${dest}${duePile(dest)}` : dest;
        } else {
          uiFocus = `${seat}${hand}`;
        }
        provenance = "manual";
        repaint();
      },
      pressArrow(direction) {
        if (!shoeLive || !uiFocus) return;
        returnPile = null;
        const base = focusBase(uiFocus);
        if (!base) return;
        if (direction === "left") {
          if (uiFocus.endsWith("A") && pilePhase(base, "B") === "open") {
            uiFocus = `${base}B`;
          } else {
            uiFocus = enterSeat(moveLeft(base), "right");
          }
        } else if (uiFocus.endsWith("B") && pilePhase(base, "A") === "open") {
          uiFocus = `${base}A`;
        } else {
          uiFocus = enterSeat(moveRight(base), "left");
        }
        provenance = "manual";
        repaint();
      },
      pressSpace() {
        if (!uiFocus) return;
        const base = focusBase(uiFocus);
        if (!base || base === "D") return;
        returnPile = null;
        if (disabled.has(base)) {
          disabled.delete(base);
          repaint();
          return;
        }
        disabled.add(base);
        uiFocus = enterSeat(moveLeft(base), "right");
        provenance = "manual";
        repaint();
      },
      pressToggleSeat(seat) {
        if (seat === "D" || !isPlainSeat(seat)) return;
        if (disabled.has(seat)) disabled.delete(seat);
        else disabled.add(seat);
        repaint();
      },
      advanceFocus() {
        if (!lastDeal) return;
        const from = lastDeal.seat;
        const total = totalOf(from);
        const done = total >= 21;
        const next = computeNext(from, lastDeal.length, done);
        uiFocus = next;
        provenance = "observation";
        returnPile = done && next !== from ? from : null;
        repaint();
      },
      pressWithdraw() {
        const target = withdrawTarget();
        if (!shoeLive || !target) return { rejected: true };
        const post = handle({
          method: "POST",
          path: WITHDRAW_CARD_PATH,
          body: { rank: target.rank, seat: target.seat }
        });
        if (post.status !== 200) {
          throw new Error(`withdraw_card HTTP ${post.status}`);
        }
        dropRegistered(target.rank, target.seat);
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        rememberViews(felt, counts, remaining);
        const jumped = returnPile !== null && target.seat === returnPile;
        returnPile = null;
        if (jumped) {
          uiFocus = target.seat;
          provenance = "manual";
        }
        focusHasCard = registered.some((card) => card.seat === openSeat);
        draw();
        return { rejected: false, post, html: page };
      },
      pressNextHand() {
        if (!shoeLive) return { rejected: true };
        const post = handle({
          method: "POST",
          path: COMPLETE_HAND_PATH
        });
        if (post.status !== 200) {
          throw new Error(`complete_hand HTTP ${post.status}`);
        }
        const felt = view(handle({ method: "GET", path: FELT_PATH }), "felt");
        const counts = view(
          handle({ method: "GET", path: COUNTS_PATH }),
          "counts"
        );
        const remaining = view(
          handle({ method: "GET", path: REMAINING_PATH }),
          "remaining"
        );
        registered.length = 0;
        focusHasCard = false;
        openSeat = "1";
        uiFocus = firstPlaying();
        returnPile = null;
        provenance = "observation";
        lastDeal = null;
        markState = reducePlayingMarks(markState, { type: "next_hand" });
        rememberViews(felt, counts, remaining);
        draw();
        return { rejected: false, post, html: page };
      }
    };
    function focusHeader(seat) {
      if (!isPlainSeat(seat)) return;
      returnPile = null;
      if (seat !== "D" && disabled.has(seat)) {
        const dest = walkActive(moveLeft(seat));
        uiFocus = splitBases.has(dest) ? `${dest}${duePile(dest)}` : dest;
      } else {
        uiFocus = splitBases.has(seat) ? `${seat}${duePile(seat)}` : seat;
      }
      provenance = "manual";
      repaint();
    }
    function duePile(seat) {
      return autoDue(seat) ?? "A";
    }
    function totalOf(seat) {
      return computeTotal(cardsOn2(seat).map((card) => card.rank));
    }
    function cardsOn2(seat) {
      if (!feltNow) return [];
      if (seat.length === 2 && (seat.endsWith("A") || seat.endsWith("B"))) {
        const hand = seat.endsWith("A") ? "A" : "B";
        const base = seat.slice(0, 1);
        return feltNow.split_piles.find((pile) => pile.seat === base && pile.hand === hand)?.cards ?? [];
      }
      return feltNow.seat_piles.find((pile) => pile.seat === seat)?.cards ?? [];
    }
    function pilePhase(base, hand) {
      if (!splitBases.has(base)) return "absent";
      const cards = cardsOn2(`${base}${hand}`);
      if (cards.length === 0) return "empty";
      if (computeTotal(cards.map((card) => card.rank)) >= 21) return "done";
      return "open";
    }
    function autoDue(base) {
      const a = pilePhase(base, "A");
      const b = pilePhase(base, "B");
      if (a === "open" || a === "empty") return "A";
      if (b === "open" || b === "empty") return "B";
      return null;
    }
    function firstPlaying() {
      for (const seat of ["1", "2", "3", "4", "5", "6", "7"]) {
        if (!disabled.has(seat)) return seat;
      }
      return "D";
    }
    function isLastActive(seat) {
      for (let number = 7; number >= 1; number -= 1) {
        const candidate = String(number);
        if (!disabled.has(candidate)) return candidate === seat;
      }
      return false;
    }
    function landAuto(start) {
      let seat = start;
      for (let guard = 0; guard < MOVE_LEFT.length * 2; guard += 1) {
        if (seat !== "D" && disabled.has(seat)) {
          seat = moveLeft(seat);
          continue;
        }
        if (splitBases.has(seat)) {
          const due = autoDue(seat);
          if (due) return `${seat}${due}`;
          seat = moveLeft(seat);
          continue;
        }
        return seat;
      }
      return firstPlaying();
    }
    function walkActive(start) {
      let seat = start;
      for (let guard = 0; guard < MOVE_LEFT.length * 2; guard += 1) {
        if (seat === "D" || !disabled.has(seat)) return seat;
        seat = moveLeft(seat);
      }
      return start;
    }
    function retargetDisabledFocus() {
      if (!uiFocus) return;
      const base = focusBase(uiFocus);
      if (!base || base === "D" || !disabled.has(base)) return;
      uiFocus = landAuto(moveLeft(base));
    }
    function arrowPile(base, from) {
      const nearest = from === "right" ? "A" : "B";
      const other = nearest === "A" ? "B" : "A";
      const near = pilePhase(base, nearest);
      const alt = pilePhase(base, other);
      if ((near === "empty" || near === "done") && alt === "open") return other;
      return nearest;
    }
    function enterSeat(start, from) {
      const step = from === "right" ? moveLeft : moveRight;
      let seat = start;
      for (let guard = 0; guard < MOVE_LEFT.length * 2; guard += 1) {
        if (seat !== "D" && disabled.has(seat)) {
          seat = step(seat);
          continue;
        }
        if (splitBases.has(seat)) return `${seat}${arrowPile(seat, from)}`;
        return seat;
      }
      return seat;
    }
    function computeNext(seat, length, done) {
      if (seat.length === 2 && (seat.endsWith("A") || seat.endsWith("B"))) {
        const base = seat.slice(0, 1);
        const leave = length === 2 || length > 2 && done;
        if (!leave) return seat;
        if (seat.endsWith("A")) {
          const b = pilePhase(base, "B");
          if (b === "open" || b === "empty") return `${base}B`;
          return landAuto(moveLeft(base));
        }
        return landAuto(moveLeft(base));
      }
      if (seat === "D") {
        if (length === 1 || done) return landAuto(firstPlaying());
        return "D";
      }
      if (length > 2 && !done) return seat;
      if (length <= 0) return seat;
      if (length === 2 && isLastActive(seat)) return landAuto(firstPlaying());
      return landAuto(moveLeft(seat));
    }
    function withdrawTarget() {
      if (provenance === "manual") {
        if (!uiFocus) return void 0;
        for (let index = registered.length - 1; index >= 0; index -= 1) {
          const card = registered[index];
          if (card && card.seat === uiFocus) return card;
        }
        return void 0;
      }
      return registered.at(-1);
    }
    function dropRegistered(rank, seat) {
      for (let index = registered.length - 1; index >= 0; index -= 1) {
        const card = registered[index];
        if (card && card.rank === rank && card.seat === seat) {
          registered.splice(index, 1);
          return;
        }
      }
    }
    function rekeySplit(base) {
      const hits = registered.filter((card) => card.seat === base);
      if (hits.length !== 2) return;
      let seen = 0;
      for (const card of registered) {
        if (card.seat !== base) continue;
        card.seat = seen === 0 ? `${base}A` : `${base}B`;
        seen += 1;
      }
      if (openSeat === base) openSeat = `${base}B`;
    }
    function rememberViews(felt, counts, remaining) {
      feltNow = felt;
      countsNow = counts;
      remainingNow = remaining;
      adviceNow = view(
        handle({ method: "GET", path: PLAY_ADVICE_PATH }),
        "play_advice"
      );
      splitReady.clear();
      for (const seat of felt.screen.split_ready_seats) splitReady.add(seat);
      splitBases.clear();
      for (const pile of felt.split_piles) splitBases.add(pile.seat);
    }
    function repaint() {
      if (!shoeLive || !feltNow || !countsNow || !remainingNow) return;
      draw();
    }
    function draw() {
      if (!feltNow || !countsNow || !remainingNow) return;
      page = renderNewShoe(
        feltNow,
        countsNow,
        remainingNow,
        uiFocus,
        disabled,
        adviceNow,
        markState.marks
      );
    }
  }
  function view(response, name) {
    if (response.status !== 200 || response.body === null || typeof response.body !== "object") {
      throw new Error(`${name} HTTP ${response.status}`);
    }
    return response.body;
  }
  function frame(body) {
    return `<button id="shuffleBtn" type="button">NEW SHOE</button>
<button id="nextHandBtn" type="button">NEXT HAND</button>
${renderRankPad()}
${renderSuitPad()}
${body}`;
  }
  function renderRankPad() {
    const buttons = RANKS.map(
      (rank) => `<button type="button" data-rank="${rank}">${rank}</button>`
    ).join("");
    return `<div id="cardsGrid">${buttons}</div>`;
  }
  function renderSuitPad() {
    const buttons = [...SUITS].reverse().map((suit) => {
      return `<button type="button" class="suit-btn card-btn ${suit}" data-suit="${suit}">${SUIT_SYMBOL[suit]}</button>`;
    }).join("");
    return `<div id="suitGrid">${buttons}</div>`;
  }
  function isPadRank(value) {
    return RANKS.includes(value);
  }
  function isPadSuit(value) {
    return SUITS.includes(value);
  }
  function isPlainSeat(value) {
    return value === "D" || /^[1-7]$/.test(value);
  }
  var MOVE_LEFT = ["1", "2", "3", "4", "5", "6", "7", "D"];
  function moveLeft(seat) {
    const index = MOVE_LEFT.indexOf(seat);
    if (index < 0) return "1";
    return MOVE_LEFT[(index + 1) % MOVE_LEFT.length] ?? "1";
  }
  function moveRight(seat) {
    const index = MOVE_LEFT.indexOf(seat);
    if (index < 0) return "D";
    return MOVE_LEFT[(index - 1 + MOVE_LEFT.length) % MOVE_LEFT.length] ?? "D";
  }
  function pileLength(felt, seat) {
    if (seat.length === 2 && (seat.endsWith("A") || seat.endsWith("B"))) {
      const hand = seat.endsWith("A") ? "A" : "B";
      const base = seat.slice(0, 1);
      return felt.split_piles.find((pile) => pile.seat === base && pile.hand === hand)?.cards.length ?? 0;
    }
    return felt.seat_piles.find((pile) => pile.seat === seat)?.cards.length ?? 0;
  }
  function focusBase(focus) {
    if (!focus) return null;
    return focus.length === 2 ? focus.slice(0, 1) : focus;
  }
  function renderIdle() {
    return frame(
      `<div id="table"></div>
${renderAdviceBox([])}
${renderInfo(freshShoeCountsInfoBar())}
${renderDonut(freshShoeRemaining())}`
    );
  }
  function renderNewShoe(felt, counts, remaining, focus, disabled, advice, playing) {
    const seats = felt.seat_piles.map((pile) => renderSeat(felt, pile, focus, disabled, playing)).join("\n");
    const box = renderAdviceBox(selectAdviceChips(advice.entries, playing, disabled, focus));
    return frame(
      `<div id="table">
${seats}
</div>
${box}
${renderInfo(counts)}
${renderDonut(remaining)}`
    );
  }
  function renderSeat(felt, pile, focus, disabled, playing) {
    const classes = ["seat-round"];
    if (disabled.has(pile.seat)) classes.push("disabled");
    if (pile.seat === focusBase(focus)) classes.push("active");
    if (playing.has(pile.seat)) classes.push("your-seat");
    const split2 = felt.split_piles.filter((item) => item.seat === pile.seat);
    const cards = split2.length === 0 ? pile.cards.map((card) => renderCard(card)).join("") : "";
    const totals = split2.length === 0 ? felt.hand_totals.filter((total) => total.seat === pile.seat && total.hand === void 0).map(
      (total) => `<div class="hand-total" style="color:${total.colour}">${total.label}</div>`
    ).join("") : "";
    const hidden = split2.length > 0 ? ` style="display:none"` : "";
    return `<section class="seat" data-seat="${pile.seat}"><div class="${classes.join(" ")}">${pile.seat}</div>${totals}<div class="hand" id="hand-${pile.seat}"${hidden}>${cards}</div>${renderSplit(felt, pile.seat, split2, focus)}${renderSplitButton(felt, pile.seat)}</section>`;
  }
  function renderSplit(felt, seat, piles, focus) {
    if (piles.length === 0) return "";
    const hands = piles.map((pile) => {
      const cards = pile.cards.map((card) => renderCard(card)).join("");
      const totals = felt.hand_totals.filter((total) => total.seat === seat && total.hand === pile.hand).map(
        (total) => `<div class="hand-total" style="color:${total.colour}">${total.label}</div>`
      ).join("");
      const focused = focus === `${seat}${pile.hand}`;
      return `<div class="split-hand${focused ? " active" : ""}"><div class="split-label">${pile.hand}</div><div class="hand" id="hand-${seat}${pile.hand}">${totals}${cards}</div></div>`;
    }).join("");
    return `<div class="split-container" id="split-${seat}">${hands}</div>`;
  }
  function renderSplitButton(felt, seat) {
    if (!felt.screen.split_ready_seats.includes(seat)) return "";
    return `<button class="split-btn" id="splitBtn-${seat}" type="button">SPLIT</button>`;
  }
  function renderCard(card) {
    const painted = displayRank(card.rank);
    const corners = `<span class="corner top-left">${painted}</span><span class="corner bottom-right">${painted}</span>`;
    if (card.suit === null) {
      return `<div class="mini rank-only" data-rank="${card.rank}" data-suit="">${corners}</div>`;
    }
    const symbol = SUIT_SYMBOL[card.suit];
    return `<div class="mini" data-rank="${card.rank}" data-suit="${card.suit}">${corners}<span class="suit top-right">${symbol}</span><span class="suit bottom-left">${symbol}</span></div>`;
  }
  function renderInfo(counts) {
    const chrome = counts.panel_chrome;
    return `<section id="infoBar" data-chrome-id="${chrome.id}" style="background:${chrome.bg};padding:${chrome.padding};border-radius:${chrome.radius};font-size:${chrome.font}"><div class="info-top" data-info-top="${chrome.info_top}" data-layout="${counts.layout_order}"><span id="penetration">${counts.penetration}</span><span id="decksLeft">${counts.decks_left}</span><span id="ra" class="${counts.ra.className}" data-value="${counts.ra.value}" style="color:${counts.ra.colour}">${counts.ra.label} ${counts.ra.value}</span></div><div class="counts" data-counts-grid="${chrome.counts_grid}"><span id="hiLo">${counts.hilo_display}</span><span id="apcTC">${counts.apc_tc}</span><span id="zenTC">${counts.zen_tc}</span><span id="omegaIITC">${counts.omega_ii_tc}</span><span id="aceTC">${counts.ace_tc}</span></div></section>`;
  }
  function renderDonut(remaining) {
    const hostId = remaining.chart_host.id.startsWith("#") ? remaining.chart_host.id.slice(1) : remaining.chart_host.id;
    const json = JSON.stringify(remaining).replaceAll("<", "\\u003c");
    const size = 100;
    const outer = size / 2 * 0.8;
    const inner = outer * 0.5;
    const ranks = remaining.remaining_by_rank;
    const suitRows = remaining["remaining_by_suit"];
    const rankArcs = pieArcs(ranks.map((slice) => slice.count));
    const suitArcs = pieArcs(suitRows.map((slice) => slice.count));
    const rankPaths = ranks.map((slice, index) => {
      const arc = rankArcs[index];
      if (!arc) return "";
      const path = ringPath(inner, outer, arc.start, arc.end);
      if (!path) return "";
      const colour = remaining.outer_rank_ring.colours[index] ?? "#eee";
      const tip = tipFor(remaining, slice.rank, slice.count);
      return `<path class="rank-path" data-chart-rank="${slice.rank}" data-tip="${tip}" fill="${colour}" d="${path}"></path>`;
    }).join("");
    const rankLabels = ranks.map((slice, index) => {
      const arc = rankArcs[index];
      if (!arc || arc.end <= arc.start) return "";
      const [x, y] = centroid((inner * 0.8 + outer * 0.9) / 2, arc.start, arc.end);
      return `<text class="rank-label" data-chart-rank="${slice.rank}" text-anchor="middle" font-size="8" fill="#eee" dy=".35em" transform="translate(${x},${y})">${slice.count}</text>`;
    }).join("");
    const suitSlices = suitRows.map((slice, index) => {
      const arc = suitArcs[index];
      if (!arc) return "";
      const path = ringPath(0, inner, arc.start, arc.end);
      if (!path) return "";
      const symbol = remaining.inner_suit_pie.symbols[index] ?? slice.suit;
      const colour = remaining.inner_suit_pie.colours[index] ?? "#000";
      const tip = tipFor(remaining, symbol, slice.count);
      const [x, y] = centroid(inner / 2, arc.start, arc.end);
      return `<g class="suit-slice" data-suit="${slice.suit}" data-tip="${tip}"><path fill="${colour}" d="${path}"></path><text class="suit-label" text-anchor="middle" font-size="14" fill="#fff" dy=".35em" transform="translate(${x},${y})">${symbol}</text></g>`;
    }).join("");
    return `<div id="${hostId}"><svg viewBox="0 0 ${size} ${size}" width="100%" height="180" preserveAspectRatio="xMidYMid meet" role="img"><g transform="translate(${size / 2},${size / 2})"><g class="rank-ring">${rankPaths}${rankLabels}</g><g class="suit-pie">${suitSlices}</g></g></svg><span class="d3-tooltip" hidden></span></div>
<script type="application/json" id="combinedChart-data">${json}<\/script>`;
  }
  var TAU = Math.PI * 2;
  function pieArcs(values) {
    const total = values.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return values.map(() => ({ start: 0, end: 0 }));
    let cursor = 0;
    return values.map((value, index) => {
      const start = cursor;
      const end = index === values.length - 1 ? TAU : cursor + value / total * TAU;
      cursor = end;
      return { start, end };
    });
  }
  function ringPath(inner, outer, start, end) {
    const span = end - start;
    if (span <= 1e-6) return "";
    const large = span > Math.PI ? 1 : 0;
    const [x0, y0] = pt(outer, start);
    const [x1, y1] = pt(outer, end);
    if (inner <= 0) {
      return `M 0 0 L ${x0} ${y0} A ${outer} ${outer} 0 ${large} 1 ${x1} ${y1} Z`;
    }
    const [x2, y2] = pt(inner, end);
    const [x3, y3] = pt(inner, start);
    return `M ${x0} ${y0} A ${outer} ${outer} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${inner} ${inner} 0 ${large} 0 ${x3} ${y3} Z`;
  }
  function centroid(radius, start, end) {
    return pt(radius, (start + end) / 2);
  }
  function pt(radius, angle) {
    return [round(Math.sin(angle) * radius), round(-Math.cos(angle) * radius)];
  }
  function round(value) {
    return Math.round(value * 1e3) / 1e3;
  }
  function tipFor(remaining, label, value) {
    return remaining.tooltip.format.replaceAll("{label}", label).replaceAll("{value}", String(value));
  }

  // src/pages/new-shoe-page.ts
  var RANK_BY_KEY = {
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
    "\xE5": "K",
    "/": "J",
    "*": "Q",
    "-": "K"
  };
  var SUIT_BY_KEY = {
    s: "spades",
    d: "diamonds",
    x: "hearts",
    c: "clubs"
  };
  function idleSeatChrome(focus, disabled, playing) {
    return SEATS.map((seat) => {
      const classes = ["seat-round"];
      if (disabled.has(seat)) classes.push("disabled");
      if (seat === focus) classes.push("active");
      if (playing.has(seat)) classes.push("your-seat");
      return `<section class="seat" data-seat="${seat}"><div class="${classes.join(" ")}">${seat}</div><div class="hand" id="hand-${seat}"></div></section>`;
    }).join("");
  }
  function presentNewShoeFragment(fragment, focus = null, disabled = /* @__PURE__ */ new Set(), playing = /* @__PURE__ */ new Set(["1"])) {
    return fragment.replace(
      '<button id="shuffleBtn" type="button">NEW SHOE</button>\n<button id="nextHandBtn" type="button">NEXT HAND</button>',
      '<div class="topbar"><button class="btn shuffle" id="shuffleBtn" type="button">NEW SHOE</button><button class="btn next-hand" id="nextHandBtn" type="button">NEXT HAND</button></div>'
    ).replace(
      '<div id="table">',
      '<div class="table-container"><div class="table" id="table">'
    ).replace(
      '</div>\n<div id="advice"',
      '</div></div>\n<div id="advice"'
    ).replace(
      /<div id="combinedChart">[\s\S]*?<\/div>/,
      (host) => `<div class="bottom"><div class="charts-grid">${host}</div></div>`
    ).replace(
      '<div class="table" id="table"></div>',
      `<div class="table" id="table">${idleSeatChrome(focus, disabled, playing)}</div>`
    );
  }
  function mountNewShoePage(document2, confirm) {
    const root = document2.querySelector("#app");
    if (!root) {
      throw new Error("#app missing");
    }
    const store = createInMemoryEventStore();
    const shell = createNewShoeShell(
      (request) => handleHttp(store, request),
      confirm
    );
    publishTableRead(store);
    const random = readPickSuitRandom();
    let screen = "felt_idle_no_events";
    const paint = () => {
      root.innerHTML = presentNewShoeFragment(
        shell.html(),
        shell.focusKey(),
        new Set(shell.disabledSeats()),
        new Set(shell.playingSeats())
      );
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
      bindSplit(root, shell, paint, () => {
        screen = "felt_split";
      });
      bindFocus(root, shell, paint);
      bindChartTips(root);
      root.setAttribute("data-screen", screen);
    };
    document2.addEventListener?.("keydown", (event) => {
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
        playRank(shell, paint, random, rank);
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
  function publishTableRead(store) {
    const readTable = () => store.read(TABLE_STREAM).map((event) => ({ ...event }));
    Object.defineProperty(globalThis, "readTable", {
      configurable: true,
      enumerable: false,
      writable: false,
      value: readTable
    });
  }
  function readPickSuitRandom() {
    const fixture = Reflect.get(globalThis, "pickSuitRandom");
    if (typeof fixture === "number" && Number.isFinite(fixture)) {
      return () => fixture;
    }
    return Math.random;
  }
  function bindRankPad(root, shell, paint, random) {
    for (const button of Array.from(root.querySelectorAll("#cardsGrid button"))) {
      button.addEventListener("click", () => {
        const rank = button.getAttribute("data-rank");
        if (!rank) return;
        playRank(shell, paint, random, rank);
      });
    }
  }
  function playRank(shell, paint, random, rank) {
    const observed = shell.pressRank(rank);
    if (observed.rejected) return;
    const suit = pickSuit(rank, rankSuitCells(observed.html), random);
    shell.pressSuit(suit);
    shell.advanceFocus();
    paint();
  }
  function rankSuitCells(html) {
    const match = /id="combinedChart-data">([^<]*)<\/script>/.exec(html);
    const json = match?.[1];
    if (!json) throw new Error("remaining view missing");
    const view2 = JSON.parse(json);
    return view2.remaining_by_rank_suit ?? [];
  }
  function bindSplit(root, shell, paint, showSplit) {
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
  function bindSuitPad(root, shell, paint) {
    for (const button of Array.from(root.querySelectorAll("#suitGrid button"))) {
      button.addEventListener("click", () => {
        const suit = button.getAttribute("data-suit");
        if (!suit) return;
        const result = shell.pressSuit(suit);
        if (!result.rejected) paint();
      });
    }
  }
  function bindFocus(root, shell, paint) {
    const rounds = Array.from(root.querySelectorAll(".seat-round"));
    const seats = SEATS;
    for (let index = 0; index < rounds.length; index += 1) {
      const round2 = rounds[index];
      const seat = seats[index];
      if (!round2 || !seat) continue;
      round2.addEventListener("click", (event) => {
        if ((event?.detail ?? 1) >= 2) shell.pressDoubleSeat(seat);
        else shell.pressSeat(seat);
        paint();
      });
      round2.addEventListener(
        "touchend",
        (event) => {
          event?.preventDefault?.();
          shell.pressTouchEnd(seat, event?.timeStamp ?? 0);
          paint();
        },
        { passive: false }
      );
      round2.addEventListener("contextmenu", (event) => {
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
  function bindChartTips(root) {
    const tip = root.querySelector(".d3-tooltip");
    if (!tip) return;
    const slices = [
      ...Array.from(root.querySelectorAll(".rank-path")),
      ...Array.from(root.querySelectorAll(".suit-slice"))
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

  // src/pages/boot.ts
  mountNewShoePage(document, (message) => window.confirm(message));
})();

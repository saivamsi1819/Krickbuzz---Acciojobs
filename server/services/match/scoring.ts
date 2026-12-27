/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  DeliveryRecord,
  ExtraType,
  MatchSnapshot,
  MatchStatus,
  WicketType,
} from '../../../shared/contracts.ts';

export interface InningsSummary {
  readonly battingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly oversDisplay: string;
}

export interface MatchStateJson {
  readonly homeLineup: readonly string[];
  readonly awayLineup: readonly string[];
  readonly strikerIndex: number;
  readonly nonStrikerIndex: number;
  readonly nextBatterIndex: number;
  readonly bowlerIndex: number;
  readonly innings1Summary: InningsSummary | null;
}

export interface MatchDomainState {
  readonly id: string;
  readonly title: string;
  readonly status: MatchStatus;
  readonly teamHome: string;
  readonly teamAway: string;
  readonly formatOvers: number;
  readonly currentInnings: 1 | 2;
  readonly battingTeam: string;
  readonly bowlingTeam: string;
  readonly runs: number;
  readonly wickets: number;
  readonly legalBalls: number;
  readonly targetRuns: number | null;
  readonly lastSeq: number;
  readonly resultSummary: string | null;
  readonly stateJson: MatchStateJson;
}

export interface DeliveryInput {
  readonly batterRuns: number;
  readonly extraType: ExtraType | null;
  readonly extraRuns: number;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
}

export interface ComputedDelivery {
  readonly seq: number;
  readonly innings: 1 | 2;
  readonly overNumber: number;
  readonly ballInOver: number;
  readonly isLegal: boolean;
  readonly batterName: string;
  readonly bowlerName: string;
  readonly batterRuns: number;
  readonly extraType: ExtraType | null;
  readonly extraRuns: number;
  readonly totalRuns: number;
  readonly isWicket: boolean;
  readonly wicketType: WicketType | null;
  readonly shortSummary: string;
}

export interface ApplyDeliveryResult {
  readonly nextState: MatchDomainState;
  readonly delivery: ComputedDelivery;
}

export const DEFAULT_HOME_LINEUP: readonly string[] = [
  'A. Sharma',
  'R. Verma',
  'K. Patel',
  'V. Rao',
  'S. Iyer',
  'M. Ali',
  'D. Nair',
  'T. Singh',
  'P. Kumar',
  'N. Joshi',
  'J. Khan',
];

export const DEFAULT_AWAY_LINEUP: readonly string[] = [
  'L. Brooks',
  'H. Reed',
  'C. Silva',
  'E. Hayes',
  'M. Patel',
  'B. Cole',
  'A. Das',
  'R. Sen',
  'K. Malik',
  'D. Roy',
  'O. Price',
];

export interface DemoFixture {
  readonly title: string;
  readonly teamHome: string;
  readonly teamAway: string;
  readonly homeLineup: readonly string[];
  readonly awayLineup: readonly string[];
}

export const DEMO_FIXTURES: readonly DemoFixture[] = [
  {
    title: 'Royal Strikers vs Coastal Titans',
    teamHome: 'Royal Strikers',
    teamAway: 'Coastal Titans',
    homeLineup: DEFAULT_HOME_LINEUP,
    awayLineup: DEFAULT_AWAY_LINEUP,
  },
  {
    title: 'Northern Wolves vs Deccan Warriors',
    teamHome: 'Northern Wolves',
    teamAway: 'Deccan Warriors',
    homeLineup: [
      'A. Kapoor',
      'S. Menon',
      'R. Kulkarni',
      'N. Bhatia',
      'K. Deshmukh',
      'H. Chauhan',
      'V. Tiwari',
      'M. Shetty',
      'B. Rathore',
      'T. Gill',
      'U. Joshi',
    ],
    awayLineup: [
      'Y. Reddy',
      'J. Rao',
      'S. Nambiar',
      'R. Chawla',
      'P. Gokhale',
      'D. Bose',
      'R. Subramani',
      'T. Mathew',
      'A. Banerjee',
      'K. Hegde',
      'S. Varma',
    ],
  },
  {
    title: 'Emerald XI vs Desert Falcons',
    teamHome: 'Emerald XI',
    teamAway: 'Desert Falcons',
    homeLineup: [
      'F. Siddiqui',
      'M. Tariq',
      'B. Hussain',
      'I. Qureshi',
      'S. Mirza',
      'A. Mahmood',
      'Z. Abbas',
      'R. Latif',
      'H. Nadeem',
      'N. Rashid',
      'U. Farid',
    ],
    awayLineup: [
      'D. Carter',
      'M. Bennett',
      'T. Dawson',
      'G. Foster',
      'L. Turner',
      'C. Hughes',
      'B. Morgan',
      'P. Clarke',
      'E. Wright',
      'A. Cooper',
      'J. Evans',
    ],
  },
  {
    title: 'Harbour Kings vs Highland Blasters',
    teamHome: 'Harbour Kings',
    teamAway: 'Highland Blasters',
    homeLineup: [
      'P. Harrison',
      'J. Baker',
      'D. Chapman',
      'H. Grant',
      'L. Barker',
      'S. Palmer',
      'M. Ellis',
      'C. Spencer',
      'A. Watts',
      'R. Walsh',
      'N. Dixon',
    ],
    awayLineup: [
      'Q. Botha',
      'R. Pretorius',
      'K. Naidoo',
      'T. Mokoena',
      'D. Jacobs',
      'M. Steyn',
      'S. Pillay',
      'G. Coetzee',
      'A. Meyer',
      'L. Dube',
      'V. Louw',
    ],
  },
  {
    title: 'Southern Comets vs Metro Mavericks',
    teamHome: 'Southern Comets',
    teamAway: 'Metro Mavericks',
    homeLineup: [
      'D. McKenzie',
      'F. Sinclair',
      'K. Reid',
      'M. Campbell',
      'G. Stewart',
      'H. Kerr',
      'L. Fraser',
      'T. Murray',
      'B. Ross',
      'J. Douglas',
      'I. Wallace',
    ],
    awayLineup: [
      'S. Kulkarni',
      'I. Malhotra',
      'A. Saxena',
      'H. Sethi',
      'R. Rawat',
      'V. Mehta',
      'N. Grover',
      'J. Arora',
      'P. Khare',
      'M. Dubey',
      'K. Tandon',
    ],
  },
  {
    title: 'Bayview Chargers vs Capital Knights',
    teamHome: 'Bayview Chargers',
    teamAway: 'Capital Knights',
    homeLineup: [
      'K. Fernando',
      'P. Perera',
      'C. Silva',
      'A. Jayawardena',
      'D. Wijesinghe',
      'R. De Silva',
      'N. Gunasekara',
      'M. Wickrama',
      'L. Ranatunga',
      'T. Bandaran',
      'S. Samarasekara',
    ],
    awayLineup: [
      'B. Charles',
      'K. Lewis',
      'N. Thomas',
      'S. Edwards',
      'R. Gordon',
      'A. Campbell',
      'J. Clarke',
      'M. Browne',
      'D. Phillips',
      'E. Murray',
      'G. Henry',
    ],
  },
];

/**
 * Selects the next fixture in rotation, guaranteeing it differs from the excluded title.
 */
export function pickNextDemoFixture(excludeTitle?: string | null): DemoFixture {
  if (!excludeTitle) {
    return DEMO_FIXTURES[0];
  }
  const idx = DEMO_FIXTURES.findIndex(
    (fixture) => fixture.title.toLowerCase() === excludeTitle.toLowerCase(),
  );
  if (idx >= 0) {
    return DEMO_FIXTURES[(idx + 1) % DEMO_FIXTURES.length];
  }
  return DEMO_FIXTURES.find((f) => f.title !== excludeTitle) ?? DEMO_FIXTURES[0];
}

const FIRST_BOWLER_INDEX = 6;
const MAX_WICKETS = 10;

export function isLegalDelivery(extraType: ExtraType | null): boolean {
  return extraType !== 'wide' && extraType !== 'no_ball';
}

/**
 * Formats legal balls as standard cricket overs using integer arithmetic only.
 * Example: 27 legal balls => "4.3" (4 overs and 3 balls), never "4.5".
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.trunc(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Computes run rate (runs per over) rounded to 2 decimal places.
 */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function computeDeliveryPosition(legalBallsBefore: number): {
  overNumber: number;
  ballInOver: number;
} {
  const safeBalls = Math.max(0, Math.trunc(legalBallsBefore));
  return {
    overNumber: Math.floor(safeBalls / 6),
    ballInOver: (safeBalls % 6) + 1,
  };
}

function getLineupsForInnings(state: MatchDomainState): {
  battingLineup: readonly string[];
  bowlingLineup: readonly string[];
} {
  const battingHome = state.battingTeam === state.teamHome;
  return {
    battingLineup: battingHome ? state.stateJson.homeLineup : state.stateJson.awayLineup,
    bowlingLineup: battingHome ? state.stateJson.awayLineup : state.stateJson.homeLineup,
  };
}

export function getActivePlayers(state: MatchDomainState): {
  strikerName: string;
  nonStrikerName: string;
  bowlerName: string;
} {
  const { battingLineup, bowlingLineup } = getLineupsForInnings(state);
  return {
    strikerName: battingLineup[state.stateJson.strikerIndex] ?? 'Batter',
    nonStrikerName: battingLineup[state.stateJson.nonStrikerIndex] ?? 'Non-Striker',
    bowlerName: bowlingLineup[state.stateJson.bowlerIndex] ?? 'Bowler',
  };
}

export function validateDeliveryInput(input: DeliveryInput): void {
  if (!Number.isInteger(input.batterRuns) || input.batterRuns < 0 || input.batterRuns > 6) {
    throw new Error('batterRuns must be an integer between 0 and 6.');
  }
  if (!Number.isInteger(input.extraRuns) || input.extraRuns < 0 || input.extraRuns > 7) {
    throw new Error('extraRuns must be an integer between 0 and 7.');
  }
  if (input.extraType === null && input.extraRuns !== 0) {
    throw new Error('extraRuns must be 0 when extraType is null.');
  }
  if (input.extraType !== null && input.extraRuns < 1) {
    throw new Error('extraRuns must be at least 1 when extraType is set.');
  }
  if (
    (input.extraType === 'wide' || input.extraType === 'bye' || input.extraType === 'leg_bye') &&
    input.batterRuns !== 0
  ) {
    throw new Error(`batterRuns must be 0 for ${input.extraType} deliveries.`);
  }
  if (input.isWicket && input.wicketType === null) {
    throw new Error('wicketType is required when isWicket is true.');
  }
  if (!input.isWicket && input.wicketType !== null) {
    throw new Error('wicketType must be null when isWicket is false.');
  }
}

function buildShortSummary(delivery: Omit<ComputedDelivery, 'shortSummary'>): string {
  const label = `${delivery.overNumber}.${delivery.ballInOver}`;
  const matchup = `${delivery.bowlerName} to ${delivery.batterName}`;

  if (delivery.isWicket) {
    const dismissal = (delivery.wicketType ?? 'out').replace('_', ' ');
    const extraSuffix = delivery.extraType ? ` (${delivery.extraType.replace('_', '-')})` : '';
    const runsSuffix = delivery.totalRuns > 0 ? `, ${delivery.totalRuns} run(s)` : '';
    return `${label} ${matchup}: WICKET (${dismissal})${extraSuffix}${runsSuffix}`;
  }

  if (delivery.extraType === 'wide') {
    return `${label} ${matchup}: Wide (+${delivery.extraRuns})`;
  }
  if (delivery.extraType === 'no_ball') {
    const batNote = delivery.batterRuns > 0 ? ` + ${delivery.batterRuns} off the bat` : '';
    return `${label} ${matchup}: No ball (+${delivery.extraRuns})${batNote}`;
  }
  if (delivery.extraType === 'bye') {
    return `${label} ${matchup}: ${delivery.extraRuns} bye(s)`;
  }
  if (delivery.extraType === 'leg_bye') {
    return `${label} ${matchup}: ${delivery.extraRuns} leg bye(s)`;
  }
  if (delivery.batterRuns === 0) {
    return `${label} ${matchup}: Dot ball`;
  }
  if (delivery.batterRuns === 4) {
    return `${label} ${matchup}: FOUR`;
  }
  if (delivery.batterRuns === 6) {
    return `${label} ${matchup}: SIX`;
  }
  return `${label} ${matchup}: ${delivery.batterRuns} run(s)`;
}

function nextBowlerIndex(current: number, lineupLength: number): number {
  const bowlerStart = Math.min(FIRST_BOWLER_INDEX, Math.max(0, lineupLength - 1));
  const poolSize = Math.max(1, lineupLength - bowlerStart);
  const offset = (current - bowlerStart + 1) % poolSize;
  return bowlerStart + offset;
}

/**
 * Pure cricket scoring transition: applies one delivery to the current match state
 * without mutating the input object. Handles extras, legality, wickets, strike rotation,
 * over progression, innings transitions, and match completion.
 */
export function applyDeliveryToMatch(
  state: MatchDomainState,
  input: DeliveryInput,
): ApplyDeliveryResult {
  if (state.status === 'completed') {
    throw new Error('Cannot apply delivery to a completed match.');
  }
  validateDeliveryInput(input);

  const isLegal = isLegalDelivery(input.extraType);
  const { overNumber, ballInOver } = computeDeliveryPosition(state.legalBalls);
  const { strikerName, bowlerName } = getActivePlayers(state);
  const totalRuns = input.batterRuns + input.extraRuns;
  const nextSeq = state.lastSeq + 1;

  const baseDelivery: Omit<ComputedDelivery, 'shortSummary'> = {
    seq: nextSeq,
    innings: state.currentInnings,
    overNumber,
    ballInOver,
    isLegal,
    batterName: strikerName,
    bowlerName,
    batterRuns: input.batterRuns,
    extraType: input.extraType,
    extraRuns: input.extraRuns,
    totalRuns,
    isWicket: input.isWicket,
    wicketType: input.wicketType,
  };

  const delivery: ComputedDelivery = {
    ...baseDelivery,
    shortSummary: buildShortSummary(baseDelivery),
  };

  let runs = state.runs + totalRuns;
  let wickets = state.wickets + (input.isWicket ? 1 : 0);
  if (wickets > MAX_WICKETS) {
    wickets = MAX_WICKETS;
  }
  let legalBalls = state.legalBalls + (isLegal ? 1 : 0);

  let strikerIndex = state.stateJson.strikerIndex;
  let nonStrikerIndex = state.stateJson.nonStrikerIndex;
  let nextBatterIndex = state.stateJson.nextBatterIndex;
  let bowlerIndex = state.stateJson.bowlerIndex;

  const { battingLineup, bowlingLineup } = getLineupsForInnings(state);

  // Incoming batter replaces striker if innings continues after a wicket.
  if (input.isWicket && wickets < MAX_WICKETS && nextBatterIndex < battingLineup.length) {
    strikerIndex = nextBatterIndex;
    nextBatterIndex += 1;
  }

  // Rotate strike on odd batter runs or odd running extras (byes/leg-byes).
  const runningRuns =
    input.extraType === 'bye' || input.extraType === 'leg_bye'
      ? input.extraRuns
      : input.batterRuns;
  if (runningRuns % 2 === 1) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
  }

  // End-of-over strike swap & bowler change after a legal 6th ball.
  const completedOver = isLegal && legalBalls > 0 && legalBalls % 6 === 0;
  if (completedOver) {
    [strikerIndex, nonStrikerIndex] = [nonStrikerIndex, strikerIndex];
    bowlerIndex = nextBowlerIndex(bowlerIndex, bowlingLineup.length);
  }

  const maxLegalBalls = state.formatOvers * 6;
  const inningsEnded = wickets >= MAX_WICKETS || legalBalls >= maxLegalBalls;

  if (state.currentInnings === 1 && inningsEnded) {
    const innings1Summary: InningsSummary = {
      battingTeam: state.battingTeam,
      runs,
      wickets,
      legalBalls,
      oversDisplay: formatOvers(legalBalls),
    };

    const nextState: MatchDomainState = {
      ...state,
      status: 'live',
      currentInnings: 2,
      battingTeam: state.bowlingTeam,
      bowlingTeam: state.battingTeam,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      targetRuns: runs + 1,
      lastSeq: nextSeq,
      resultSummary: null,
      stateJson: {
        ...state.stateJson,
        strikerIndex: 0,
        nonStrikerIndex: 1,
        nextBatterIndex: 2,
        bowlerIndex: FIRST_BOWLER_INDEX,
        innings1Summary,
      },
    };
    return { nextState, delivery };
  }

  if (state.currentInnings === 2) {
    const target = state.targetRuns;
    if (target !== null && runs >= target) {
      const wicketsRemaining = Math.max(0, MAX_WICKETS - wickets);
      return {
        nextState: {
          ...state,
          status: 'completed',
          runs,
          wickets,
          legalBalls,
          lastSeq: nextSeq,
          resultSummary: `${state.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
          stateJson: {
            ...state.stateJson,
            strikerIndex,
            nonStrikerIndex,
            nextBatterIndex,
            bowlerIndex,
          },
        },
        delivery,
      };
    }

    if (inningsEnded && target !== null) {
      const firstInningsRuns = target - 1;
      const resultSummary =
        runs === firstInningsRuns
          ? 'Match tied'
          : `${state.bowlingTeam} won by ${firstInningsRuns - runs} run${firstInningsRuns - runs === 1 ? '' : 's'}`;
      return {
        nextState: {
          ...state,
          status: 'completed',
          runs,
          wickets,
          legalBalls,
          lastSeq: nextSeq,
          resultSummary,
          stateJson: {
            ...state.stateJson,
            strikerIndex,
            nonStrikerIndex,
            nextBatterIndex,
            bowlerIndex,
          },
        },
        delivery,
      };
    }
  }

  return {
    nextState: {
      ...state,
      status: 'live',
      runs,
      wickets,
      legalBalls,
      lastSeq: nextSeq,
      stateJson: {
        ...state.stateJson,
        strikerIndex,
        nonStrikerIndex,
        nextBatterIndex,
        bowlerIndex,
      },
    },
    delivery,
  };
}

/**
 * Derives aggregate innings score strictly from delivery rows rather than trusting
 * delivery count or manually incremented fields.
 */
export function calculateScoreFromDeliveries(
  deliveries: readonly Pick<DeliveryRecord, 'innings' | 'batterRuns' | 'extraRuns' | 'extraType' | 'isWicket' | 'seq'>[],
  innings: 1 | 2,
): {
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  lastSeq: number;
} {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let lastSeq = 0;

  for (const ball of deliveries) {
    if (ball.seq > lastSeq) {
      lastSeq = ball.seq;
    }
    if (ball.innings !== innings) {
      continue;
    }
    runs += ball.batterRuns + ball.extraRuns;
    if (ball.isWicket) {
      wickets += 1;
    }
    if (isLegalDelivery(ball.extraType)) {
      legalBalls += 1;
    }
  }

  return {
    runs,
    wickets,
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    lastSeq,
  };
}

export function createInitialMatchState(
  id: string,
  title: string,
  teamHome: string,
  teamAway: string,
  formatOversCount: number = 20,
  lineups?: {
    readonly homeLineup: readonly string[];
    readonly awayLineup: readonly string[];
  },
): MatchDomainState {
  return {
    id,
    title,
    status: 'live',
    teamHome,
    teamAway,
    formatOvers: formatOversCount,
    currentInnings: 1,
    battingTeam: teamHome,
    bowlingTeam: teamAway,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    targetRuns: null,
    lastSeq: 0,
    resultSummary: null,
    stateJson: {
      homeLineup: lineups?.homeLineup ?? DEFAULT_HOME_LINEUP,
      awayLineup: lineups?.awayLineup ?? DEFAULT_AWAY_LINEUP,
      strikerIndex: 0,
      nonStrikerIndex: 1,
      nextBatterIndex: 2,
      bowlerIndex: FIRST_BOWLER_INDEX,
      innings1Summary: null,
    },
  };
}

export function toMatchSnapshot(
  state: MatchDomainState,
  timestamps: { createdAt: string; updatedAt: string },
): MatchSnapshot {
  const active = getActivePlayers(state);
  return {
    id: state.id,
    title: state.title,
    status: state.status,
    teamHome: state.teamHome,
    teamAway: state.teamAway,
    formatOvers: state.formatOvers,
    currentInnings: state.currentInnings,
    battingTeam: state.battingTeam,
    bowlingTeam: state.bowlingTeam,
    runs: state.runs,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    oversDisplay: formatOvers(state.legalBalls),
    runRate: calculateRunRate(state.runs, state.legalBalls),
    targetRuns: state.targetRuns,
    seq: state.lastSeq,
    strikerName: active.strikerName,
    nonStrikerName: active.nonStrikerName,
    bowlerName: active.bowlerName,
    resultSummary: state.resultSummary,
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  };
}

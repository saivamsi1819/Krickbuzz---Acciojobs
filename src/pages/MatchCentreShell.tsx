/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DEMO_MATCH_ID } from '../../shared/constants.ts';

interface RoadmapModule {
  readonly number: string;
  readonly title: string;
  readonly description: string;
  readonly stage: string;
}

const ROADMAP_MODULES: readonly RoadmapModule[] = [
  {
    number: '01',
    title: 'Database & Persistence',
    description:
      'PostgreSQL schema, idempotent migrations, and seeded match record for reliable recovery.',
    stage: 'Stage 1',
  },
  {
    number: '02',
    title: 'Live Scoreboard & Feed',
    description:
      'Server-driven delivery loop every three seconds with persist-before-broadcast updates.',
    stage: 'Stage 2',
  },
  {
    number: '03',
    title: 'Accounts & Auth',
    description:
      'Registered fan accounts, salted password hashing, and server-verified sessions.',
    stage: 'Stage 3',
  },
  {
    number: '04',
    title: 'Predictions, Leaderboard & Chat',
    description:
      'Upcoming-delivery predictions, fair tie-broken rankings, and live fan discussion.',
    stage: 'Stage 4',
  },
  {
    number: '05',
    title: 'AI Commentary & Match Q&A',
    description:
      'Grounded match answers and commentary with deterministic fallbacks when quota is unavailable.',
    stage: 'Stage 5',
  },
];

export function MatchCentreShell() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
      <section id="overview" className="max-w-2xl">
        <p className="text-sm font-medium text-[#007a53]">
          Stage 0 Foundation · Match ID: <span className="tabular-nums">{DEMO_MATCH_ID}</span>
        </p>
        <h1 className="mt-3 font-display text-[clamp(2.25rem,5vw,3.75rem)] font-bold leading-[1.06] tracking-[-0.03em] text-[#0b2419] text-balance">
          Krikbuzz Live
        </h1>
        <p className="mt-5 text-base leading-relaxed text-[#0b2419]/75 sm:text-lg">
          A real-time cricket match centre architected as a modular monolith over a single public
          origin. The live scoreboard, ball-by-ball feed, authentication, predictions, fan chat,
          and grounded match Q&amp;A will roll out across the upcoming stages.
        </p>
      </section>

      <div className="my-12 h-px w-full bg-[#0b2419]/10" aria-hidden="true" />

      <section id="modules" aria-labelledby="modules-heading">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2
            id="modules-heading"
            className="font-display text-xl font-semibold tracking-[-0.02em] text-[#0b2419]"
          >
            Planned Modules
          </h2>
          <p className="text-xs text-[#0b2419]/60">
            Single server origin · REST API and WebSocket foundation ready
          </p>
        </div>

        <ol className="mt-6 divide-y divide-[#0b2419]/10 border-t border-b border-[#0b2419]/10">
          {ROADMAP_MODULES.map((item) => (
            <li
              key={item.number}
              className="grid grid-cols-1 gap-2 py-5 sm:grid-cols-[3rem_1fr_auto] sm:items-baseline sm:gap-6"
            >
              <span className="text-sm font-medium tabular-nums text-[#007a53]">
                {item.number}
              </span>
              <div>
                <h3 className="font-display text-base font-semibold text-[#0b2419]">
                  {item.title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-[#0b2419]/70">
                  {item.description}
                </p>
              </div>
              <span className="text-xs font-medium text-[#0b2419]/60 whitespace-nowrap sm:text-right">
                {item.stage}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

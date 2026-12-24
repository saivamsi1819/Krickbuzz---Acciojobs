/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ReactNode } from 'react';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  return (
    <div className="min-h-screen flex flex-col bg-[#f4f7f5] text-[#0b2419]">
      <header className="w-full border-b border-[#0b2419]/10 bg-[#f4f7f5]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-4 py-4 sm:px-6">
          <a
            href="/"
            className="font-display text-lg font-bold tracking-[-0.02em] text-[#0b2419] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#007a53]"
          >
            Krikbuzz <span className="text-[#007a53]">Live</span>
          </a>

          <nav
            aria-label="Primary"
            className="hidden sm:flex items-center gap-6 text-sm font-medium text-[#0b2419]/70"
          >
            <a
              href="#overview"
              className="whitespace-nowrap shrink-0 hover:text-[#0b2419] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#007a53]"
            >
              Overview
            </a>
            <a
              href="#modules"
              className="whitespace-nowrap shrink-0 hover:text-[#0b2419] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#007a53]"
            >
              Modules
            </a>
          </nav>

          <span className="text-xs font-medium text-[#0b2419]/60 whitespace-nowrap shrink-0">
            Match Centre
          </span>
        </div>
      </header>

      <main className="flex-1 w-full">{children}</main>

      <footer className="w-full border-t border-[#0b2419]/10">
        <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-6 text-xs text-[#0b2419]/60 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>Krikbuzz Live</span>
          <span>Real-Time Cricket Match Centre</span>
        </div>
      </footer>
    </div>
  );
}

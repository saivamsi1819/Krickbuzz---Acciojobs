/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AppShell } from './components/AppShell.tsx';
import { MatchCentreShell } from './pages/MatchCentreShell.tsx';

export default function App() {
  return (
    <AppShell>
      <MatchCentreShell />
    </AppShell>
  );
}

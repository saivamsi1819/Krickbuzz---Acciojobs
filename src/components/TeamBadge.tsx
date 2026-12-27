/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

interface TeamBadgeProps {
  readonly teamName: string;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly variant?: 'primary' | 'secondary';
}

function getTeamInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'TM';
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
}

const SIZE_CLASSES = {
  sm: 'h-7 w-7 text-[10px]',
  md: 'h-9 w-9 text-xs',
  lg: 'h-11 w-11 text-sm',
} as const;

export function TeamBadge({ teamName, size = 'md', variant = 'primary' }: TeamBadgeProps) {
  const initials = getTeamInitials(teamName);
  const toneClass =
    variant === 'primary'
      ? 'bg-sky-500/15 text-sky-700 border-sky-500/30 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/30'
      : 'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/30';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-display font-bold tracking-tight ${SIZE_CLASSES[size]} ${toneClass}`}
    >
      {initials}
    </span>
  );
}

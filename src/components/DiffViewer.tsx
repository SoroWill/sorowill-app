'use client';

import { useMemo, useState } from 'react';

export type DiffViewMode = 'side-by-side' | 'unified';
export type DiffLineType = 'unchanged' | 'added' | 'removed';

export interface DiffLine {
  type: DiffLineType;
  content: string;
  beforeLine: number | null;
  afterLine: number | null;
}

export interface SideBySideRow {
  left: { lineNumber: number; content: string; type: 'unchanged' | 'removed' } | null;
  right: { lineNumber: number; content: string; type: 'unchanged' | 'added' } | null;
}

export interface DiffViewerProps {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
  defaultView?: DiffViewMode;
  title?: string;
  className?: string;
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  return text.split(/\r?\n/);
}

/**
 * Compute a line-by-line diff between two strings using Longest Common Subsequence.
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: 'unchanged', content: a[i], beforeLine: i + 1, afterLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'removed', content: a[i], beforeLine: i + 1, afterLine: null });
      i += 1;
    } else {
      result.push({ type: 'added', content: b[j], beforeLine: null, afterLine: j + 1 });
      j += 1;
    }
  }

  while (i < m) {
    result.push({ type: 'removed', content: a[i], beforeLine: i + 1, afterLine: null });
    i += 1;
  }
  while (j < n) {
    result.push({ type: 'added', content: b[j], beforeLine: null, afterLine: j + 1 });
    j += 1;
  }

  return result;
}

/**
 * Pair consecutive removed/added diff lines into aligned side-by-side rows.
 */
export function buildSideBySideRows(lines: DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const line = lines[idx];
    if (line.type === 'unchanged') {
      rows.push({
        left: { lineNumber: line.beforeLine ?? 0, content: line.content, type: 'unchanged' },
        right: { lineNumber: line.afterLine ?? 0, content: line.content, type: 'unchanged' },
      });
      idx += 1;
      continue;
    }

    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (idx < lines.length && lines[idx].type !== 'unchanged') {
      if (lines[idx].type === 'removed') removed.push(lines[idx]);
      else added.push(lines[idx]);
      idx += 1;
    }

    const count = Math.max(removed.length, added.length);
    for (let k = 0; k < count; k += 1) {
      const rem = removed[k];
      const add = added[k];
      rows.push({
        left: rem ? { lineNumber: rem.beforeLine ?? 0, content: rem.content, type: 'removed' } : null,
        right: add ? { lineNumber: add.afterLine ?? 0, content: add.content, type: 'added' } : null,
      });
    }
  }

  return rows;
}

function lineHighlightClass(type: DiffLineType): string {
  if (type === 'added') return 'bg-emerald-500/15 text-emerald-200';
  if (type === 'removed') return 'bg-red-500/15 text-red-200';
  return 'text-will-light/80';
}

/**
 * Diff viewer supporting side-by-side and unified views with line highlighting (#964).
 */
export function DiffViewer({
  before,
  after,
  beforeLabel = 'Before',
  afterLabel = 'After',
  defaultView = 'side-by-side',
  title = 'Version diff',
  className = '',
}: DiffViewerProps) {
  const [view, setView] = useState<DiffViewMode>(defaultView);

  const lines = useMemo(() => computeLineDiff(before, after), [before, after]);
  const sideBySideRows = useMemo(() => buildSideBySideRows(lines), [lines]);

  const addedCount = useMemo(() => lines.filter((l) => l.type === 'added').length, [lines]);
  const removedCount = useMemo(() => lines.filter((l) => l.type === 'removed').length, [lines]);
  const hasChanges = addedCount > 0 || removedCount > 0;

  return (
    <section
      aria-label={title}
      className={`rounded-xl border border-white/10 bg-white/5 p-4 space-y-3 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-will-light">{title}</h2>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300" data-testid="diff-added-count">
              +{addedCount}
            </span>
            <span className="rounded bg-red-500/15 px-2 py-0.5 text-red-300" data-testid="diff-removed-count">
              -{removedCount}
            </span>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-white/10 bg-will-dark p-0.5 text-xs" role="group" aria-label="Diff view mode">
          <button
            type="button"
            aria-pressed={view === 'side-by-side'}
            onClick={() => setView('side-by-side')}
            className={`rounded-md px-2.5 py-1 ${
              view === 'side-by-side' ? 'bg-white/15 font-medium text-will-light' : 'text-will-light/60 hover:text-will-light'
            }`}
          >
            Side-by-side
          </button>
          <button
            type="button"
            aria-pressed={view === 'unified'}
            onClick={() => setView('unified')}
            className={`rounded-md px-2.5 py-1 ${
              view === 'unified' ? 'bg-white/15 font-medium text-will-light' : 'text-will-light/60 hover:text-will-light'
            }`}
          >
            Unified
          </button>
        </div>
      </div>

      {!hasChanges ? (
        <p className="text-xs text-will-light/60">No differences between versions.</p>
      ) : view === 'side-by-side' ? (
        <div className="overflow-x-auto rounded-lg border border-white/10" data-testid="diff-side-by-side">
          <table className="w-full border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-will-dark/60 text-will-light/60">
                <th scope="col" colSpan={2} className="w-1/2 border-r border-white/10 px-3 py-1.5 text-left font-medium">
                  {beforeLabel}
                </th>
                <th scope="col" colSpan={2} className="w-1/2 px-3 py-1.5 text-left font-medium">
                  {afterLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {sideBySideRows.map((row, idx) => (
                <tr key={idx} className="border-b border-white/5 last:border-b-0">
                  <td className="w-10 select-none border-r border-white/5 px-2 py-0.5 text-right text-will-light/40">
                    {row.left ? row.left.lineNumber : ''}
                  </td>
                  <td
                    data-diff-type={row.left?.type ?? 'empty'}
                    className={`w-1/2 whitespace-pre-wrap break-words border-r border-white/10 px-2 py-0.5 ${
                      row.left ? lineHighlightClass(row.left.type) : 'bg-white/[0.02]'
                    }`}
                  >
                    {row.left ? (
                      <>
                        <span className="mr-1.5 select-none opacity-70">
                          {row.left.type === 'removed' ? '-' : ' '}
                        </span>
                        {row.left.content}
                      </>
                    ) : null}
                  </td>
                  <td className="w-10 select-none border-r border-white/5 px-2 py-0.5 text-right text-will-light/40">
                    {row.right ? row.right.lineNumber : ''}
                  </td>
                  <td
                    data-diff-type={row.right?.type ?? 'empty'}
                    className={`w-1/2 whitespace-pre-wrap break-words px-2 py-0.5 ${
                      row.right ? lineHighlightClass(row.right.type) : 'bg-white/[0.02]'
                    }`}
                  >
                    {row.right ? (
                      <>
                        <span className="mr-1.5 select-none opacity-70">
                          {row.right.type === 'added' ? '+' : ' '}
                        </span>
                        {row.right.content}
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-white/10" data-testid="diff-unified">
          <table className="w-full border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b border-white/10 bg-will-dark/60 text-will-light/60">
                <th scope="col" className="w-10 px-2 py-1.5 text-right font-medium">
                  {beforeLabel}
                </th>
                <th scope="col" className="w-10 border-r border-white/10 px-2 py-1.5 text-right font-medium">
                  {afterLabel}
                </th>
                <th scope="col" className="px-3 py-1.5 text-left font-medium">
                  Changes
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => (
                <tr
                  key={idx}
                  data-diff-type={line.type}
                  className={`border-b border-white/5 last:border-b-0 ${lineHighlightClass(line.type)}`}
                >
                  <td className="w-10 select-none px-2 py-0.5 text-right text-will-light/40">
                    {line.beforeLine ?? ''}
                  </td>
                  <td className="w-10 select-none border-r border-white/10 px-2 py-0.5 text-right text-will-light/40">
                    {line.afterLine ?? ''}
                  </td>
                  <td className="whitespace-pre-wrap break-words px-2 py-0.5">
                    <span className="mr-1.5 select-none opacity-70">
                      {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                    </span>
                    {line.content}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  DiffViewer,
  buildSideBySideRows,
  computeLineDiff,
} from '../../src/components/DiffViewer';

const BEFORE_TEXT = ['line one', 'line two', 'line three'].join('\n');
const AFTER_TEXT = ['line one', 'line two updated', 'line three', 'line four'].join('\n');

describe('DiffViewer (#964)', () => {
  it('computes line diffs and side-by-side rows accurately', () => {
    const lines = computeLineDiff(BEFORE_TEXT, AFTER_TEXT);
    expect(lines.map((l) => l.type)).toEqual([
      'unchanged',
      'removed',
      'added',
      'unchanged',
      'added',
    ]);

    const sideBySide = buildSideBySideRows(lines);
    expect(sideBySide).toHaveLength(4);
    expect(sideBySide[1].left?.content).toBe('line two');
    expect(sideBySide[1].right?.content).toBe('line two updated');
    expect(sideBySide[3].left).toBeNull();
    expect(sideBySide[3].right?.content).toBe('line four');
  });

  it('renders side-by-side view by default with highlighting and counts', () => {
    render(<DiffViewer before={BEFORE_TEXT} after={AFTER_TEXT} beforeLabel="v1" afterLabel="v2" />);

    expect(screen.getByTestId('diff-side-by-side')).toBeInTheDocument();
    expect(screen.getByTestId('diff-added-count')).toHaveTextContent('+2');
    expect(screen.getByTestId('diff-removed-count')).toHaveTextContent('-1');
    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();

    const removedCells = document.querySelectorAll('[data-diff-type="removed"]');
    const addedCells = document.querySelectorAll('[data-diff-type="added"]');
    expect(removedCells).toHaveLength(1);
    expect(addedCells).toHaveLength(2);
    expect(removedCells[0].textContent).toContain('line two');
    expect(addedCells[0].textContent).toContain('line two updated');
  });

  it('switches to unified view and highlights additions and deletions', () => {
    render(<DiffViewer before={BEFORE_TEXT} after={AFTER_TEXT} />);

    const unifiedBtn = screen.getByRole('button', { name: 'Unified' });
    fireEvent.click(unifiedBtn);

    expect(unifiedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('diff-unified')).toBeInTheDocument();
    expect(screen.queryByTestId('diff-side-by-side')).not.toBeInTheDocument();

    const removedRows = document.querySelectorAll('tr[data-diff-type="removed"]');
    const addedRows = document.querySelectorAll('tr[data-diff-type="added"]');
    expect(removedRows).toHaveLength(1);
    expect(addedRows).toHaveLength(2);
  });

  it('shows an empty-diff message when versions are identical', () => {
    render(<DiffViewer before="same" after="same" />);
    expect(screen.getByText('No differences between versions.')).toBeInTheDocument();
  });
});

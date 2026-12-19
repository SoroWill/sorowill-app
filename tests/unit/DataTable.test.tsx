import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  DataTable,
  filterRows,
  paginateRows,
  sortRows,
  type DataTableColumn,
} from '../../src/components/DataTable';

interface SampleRow {
  id: string;
  name: string;
  role: string;
  amount: number;
}

const COLUMNS: DataTableColumn<SampleRow>[] = [
  { key: 'name', header: 'Name', sortable: true, filterable: true },
  {
    key: 'role',
    header: 'Role',
    sortable: true,
    filterable: true,
    filterType: 'select',
    filterOptions: [
      { label: 'Beneficiary', value: 'beneficiary' },
      { label: 'Guardian', value: 'guardian' },
    ],
  },
  { key: 'amount', header: 'Amount', sortable: true },
];

const ROWS: SampleRow[] = [
  { id: '1', name: 'Charlie', role: 'beneficiary', amount: 300 },
  { id: '2', name: 'Alice', role: 'guardian', amount: 100 },
  { id: '3', name: 'Bob', role: 'beneficiary', amount: 200 },
  { id: '4', name: 'Alice', role: 'beneficiary', amount: 50 },
];

function getBodyCellTexts(colIndex: number): string[] {
  const rows = screen.getAllByRole('row').slice(1); // skip header
  return rows.map((row) => within(row).getAllByRole('cell')[colIndex].textContent ?? '');
}

describe('DataTable sorting (#965)', () => {
  it('sorts a column ascending, descending, and resets on repeated clicks with sort indicators', () => {
    render(<DataTable data={ROWS} columns={COLUMNS} getRowKey={(r) => r.id} paginated={false} filterable={false} />);

    const nameHeader = screen.getByRole('columnheader', { name: /Name/i });
    const nameBtn = within(nameHeader).getByRole('button', { name: /Name/i });
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(nameBtn).toHaveTextContent('⇅');

    // Click 1 -> ascending
    fireEvent.click(nameBtn);
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
    expect(nameBtn).toHaveTextContent('▲');
    expect(getBodyCellTexts(0)).toEqual(['Alice', 'Alice', 'Bob', 'Charlie']);

    // Click 2 -> descending
    fireEvent.click(nameBtn);
    expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
    expect(nameBtn).toHaveTextContent('▼');
    expect(getBodyCellTexts(0)).toEqual(['Charlie', 'Bob', 'Alice', 'Alice']);

    // Click 3 -> none
    fireEvent.click(nameBtn);
    expect(nameHeader).toHaveAttribute('aria-sort', 'none');
    expect(getBodyCellTexts(0)).toEqual(['Charlie', 'Alice', 'Bob', 'Alice']);
  });

  it('supports multi-column sort via Shift+Click with priority indicators', () => {
    render(<DataTable data={ROWS} columns={COLUMNS} getRowKey={(r) => r.id} paginated={false} filterable={false} />);

    const nameBtn = screen.getByRole('button', { name: /Name/i });
    const amountBtn = screen.getByRole('button', { name: /Amount/i });

    // Primary sort: Name ascending
    fireEvent.click(nameBtn);
    // Secondary sort: Amount descending via Shift+Click
    fireEvent.click(amountBtn, { shiftKey: true });
    fireEvent.click(amountBtn, { shiftKey: true });

    expect(screen.getByTestId('sort-priority-name')).toHaveTextContent('1');
    expect(screen.getByTestId('sort-priority-amount')).toHaveTextContent('2');

    // Both Alice rows should be ordered with amount 100 before 50
    expect(getBodyCellTexts(0)).toEqual(['Alice', 'Alice', 'Bob', 'Charlie']);
    expect(getBodyCellTexts(2)).toEqual(['100', '50', '200', '300']);
  });

  it('sortRows helper handles multi-column sorting', () => {
    const sorted = sortRows(ROWS, COLUMNS, [
      { key: 'role', direction: 'asc' },
      { key: 'amount', direction: 'desc' },
    ]);
    expect(sorted.map((r) => r.id)).toEqual(['1', '3', '4', '2']);
  });
});

describe('DataTable filtering (#966)', () => {
  it('renders filter UI and applies multiple filters simultaneously', () => {
    render(<DataTable data={ROWS} columns={COLUMNS} getRowKey={(r) => r.id} paginated={false} />);

    // Filter by Name = "al" (matches both Alice rows)
    const nameFilter = screen.getByLabelText('Filter Name');
    fireEvent.change(nameFilter, { target: { value: 'al' } });
    expect(getBodyCellTexts(0)).toEqual(['Alice', 'Alice']);

    // Also filter by Role = "beneficiary" (narrows to Alice beneficiary only)
    const roleFilter = screen.getByLabelText('Filter Role');
    fireEvent.change(roleFilter, { target: { value: 'beneficiary' } });
    expect(getBodyCellTexts(0)).toEqual(['Alice']);
    expect(getBodyCellTexts(2)).toEqual(['50']);

    // Clear filters restores all rows
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(getBodyCellTexts(0)).toEqual(['Charlie', 'Alice', 'Bob', 'Alice']);
  });

  it('supports global search and shows empty state when no rows match', () => {
    render(<DataTable data={ROWS} columns={COLUMNS} getRowKey={(r) => r.id} paginated={false} />);

    const searchInput = screen.getByLabelText('Search table');
    fireEvent.change(searchInput, { target: { value: 'guardian' } });
    expect(getBodyCellTexts(0)).toEqual(['Alice']);

    fireEvent.change(searchInput, { target: { value: 'nonexistent' } });
    expect(screen.getByText('No matching records.')).toBeInTheDocument();
  });

  it('filterRows helper combines column filters and global query with AND logic', () => {
    const filtered = filterRows(ROWS, COLUMNS, { role: 'beneficiary' }, 'bob');
    expect(filtered.map((r) => r.id)).toEqual(['3']);
  });
});

describe('DataTable pagination (#967)', () => {
  const MANY_ROWS: SampleRow[] = Array.from({ length: 25 }, (_, i) => ({
    id: String(i + 1),
    name: `User ${i + 1}`,
    role: i % 2 === 0 ? 'beneficiary' : 'guardian',
    amount: (i + 1) * 10,
  }));

  it('displays total count, navigates pages, and changes page size', () => {
    render(
      <DataTable
        data={MANY_ROWS}
        columns={COLUMNS}
        getRowKey={(r) => r.id}
        defaultPageSize={10}
        pageSizeOptions={[5, 10, 25]}
        filterable={false}
      />,
    );

    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 1–10 of 25');
    expect(getBodyCellTexts(0)[0]).toBe('User 1');

    // Navigate to page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 11–20 of 25');
    expect(getBodyCellTexts(0)[0]).toBe('User 11');
    expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'page');

    // Navigate to page 3 (last page)
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 21–25 of 25');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    // Change page size to 5 -> resets to page 1
    fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '5' } });
    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 1–5 of 25');
    expect(getBodyCellTexts(0)).toHaveLength(5);
  });

  it('resets to page 1 when filters reduce the total count', () => {
    render(
      <DataTable
        data={MANY_ROWS}
        columns={COLUMNS}
        getRowKey={(r) => r.id}
        defaultPageSize={10}
        pageSizeOptions={[5, 10, 25]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '3' }));
    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 21–25 of 25');

    fireEvent.change(screen.getByLabelText('Filter Name'), { target: { value: 'User 1' } });
    // Matches User 1, User 10..19 -> 11 rows, back on page 1
    expect(screen.getByTestId('table-total-count')).toHaveTextContent('Showing 1–10 of 11');
  });

  it('paginateRows helper computes slice and bounds accurately', () => {
    const result = paginateRows(MANY_ROWS, 3, 10);
    expect(result.items).toHaveLength(5);
    expect(result.totalCount).toBe(25);
    expect(result.totalPages).toBe(3);
    expect(result.startIndex).toBe(21);
    expect(result.endIndex).toBe(25);
  });
});

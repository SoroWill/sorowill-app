import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import NoResultsState from './NoResultsState';

describe('NoResultsState', () => {
  it('renders the empty state message with the query', () => {
    render(<NoResultsState query="estate planning" />);
    expect(
      screen.getByText(/No results found for/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/estate planning/)).toBeInTheDocument();
  });

  it('shows the "did you mean" suggestion when a close match exists in history', () => {
    render(
      <NoResultsState
        query="esate planing"
        searchHistory={['estate planning', 'car insurance']}
      />,
    );
    expect(screen.getByText(/did you mean/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /estate planning/i })).toBeInTheDocument();
  });

  it('does not show a "did you mean" prompt when history is empty', () => {
    render(<NoResultsState query="xyz" searchHistory={[]} />);
    expect(screen.queryByText(/did you mean/i)).not.toBeInTheDocument();
  });

  it('shows the general suggestions list', () => {
    render(<NoResultsState query="xyz" />);
    const list = screen.getByRole('list', { name: /search suggestions/i });
    expect(list).toBeInTheDocument();
    expect(list.querySelectorAll('li').length).toBeGreaterThan(0);
  });

  it('renders custom general suggestions', () => {
    render(
      <NoResultsState
        query="xyz"
        generalSuggestions={['Tip one', 'Tip two']}
      />,
    );
    expect(screen.getByText('Tip one')).toBeInTheDocument();
    expect(screen.getByText('Tip two')).toBeInTheDocument();
  });

  it('calls onSuggestionClick when the did-you-mean button is clicked', () => {
    const onSuggestionClick = vi.fn();
    render(
      <NoResultsState
        query="esate"
        searchHistory={['estate']}
        onSuggestionClick={onSuggestionClick}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /estate/i }));
    expect(onSuggestionClick).toHaveBeenCalledWith('estate');
  });

  it('does not show a suggestion when the only history entry matches the query exactly', () => {
    render(<NoResultsState query="estate" searchHistory={['estate']} />);
    expect(screen.queryByText(/did you mean/i)).not.toBeInTheDocument();
  });
});

import { render, screen, fireEvent } from '@testing-library/react';
import SearchBar from './SearchBar';

describe('SearchBar search history', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores search queries in history', () => {
    render(<SearchBar onSearch={jest.fn()} />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'alice' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);

    const history = JSON.parse(localStorage.getItem('search-history') || '[]');
    expect(history).toContain('alice');
  });

  it('clears stored search history', () => {
    localStorage.setItem('search-history', JSON.stringify(['alice', 'bob']));
    render(<SearchBar onSearch={jest.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /clear history/i }));

    expect(localStorage.getItem('search-history')).toBe('[]');
  });

  it('reuses a previous search query from history', () => {
    localStorage.setItem('search-history', JSON.stringify(['alice']));
    const onSearch = jest.fn();
    render(<SearchBar onSearch={onSearch} />);

    fireEvent.click(screen.getByText('alice'));

    expect(onSearch).toHaveBeenCalledWith('alice');
  });
});

import { render, screen, fireEvent } from '@testing-library/react';
import SearchBar from './SearchBar';

describe('SearchBar', () => {
  const suggestions = ['Apple', 'Banana', 'Cherry', 'Apricot'];

  it('renders a search input', () => {
    render(<SearchBar suggestions={suggestions} />);
    expect(screen.getByRole('combobox', { name: /search/i })).toBeInTheDocument();
  });

  it('shows autocomplete suggestions when focused', () => {
    render(<SearchBar suggestions={suggestions} />);
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });

  it('filters suggestions based on the query', () => {
    render(<SearchBar suggestions={suggestions} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'ap' } });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent('Apple');
    expect(options[1]).toHaveTextContent('Apricot');
  });

  it('calls onSelect when a suggestion is chosen', () => {
    const onSelect = jest.fn();
    render(<SearchBar suggestions={suggestions} onSelect={onSelect} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'ban' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Banana' }));
    expect(onSelect).toHaveBeenCalledWith('Banana');
    expect(input).toHaveValue('Banana');
  });
});

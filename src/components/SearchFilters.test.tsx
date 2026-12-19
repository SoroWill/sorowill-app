import { render, screen, fireEvent } from '@testing-library/react';
import { SearchFilters } from './SearchFilters';

describe('SearchFilters', () => {
  const defaultProps = {
    filters: {},
    onChange: jest.fn(),
    onClear: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders filter controls', () => {
    render(<SearchFilters {...defaultProps} />);
    expect(screen.getByLabelText(/category/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/status/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/date/i)).toBeInTheDocument();
  });

  it('calls onChange when a filter is selected', () => {
    render(<SearchFilters {...defaultProps} />);
    fireEvent.change(screen.getByLabelText(/category/i), {
      target: { value: 'docs' },
    });
    expect(defaultProps.onChange).toHaveBeenCalledWith({ category: 'docs' });
  });

  it('calls onClear when clear filters is clicked', () => {
    render(<SearchFilters {...defaultProps} filters={{ category: 'docs' }} />);
    fireEvent.click(screen.getByRole('button', { name: /clear filters/i }));
    expect(defaultProps.onClear).toHaveBeenCalled();
  });

  it('disables clear button when no filters are active', () => {
    render(<SearchFilters {...defaultProps} />);
    expect(screen.getByRole('button', { name: /clear filters/i })).toBeDisabled();
  });
});

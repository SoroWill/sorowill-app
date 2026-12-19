import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TimePicker, formatTime, parseTime, isValidTime } from './TimePicker';

describe('TimePicker', () => {
  it('renders hour and minute inputs', () => {
    render(<TimePicker />);
    expect(screen.getByLabelText('Hour')).toBeInTheDocument();
    expect(screen.getByLabelText('Minute')).toBeInTheDocument();
  });

  it('selects hour and minute and calls onChange', () => {
    const onChange = jest.fn();
    render(<TimePicker onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '14' } });
    fireEvent.change(screen.getByLabelText('Minute'), { target: { value: '30' } });
    expect(onChange).toHaveBeenLastCalledWith('14:30');
  });

  it('supports 12-hour format display', () => {
    render(<TimePicker value="14:30" format="12" />);
    expect(screen.getByLabelText('Hour')).toHaveValue('02');
    expect(screen.getByText('PM')).toBeInTheDocument();
  });

  it('supports 24-hour format display', () => {
    render(<TimePicker value="14:30" format="24" />);
    expect(screen.getByLabelText('Hour')).toHaveValue('14');
    expect(screen.queryByText('PM')).not.toBeInTheDocument();
  });

  it('validates hour and minute ranges', () => {
    render(<TimePicker />);
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '25' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Hour must be between 0 and 23');
    fireEvent.change(screen.getByLabelText('Minute'), { target: { value: '60' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Minute must be between 0 and 59');
  });

  it('validates 12-hour hour range', () => {
    render(<TimePicker format="12" />);
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '13' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Hour must be between 1 and 12');
  });

  it('formats and parses times correctly', () => {
    expect(formatTime(14, 5, '24')).toBe('14:05');
    expect(formatTime(14, 5, '12')).toBe('02:05 PM');
    expect(parseTime('02:05 PM')).toEqual({ hour: 14, minute: 5 });
    expect(parseTime('invalid')).toBeNull();
    expect(isValidTime(24, 0)).toBe(false);
    expect(isValidTime(23, 59)).toBe(true);
  });
});

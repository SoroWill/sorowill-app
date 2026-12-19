import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { Calendar } from './calendar';

describe('Calendar', () => {
  it('renders the current month and weekday headers', () => {
    render(<Calendar initialMonth="2024-06-15" />);
    expect(screen.getByText('June 2024')).toBeInTheDocument();
    expect(screen.getByText('Sun')).toBeInTheDocument();
    expect(screen.getByText('Mon')).toBeInTheDocument();
  });

  it('selects a date when clicked', () => {
    const onSelectDate = jest.fn();
    render(<Calendar initialMonth="2024-06-15" onSelectDate={onSelectDate} />);
    fireEvent.click(screen.getByLabelText('2024-06-15'));
    expect(onSelectDate).toHaveBeenCalledWith('2024-06-15');
  });

  it('marks the selected date as pressed', () => {
    render(<Calendar initialMonth="2024-06-15" selectedDate="2024-06-15" />);
    expect(screen.getByLabelText('2024-06-15')).toHaveAttribute('aria-pressed', 'true');
  });

  it('navigates to the previous and next month', () => {
    render(<Calendar initialMonth="2024-06-15" />);
    fireEvent.click(screen.getByLabelText('Next month'));
    expect(screen.getByText('July 2024')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Previous month'));
    expect(screen.getByText('June 2024')).toBeInTheDocument();
  });

  it('wraps across year boundaries when navigating', () => {
    render(<Calendar initialMonth="2024-01-15" />);
    fireEvent.click(screen.getByLabelText('Previous month'));
    expect(screen.getByText('December 2023')).toBeInTheDocument();
  });

  it('renders event indicators for dates with events', () => {
    render(
      <Calendar
        initialMonth="2024-06-15"
        events={[{ date: '2024-06-20', title: 'Meeting' }]}
      />
    );
    expect(screen.getByTestId('event-indicator-2024-06-20')).toBeInTheDocument();
    expect(screen.queryByTestId('event-indicator-2024-06-21')).not.toBeInTheDocument();
  });
});

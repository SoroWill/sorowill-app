import React, { useMemo, useState } from 'react';

export interface CalendarEvent {
  date: string; // ISO date string, e.g. '2024-06-15'
  title: string;
}

export interface CalendarProps {
  /** Currently selected date (ISO string). */
  selectedDate?: string;
  /** Called when the user selects a date. */
  onSelectDate?: (date: string) => void;
  /** Events to display as indicators on their dates. */
  events?: CalendarEvent[];
  /** Initial month to display (ISO string). Defaults to today. */
  initialMonth?: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toIsoDate(year: number, month: number, day: number): string {
  const m = String(month + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function Calendar({
  selectedDate,
  onSelectDate,
  events = [],
  initialMonth,
}: CalendarProps) {
  const initial = initialMonth ? new Date(initialMonth) : new Date();
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());

  const eventDates = useMemo(() => {
    const set = new Set<string>();
    for (const event of events) {
      set.add(event.date);
    }
    return set;
  }, [events]);

  const daysInMonth = getDaysInMonth(viewYear, viewMonth);
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();

  const goToPreviousMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear(viewYear - 1);
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear(viewYear + 1);
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleString('default', {
    month: 'long',
    year: 'numeric',
  });

  const cells: Array<{ iso: string; day: number } | null> = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ iso: toIsoDate(viewYear, viewMonth, day), day });
  }

  return (
    <div className="calendar" role="group" aria-label="Calendar">
      <div className="calendar-header">
        <button
          type="button"
          aria-label="Previous month"
          onClick={goToPreviousMonth}
        >
          ‹
        </button>
        <span className="calendar-month-label">{monthLabel}</span>
        <button type="button" aria-label="Next month" onClick={goToNextMonth}>
          ›
        </button>
      </div>
      <div className="calendar-grid" role="grid">
        <div className="calendar-weekdays" role="row">
          {WEEKDAYS.map((weekday) => (
            <div key={weekday} className="calendar-weekday" role="columnheader">
              {weekday}
            </div>
          ))}
        </div>
        <div className="calendar-days">
          {cells.map((cell, index) => {
            if (!cell) {
              return (
                <div
                  key={`empty-${index}`}
                  className="calendar-day calendar-day--empty"
                  aria-hidden="true"
                />
              );
            }
            const isSelected = selectedDate === cell.iso;
            const hasEvent = eventDates.has(cell.iso);
            return (
              <button
                key={cell.iso}
                type="button"
                className={`calendar-day${isSelected ? ' calendar-day--selected' : ''}`}
                aria-pressed={isSelected}
                aria-label={cell.iso}
                onClick={() => onSelectDate?.(cell.iso)}
              >
                <span className="calendar-day-number">{cell.day}</span>
                {hasEvent && (
                  <span
                    className="calendar-event-indicator"
                    data-testid={`event-indicator-${cell.iso}`}
                    aria-label="Has events"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default Calendar;

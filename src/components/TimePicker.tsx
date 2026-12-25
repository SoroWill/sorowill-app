import React, { useState } from 'react';

export type TimeFormat = '12' | '24';

export interface TimeValue {
  hour: number;
  minute: number;
}

export interface TimePickerProps {
  value?: string;
  onChange?: (value: string) => void;
  format?: TimeFormat;
  label?: string;
  disabled?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function isValidTime(hour: number, minute: number): boolean {
  return (
    Number.isInteger(hour) &&
    Number.isInteger(minute) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59
  );
}

export function formatTime(hour: number, minute: number, format: TimeFormat): string {
  if (format === '24') {
    return `${pad(hour)}:${pad(minute)}`;
  }
  const period = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${pad(h12)}:${pad(minute)} ${period}`;
}

export function parseTime(value: string): { hour: number; minute: number } | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;
  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const period = match[3]?.toUpperCase();
  if (period) {
    if (hour < 1 || hour > 12) return null;
    if (period === 'AM') hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  }
  if (!isValidTime(hour, minute)) return null;
  return { hour, minute };
}

export const TimePicker: React.FC<TimePickerProps> = ({
  value,
  onChange,
  format = '24',
  label = 'Time',
  disabled = false,
}) => {
  const parsed = value ? parseTime(value) : null;
  const [hour, setHour] = useState<number>(parsed ? parsed.hour : 0);
  const [minute, setMinute] = useState<number>(parsed ? parsed.minute : 0);
  const [error, setError] = useState<string | null>(null);

  const update = (nextHour: number, nextMinute: number) => {
    if (!isValidTime(nextHour, nextMinute)) {
      setError('Invalid time');
      return;
    }
    setError(null);
    setHour(nextHour);
    setMinute(nextMinute);
    onChange?.(formatTime(nextHour, nextMinute, format));
  };

  const handleHourChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === '') return;
    const next = parseInt(raw, 10);
    if (Number.isNaN(next)) {
      setError('Invalid hour');
      return;
    }
    if (format === '12') {
      const period = hour >= 12 ? 'PM' : 'AM';
      if (next < 1 || next > 12) {
        setError('Hour must be between 1 and 12');
        return;
      }
      const base = next % 12;
      update(period === 'PM' ? base + 12 : base, minute);
    } else {
      if (next < 0 || next > 23) {
        setError('Hour must be between 0 and 23');
        return;
      }
      update(next, minute);
    }
  };

  const handleMinuteChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === '') return;
    const next = parseInt(raw, 10);
    if (Number.isNaN(next) || next < 0 || next > 59) {
      setError('Minute must be between 0 and 59');
      return;
    }
    update(hour, next);
  };

  const displayHour = format === '12' ? (hour % 12 === 0 ? 12 : hour % 12) : hour;
  const period = hour >= 12 ? 'PM' : 'AM';

  return (
    <div className="time-picker">
      <label>{label}</label>
      <div className="time-picker-inputs">
        <input
          type="text"
          inputMode="numeric"
          aria-label="Hour"
          value={pad(displayHour)}
          onChange={handleHourChange}
          disabled={disabled}
        />
        <span>:</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Minute"
          value={pad(minute)}
          onChange={handleMinuteChange}
          disabled={disabled}
        />
        {format === '12' && <span className="time-picker-period">{period}</span>}
      </div>
      {error && <span role="alert" className="time-picker-error">{error}</span>}
    </div>
  );
};

export default TimePicker;

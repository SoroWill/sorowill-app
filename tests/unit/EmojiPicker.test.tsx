import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { EmojiPicker } from '@/components/EmojiPicker';

describe('EmojiPicker (#961)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('filters emojis by search query', () => {
    render(<EmojiPicker />);

    const searchInput = screen.getByRole('searchbox', { name: /search emojis/i });
    fireEvent.change(searchInput, { target: { value: 'rocket' } });

    expect(screen.getByRole('button', { name: 'Rocket' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Grinning Face' })).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'zzzz-nonexistent' } });
    expect(screen.getByText(/no emojis found/i)).toBeInTheDocument();
  });

  it('filters emojis by category selection', () => {
    render(<EmojiPicker />);

    fireEvent.click(screen.getByRole('tab', { name: 'Hearts' }));

    expect(screen.getByRole('button', { name: 'Red Heart' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Purple Heart' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rocket' })).not.toBeInTheDocument();
  });

  it('tracks and persists recent emojis when an emoji is selected', () => {
    const onSelect = vi.fn();
    render(<EmojiPicker onSelect={onSelect} storageKey="test_recent_emojis" />);

    expect(screen.queryByTestId('recent-emojis-section')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rocket' }));
    expect(onSelect).toHaveBeenCalledWith('🚀');

    expect(screen.getByTestId('recent-emojis-section')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recent emoji 🚀' })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('test_recent_emojis') ?? '[]')).toEqual(['🚀']);
  });
});

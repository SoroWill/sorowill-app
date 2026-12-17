import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { Sidebar } from './Sidebar';

const items = [
  { label: 'Home', href: '/' },
  { label: 'Settings', href: '/settings' },
];

describe('Sidebar', () => {
  it('renders navigation items', () => {
    render(<Sidebar items={items} />);
    expect(screen.getByRole('navigation', { name: /sidebar navigation/i })).toBeInTheDocument();
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
  });

  it('toggles collapsed state', () => {
    render(<Sidebar items={items} />);
    const toggle = screen.getByRole('button', { name: /collapse sidebar/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName(/expand sidebar/i);
  });

  it('marks the active route', () => {
    render(<Sidebar items={items} activeHref="/settings" />);
    const activeLink = screen.getByText('Settings').closest('a');
    expect(activeLink).toHaveAttribute('aria-current', 'page');
    expect(activeLink).toHaveClass('sidebar__link--active');
  });

  it('calls onNavigate when a link is clicked', () => {
    const onNavigate = jest.fn();
    render(<Sidebar items={items} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByText('Home'));
    expect(onNavigate).toHaveBeenCalledWith('/');
  });
});

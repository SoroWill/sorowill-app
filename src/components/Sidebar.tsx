import React, { useState } from 'react';

export interface SidebarItem {
  label: string;
  href: string;
  icon?: React.ReactNode;
}

export interface SidebarProps {
  items: SidebarItem[];
  activeHref?: string;
  defaultCollapsed?: boolean;
  onNavigate?: (href: string) => void;
  className?: string;
}

export function Sidebar({
  items,
  activeHref = '',
  defaultCollapsed = false,
  onNavigate,
  className = '',
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  const isActive = (href: string) => {
    if (!activeHref) return false;
    return activeHref === href || activeHref.startsWith(`${href}/`);
  };

  return (
    <nav
      aria-label="Sidebar navigation"
      data-collapsed={collapsed}
      className={`sidebar ${collapsed ? 'sidebar--collapsed' : 'sidebar--expanded'} ${className}`.trim()}
      style={{
        width: collapsed ? 64 : 240,
        transition: 'width 200ms ease',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((prev) => !prev)}
        className="sidebar__toggle"
      >
        {collapsed ? '»' : '«'}
      </button>
      <ul className="sidebar__list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((item) => {
          const active = isActive(item.href);
          return (
            <li key={item.href} className="sidebar__item">
              <a
                href={item.href}
                aria-current={active ? 'page' : undefined}
                data-active={active}
                title={collapsed ? item.label : undefined}
                onClick={(e) => {
                  if (onNavigate) {
                    e.preventDefault();
                    onNavigate(item.href);
                  }
                }}
                className={`sidebar__link ${active ? 'sidebar__link--active' : ''}`.trim()}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  fontWeight: active ? 600 : 400,
                  borderLeft: active ? '3px solid currentColor' : '3px solid transparent',
                  transition: 'background-color 150ms ease, border-color 150ms ease',
                }}
              >
                {item.icon && <span className="sidebar__icon">{item.icon}</span>}
                {!collapsed && <span className="sidebar__label">{item.label}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default Sidebar;

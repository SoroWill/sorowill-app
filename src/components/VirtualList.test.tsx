import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { VirtualList } from './VirtualList';

describe('VirtualList', () => {
  const items = Array.from({ length: 1000 }, (_, i) => `Item ${i}`);

  it('renders only visible items plus overscan', () => {
    const { getAllByTestId } = render(
      <VirtualList
        items={items}
        itemHeight={20}
        height={200}
        overscan={2}
        renderItem={(item) => <span>{item}</span>}
      />
    );
    const rendered = getAllByTestId('virtual-list-item');
    // 10 visible + 2 overscan on each side = 14 max
    expect(rendered.length).toBeLessThanOrEqual(14);
    expect(rendered.length).toBeGreaterThan(0);
  });

  it('updates rendered items on scroll', () => {
    const { getByTestId, getAllByTestId } = render(
      <VirtualList
        items={items}
        itemHeight={20}
        height={200}
        overscan={0}
        renderItem={(item) => <span>{item}</span>}
      />
    );
    const container = getByTestId('virtual-list-container');
    fireEvent.scroll(container, { target: { scrollTop: 400 } });
    const rendered = getAllByTestId('virtual-list-item');
    expect(rendered[0].textContent).toBe('Item 20');
  });

  it('sets total scroll height based on item count', () => {
    const { getByTestId } = render(
      <VirtualList
        items={items}
        itemHeight={20}
        height={200}
        renderItem={(item) => <span>{item}</span>}
      />
    );
    const container = getByTestId('virtual-list-container');
    const inner = container.firstChild as HTMLElement;
    expect(inner.style.height).toBe('20000px');
  });
});

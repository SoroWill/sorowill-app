import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { Accordion } from './Accordion';

const items = [
  { id: 'one', title: 'One', content: 'Content one' },
  { id: 'two', title: 'Two', content: 'Content two' },
];

describe('Accordion', () => {
  it('renders items collapsed by default', () => {
    render(<Accordion items={items} />);
    expect(screen.getByTestId('accordion-button-one')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('accordion-panel-one')).toHaveAttribute('hidden');
  });

  it('expands and collapses an item on click', () => {
    render(<Accordion items={items} />);
    const button = screen.getByTestId('accordion-button-one');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('accordion-panel-one')).not.toHaveAttribute('hidden');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes the previous item in single-open mode', () => {
    render(<Accordion items={items} />);
    fireEvent.click(screen.getByTestId('accordion-button-one'));
    fireEvent.click(screen.getByTestId('accordion-button-two'));
    expect(screen.getByTestId('accordion-button-one')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('accordion-button-two')).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps multiple items open in multi-open mode', () => {
    render(<Accordion items={items} allowMultiple />);
    fireEvent.click(screen.getByTestId('accordion-button-one'));
    fireEvent.click(screen.getByTestId('accordion-button-two'));
    expect(screen.getByTestId('accordion-button-one')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('accordion-button-two')).toHaveAttribute('aria-expanded', 'true');
  });

  it('applies animated transition styles to panels', () => {
    render(<Accordion items={items} />);
    const panel = screen.getByTestId('accordion-panel-one');
    expect(panel).toHaveStyle({ transition: 'max-height 300ms ease, opacity 300ms ease' });
  });
});

import { vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Carousel, CarouselSlide } from './Carousel';

const slides: CarouselSlide[] = [
  { src: 'a.jpg', alt: 'Slide A' },
  { src: 'b.jpg', alt: 'Slide B' },
  { src: 'c.jpg', alt: 'Slide C' },
];

describe('Carousel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the first slide', () => {
    render(<Carousel slides={slides} />);
    expect(screen.getByAltText('Slide A')).toBeInTheDocument();
  });

  it('navigates with next and previous controls', () => {
    render(<Carousel slides={slides} />);
    fireEvent.click(screen.getByLabelText('Next slide'));
    expect(screen.getByAltText('Slide B')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Previous slide'));
    expect(screen.getByAltText('Slide A')).toBeInTheDocument();
  });

  it('wraps around at the ends', () => {
    render(<Carousel slides={slides} />);
    fireEvent.click(screen.getByLabelText('Previous slide'));
    expect(screen.getByAltText('Slide C')).toBeInTheDocument();
  });

  it('renders indicators and jumps to a slide', () => {
    render(<Carousel slides={slides} />);
    const indicators = screen.getAllByRole('tab');
    expect(indicators).toHaveLength(3);
    fireEvent.click(indicators[2]);
    expect(screen.getByAltText('Slide C')).toBeInTheDocument();
  });

  it('auto-plays through slides', () => {
    render(<Carousel slides={slides} autoPlay interval={1000} />);
    expect(screen.getByAltText('Slide A')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByAltText('Slide B')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByAltText('Slide C')).toBeInTheDocument();
  });
});

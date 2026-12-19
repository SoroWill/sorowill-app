import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface CarouselProps {
  images: string[];
  alt?: string;
  autoPlay?: boolean;
  interval?: number;
  className?: string;
}

export const Carousel: React.FC<CarouselProps> = ({
  images,
  alt = 'carousel image',
  autoPlay = false,
  interval = 3000,
  className,
}) => {
  const [index, setIndex] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const goTo = useCallback(
    (next: number) => {
      if (images.length === 0) return;
      setIndex(((next % images.length) + images.length) % images.length);
    },
    [images.length]
  );

  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  useEffect(() => {
    if (!autoPlay || images.length <= 1) return;
    timerRef.current = setInterval(() => {
      setIndex((i) => (i + 1) % images.length);
    }, interval);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [autoPlay, interval, images.length]);

  if (images.length === 0) return null;

  return (
    <div className={className} data-testid="carousel">
      <div className="carousel-slide">
        <img src={images[index]} alt={`${alt} ${index + 1}`} />
      </div>
      <button type="button" aria-label="Previous" onClick={prev}>
        ‹
      </button>
      <button type="button" aria-label="Next" onClick={next}>
        ›
      </button>
      <div className="carousel-indicators">
        {images.map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Go to slide ${i + 1}`}
            aria-current={i === index}
            onClick={() => goTo(i)}
          />
        ))}
      </div>
    </div>
  );
};

export default Carousel;

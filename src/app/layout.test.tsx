import { render } from '@testing-library/react';
import RootLayout from './layout';

jest.mock('next/font/google', () => ({
  Inter: () => ({ className: 'inter' }),
}));

jest.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

jest.mock('@/components/providers', () => ({
  Providers: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/navigation', () => ({
  Navigation: () => <nav />,
}));

describe('RootLayout resource hints', () => {
  it('renders DNS prefetch hints', () => {
    const { container } = render(
      <RootLayout>
        <div>content</div>
      </RootLayout>
    );

    const dnsPrefetch = container.querySelectorAll('link[rel="dns-prefetch"]');
    expect(dnsPrefetch.length).toBeGreaterThan(0);
  });

  it('renders preconnect hints', () => {
    const { container } = render(
      <RootLayout>
        <div>content</div>
      </RootLayout>
    );

    const preconnect = container.querySelectorAll('link[rel="preconnect"]');
    expect(preconnect.length).toBeGreaterThan(0);
  });

  it('renders preload hints', () => {
    const { container } = render(
      <RootLayout>
        <div>content</div>
      </RootLayout>
    );

    const preload = container.querySelectorAll('link[rel="preload"]');
    expect(preload.length).toBeGreaterThan(0);
  });
});

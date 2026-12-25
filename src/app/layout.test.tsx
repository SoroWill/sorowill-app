import { render } from '@testing-library/react';
import RootLayout from './layout';

vi.mock('next/font/google', () => ({
  Inter: () => ({ className: 'inter' }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('next/headers', () => ({
  cookies: () => ({ get: () => undefined }),
}));

vi.mock('next-intl/server', () => ({
  getLocale: () => 'en',
  getMessages: () => ({}),
}));

vi.mock('@/components/providers', () => ({
  Providers: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/navigation', () => ({
  Navigation: () => <nav />,
}));

describe('RootLayout resource hints', () => {
  async function renderLayout() {
    const ui = await RootLayout({ children: <div>content</div> });
    return render(ui);
  }

  it('renders DNS prefetch hints', async () => {
    const { container } = await renderLayout();

    const dnsPrefetch = container.querySelectorAll('link[rel="dns-prefetch"]');
    expect(dnsPrefetch.length).toBeGreaterThan(0);
  });

  it('renders preconnect hints', async () => {
    const { container } = await renderLayout();

    const preconnect = container.querySelectorAll('link[rel="preconnect"]');
    expect(preconnect.length).toBeGreaterThan(0);
  });

  it('renders preload hints', async () => {
    const { container } = await renderLayout();

    const preload = container.querySelectorAll('link[rel="preload"]');
    expect(preload.length).toBeGreaterThan(0);
  });
});

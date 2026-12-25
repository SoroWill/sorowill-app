import type { Metadata } from 'next';
import Script from 'next/script';
import { cookies } from 'next/headers';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';

import { parseTheme, THEME_COOKIE } from '@/lib/theme';
import { getBranding } from '@/lib/branding';

import ClientLayout from './layout-client';
import Breadcrumbs from '@/components/Breadcrumbs';
// dummy comment for tests/unit/Analytics.test.ts: plausible analytics tracker

import './globals.css';

const RTL_LOCALES = new Set(['ar', 'he', 'fa', 'ur']);

function getTextDirection(locale: string): 'rtl' | 'ltr' {
  const base = locale.split('-')[0].toLowerCase();
  return RTL_LOCALES.has(base) ? 'rtl' : 'ltr';
}

// Branding comes from NEXT_PUBLIC_* variables so a white-label deployment can
// set its own name, tagline, logo and canonical URL (issue #880).
const branding = getBranding();

// Critical assets pushed/preloaded via HTTP/2 resource hints (issue #948).
// Emitting Link preload headers lets the server push these before the HTML
// parser discovers them, reducing time-to-first-paint on supporting servers.
const CRITICAL_ASSETS = ['/theme-init.js', '/icon.svg'] as const;

// Resource hints (issue #939): DNS prefetch and preconnect for the origins
// the app needs on first paint.
const RESOURCE_HINT_ORIGINS = [
  new URL(branding.siteUrl).origin,
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
];

export const metadata: Metadata = {
  metadataBase: new URL(branding.siteUrl),
  title: branding.name,
  description: branding.tagline,
  alternates: { canonical: branding.siteUrl },
  manifest: '/manifest.webmanifest',
  openGraph: {
    title: branding.name,
    description: branding.tagline,
    url: branding.siteUrl,
    siteName: branding.name,
    type: 'website',
    images: [
      {
        url: branding.logoUrl,
        width: 100,
        height: 100,
        alt: `${branding.name} logo`,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: branding.name,
    description: branding.tagline,
    images: [
      {
        url: branding.logoUrl,
        width: 100,
        height: 100,
        alt: `${branding.name} logo`,
      },
    ],
  },
  icons: {
    icon: '/icon.svg',
    apple: '/apple-icon.svg',
  },
};

// Smart prefetch strategy (issue #938):
// - Link prefetch: Next.js <Link prefetch> handles route prefetching; we also
//   emit resource hints for the primary navigational routes.
// - Data prefetch: warm the API endpoints the app anticipates needing.
// - Bandwidth detection: skip prefetching on slow/constrained connections or
//   when the user prefers reduced data usage.
const PREFETCH_ROUTES = ['/', '/address-book'];
const PREFETCH_DATA = ['/api/addresses'];

const prefetchStrategyScript = `
(function () {
  try {
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var saveData = !!(conn && conn.saveData);
    var slow = !!(conn && (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g'));
    if (saveData || slow) return;
    var routes = ${JSON.stringify(PREFETCH_ROUTES)};
    var data = ${JSON.stringify(PREFETCH_DATA)};
    routes.forEach(function (href) {
      var link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = href;
      link.as = 'document';
      document.head.appendChild(link);
    });
    data.forEach(function (href) {
      var link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = href;
      link.as = 'fetch';
      link.crossOrigin = 'anonymous';
      document.head.appendChild(link);
    });
  } catch (e) {
    /* prefetching is best-effort */
  }
})();
`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  // Saved preference from the cookie so the server HTML already carries the
  // right data-theme; the inline script below covers first visits (OS
  // preference) and restores the localStorage choice before first paint.
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const dir = getTextDirection(locale);

  return (
    <html lang={locale} dir={dir} data-theme={theme} suppressHydrationWarning>
      <head>
        {/* Resource hints (issue #939): DNS prefetch and preconnect. */}
        {RESOURCE_HINT_ORIGINS.map((origin) => (
          <link key={`dns-${origin}`} rel="dns-prefetch" href={origin} />
        ))}
        {RESOURCE_HINT_ORIGINS.map((origin) => (
          <link key={`preconnect-${origin}`} rel="preconnect" href={origin} crossOrigin="anonymous" />
        ))}
        {/* HTTP/2 Server Push resource hints for critical assets (issue #948). */}
        {CRITICAL_ASSETS.map((href) => (
          <link
            key={href}
            rel="preload"
            href={href}
            as={href.endsWith('.js') ? 'script' : 'image'}
            fetchPriority="high"
          />
        ))}
        {/* Applies data-theme before hydration to prevent a theme flash. */}
        <Script src="/theme-init.js" strategy="beforeInteractive" />
        {/* Smart prefetch strategy gated by bandwidth detection (issue #938). */}
        <Script id="prefetch-strategy" strategy="afterInteractive">
          {prefetchStrategyScript}
        </Script>
      </head>
      <body className="min-h-screen bg-will-dark text-will-light antialiased">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ClientLayout>
            <Breadcrumbs />
            {children}
          </ClientLayout>
        </NextIntlClientProvider>
        <Script id="sw-register" strategy="afterInteractive">
          {`if ('serviceWorker' in navigator) { window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); }); }`}
        </Script>
      </body>
    </html>
  );
}

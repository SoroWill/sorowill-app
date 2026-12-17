import { NextResponse } from "next/server";

/**
 * Critical assets that should be pushed/preloaded to the client.
 * HTTP/2 Server Push (or Link preload as a fallback) reduces
 * round-trip latency for these resources, improving first paint.
 */
export const PUSH_ASSETS: ReadonlyArray<{ path: string; as: string }> = [
  { path: "/fonts/inter-var.woff2", as: "font" },
  { path: "/styles/critical.css", as: "style" },
  { path: "/scripts/app.js", as: "script" },
];

/**
 * Build RFC 8288 Link header values for HTTP/2 Server Push / preload.
 * `rel=preload` is used as the broadly supported resource hint; servers
 * with HTTP/2 push enabled can upgrade these to push streams.
 */
export function buildPushLinkHeader(
  assets: ReadonlyArray<{ path: string; as: string }> = PUSH_ASSETS,
): string {
  return assets
    .map(({ path, as }) => `<${path}>; rel=preload; as=${as}`)
    .join(", ");
}

export function GET() {
  const linkHeader = buildPushLinkHeader();

  return NextResponse.json(
    {
      status: "ok",
      push: {
        enabled: true,
        assets: PUSH_ASSETS.map((a) => a.path),
      },
    },
    {
      status: 200,
      headers: {
        Link: linkHeader,
      },
    },
  );
}

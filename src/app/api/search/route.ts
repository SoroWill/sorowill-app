import { NextResponse } from "next/server";
import { search, type SearchOptions, type SearchResult } from "@/lib/search";

export type { SearchResult };

function parseInteger(value: string | null): number | undefined {
  if (value === null || value.trim() === "") {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim();

  if (!query) {
    return NextResponse.json(
      { error: "Missing required query parameter: q" },
      { status: 400 }
    );
  }

  const options: SearchOptions = {
    limit: parseInteger(params.get("limit")),
    offset: parseInteger(params.get("offset")),
    category: params.get("category") ?? undefined,
    status: params.get("status") ?? undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
  };

  try {
    const results = await search(query, options);
    return NextResponse.json({ query, results });
  } catch {
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}

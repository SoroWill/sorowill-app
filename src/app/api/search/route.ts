import { NextRequest, NextResponse } from "next/server";
import {
  searchDocuments,
  type SearchDocument,
  type SearchOptions,
  type SearchResult,
} from "@/lib/search";

export type { SearchDocument, SearchResult };

function parseInteger(value: string | null): number | undefined {
  if (value === null || value.trim() === "") {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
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
    const documents: SearchDocument[] = [];
    const results = searchDocuments(documents, query, options);
    return NextResponse.json({ query, results });
  } catch {
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }
}

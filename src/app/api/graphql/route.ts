import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const MAX_QUERY_DEPTH = 5;
const MAX_QUERY_LENGTH = 2000;

type GraphQLRequest = {
  query?: string;
  variables?: Record<string, unknown>;
  operationName?: string;
};

type GraphQLResponse = {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; path?: string[] }>;
};

const schema = {
  query: {
    health: () => ({ status: 'ok', timestamp: new Date().toISOString() }),
    event: (args: { id: string }) => ({
      id: args.id,
      title: `Event ${args.id}`,
      status: 'scheduled',
    }),
    events: (args: { limit?: number }) => {
      const limit = Math.min(Math.max(args.limit ?? 10, 1), 100);
      return Array.from({ length: limit }, (_, index) => ({
        id: String(index + 1),
        title: `Event ${index + 1}`,
        status: 'scheduled',
      }));
    },
  },
};

function measureDepth(query: string): number {
  let depth = 0;
  let maxDepth = 0;
  let inString = false;
  let escaped = false;

  for (const char of query) {
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
    } else if (char === '}') {
      depth = Math.max(0, depth - 1);
    }
  }

  return maxDepth;
}

function parseArgs(query: string, field: string): Record<string, string | number> {
  const match = query.match(new RegExp(`${field}\\s*\\(([^)]*)\\)`));
  if (!match) return {};

  const args: Record<string, string | number> = {};
  const argPattern = /(\w+)\s*:\s*("([^"]*)"|(-?\d+(?:\.\d+)?))/g;
  let argMatch: RegExpExecArray | null;

  while ((argMatch = argPattern.exec(match[1])) !== null) {
    const key = argMatch[1];
    const raw = argMatch[2];
    args[key] = argMatch[3] !== undefined ? argMatch[3] : Number(raw);
  }

  return args;
}

function executeQuery(query: string): GraphQLResponse {
  const trimmed = query.trim();

  if (!trimmed) {
    return { errors: [{ message: 'Query cannot be empty' }] };
  }

  if (trimmed.length > MAX_QUERY_LENGTH) {
    return { errors: [{ message: `Query exceeds maximum length of ${MAX_QUERY_LENGTH}` }] };
  }

  if (measureDepth(trimmed) > MAX_QUERY_DEPTH) {
    return { errors: [{ message: `Query exceeds maximum depth of ${MAX_QUERY_DEPTH}` }] };
  }

  if (!/^\s*(query|\{)/.test(trimmed)) {
    return { errors: [{ message: 'Only query operations are supported' }] };
  }

  const data: Record<string, unknown> = {};

  if (/\bhealth\b/.test(trimmed)) {
    data.health = schema.query.health();
  }

  if (/\bevents\b/.test(trimmed)) {
    const args = parseArgs(trimmed, 'events');
    data.events = schema.query.events({ limit: Number(args.limit ?? 10) });
  }

  if (/\bevent\b/.test(trimmed)) {
    const args = parseArgs(trimmed, 'event');
    if (typeof args.id !== 'string' || !args.id) {
      return { errors: [{ message: 'Field "event" requires an "id" argument', path: ['event'] }] };
    }
    data.event = schema.query.event({ id: args.id });
  }

  if (Object.keys(data).length === 0) {
    return { errors: [{ message: 'Unknown query field' }] };
  }

  return { data };
}

export async function POST(request: NextRequest): Promise<NextResponse<GraphQLResponse>> {
  let body: GraphQLRequest;

  try {
    body = (await request.json()) as GraphQLRequest;
  } catch {
    return NextResponse.json({ errors: [{ message: 'Invalid JSON body' }] }, { status: 400 });
  }

  if (typeof body.query !== 'string') {
    return NextResponse.json({ errors: [{ message: 'Missing query' }] }, { status: 400 });
  }

  const result = executeQuery(body.query);
  const status = result.errors ? 400 : 200;

  return NextResponse.json(result, { status });
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    message: 'GraphQL endpoint. Send POST requests with a JSON body containing a query.',
    schema: {
      query: {
        health: 'Health check',
        event: 'Fetch a single event by id',
        events: 'List events with optional limit',
      },
    },
  });
}

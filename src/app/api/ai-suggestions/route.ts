import { NextResponse } from 'next/server';
import { apiError } from '@/lib/errors';

/**
 * @openapi POST
 * {
 *   "summary": "Get AI-generated search suggestions",
 *   "description": "Returns up to 5 search query suggestions related to the provided query. This is a stub implementation that derives suggestions from the query without calling an external LLM. Swap the stub body for a real LLM call when an AI provider is configured.",
 *   "tags": ["Search"],
 *   "requestBody": {
 *     "required": true,
 *     "content": {
 *       "application/json": {
 *         "schema": {
 *           "type": "object",
 *           "required": ["query"],
 *           "properties": {
 *             "query": { "type": "string", "description": "The search query to generate suggestions for." }
 *           }
 *         }
 *       }
 *     }
 *   },
 *   "responses": {
 *     "200": {
 *       "description": "Suggestions returned successfully.",
 *       "content": {
 *         "application/json": {
 *           "schema": {
 *             "type": "object",
 *             "properties": {
 *               "suggestions": {
 *                 "type": "array",
 *                 "items": { "type": "string" }
 *               }
 *             }
 *           }
 *         }
 *       }
 *     },
 *     "400": { "description": "Missing or invalid query parameter." }
 *   }
 * }
 */
export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation', 'Invalid JSON body.');
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    typeof (body as Record<string, unknown>).query !== 'string'
  ) {
    return apiError('validation', 'Missing required field: query.');
  }

  const query = ((body as Record<string, unknown>).query as string).trim();
  if (!query) {
    return apiError('validation', 'The query field must not be empty.');
  }

  // Stub implementation: generate plausible suggestions from the query
  // without calling an external AI service. Replace this block with a real
  // LLM call (e.g. OpenAI completions) when a provider is configured.
  const suggestions = buildStubSuggestions(query);

  return NextResponse.json({ suggestions });
}

/**
 * Derive stub search suggestions from a query by combining the query with
 * common modifiers. The result is deterministic and requires no network calls.
 */
function buildStubSuggestions(query: string): string[] {
  const modifiers = [
    'guide',
    'tips',
    'how to',
    'best practices',
    'examples',
  ];
  return modifiers.map((mod) => `${query} ${mod}`);
}

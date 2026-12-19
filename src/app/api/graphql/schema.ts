export type GraphQLScalarType = 'String' | 'Int' | 'Float' | 'Boolean' | 'ID';

export interface GraphQLField {
  type: string;
  args?: Record<string, GraphQLField>;
  resolve?: (parent: unknown, args: Record<string, unknown>, context: GraphQLContext) => unknown | Promise<unknown>;
}

export interface GraphQLObjectType {
  name: string;
  fields: Record<string, GraphQLField>;
}

export interface GraphQLContext {
  request: Request;
  loaders: Record<string, (id: string) => Promise<unknown>>;
}

export interface GraphQLSchema {
  query: GraphQLObjectType;
  mutation?: GraphQLObjectType;
}

export interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string;
}

export interface GraphQLResponse {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; path?: Array<string | number> }>;
}

export const MAX_QUERY_DEPTH = 10;

export const typeDefs = `
  type Query {
    health: String!
    event(id: ID!): Event
    events(limit: Int): [Event!]!
    notification(id: ID!): Notification
    notifications(limit: Int): [Notification!]!
  }

  type Mutation {
    dispatchNotification(id: ID!): Notification
  }

  type Event {
    id: ID!
    name: String!
    createdAt: String
  }

  type Notification {
    id: ID!
    title: String!
    read: Boolean!
  }
`;

const events = new Map<string, { id: string; name: string; createdAt: string }>([
  ['1', { id: '1', name: 'Launch', createdAt: new Date(0).toISOString() }],
]);

const notifications = new Map<string, { id: string; title: string; read: boolean }>([
  ['1', { id: '1', title: 'Welcome', read: false }],
]);

function createLoaders() {
  return {
    event: async (id: string) => events.get(id) ?? null,
    notification: async (id: string) => notifications.get(id) ?? null,
  };
}

export const schema: GraphQLSchema = {
  query: {
    name: 'Query',
    fields: {
      health: { type: 'String!', resolve: () => 'ok' },
      event: {
        type: 'Event',
        args: { id: { type: 'ID!' } },
        resolve: (_parent, args, context) => context.loaders.event(String(args.id)),
      },
      events: {
        type: '[Event!]!',
        args: { limit: { type: 'Int' } },
        resolve: (_parent, args) => {
          const limit = typeof args.limit === 'number' ? args.limit : 20;
          return Array.from(events.values()).slice(0, Math.max(0, limit));
        },
      },
      notification: {
        type: 'Notification',
        args: { id: { type: 'ID!' } },
        resolve: (_parent, args, context) => context.loaders.notification(String(args.id)),
      },
      notifications: {
        type: '[Notification!]!',
        args: { limit: { type: 'Int' } },
        resolve: (_parent, args) => {
          const limit = typeof args.limit === 'number' ? args.limit : 20;
          return Array.from(notifications.values()).slice(0, Math.max(0, limit));
        },
      },
    },
  },
  mutation: {
    name: 'Mutation',
    fields: {
      dispatchNotification: {
        type: 'Notification',
        args: { id: { type: 'ID!' } },
        resolve: (_parent, args, context) => context.loaders.notification(String(args.id)),
      },
    },
  },
};

export function createContext(request: Request): GraphQLContext {
  return { request, loaders: createLoaders() };
}

export function validateQueryDepth(query: string, maxDepth = MAX_QUERY_DEPTH): void {
  let depth = 0;
  let max = 0;
  for (const char of query) {
    if (char === '{') {
      depth += 1;
      max = Math.max(max, depth);
    } else if (char === '}') {
      depth -= 1;
    }
  }
  if (max > maxDepth) {
    throw new Error(`Query depth ${max} exceeds maximum allowed depth ${maxDepth}`);
  }
}

export async function executeGraphQL(
  request: GraphQLRequest,
  context: GraphQLContext,
): Promise<GraphQLResponse> {
  try {
    validateQueryDepth(request.query);
    const operation = request.query.trim().startsWith('mutation') ? schema.mutation : schema.query;
    if (!operation) {
      return { errors: [{ message: 'Operation not supported' }] };
    }
    const data: Record<string, unknown> = {};
    for (const [fieldName, field] of Object.entries(operation.fields)) {
      if (request.query.includes(fieldName)) {
        data[fieldName] = await field.resolve?.(null, request.variables ?? {}, context);
      }
    }
    return { data };
  } catch (error) {
    return { errors: [{ message: error instanceof Error ? error.message : 'Unknown error' }] };
  }
}

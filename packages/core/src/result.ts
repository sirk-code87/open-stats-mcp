/**
 * Tool-result shaping. Every successful result carries the same data twice:
 * compact text for clients that read `content`, and `structuredContent` for
 * clients that read that. Every failure names the fix.
 */
import { UpstreamError } from './http.ts';

export type TextContent = {
  type: 'text';
  text: string;
};

export type ToolSuccess<T> = {
  content: TextContent[];
  /** Typed as the SDK expects; the tool's outputSchema validates the shape at runtime. */
  structuredContent: Record<string, unknown> & { readonly __shape?: T };
};

export type ToolFailure = {
  content: TextContent[];
  isError: true;
};

export function ok<T extends object>(text: string, structured: T): ToolSuccess<T> {
  return { content: [{ type: 'text', text }], structuredContent: structured as Record<string, unknown> };
}

export function fail(message: string, hint?: string): ToolFailure {
  return { content: [{ type: 'text', text: hint ? `${message}\nHint: ${hint}` : message }], isError: true };
}

/**
 * Thrown by tool code when the request cannot be answered as asked. The
 * message says what went wrong; the hint says what to call or change instead.
 */
export class ToolInputError extends Error {
  readonly hint: string | undefined;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = 'ToolInputError';
    this.hint = hint;
  }
}

export interface UpstreamHints {
  /** Source name used in messages, e.g. "ONS". */
  source: string;
  notFound?: string;
  badRequest?: string;
}

export function upstreamFailure(error: UpstreamError, hints: UpstreamHints): ToolFailure {
  const { source } = hints;
  if (error.status === 404) return fail(`${source} has nothing at that address (404).`, hints.notFound);
  if (error.status === 400 || error.status === 422) {
    const detail = error.body ? ` ${error.body.slice(0, 300)}` : '';
    return fail(`${source} rejected the request (${error.status}).${detail}`, hints.badRequest);
  }
  if (error.status === 429) {
    const wait = error.retryAfterMs ? ` for about ${Math.ceil(error.retryAfterMs / 1000)} s` : '';
    return fail(`${source} is rate-limiting requests.`, `Wait${wait} before calling again, and batch what you need into fewer calls.`);
  }
  if (error.status === 0 || error.status >= 500) {
    return fail(`${source} did not respond properly (${error.message}).`, 'The service may be down or slow; try once more later rather than repeatedly.');
  }
  return fail(`${source} returned HTTP ${error.status}.`, hints.badRequest);
}

/** Wraps a tool handler so known errors become recoverable tool failures. */
export function guarded<A, T>(hints: UpstreamHints, handler: (args: A) => Promise<ToolSuccess<T>>) {
  return async (args: A): Promise<ToolSuccess<T> | ToolFailure> => {
    try {
      return await handler(args);
    } catch (error) {
      if (error instanceof ToolInputError) return fail(error.message, error.hint);
      if (error instanceof UpstreamError) return upstreamFailure(error, hints);
      throw error;
    }
  };
}

/** Renders rows as a compact pipe table, the cheapest readable form for a model. */
export function table(rows: ReadonlyArray<Record<string, unknown>>, columns: readonly string[]): string {
  const cell = (value: unknown) => (value === null || value === undefined ? '' : String(value).replaceAll('|', '/').replaceAll('\n', ' '));
  const lines = [columns.join(' | ')];
  for (const row of rows) lines.push(columns.map((column) => cell(row[column])).join(' | '));
  return lines.join('\n');
}

export const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

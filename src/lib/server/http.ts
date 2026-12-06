/**
 * Route handler helpers. Every handler goes through `handle`, so every error
 * reaches the client as { error: { code, message, action } } (FR-43).
 * Nothing here logs request bodies, file contents or extracted text.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { AppError, errors, isAppError } from '../errors';
import { maybeCleanupExpiredSessions } from './retention';
import { requireSession, type SessionRow } from './session';

/** Turns anything thrown into a JSON error response. */
export function errorResponse(error: unknown): NextResponse {
  if (isAppError(error)) {
    const appError = error as AppError;
    return NextResponse.json({ error: appError.toBody() }, { status: appError.status });
  }
  if (error instanceof ZodError) {
    const appError = zodToAppError(error);
    return NextResponse.json({ error: appError.toBody() }, { status: appError.status });
  }
  // Log only the error type: messages from libraries can quote document text.
  console.error('[api] unexpected error:', error instanceof Error ? error.name : typeof error);
  const internal = errors.internal();
  return NextResponse.json({ error: internal.toBody() }, { status: internal.status });
}

/** The first Zod issue becomes a plain-language validation error. */
export function zodToAppError(error: ZodError): AppError {
  const issue = error.issues[0];
  const message = issue?.message && issue.message !== 'Required' ? issue.message : 'Some of the information sent is missing or invalid.';
  return errors.validation(message.endsWith('.') ? message : `${message}.`);
}

/** Wraps a handler: runs the opportunistic retention sweep, then converts errors. */
export async function handle(_request: NextRequest, fn: () => Promise<Response>): Promise<Response> {
  try {
    await maybeCleanupExpiredSessions();
    return await fn();
  } catch (error) {
    return errorResponse(error);
  }
}

/** `handle` plus requireSession (which also touches lastActivityAt). */
export function withSession(request: NextRequest, fn: (session: SessionRow) => Promise<Response>): Promise<Response> {
  return handle(request, async () => fn(await requireSession(request)));
}

/** Reads the request body as JSON (an empty body counts as {}). */
export async function readBody(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw errors.badRequest('The request body is not valid JSON.');
  }
}

/** Validates a value with a Zod schema, turning the first issue into a validation error. */
export function parseWith<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw zodToAppError(result.error);
  return result.data;
}

export async function readJson<S extends ZodTypeAny>(request: NextRequest, schema: S): Promise<z.output<S>> {
  return parseWith(schema, await readBody(request));
}

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** A file download with attachment headers. */
export function fileResponse(buffer: Buffer, fileName: string, contentType: string): Response {
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(buffer.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Next 15 dynamic params arrive as a promise. */
export type IdContext = { params: Promise<{ id: string }> };

export async function paramId(ctx: IdContext): Promise<string> {
  const { id } = await ctx.params;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw errors.badRequest('The item id is not valid.');
  return id;
}

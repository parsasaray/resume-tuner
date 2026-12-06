/**
 * The single path AI output takes into the app (SPEC section C, "AI safety"):
 * parse the raw text as JSON, validate it with Zod, retry once with a
 * correction prompt that quotes the validation errors, then give up with
 * AiOutputError.
 */
import { AiOutputError } from './provider';

/** Any Zod schema (v3 or v4) has this shape; only `safeParse` is used. */
export interface StructuredSchema<T> {
  safeParse(data: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> } };
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const MAX_LISTED_ERRORS = 10;
const MAX_ECHOED_OUTPUT = 2000;

/** Removes a ```json ... ``` (or plain ```) fence if the model wrapped its JSON in one. */
export function stripCodeFence(raw: string): string {
  const text = raw.trim();
  const fenced = text.match(/^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/);
  if (fenced) return fenced[1].trim();
  // A fence somewhere inside surrounding prose.
  const inner = text.match(/```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```/);
  return inner ? inner[1].trim() : text;
}

function formatPath(path: ReadonlyArray<PropertyKey>): string {
  return path.length === 0 ? '(root)' : path.map((p) => String(p)).join('.');
}

export function parseAndValidate<T>(raw: string, schema: StructuredSchema<T>): ParseResult<T> {
  let data: unknown;
  try {
    data = JSON.parse(stripCodeFence(raw));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`(root): the response is not valid JSON (${detail})`] };
  }
  const result = schema.safeParse(data);
  if (result.success) return { ok: true, value: result.data };
  const issues = result.error.issues;
  const errors = issues.slice(0, MAX_LISTED_ERRORS).map((issue) => `${formatPath(issue.path)}: ${issue.message}`);
  if (issues.length > MAX_LISTED_ERRORS) errors.push(`... and ${issues.length - MAX_LISTED_ERRORS} more problems`);
  return { ok: false, errors };
}

/** The second-attempt prompt: what was wrong, what was sent, and what to do. */
export function buildCorrectionPrompt(operation: string, errors: string[], previousOutput: string): string {
  const echoed =
    previousOutput.length > MAX_ECHOED_OUTPUT ? `${previousOutput.slice(0, MAX_ECHOED_OUTPUT)}...` : previousOutput;
  return [
    `Your previous answer for "${operation}" did not pass validation. These are the problems:`,
    ...errors.map((e) => `- ${e}`),
    '',
    'Your previous answer was:',
    echoed || '(empty)',
    '',
    'Answer again with one JSON object only, matching the schema exactly, with no text before or after it.',
    'Use only ids that were given to you and only facts from the supplied documents.',
  ].join('\n');
}

/**
 * Calls `generate` to get raw model text, parses it as JSON and validates it with `schema`.
 * On failure, calls `generate` once more with a correction prompt that includes the validation
 * errors. Still invalid: throws AiOutputError. This is the only path AI output takes into the app.
 */
export async function generateStructured<T>(options: {
  operation: string;
  /** A `z.ZodType<T>` (Zod 3 or `zod/v4`); typed structurally so both versions fit. */
  schema: StructuredSchema<T>;
  generate: (attempt: 1 | 2, correction: string | null) => Promise<string>;
}): Promise<T> {
  const { operation, schema, generate } = options;

  const first = await generate(1, null);
  const firstResult = parseAndValidate(first, schema);
  if (firstResult.ok) return firstResult.value;

  const correction = buildCorrectionPrompt(operation, firstResult.errors, first);
  const second = await generate(2, correction);
  const secondResult = parseAndValidate(second, schema);
  if (secondResult.ok) return secondResult.value;

  throw new AiOutputError(
    `The AI output for ${operation} was still invalid after one correction: ${secondResult.errors.join('; ')}`,
    operation,
  );
}

/**
 * Claude provider. SDK usage follows the bundled claude-api skill:
 *  - `new Anthropic()` with no arguments (credentials come from the environment),
 *    created lazily so importing this file never needs a key;
 *  - SYSTEM_RULES as the system prompt, adaptive thinking, no temperature,
 *    no assistant prefill, no forced tool_choice;
 *  - structured outputs through `output_config.format` (betaZodOutputFormat);
 *  - server-side refusal fallbacks opted in (`fallbacks: "default"`), which the
 *    skill asks for by default on this model family;
 *  - `stop_reason` checked for "refusal" and "max_tokens";
 *  - typed SDK errors mapped to AiServiceError, most specific first.
 * Every call still goes through generateStructured, which validates with Zod
 * and retries once with a correction prompt.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type * as z from 'zod/v4';
import { config } from '../config';
import {
  buildJobExtractionPrompt,
  buildMatchPrompt,
  buildProjectIdeasPrompt,
  buildResumeExtractionPrompt,
  buildTranscriptExtractionPrompt,
  buildWordingPrompt,
  SYSTEM_RULES,
} from './prompts';
import { AiServiceError, type AiProvider } from './provider';
import {
  jobExtractionSchema,
  matchOutputSchema,
  projectIdeasOutputSchema,
  resumeExtractionSchema,
  transcriptExtractionSchema,
  wordingOutputSchema,
} from './schemas';
import { generateStructured } from './structured';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

/** The one SDK method this provider uses. A real `Anthropic` client fits; tests pass a fake. */
export interface AnthropicMessagesClient {
  beta: { messages: { create(params: CreateParams): Promise<BetaMessage> } };
}

export const ANTHROPIC_MAX_TOKENS = 16000;
/** Beta header for server-side refusal fallbacks; the "default" form needs this version. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Turns any SDK failure into AiServiceError with a plain message. Order matters: subclasses first. */
export function toAiServiceError(error: unknown, operation: string): AiServiceError {
  if (error instanceof AiServiceError) return error;
  const fail = (message: string) => new AiServiceError(message, operation);
  if (error instanceof Anthropic.AuthenticationError) return fail('The AI service rejected the API key.');
  if (error instanceof Anthropic.PermissionDeniedError) return fail('The API key is not allowed to use this AI model.');
  if (error instanceof Anthropic.NotFoundError) return fail('The configured AI model was not found.');
  if (error instanceof Anthropic.RateLimitError) return fail('The AI service is rate limited right now.');
  if (error instanceof Anthropic.ContentTooLargeError) return fail('The documents are too large for the AI service.');
  if (error instanceof Anthropic.BadRequestError) return fail('The AI service rejected the request.');
  if (error instanceof Anthropic.OverloadedError) return fail('The AI service is overloaded right now.');
  if (error instanceof Anthropic.GatewayTimeoutError) return fail('The AI service timed out.');
  if (error instanceof Anthropic.InternalServerError) return fail('The AI service had an internal error.');
  if (error instanceof Anthropic.APIConnectionTimeoutError) return fail('The AI service did not answer in time.');
  if (error instanceof Anthropic.APIConnectionError) return fail('The AI service could not be reached.');
  if (error instanceof Anthropic.APIUserAbortError) return fail('The AI request was cancelled.');
  if (error instanceof Anthropic.APIError) return fail(`The AI service returned an error (status ${String(error.status)}).`);
  if (error instanceof Anthropic.AnthropicError) return fail('The AI client failed.');
  return fail('The AI request failed unexpectedly.');
}

/** Text of the response, after checking why the model stopped. */
export function readResponseText(message: BetaMessage, operation: string): string {
  if (message.stop_reason === 'refusal') {
    throw new AiServiceError('The AI service declined to process these documents.', operation);
  }
  if (message.stop_reason === 'max_tokens') {
    throw new AiServiceError('The AI response was cut off before it finished.', operation);
  }
  return message.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim();
}

export function createAnthropicProvider(client?: AnthropicMessagesClient): AiProvider {
  let instance: AnthropicMessagesClient | null = client ?? null;
  const getClient = (): AnthropicMessagesClient => {
    instance ??= new Anthropic();
    return instance;
  };

  async function send<T>(operation: string, schema: z.ZodType<T>, prompt: string, correction: string | null): Promise<string> {
    const content: Anthropic.Beta.Messages.BetaTextBlockParam[] = [{ type: 'text', text: prompt }];
    if (correction) content.push({ type: 'text', text: correction });
    const params: CreateParams = {
      model: config.anthropicModel,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      system: SYSTEM_RULES,
      thinking: { type: 'adaptive' },
      output_config: { format: betaZodOutputFormat(schema) },
      messages: [{ role: 'user', content }],
    };
    let message: BetaMessage;
    try {
      message = await getClient().beta.messages.create(params);
    } catch (error) {
      throw toAiServiceError(error, operation);
    }
    return readResponseText(message, operation);
  }

  function run<T>(operation: string, schema: z.ZodType<T>, prompt: string): Promise<T> {
    return generateStructured({
      operation,
      schema,
      generate: (_attempt, correction) => send(operation, schema, prompt, correction),
    });
  }

  return {
    name: 'anthropic',
    async extractResume(text) {
      return (await run('extractResume', resumeExtractionSchema, buildResumeExtractionPrompt(text))).entries;
    },
    async extractTranscript(text) {
      return (await run('extractTranscript', transcriptExtractionSchema, buildTranscriptExtractionPrompt(text))).courses;
    },
    async extractJob(text) {
      return run('extractJob', jobExtractionSchema, buildJobExtractionPrompt(text));
    },
    async matchRequirements(input) {
      return (await run('matchRequirements', matchOutputSchema, buildMatchPrompt(input))).matches;
    },
    async writeRecommendationWordings(input) {
      if (input.items.length === 0) return [];
      return (await run('writeRecommendationWordings', wordingOutputSchema, buildWordingPrompt(input))).wordings;
    },
    async suggestProjectIdeas(input) {
      if (input.supportPairs.length === 0 || input.count <= 0) return [];
      return (await run('suggestProjectIdeas', projectIdeasOutputSchema, buildProjectIdeasPrompt(input))).ideas;
    },
  };
}

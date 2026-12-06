import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  createAnthropicProvider,
  FALLBACK_BETA,
  toAiServiceError,
  type AnthropicMessagesClient,
} from '@/lib/ai/anthropicProvider';
import { SYSTEM_RULES } from '@/lib/ai/prompts';
import { AiOutputError, AiServiceError, type MatchInput } from '@/lib/ai/provider';

type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

function message(text: string, stop_reason: string = 'end_turn'): BetaMessage {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason,
    content: [{ type: 'text', text }],
  } as unknown as BetaMessage;
}

function fakeClient(...responses: Array<BetaMessage | Error>) {
  const create = vi.fn(async (_params: CreateParams): Promise<BetaMessage> => {
    const next = responses.shift();
    if (!next) throw new Error('no more fake responses');
    if (next instanceof Error) throw next;
    return next;
  });
  const client: AnthropicMessagesClient = { beta: { messages: { create } } };
  return { client, create };
}

const matchInput: MatchInput = {
  requirements: [{ id: 'r1', text: 'Python', priority: 'REQUIRED' }],
  resumeEntries: [{ id: 'e1', section: 'SKILLS', text: 'Python' }],
  courses: [{ id: 'c1', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' }],
};
const validMatch = JSON.stringify({
  matches: [{ requirementId: 'r1', resumeEntryIds: ['e1'], courseIds: [], reason: 'Python is listed under Skills.' }],
});

describe('anthropic provider request shape', () => {
  it('sends SYSTEM_RULES, the model, structured output format, adaptive thinking and fallbacks', async () => {
    const { client, create } = fakeClient(message(validMatch));
    const provider = createAnthropicProvider(client);
    const result = await provider.matchRequirements(matchInput);
    expect(result[0].resumeEntryIds).toEqual(['e1']);

    const params = create.mock.calls[0][0];
    expect(params.system).toBe(SYSTEM_RULES);
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.max_tokens).toBeGreaterThan(0);
    expect(params.thinking).toEqual({ type: 'adaptive' });
    expect(params.betas).toEqual([FALLBACK_BETA]);
    expect(params.fallbacks).toBe('default');
    expect(params.output_config?.format?.type).toBe('json_schema');
    expect(params).not.toHaveProperty('temperature');
    expect(params).not.toHaveProperty('tool_choice');
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0].role).toBe('user');
    expect(JSON.stringify(params.messages[0].content)).toContain('id r1');
  });

  it('retries once with a correction prompt in the same user turn, then validates', async () => {
    const { client, create } = fakeClient(message('{"matches": "bad"}'), message('```json\n' + validMatch + '\n```'));
    const result = await createAnthropicProvider(client).matchRequirements(matchInput);
    expect(result).toHaveLength(1);
    const second = create.mock.calls[1][0];
    expect(second.messages).toHaveLength(1);
    expect(JSON.stringify(second.messages[0].content)).toContain('did not pass validation');
  });

  it('throws AiOutputError after two invalid answers', async () => {
    const { client } = fakeClient(message('nope'), message('still nope'));
    await expect(createAnthropicProvider(client).matchRequirements(matchInput)).rejects.toBeInstanceOf(AiOutputError);
  });

  it('implements every operation', async () => {
    const { client } = fakeClient(
      message(JSON.stringify({ entries: [{ section: 'SKILLS', text: 'Python' }] })),
      message(JSON.stringify({ courses: [{ code: 'CMPE 146', title: 'Embedded Systems', units: 3, term: 'Fall 2026', grade: null }] })),
      message(JSON.stringify({ title: 'Intern', company: 'Acme', requirements: [{ text: 'Python', priority: 'REQUIRED' }] })),
      message(JSON.stringify({ wordings: [{ itemId: 'm1', wording: 'CMPE 146 Embedded Systems' }] })),
      message(
        JSON.stringify({
          ideas: [{ title: 'Build a sensor logger', description: 'Build a small embedded sensor logger in Python.', courseIds: ['c1'], requirementIds: ['r1'], effort: 'ONE_TO_FOUR_WEEKS' }],
        }),
      ),
    );
    const provider = createAnthropicProvider(client);
    await expect(provider.extractResume('Skills\nPython')).resolves.toEqual([{ section: 'SKILLS', text: 'Python' }]);
    await expect(provider.extractTranscript('CMPE 146')).resolves.toHaveLength(1);
    await expect(provider.extractJob('Required: Python')).resolves.toMatchObject({ company: 'Acme' });
    await expect(
      provider.writeRecommendationWordings({
        items: [{ id: 'm1', type: 'COURSE', name: 'CMPE 146 Embedded Systems', section: 'RELEVANT_COURSEWORK', course: { code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' }, requirementTexts: ['embedded development'] }],
        resumeTexts: [],
      }),
    ).resolves.toHaveLength(1);
    await expect(
      provider.suggestProjectIdeas({
        supportPairs: [{ course: { id: 'c1', code: 'CMPE 146', title: 'Embedded Systems' }, requirement: { id: 'r1', text: 'embedded development' } }],
        resumeBackedRequirements: [],
        existingProjectTitles: [],
        avoidTitles: [],
        count: 3,
      }),
    ).resolves.toHaveLength(1);
  });

  it('creates no client until a call is made', () => {
    expect(() => createAnthropicProvider()).not.toThrow();
  });
});

describe('anthropic provider error handling', () => {
  it('turns a refusal into AiServiceError without retrying', async () => {
    const { client, create } = fakeClient(message('', 'refusal'));
    await expect(createAnthropicProvider(client).matchRequirements(matchInput)).rejects.toThrow(/declined/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('turns max_tokens into AiServiceError', async () => {
    const { client } = fakeClient(message('{"matches": [', 'max_tokens'));
    await expect(createAnthropicProvider(client).matchRequirements(matchInput)).rejects.toThrow(/cut off/);
  });

  it('maps typed SDK errors to AiServiceError', async () => {
    const headers = new Headers();
    const cases: Array<[Error, RegExp]> = [
      [new Anthropic.AuthenticationError(401, undefined, 'bad key', headers), /API key/],
      [new Anthropic.PermissionDeniedError(403, undefined, 'no', headers), /not allowed/],
      [new Anthropic.NotFoundError(404, undefined, 'no model', headers), /model was not found/],
      [new Anthropic.RateLimitError(429, undefined, 'slow down', headers), /rate limited/],
      [new Anthropic.BadRequestError(400, undefined, 'bad', headers), /rejected the request/],
      [new Anthropic.OverloadedError(529, undefined, 'busy', headers), /overloaded/],
      [new Anthropic.GatewayTimeoutError(504, undefined, 'timeout', headers), /timed out/],
      [new Anthropic.InternalServerError(500, undefined, 'oops', headers), /internal error/],
      [new Anthropic.APIConnectionTimeoutError(), /did not answer in time/],
      [new Anthropic.APIConnectionError({ message: 'down' }), /could not be reached/],
      [new Error('weird'), /unexpectedly/],
    ];
    for (const [error, expected] of cases) {
      const mapped = toAiServiceError(error, 'matchRequirements');
      expect(mapped).toBeInstanceOf(AiServiceError);
      expect(mapped.message).toMatch(expected);
      expect(mapped.operation).toBe('matchRequirements');
    }
  });

  it('rethrows SDK errors from the client as AiServiceError', async () => {
    const { client, create } = fakeClient(new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers()));
    const promise = createAnthropicProvider(client).extractJob('Required: Python');
    await expect(promise).rejects.toBeInstanceOf(AiServiceError);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

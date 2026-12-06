/**
 * Zod schemas for every provider output. All AI output is validated against one
 * of these (through generateStructured) before the app looks at it.
 *
 * Written with `zod/v4` because the Anthropic SDK's structured-output helper
 * (betaZodOutputFormat) turns v4 schemas into the JSON schema sent to the model.
 * Every string and every array has an upper bound so a runaway response cannot
 * flood the database or the UI.
 */
import * as z from 'zod/v4';
import { EFFORTS, MAX_ENTRY_CHARS, MAX_REQUIREMENT_CHARS, MAX_WORDING_CHARS, PRIORITIES, RESUME_SECTIONS } from '../types';

/** Ids are short opaque strings (cuid / uuid). */
const id = z.string().min(1).max(64);

/* ---------- extraction ---------- */

export const resumeExtractionSchema = z.object({
  entries: z
    .array(
      z.object({
        section: z.enum(RESUME_SECTIONS),
        text: z.string().min(1).max(MAX_ENTRY_CHARS),
      }),
    )
    .max(200),
});
export type ResumeExtractionOutput = z.infer<typeof resumeExtractionSchema>;

export const transcriptExtractionSchema = z.object({
  courses: z
    .array(
      z.object({
        code: z.string().min(1).max(20),
        title: z.string().min(1).max(150),
        units: z.number().min(0).max(30).nullable(),
        term: z.string().max(40).nullable(),
        /** Null when the transcript shows no grade yet. */
        grade: z.string().max(20).nullable(),
      }),
    )
    .max(150),
});
export type TranscriptExtractionOutput = z.infer<typeof transcriptExtractionSchema>;

export const jobExtractionSchema = z.object({
  title: z.string().max(150).nullable(),
  company: z.string().max(150).nullable(),
  requirements: z
    .array(
      z.object({
        text: z.string().min(1).max(MAX_REQUIREMENT_CHARS),
        priority: z.enum(PRIORITIES),
      }),
    )
    .max(60),
});
export type JobExtractionOutput = z.infer<typeof jobExtractionSchema>;

/* ---------- matching ---------- */

export const matchOutputSchema = z.object({
  matches: z
    .array(
      z.object({
        requirementId: id,
        resumeEntryIds: z.array(id).max(50),
        courseIds: z.array(id).max(50),
        reason: z.string().max(300),
      }),
    )
    .max(100),
});
export type MatchOutput = z.infer<typeof matchOutputSchema>;

/* ---------- recommendation wording ---------- */

export const wordingOutputSchema = z.object({
  wordings: z
    .array(
      z.object({
        itemId: id,
        wording: z.string().min(1).max(MAX_WORDING_CHARS),
      }),
    )
    .max(100),
});
export type WordingOutput = z.infer<typeof wordingOutputSchema>;

/* ---------- project ideas ---------- */

export const projectIdeasOutputSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().min(1).max(80),
        description: z.string().min(1).max(MAX_WORDING_CHARS),
        courseIds: z.array(id).min(1).max(10),
        requirementIds: z.array(id).min(1).max(20),
        effort: z.enum(EFFORTS),
      }),
    )
    .max(10),
});
export type ProjectIdeasOutput = z.infer<typeof projectIdeasOutputSchema>;

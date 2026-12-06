/**
 * Offline, deterministic "match by meaning" (FR-16) used by the heuristic and
 * mock providers.
 *
 * How it works:
 *  1. Both texts become stemmed content tokens (normalize.ts).
 *  2. Known concepts are found by their phrases (longest phrase wins, so
 *     "printed circuit board" is the PCB concept, not "circuit").
 *  3. Whatever the concepts do not cover in the requirement, minus generic
 *     words ("development", "systems", ...), must appear word for word.
 *  4. A requirement made only of generic words matches nothing.
 *
 * Tokens are compared whole, so "C++" never matches "C" and "Java" never
 * matches "JavaScript".
 */
import { containsCourseCode, contentTokens, stem } from '../text/normalize';
import type { MatchInput, RawMatch } from './provider';

export interface Concept {
  id: string;
  /** Synonyms and abbreviations, all meaning the same thing. */
  phrases: string[];
  /** Broader concepts this one demonstrates (a resume that shows RTOS also shows operating systems). */
  implies?: string[];
}

export const CONCEPTS: Concept[] = [
  // Languages
  { id: 'python', phrases: ['python', 'python3', 'python 3'] },
  { id: 'java', phrases: ['java', 'java se', 'java ee'] },
  { id: 'javascript', phrases: ['javascript', 'js', 'ecmascript', 'es6'], implies: ['web'] },
  { id: 'typescript', phrases: ['typescript'], implies: ['javascript'] },
  { id: 'c', phrases: ['c', 'ansi c', 'c language', 'c programming language'] },
  { id: 'cpp', phrases: ['c++', 'cpp', 'c plus plus'] },
  { id: 'csharp', phrases: ['c#', 'c sharp', 'csharp'] },
  { id: 'go', phrases: ['golang', 'go language', 'go programming language'] },
  { id: 'rust', phrases: ['rust'] },
  { id: 'r', phrases: ['r', 'r language', 'r programming language'] },
  { id: 'matlab', phrases: ['matlab', 'simulink'] },
  { id: 'assembly', phrases: ['assembly', 'assembly language', 'asm', 'x86 assembly', 'arm assembly'] },
  { id: 'shell', phrases: ['bash', 'shell scripting', 'shell script', 'shell scripts', 'zsh'] },
  { id: 'html', phrases: ['html', 'html5'], implies: ['web'] },
  { id: 'css', phrases: ['css', 'css3', 'sass', 'tailwind'], implies: ['web'] },
  { id: 'verilog', phrases: ['verilog', 'systemverilog', 'vhdl', 'hdl', 'hardware description language'], implies: ['digital-logic'] },

  // Computer science
  { id: 'data-structures', phrases: ['data structures', 'data structure', 'dsa'] },
  { id: 'algorithms', phrases: ['algorithms', 'algorithm', 'algorithm design', 'algorithm analysis', 'analysis of algorithms'] },
  { id: 'oop', phrases: ['object oriented', 'object oriented programming', 'object oriented design', 'oop', 'ood'] },
  { id: 'os', phrases: ['operating systems', 'operating system', 'os', 'os internals'] },
  { id: 'databases', phrases: ['database', 'databases', 'db', 'dbms', 'sql', 'relational database', 'relational databases', 'mysql', 'postgresql', 'postgres', 'sqlite', 'database management', 'database systems', 'structured query language'] },
  { id: 'nosql', phrases: ['nosql', 'mongodb', 'mongo', 'dynamodb', 'cassandra'], implies: ['databases'] },
  { id: 'networking', phrases: ['computer networks', 'computer networking', 'networking', 'network protocols', 'tcp/ip', 'tcp ip', 'data communications'] },
  { id: 'computer-architecture', phrases: ['computer architecture', 'computer organization', 'computer organization and architecture', 'comp arch'] },
  { id: 'compilers', phrases: ['compilers', 'compiler', 'compiler design', 'compiler construction'] },
  { id: 'distributed', phrases: ['distributed systems', 'distributed computing'] },
  { id: 'parallel', phrases: ['parallel computing', 'parallel programming', 'concurrency', 'concurrent programming', 'multithreading'] },
  { id: 'discrete-math', phrases: ['discrete mathematics', 'discrete math', 'discrete structures'] },
  { id: 'software-engineering', phrases: ['software engineering', 'software development', 'sdlc', 'software development lifecycle'] },
  { id: 'testing', phrases: ['software testing', 'unit testing', 'test automation', 'automated testing', 'qa', 'quality assurance'] },
  { id: 'security', phrases: ['cybersecurity', 'cyber security', 'information security', 'computer security', 'network security', 'infosec'] },
  { id: 'cryptography', phrases: ['cryptography', 'encryption', 'cryptographic'] },
  { id: 'ai', phrases: ['artificial intelligence', 'ai'] },
  { id: 'ml', phrases: ['machine learning', 'ml', 'statistical learning'], implies: ['ai'] },
  { id: 'deep-learning', phrases: ['deep learning', 'neural networks', 'neural network', 'pytorch', 'tensorflow'], implies: ['ml'] },
  { id: 'nlp', phrases: ['natural language processing', 'nlp'], implies: ['ai'] },
  { id: 'computer-vision', phrases: ['computer vision', 'opencv'], implies: ['ai'] },
  { id: 'data-analysis', phrases: ['data analysis', 'data analytics', 'analytics', 'data science'] },

  // Web, cloud, tooling
  { id: 'web', phrases: ['web development', 'web applications', 'web application', 'web apps', 'web app', 'full stack', 'fullstack'] },
  { id: 'frontend', phrases: ['frontend', 'front end', 'ui development'], implies: ['web'] },
  { id: 'backend', phrases: ['backend', 'back end', 'server side'] },
  { id: 'react', phrases: ['react', 'react.js', 'reactjs'], implies: ['javascript', 'frontend'] },
  { id: 'node', phrases: ['node.js', 'nodejs'], implies: ['javascript', 'backend'] },
  { id: 'rest', phrases: ['rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'restful services'] },
  { id: 'mobile', phrases: ['mobile development', 'mobile app development', 'mobile apps', 'mobile applications'] },
  { id: 'android', phrases: ['android', 'android development'], implies: ['mobile'] },
  { id: 'ios', phrases: ['ios development', 'swiftui'], implies: ['mobile'] },
  { id: 'cloud', phrases: ['cloud computing', 'cloud', 'cloud services'] },
  { id: 'aws', phrases: ['aws', 'amazon web services'], implies: ['cloud'] },
  { id: 'azure', phrases: ['azure', 'microsoft azure'], implies: ['cloud'] },
  { id: 'gcp', phrases: ['gcp', 'google cloud', 'google cloud platform'], implies: ['cloud'] },
  { id: 'containers', phrases: ['docker', 'containers', 'containerization'] },
  { id: 'kubernetes', phrases: ['kubernetes', 'k8s'], implies: ['containers'] },
  { id: 'ci-cd', phrases: ['ci/cd', 'ci cd', 'continuous integration', 'continuous deployment', 'continuous delivery'] },
  { id: 'git', phrases: ['git', 'github', 'gitlab', 'version control', 'source control'] },
  { id: 'linux', phrases: ['linux', 'unix', 'ubuntu', 'debian'] },
  { id: 'agile', phrases: ['agile', 'scrum', 'kanban'] },

  // Hardware and electrical
  { id: 'embedded', phrases: ['embedded', 'embedded systems', 'embedded software', 'firmware', 'microcontroller', 'microcontrollers', 'mcu'] },
  { id: 'rtos', phrases: ['rtos', 'real time operating system', 'real time operating systems', 'freertos'], implies: ['os', 'embedded'] },
  { id: 'digital-logic', phrases: ['digital logic', 'logic design', 'digital design', 'digital systems', 'digital circuits', 'logic circuits'] },
  { id: 'fpga', phrases: ['fpga', 'fpgas', 'field programmable gate array'], implies: ['digital-logic'] },
  { id: 'pcb', phrases: ['pcb', 'pcbs', 'printed circuit board', 'printed circuit boards', 'pcb layout', 'circuit board design'] },
  { id: 'circuits', phrases: ['circuits', 'circuit analysis', 'electric circuits', 'electrical circuits', 'analog circuits'] },
  { id: 'electronics', phrases: ['electronics', 'electronic circuits', 'analog electronics', 'microelectronics'] },
  { id: 'microprocessors', phrases: ['microprocessors', 'microprocessor', 'microprocessor systems'] },
  { id: 'signal-processing', phrases: ['signal processing', 'digital signal processing', 'dsp', 'signals and systems'] },
  { id: 'control-systems', phrases: ['control systems', 'control theory', 'feedback control', 'controls engineering'] },
  { id: 'robotics', phrases: ['robotics', 'robot', 'robots', 'ros'] },
  { id: 'iot', phrases: ['iot', 'internet of things'] },

  // Mathematics
  { id: 'statistics', phrases: ['statistics', 'statistical analysis', 'probability and statistics'] },
  { id: 'linear-algebra', phrases: ['linear algebra', 'matrix algebra'] },
  { id: 'calculus', phrases: ['calculus', 'differential calculus', 'integral calculus'] },
];

/**
 * Words that never count as evidence on their own (ARCHITECTURE "Heuristic provider").
 * Compared after stemming.
 */
export const GENERIC_WORDS = [
  'development', 'develop', 'developer', 'developing', 'system', 'systems', 'engineering', 'engineer',
  'programming', 'program', 'design', 'designing', 'experience', 'experienced', 'knowledge', 'skill', 'skills',
  'fundamentals', 'fundamental', 'introduction', 'intro', 'lab', 'laboratory', 'project', 'projects',
  'proficiency', 'proficient', 'familiarity', 'familiar', 'understanding', 'ability', 'strong', 'basic', 'solid',
  'working', 'concept', 'concepts', 'principles', 'background', 'coursework', 'course', 'year', 'years',
  'hand', 'hands', 'required', 'preferred', 'plus', 'nice', 'have', 'must', 'scripting', 'tools', 'technology',
  'technologies', 'advanced', 'applied', 'general', 'good', 'excellent', 'related',
];
const GENERIC_STEMS = new Set(GENERIC_WORDS.map(stem));

interface PreparedConcept {
  id: string;
  phrases: string[][];
}
const PREPARED: PreparedConcept[] = CONCEPTS.map((c) => ({
  id: c.id,
  phrases: c.phrases.map((p) => contentTokens(p)).filter((p) => p.length > 0),
}));
const IMPLIES = new Map(CONCEPTS.map((c) => [c.id, c.implies ?? []]));

interface Analysis {
  tokens: string[];
  concepts: Set<string>;
  /** Tokens not covered by a concept phrase. */
  uncovered: string[];
}

function phraseAt(tokens: string[], start: number, phrase: string[]): boolean {
  if (start + phrase.length > tokens.length) return false;
  return phrase.every((word, k) => tokens[start + k] === word);
}

/** Longest concept phrase starting at `start`, if any. */
function longestConceptAt(tokens: string[], start: number): { id: string; length: number } | null {
  let best: { id: string; length: number } | null = null;
  for (const concept of PREPARED) {
    for (const phrase of concept.phrases) {
      if (phraseAt(tokens, start, phrase) && (!best || phrase.length > best.length)) {
        best = { id: concept.id, length: phrase.length };
      }
    }
  }
  return best;
}

export function analyzeText(text: string): Analysis {
  const tokens = contentTokens(text);
  const concepts = new Set<string>();
  const uncovered: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const hit = longestConceptAt(tokens, i);
    if (hit) {
      concepts.add(hit.id);
      i += hit.length;
    } else {
      uncovered.push(tokens[i]);
      i += 1;
    }
  }
  return { tokens, concepts, uncovered };
}

/** Adds every broader concept reachable through `implies`. */
function withImplied(concepts: Set<string>): Set<string> {
  const result = new Set(concepts);
  const queue = [...concepts];
  while (queue.length > 0) {
    const next = queue.pop() as string;
    for (const broader of IMPLIES.get(next) ?? []) {
      if (!result.has(broader)) {
        result.add(broader);
        queue.push(broader);
      }
    }
  }
  return result;
}

function isSignificant(token: string): boolean {
  return /[a-z]/.test(token) && !GENERIC_STEMS.has(token);
}

export interface RequirementProfile {
  concepts: string[];
  /** Significant words outside any concept: each must appear in the evidence. */
  words: string[];
}

export function requirementProfile(requirementText: string): RequirementProfile {
  const analysis = analyzeText(requirementText);
  return { concepts: [...analysis.concepts], words: analysis.uncovered.filter(isSignificant) };
}

/** True when `evidenceText` shows the requirement by meaning. Never true on generic words alone. */
export function showsRequirement(requirementText: string, evidenceText: string): boolean {
  const profile = requirementProfile(requirementText);
  if (profile.concepts.length === 0 && profile.words.length === 0) return false;
  const evidence = analyzeText(evidenceText);
  const evidenceConcepts = withImplied(evidence.concepts);
  const evidenceTokens = new Set(evidence.tokens);
  return (
    profile.concepts.every((c) => evidenceConcepts.has(c)) && profile.words.every((w) => evidenceTokens.has(w))
  );
}

function courseShows(requirementText: string, course: { code: string; title: string }): boolean {
  // A requirement that names the course code ("CMPE 146") is shown by that course.
  if (containsCourseCode(requirementText, course.code)) return true;
  return showsRequirement(requirementText, course.title);
}

/** One RawMatch per requirement, listing ALL entries and ALL courses that show it. */
export function matchByMeaning(input: MatchInput): RawMatch[] {
  return input.requirements.map((requirement) => ({
    requirementId: requirement.id,
    resumeEntryIds: input.resumeEntries.filter((e) => showsRequirement(requirement.text, e.text)).map((e) => e.id),
    courseIds: input.courses.filter((c) => courseShows(requirement.text, c)).map((c) => c.id),
    // Empty: the fact guard writes a template reason that names the evidence it kept.
    reason: '',
  }));
}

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
 * matches "JavaScript". One- and two-letter words ("C", "R", "Go") must also
 * stand alone in the evidence, so "R&D", "Objective-C" and "Go-to" do not count.
 * Either/or requirements ("C/C++", "Python or Java") are shown by any alternative.
 */
import { containsCourseCode, contentTokens, stem, tokenize } from '../text/normalize';
import type { MatchInput, RawMatch } from './provider';

export interface Concept {
  id: string;
  /** Synonyms and abbreviations, all meaning the same thing. */
  phrases: string[];
  /** Broader concepts this one demonstrates (a resume that shows RTOS also shows operating systems). */
  implies?: string[];
  /**
   * Phrases that name the concept in a requirement but are too loose to count as evidence
   * ("word cloud", "networking events").
   */
  requirementOnly?: string[];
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
  // A bare "Go" names the language only in a requirement; as evidence it is too often a verb ("go on to").
  { id: 'go', phrases: ['golang', 'go language', 'go programming', 'go programming language'], requirementOnly: ['go'] },
  { id: 'rust', phrases: ['rust'] },
  { id: 'r', phrases: ['r', 'r language', 'r programming language'] },
  { id: 'matlab', phrases: ['matlab'] },
  { id: 'simulink', phrases: ['simulink'], implies: ['matlab'] },
  { id: 'assembly', phrases: ['assembly', 'assembly language', 'asm'] },
  { id: 'x86-assembly', phrases: ['x86 assembly', 'x86 assembly language'], implies: ['assembly'] },
  { id: 'arm-assembly', phrases: ['arm assembly', 'arm assembly language'], implies: ['assembly'] },
  { id: 'shell', phrases: ['bash', 'shell scripting', 'shell script', 'shell scripts', 'zsh'] },
  { id: 'html', phrases: ['html', 'html5'], implies: ['web'] },
  { id: 'css', phrases: ['css', 'css3', 'sass', 'tailwind'], implies: ['web'] },
  { id: 'dotnet', phrases: ['dotnet', 'dotnet core', 'asp.net', 'asp.net core'] },
  // Each HDL is its own tool: Verilog evidence never shows a VHDL requirement, but both show "HDL".
  { id: 'hdl', phrases: ['hdl', 'hdls', 'hardware description language', 'hardware description languages'], implies: ['digital-logic'] },
  { id: 'verilog', phrases: ['verilog'], implies: ['hdl'] },
  { id: 'systemverilog', phrases: ['systemverilog'], implies: ['verilog'] },
  { id: 'vhdl', phrases: ['vhdl'], implies: ['hdl'] },

  // Computer science
  { id: 'data-structures', phrases: ['data structures', 'data structure', 'dsa'] },
  { id: 'algorithms', phrases: ['algorithms', 'algorithm', 'algorithm design', 'algorithm analysis', 'analysis of algorithms'] },
  { id: 'oop', phrases: ['object oriented', 'object oriented programming', 'object oriented design', 'oop', 'ood'] },
  { id: 'os', phrases: ['operating systems', 'operating system', 'os', 'os internals'] },
  // Relational evidence ("Database Systems", "SQL") shows SQL and databases; NoSQL evidence shows only databases.
  { id: 'databases', phrases: ['database', 'databases', 'db', 'dbms', 'database management'] },
  { id: 'sql', phrases: ['sql', 'relational database', 'relational databases', 'database management system', 'database management systems', 'database system', 'database systems', 'structured query language'], implies: ['databases'] },
  { id: 'mysql', phrases: ['mysql'], implies: ['sql'] },
  { id: 'postgresql', phrases: ['postgresql', 'postgres'], implies: ['sql'] },
  { id: 'sqlite', phrases: ['sqlite'], implies: ['sql'] },
  { id: 'nosql', phrases: ['nosql', 'mongodb', 'mongo', 'dynamodb', 'cassandra'], implies: ['databases'] },
  { id: 'networking', phrases: ['computer networks', 'computer networking', 'network protocols', 'tcp/ip', 'tcp ip', 'data communications'], requirementOnly: ['networking'] },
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
  { id: 'deep-learning', phrases: ['deep learning', 'neural networks', 'neural network'], implies: ['ml'] },
  { id: 'pytorch', phrases: ['pytorch'], implies: ['deep-learning'] },
  { id: 'tensorflow', phrases: ['tensorflow'], implies: ['deep-learning'] },
  { id: 'hci', phrases: ['hci', 'human computer interaction'] },
  { id: 'gui', phrases: ['gui', 'guis', 'graphical user interface', 'graphical user interfaces'] },
  { id: 'nlp', phrases: ['natural language processing', 'nlp'], implies: ['ai'] },
  { id: 'computer-vision', phrases: ['computer vision', 'opencv'], implies: ['ai'] },
  { id: 'data-analysis', phrases: ['data analysis', 'data analytics', 'analytics', 'data science'] },

  // Web, cloud, tooling
  { id: 'web', phrases: ['web development', 'web applications', 'web application', 'web apps', 'web app', 'web programming', 'web design', 'internet programming', 'web technologies', 'web systems', 'full stack', 'fullstack'] },
  { id: 'frontend', phrases: ['frontend', 'front end', 'ui development'], implies: ['web'] },
  { id: 'backend', phrases: ['backend', 'back end', 'server side'] },
  { id: 'react', phrases: ['react', 'react.js', 'reactjs'], implies: ['javascript', 'frontend'] },
  { id: 'node', phrases: ['node.js', 'nodejs'], implies: ['javascript', 'backend'] },
  { id: 'rest', phrases: ['rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'restful services'] },
  { id: 'mobile', phrases: ['mobile development', 'mobile app development', 'mobile apps', 'mobile applications'] },
  { id: 'android', phrases: ['android', 'android development'], implies: ['mobile'] },
  { id: 'ios', phrases: ['ios development', 'swiftui'], implies: ['mobile'] },
  { id: 'cloud', phrases: ['cloud computing', 'cloud services'], requirementOnly: ['cloud'] },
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
  { id: 'cad', phrases: ['cad', 'computer aided design', 'computer aided drafting'] },
  { id: 'autocad', phrases: ['autocad'], implies: ['cad'] },
  { id: 'solidworks', phrases: ['solidworks'], implies: ['cad'] },
  { id: 'fea', phrases: ['fea', 'finite element analysis', 'finite element method', 'finite element methods'] },

  // Degree fields: a field requirement needs the whole phrase, so "Computer Networks" never shows "computer engineering".
  { id: 'computer-engineering', phrases: ['computer engineering'] },
  { id: 'electrical-engineering', phrases: ['electrical engineering'] },
  { id: 'mechanical-engineering', phrases: ['mechanical engineering'] },

  // Soft skills: a course about data communications does not show communication skills.
  { id: 'communication-skills', phrases: ['communication skills', 'verbal communication', 'written communication', 'oral communication'] },

  // Degrees (qualification requirements, FR-11)
  { id: 'bachelor', phrases: ['bachelor', 'bachelors', 'bachelor degree', 'bachelor of science', 'bachelor of arts', 'bachelor of engineering', 'b.s', 'bs', 'b.sc', 'bsc', 'b.a', 'b.e', 'undergraduate degree'] },
  { id: 'master', phrases: ['master', 'masters', 'master degree', 'master of science', 'master of engineering', 'm.s', 'm.sc', 'msc', 'm.eng', 'meng', 'graduate degree'] },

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
  'technologies', 'advanced', 'applied', 'general', 'good', 'excellent', 'related', 'degree',
];
const GENERIC_STEMS = new Set(GENERIC_WORDS.map(stem));

/** Words the light stemmer would merge with a concept word ("embeddings" -> "embed", like "embedded"). */
const STEM_EXCEPTIONS: Record<string, string> = { embedding: 'embedding', embeddings: 'embedding' };

/** contentTokens, minus possessive "'s" ("Bachelor's" -> "bachelor") and with the stem exceptions. */
function matchTokens(text: string): string[] {
  const cleaned = text
    .replace(/([A-Za-z0-9])['\u2019]s\b/g, '$1')
    // ".NET" is its own word, so a bare "net" ("Neural Net") never stands for it.
    .replace(/(^|[^A-Za-z0-9])\.net\b/gi, '$1 dotnet ');
  return tokenize(cleaned)
    .flatMap(splitVersion)
    .flatMap((t) => (STEM_EXCEPTIONS[t] ? [STEM_EXCEPTIONS[t]] : contentTokens(t)));
}

/** A version glued to a known language ("c++17", "java8") becomes the language and the version. "x86" stays whole. */
const LANGUAGE_VERSION = /^(c\+\+|python|java)(\d+(?:\.\d+)?)$/;
function splitVersion(token: string): string[] {
  const m = LANGUAGE_VERSION.exec(token);
  return m ? [m[1], m[2]] : [token];
}

interface PreparedConcept {
  id: string;
  phrases: string[][];
  /** Phrases recognised only on the requirement side. */
  requirementOnly: string[][];
}
const PREPARED: PreparedConcept[] = CONCEPTS.map((c) => ({
  id: c.id,
  phrases: c.phrases.map((p) => matchTokens(p)).filter((p) => p.length > 0),
  requirementOnly: (c.requirementOnly ?? []).map((p) => matchTokens(p)).filter((p) => p.length > 0),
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
function longestConceptAt(tokens: string[], start: number, asRequirement: boolean): { id: string; length: number } | null {
  let best: { id: string; length: number } | null = null;
  for (const concept of PREPARED) {
    const phrases = asRequirement ? [...concept.phrases, ...concept.requirementOnly] : concept.phrases;
    for (const phrase of phrases) {
      if (phraseAt(tokens, start, phrase) && (!best || phrase.length > best.length)) {
        best = { id: concept.id, length: phrase.length };
      }
    }
  }
  return best;
}

export function analyzeText(text: string, asRequirement = false): Analysis {
  const tokens = matchTokens(text);
  const concepts = new Set<string>();
  const uncovered: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const hit = longestConceptAt(tokens, i, asRequirement);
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
  const analysis = analyzeText(requirementText, true);
  return { concepts: [...analysis.concepts], words: analysis.uncovered.filter(isSignificant) };
}

/** Concepts named by a single letter; the evidence must show that letter standing alone. */
const LETTER_CONCEPTS: Record<string, string> = { c: 'c', r: 'r' };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when `word` stands alone in the raw text: not glued to letters, digits, "&", "-", "'", "+" or "#".
 * So "R&D", "Objective-C" and "Go-to" do not count, while "C/C++" still shows "C".
 */
function standsAlone(rawText: string, word: string): boolean {
  const re = new RegExp(`(^|[^A-Za-z0-9&'\u2019+#.-])${escapeRegExp(word)}(?=$|[^A-Za-z0-9&'\u2019+#-])`, 'i');
  return re.test(rawText);
}

function showsSingle(requirementText: string, evidenceText: string): boolean {
  const profile = requirementProfile(requirementText);
  if (profile.concepts.length === 0 && profile.words.length === 0) return false;
  const evidence = analyzeText(evidenceText);
  const evidenceConcepts = withImplied(evidence.concepts);
  const evidenceTokens = new Set(evidence.tokens);
  return (
    profile.concepts.every((c) => evidenceConcepts.has(c) && (!LETTER_CONCEPTS[c] || standsAlone(evidenceText, LETTER_CONCEPTS[c]))) &&
    profile.words.every((w) => evidenceTokens.has(w) && (w.length > 2 || standsAlone(evidenceText, w)))
  );
}

/**
 * Splits real either/or requirements into their alternatives: "C/C++", "Python or Java",
 * "Java, Python, or C++". A requirement that is one concept ("CI/CD", "TCP/IP", "Linux/Unix")
 * stays whole, and plain comma or "and" lists stay conjunctive.
 */
export function requirementAlternatives(requirementText: string): string[] {
  const whole = requirementProfile(requirementText);
  if (whole.concepts.length <= 1 && whole.words.length === 0) return [requirementText];
  let parts = /,\s*or\s+/i.test(requirementText) ? requirementText.split(/\s*,\s*(?:or\s+)?/i) : [requirementText];
  parts = parts.flatMap((p) => p.split(/\s+or\s+/i));
  parts = parts.flatMap((p) => {
    const pieces = p.split('/').map((x) => x.trim());
    const short = pieces.length > 1 && pieces.every((x) => x.length > 0 && x.split(/\s+/).length <= 2);
    return short ? pieces : [p];
  });
  const cleaned = parts.map((p) => p.trim()).filter((p) => p.length > 0);
  return cleaned.length > 1 ? cleaned : [requirementText];
}

/** True when `evidenceText` shows the requirement (or one of its alternatives) by meaning. Never true on generic words alone. */
export function showsRequirement(requirementText: string, evidenceText: string): boolean {
  return requirementAlternatives(requirementText).some((alt) => showsSingle(alt, evidenceText));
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

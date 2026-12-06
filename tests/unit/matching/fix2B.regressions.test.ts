import { describe, expect, it } from 'vitest';
import { showsRequirement } from '@/lib/ai/semanticMatch';
import { guardExtractedCourses, guardExtractedResume } from '@/lib/analysis/factGuard';
import { parseTranscript } from '@/lib/parsing/transcriptParser';

describe('semanticMatch: tools, fields and abbreviations (FR-16, FR-25)', () => {
  it.each([
    ['SQL', 'NoSQL Databases'],
    ['MySQL', 'MongoDB Development'],
    ['TensorFlow', 'Deep Learning'],
    ['TensorFlow', 'PyTorch for Deep Learning'],
    ['VHDL', 'Verilog HDL'],
    ['Simulink', 'MATLAB Programming'],
    ['PostgreSQL', 'Database Systems'],
    ['x86 assembly', 'ARM Assembly Language'],
    ['communication skills', 'Data Communications'],
    ['computer engineering', 'Computer Networks'],
    ['electrical engineering', 'Electrical Circuits'],
    ['.NET', 'Neural Net Fundamentals'],
    ['Go', 'Helped new members go on to lead teams'],
  ])('"%s" is not shown by "%s"', (req, evidence) => {
    expect(showsRequirement(req, evidence)).toBe(false);
  });

  it.each([
    ['SQL', 'Database Systems'],
    ['databases', 'NoSQL Databases'],
    ['databases', 'PostgreSQL'],
    ['deep learning', 'TensorFlow'],
    ['HDL', 'Verilog'],
    ['MATLAB', 'Simulink'],
    ['assembly', 'x86 Assembly'],
    ['electrical engineering', 'B.S. Electrical Engineering'],
    ['Go', 'Golang Microservices'],
    ['Golang', 'Go Programming'],
    ['web development', 'Web Programming'],
    ['CAD', 'Computer-Aided Design'],
    ['CAD', 'SolidWorks'],
    ['FEA', 'Finite Element Analysis'],
    ['HCI', 'Human-Computer Interaction'],
    ['GUI development', 'Graphical User Interface Design'],
    ['C++', 'Modern C++17'],
    ['.NET', 'ASP.NET Core APIs'],
  ])('"%s" is shown by "%s"', (req, evidence) => {
    expect(showsRequirement(req, evidence)).toBe(true);
  });

  it('keeps x86 whole', () => {
    expect(showsRequirement('x86', 'x86 Assembly')).toBe(true);
  });
});

describe('factGuard extraction guards', () => {
  it('a heading term applies to the guarded rows under it (FR-6)', () => {
    const text = ['Fall 2025', 'CMPE 131 Software Engineering I 3.00 3.00 A 12.000', 'CMPE 133 Software Engineering II 3.00 3.00 B 9.000'].join('\n');
    expect(guardExtractedCourses(parseTranscript(text), text).map((c) => c.term)).toEqual(['Fall 2025', 'Fall 2025']);
  });

  // Linear-time guards: the quadratic version took tens of seconds here and hit the test timeout.
  it('a long resume and transcript are guarded within the test timeout', () => {
    const resume = ['Alex Chen', 'Skills', ...Array.from({ length: 13_000 }, (_, i) => `Skill number ${i}`)].join('\n');
    const entries = Array.from({ length: 13_000 }, (_, i) => ({ section: 'SKILLS' as const, text: `Skill number ${i}` }));
    expect(guardExtractedResume(entries, resume)).toHaveLength(13_000);

    const transcript = Array.from({ length: 8_000 }, (_, i) => `CMPE ${i} | Course ${i} | 3 units | Fall 2026 | A`).join('\n');
    expect(guardExtractedCourses(parseTranscript(transcript), transcript)).toHaveLength(8_000);
  });

  it('still keeps whole-phrase semantics: Java does not occur in JavaScript', () => {
    expect(guardExtractedResume([{ section: 'SKILLS', text: 'Java' }], 'Sam\nSkills\nJavaScript')).toEqual([]);
  });
});

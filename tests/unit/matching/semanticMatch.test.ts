import { describe, expect, it } from 'vitest';
import { CONCEPTS, matchByMeaning, requirementProfile, showsRequirement } from '@/lib/ai/semanticMatch';

describe('concept table', () => {
  it('has at least 40 concepts with unique ids', () => {
    expect(CONCEPTS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(CONCEPTS.map((c) => c.id)).size).toBe(CONCEPTS.length);
  });
});

describe('semantic matching: matches by meaning (FR-16)', () => {
  it.each([
    ['embedded development', 'Embedded Systems'],
    ['digital logic', 'Digital Logic Lab'],
    ['data structures', 'Data Structures'],
    ['Python', 'Python'],
    ['Python', 'Weather Dashboard - Built a Python dashboard.'],
    ['JS', 'JavaScript'],
    ['javascript', 'Built a site in JS'],
    ['C plus plus', 'C++'],
    ['C++', 'cpp'],
    ['operating systems', 'OS internals'],
    ['operating systems', 'Real-Time Operating Systems'],
    ['OOP', 'Object-Oriented Programming'],
    ['machine learning', 'ML'],
    ['artificial intelligence', 'Machine Learning'],
    ['SQL', 'Database Systems'],
    ['databases', 'PostgreSQL'],
    ['version control', 'Git'],
    ['embedded firmware', 'Embedded Systems'],
    ['microcontrollers', 'Embedded Systems'],
    ['digital logic', 'Verilog'],
    ['cloud computing', 'AWS'],
    ['containers', 'Kubernetes'],
    ['CI/CD', 'continuous integration'],
    ['Linux', 'Ubuntu'],
    ['signal processing', 'DSP'],
    ['data structures and algorithms', 'Data Structures and Algorithms'],
    ['PCB design', 'Printed Circuit Board Design'],
    ['CMPE 146', 'Embedded Systems'],
  ])('"%s" is shown by "%s"', (requirement, evidence) => {
    if (requirement === 'CMPE 146') {
      const [match] = matchByMeaning({
        requirements: [{ id: 'r', text: requirement, priority: 'REQUIRED' }],
        resumeEntries: [],
        courses: [{ id: 'c', code: 'CMPE 146', title: evidence, status: 'COMPLETED' }],
      });
      expect(match.courseIds).toEqual(['c']);
      return;
    }
    expect(showsRequirement(requirement, evidence)).toBe(true);
  });
});

describe('semantic matching: non-matches', () => {
  it.each([
    ['PCB design', 'Digital Logic Lab'],
    ['PCB design', 'Embedded Systems'],
    ['PCB design', 'Circuits'],
    ['quantum cryptography', 'Embedded Systems'],
    ['quantum cryptography', 'Data Structures'],
    ['quantum cryptography', 'Cryptography'],
    ['C++', 'C'],
    ['C', 'C++'],
    ['C', 'C#'],
    ['Java', 'JavaScript'],
    ['JavaScript', 'Java'],
    ['embedded development', 'Web Development'],
    ['software engineering', 'Electrical Engineering'],
    ['systems design', 'Embedded Systems'],
    ['digital logic', 'Data Structures'],
    ['data structures', 'Data Analysis'],
    ['Python', 'B.S. Computer Engineering'],
    ['operating systems', 'Embedded Systems'],
    ['machine learning', 'Artificial Intelligence'],
  ])('"%s" is not shown by "%s"', (requirement, evidence) => {
    expect(showsRequirement(requirement, evidence)).toBe(false);
  });

  it('never matches on generic words alone', () => {
    for (const generic of ['development', 'systems engineering', 'programming experience', 'design skills', 'lab project']) {
      expect(requirementProfile(generic)).toEqual({ concepts: [], words: [] });
      expect(showsRequirement(generic, `${generic} lab`)).toBe(false);
    }
  });
});

describe('matchByMeaning', () => {
  it('returns ALL entries and ALL courses that show a requirement', () => {
    const [match] = matchByMeaning({
      requirements: [{ id: 'r', text: 'embedded development', priority: 'REQUIRED' }],
      resumeEntries: [
        { id: 'e1', section: 'SKILLS', text: 'Embedded C' },
        { id: 'e2', section: 'PROJECTS', text: 'Firmware for a sensor board' },
        { id: 'e3', section: 'SKILLS', text: 'Python' },
      ],
      courses: [
        { id: 'c1', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' },
        { id: 'c2', code: 'CMPE 244', title: 'Embedded Software', status: 'IN_PROGRESS' },
        { id: 'c3', code: 'CMPE 126', title: 'Data Structures', status: 'COMPLETED' },
      ],
    });
    expect(match.resumeEntryIds).toEqual(['e1', 'e2']);
    expect(match.courseIds).toEqual(['c1', 'c2']);
  });
});

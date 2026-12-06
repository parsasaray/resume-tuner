/** The SPEC.md baseline (resume_A + transcript_A + job_A), built by hand so tests do not depend on parsing. */
import type { MatchContext } from '@/lib/analysis/types';

export function baselineContext(): MatchContext {
  return {
    requirements: [
      { id: 'r-python', text: 'Python', priority: 'REQUIRED' },
      { id: 'r-embedded', text: 'embedded development', priority: 'REQUIRED' },
      { id: 'r-logic', text: 'digital logic', priority: 'REQUIRED' },
      { id: 'r-ds', text: 'data structures', priority: 'PREFERRED' },
      { id: 'r-pcb', text: 'PCB design', priority: 'PREFERRED' },
    ],
    resumeEntries: [
      { id: 'e-name', section: 'HEADER', text: 'Alex Chen' },
      { id: 'e-degree', section: 'EDUCATION', text: 'B.S. Computer Engineering' },
      { id: 'e-python', section: 'SKILLS', text: 'Python' },
      { id: 'e-weather', section: 'PROJECTS', text: 'Weather Dashboard - Built a Python dashboard.' },
      { id: 'e-intern', section: 'EXPERIENCE', text: 'Test Intern - Automated reports.' },
      { id: 'e-ieee', section: 'OTHER', text: 'IEEE Member' },
    ],
    courses: [
      { id: 'c-146', code: 'CMPE 146', title: 'Embedded Systems', status: 'COMPLETED' },
      { id: 'c-126', code: 'CMPE 126', title: 'Data Structures', status: 'IN_PROGRESS' },
      { id: 'c-140', code: 'CMPE 140', title: 'Digital Logic Lab', status: 'COMPLETED' },
      { id: 'c-math30', code: 'MATH 30', title: 'Calculus', status: 'NOT_CREDITED' },
      { id: 'c-ee90', code: 'EE 90', title: 'Circuits', status: 'NOT_CREDITED' },
      { id: 'c-ee91', code: 'EE 91', title: 'Circuits II', status: 'NOT_CREDITED' },
      { id: 'c-ee92', code: 'EE 92', title: 'Circuits III', status: 'NOT_CREDITED' },
    ],
  };
}

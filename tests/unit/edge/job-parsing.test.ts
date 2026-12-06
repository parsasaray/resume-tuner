/**
 * Adversarial probes of the rule-based job posting parser (FR-11, FR-13).
 * Probes that expose a defect are written as it so the suite stays green;
 * each one documents the behaviour SPEC.md / ARCHITECTURE.md asks for.
 */
import { describe, expect, it } from 'vitest';
import { parseJobPosting } from '@/lib/parsing/jobParser';
import { MAX_REQUIREMENT_CHARS, type Priority } from '@/lib/types';

type Pair = [string, Priority];
const pairs = (text: string): Pair[] => parseJobPosting(text).requirements.map((r) => [r.text, r.priority]);
const texts = (text: string): string[] => parseJobPosting(text).requirements.map((r) => r.text);

describe('headed lists', () => {
  it('Minimum / Preferred qualifications headings without a Company label', () => {
    const job = parseJobPosting(
      [
        'Software Engineering Intern, Summer 2027',
        'Minimum qualifications:',
        '- Currently pursuing a BS in Computer Science or related field.',
        '- Experience with Python.',
        '',
        'Preferred qualifications:',
        '- Experience with data structures and algorithms.',
        '- Familiarity with Linux.',
        '',
        'Responsibilities',
        '- Design and implement features.',
        '- Write unit tests.',
      ].join('\n'),
    );
    expect(job.title).toBe('Software Engineering Intern, Summer 2027');
    expect(job.company).toBeNull();
    expect(job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['Currently pursuing a BS in Computer Science or related field', 'REQUIRED'],
      ['Experience with Python', 'REQUIRED'],
      ['Experience with data structures and algorithms', 'PREFERRED'],
      ['Familiarity with Linux', 'PREFERRED'],
    ]);
  });

  it('Requirements: + Bonus points: headings', () => {
    expect(pairs('Title: Backend Intern\nCompany: Contoso\nRequirements:\n- Go\n- PostgreSQL\nBonus points:\n- Kubernetes\n- Terraform')).toEqual([
      ['Go', 'REQUIRED'],
      ['PostgreSQL', 'REQUIRED'],
      ['Kubernetes', 'PREFERRED'],
      ['Terraform', 'PREFERRED'],
    ]);
  });

  it('bare "Requirements" and "Plus" headings with bullet characters', () => {
    const job = parseJobPosting('Position: Mobile Intern\nCompany: Fabrikam\nRequirements\n• Swift\n• Kotlin\nPlus\n• Firebase');
    expect(job.title).toBe('Mobile Intern');
    expect(job.company).toBe('Fabrikam');
    expect(job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['Swift', 'REQUIRED'],
      ['Kotlin', 'REQUIRED'],
      ['Firebase', 'PREFERRED'],
    ]);
  });

  it('Must have: + Nice to have: headings', () => {
    expect(pairs('Job title: Cloud Intern\nCompany: Lucerne\nMust have:\n- Azure\nNice to have:\n- Bicep\n- Ansible')).toEqual([
      ['Azure', 'REQUIRED'],
      ['Bicep', 'PREFERRED'],
      ['Ansible', 'PREFERRED'],
    ]);
  });

  it('upper-case labels', () => {
    const job = parseJobPosting('JOB TITLE: Network Intern\nCOMPANY: Blue Yonder\nREQUIREMENTS:\n- CCNA\nPREFERRED QUALIFICATIONS:\n- BGP');
    expect(job.title).toBe('Network Intern');
    expect(job.company).toBe('Blue Yonder');
    expect(job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['CCNA', 'REQUIRED'],
      ['BGP', 'PREFERRED'],
    ]);
  });

  it('numbered, nested and tab-indented bullets', () => {
    expect(texts('Job title: X\nCompany: Y\nRequirements:\n1. Python\n2) C++\n10. Rust')).toEqual(['Python', 'C++', 'Rust']);
    expect(texts('Job title: X\nCompany: Y\nRequirements:\n- Python\n  - Pandas\n  - NumPy')).toEqual(['Python', 'Pandas', 'NumPy']);
    expect(texts('Job title:\tX\nCompany:\tY\nRequirements:\n\t•\tPython\n\t•\tGo')).toEqual(['Python', 'Go']);
  });

  it('curly apostrophe in "What we’re looking for" and "What you’ll do" stop', () => {
    expect(pairs('Job title: X\nCompany: Y\nWhat we’re looking for:\n- Python\nWhat you’ll do:\n- Ship code')).toEqual([['Python', 'REQUIRED']]);
  });

  it('DEFECT: "What you\'ll bring" heading is not read as a requirement list', () => {
    const job = parseJobPosting(
      "Job title: Data Analyst Intern\nCompany: Northwind\n\nWhat you'll bring\n- SQL\n- Excel\n- Tableau\n\nWhat you'll do\n- Build dashboards",
    );
    expect(job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['SQL', 'REQUIRED'],
      ['Excel', 'REQUIRED'],
      ['Tableau', 'REQUIRED'],
    ]);
  });
});

describe('inline lists and priority words', () => {
  it('"is a plus", "preferred", "(nice to have)" inside a Required list become Preferred and lose the phrase', () => {
    expect(
      pairs(
        'Job title: Web Intern\nCompany: Tailspin\nRequirements:\n- JavaScript\n- React\n- TypeScript is a plus\n- Experience with GraphQL preferred\n- AWS (nice to have)',
      ),
    ).toEqual([
      ['JavaScript', 'REQUIRED'],
      ['React', 'REQUIRED'],
      ['TypeScript', 'PREFERRED'],
      ['Experience with GraphQL', 'PREFERRED'],
      ['AWS', 'PREFERRED'],
    ]);
  });

  it('"Bonus:" and "a big plus" inside a Qualifications list', () => {
    expect(pairs('Job title: X\nCompany: Y\nQualifications:\n- Java\n- Spring Boot; Kafka is a plus\n- Bonus: Scala\n- Docker experience is a big plus')).toEqual([
      ['Java', 'REQUIRED'],
      ['Spring Boot', 'REQUIRED'],
      ['Kafka', 'PREFERRED'],
      ['Scala', 'PREFERRED'],
      ['Docker experience', 'PREFERRED'],
    ]);
  });

  it('comma list with Oxford "and"', () => {
    expect(texts('Job title: X\nCompany: Y\nRequirements: Python, Java, and SQL.')).toEqual(['Python', 'Java', 'SQL']);
  });

  it('TC-015 one-line posting', () => {
    expect(pairs('Job title: QA Intern. Company: Example Co. Required: Python. Plus: SQL. Preferred: Linux. Nice to have: Git.')).toEqual([
      ['Python', 'REQUIRED'],
      ['SQL', 'PREFERRED'],
      ['Linux', 'PREFERRED'],
      ['Git', 'PREFERRED'],
    ]);
  });

  it('a sentence after an inline list ending in a lowercase word is dropped', () => {
    expect(pairs('Job title: X\nCompany: Y\nRequired: Python; SQL.\nPreferred: Linux. We pay well.')).toEqual([
      ['Python', 'REQUIRED'],
      ['SQL', 'REQUIRED'],
      ['Linux', 'PREFERRED'],
    ]);
  });

  it('DEFECT: an inline list ending in an acronym runs into the next sentence', () => {
    // "AWS. We pay well." is one requirement today.
    expect(pairs('Job title: X\nCompany: Y\nRequired: Python; SQL.\nPreferred: AWS. We pay well.')).toEqual([
      ['Python', 'REQUIRED'],
      ['SQL', 'REQUIRED'],
      ['AWS', 'PREFERRED'],
    ]);
  });

  it('DEFECT: Required items before an acronym sentence end are relabelled Preferred', () => {
    // Today: "You should know C" REQUIRED, "C++ and RTOS. Experience with ARM Cortex-M" PREFERRED.
    const result = pairs('Job title: Firmware Intern\nCompany: Litware\nRequirements: C, C++, RTOS. Experience with ARM Cortex-M is preferred.');
    expect(result).toContainEqual(['RTOS', 'REQUIRED']);
    expect(result).toContainEqual(['C++', 'REQUIRED']);
  });

  it('duplicates in different cases collapse to the first occurrence', () => {
    expect(pairs('Job title: Dev Intern\nCompany: Woodgrove\nRequired: Python; python; PYTHON; Git\nPreferred: git; Docker')).toEqual([
      ['Python', 'REQUIRED'],
      ['Git', 'REQUIRED'],
      ['Docker', 'PREFERRED'],
    ]);
  });
});

describe('responsibilities and boilerplate', () => {
  it('a "Responsibilities:" heading ends the requirement list', () => {
    expect(texts('Job title: QA Intern\nCompany: AW\nRequirements:\n- Selenium\n- Python\nResponsibilities:\n- Triage bugs\n- Attend standups')).toEqual([
      'Selenium',
      'Python',
    ]);
  });

  it('DEFECT: "Key Responsibilities" heading (no colon) does not end the list; duties become requirements', () => {
    expect(texts('Job title: Ops Intern\nCompany: Relecloud\nRequirements\n- Excel\n- SQL\nKey Responsibilities\n- Prepare weekly reports\n- Coordinate with vendors')).toEqual([
      'Excel',
      'SQL',
    ]);
  });

  it('DEFECT: bullets under a later unlabelled paragraph (perks) become Required requirements', () => {
    expect(texts('Job title: Ops Intern\nCompany: Relecloud\nRequirements\n- Excel\n\nWe offer great perks\n- Free lunch\n- Gym membership')).toEqual([
      'Excel',
    ]);
  });

  it('trailing EEO paragraph after a blank line is not a requirement', () => {
    expect(
      texts(
        "Job title: Security Intern\nCompany: Margie's Travel\nRequirements:\n- Network security\n- Wireshark\n\nMargie's Travel is an equal opportunity employer. All qualified applicants will receive consideration without regard to race, color, religion, sex, national origin, disability, or veteran status.",
      ),
    ).toEqual(['Network security', 'Wireshark']);
  });

  it('inline "Equal Opportunity:" label ends an inline list', () => {
    expect(texts('Job title: X\nCompany: Y\nRequirements: Python; Git. Equal Opportunity: We do not discriminate.')).toEqual(['Python', 'Git']);
  });

  it('DEFECT: EEO sentence right under an unbulleted list becomes three requirements', () => {
    const result = texts(
      "Job title: Security Intern\nCompany: Margie's Travel\nRequirements:\nNetwork security, Wireshark, Python\nWe are an equal opportunity employer and value diversity, inclusion, equity.",
    );
    expect(result).toEqual(['Network security', 'Wireshark', 'Python']);
  });
});

describe('no requirements, encodings, length', () => {
  it('a posting with no requirement section gives zero requirements (FR-13)', () => {
    const job = parseJobPosting("Job title: Barista\nCompany: Coho Winery\nWe're a fun team. Come work with us! Apply today.");
    expect(job).toEqual({ title: 'Barista', company: 'Coho Winery', requirements: [] });
    expect(parseJobPosting('Company: Acme Devices. We are hiring.').requirements).toEqual([]);
  });

  it('Windows line endings give the same result as Unix ones', () => {
    const unix = 'Job title: IT Intern\nCompany: Fourth Coffee\nRequirements:\n- Windows Server\n- Active Directory\nPreferred:\n- PowerShell\n';
    expect(parseJobPosting(unix.replace(/\n/g, '\r\n'))).toEqual(parseJobPosting(unix));
    expect(pairs(unix)).toEqual([
      ['Windows Server', 'REQUIRED'],
      ['Active Directory', 'REQUIRED'],
      ['PowerShell', 'PREFERRED'],
    ]);
  });

  it('non-English characters survive in title, company and requirements', () => {
    const job = parseJobPosting('Job title: Développeur Stagiaire\nCompany: Société Générale Café\nRequirements:\n- Français courant\n- C#\n- .NET\n- Node.js');
    expect(job.title).toBe('Développeur Stagiaire');
    expect(job.company).toBe('Société Générale Café');
    expect(job.requirements.map((r) => r.text)).toEqual(['Français courant', 'C#', '.NET', 'Node.js']);
  });

  it('DEFECT: emoji bullets stay in the requirement text', () => {
    expect(texts('Job title: ML Intern\nCompany: Proseware\nRequirements:\n✅ Python\n✅ PyTorch\n🔹 NumPy\n➡️ Pandas')).toEqual([
      'Python',
      'PyTorch',
      'NumPy',
      'Pandas',
    ]);
  });

  it('a ~20,000 character posting finds the requirements at the end and ignores the legal footer', () => {
    const about = 'About us\n' + 'We build reliable software for hospitals and clinics across the region. '.repeat(240);
    const text = [
      'Job title: Platform Intern',
      'Company: Contoso Health',
      about,
      '',
      'Requirements:',
      '- Python',
      '- Kubernetes',
      'Preferred qualifications:',
      '- Terraform',
      '',
      'Contoso Health is an equal opportunity employer. ' + 'All applicants are considered without regard to protected status. '.repeat(10),
    ].join('\n');
    expect(text.length).toBeGreaterThan(18_000);
    expect(text.length).toBeLessThanOrEqual(20_000);
    const job = parseJobPosting(text);
    expect(job.title).toBe('Platform Intern');
    expect(job.company).toBe('Contoso Health');
    expect(job.requirements.map((r) => [r.text, r.priority])).toEqual([
      ['Python', 'REQUIRED'],
      ['Kubernetes', 'REQUIRED'],
      ['Terraform', 'PREFERRED'],
    ]);
  });

  it('a very long single requirement is cut at a word boundary within the limit', () => {
    const long = 'Experience ' + 'with distributed systems '.repeat(20);
    const [req] = parseJobPosting(`Job title: X\nCompany: Y\nRequirements:\n- ${long}`).requirements;
    expect(req.text.length).toBeLessThanOrEqual(MAX_REQUIREMENT_CHARS);
    expect(req.text.endsWith(' ')).toBe(false);
    expect(long.startsWith(req.text)).toBe(true);
  });
});

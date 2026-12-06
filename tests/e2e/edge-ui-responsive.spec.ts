/**
 * Layout and content robustness in a real browser (adversarial probes).
 *
 * Every page, in its loaded state, at 320 / 375 / 768 / 1024 / 1280 / 1920 wide, with extreme content:
 * a 400-character resume entry with no spaces, 60 courses with very long titles, 40 requirements (some
 * 200 characters with no spaces), long file names, a 300-character recommendation wording and the project
 * ideas. Nothing may scroll the page sideways, stick out of its card, be clipped, or be covered, and every
 * control must stay reachable. Also: 200% zoom (half the viewport), reduced motion, and the resume preview
 * at 375 wide.
 *
 * The session is built through the API (same cookie jar as the page) so the probes stay fast; the screens
 * themselves are only ever read and used through the browser.
 */
import type { APIRequestContext, Page } from '@playwright/test';
import {
  ACCEPT_AFFIRMATION,
  STALE_MESSAGE,
  FIXTURE_TEXT,
  SLOW,
  control,
  expect,
  openDocuments,
  test,
  uploadCard,
  uploadOk,
} from './helpers';
import { readFixture } from '../fixtures/helpers';

const WIDTHS = [320, 375, 768, 1024, 1280, 1920] as const;

const LONG_ENTRY = `Python${'Z'.repeat(394)}`; // 400 characters, no spaces
// The server keeps at most 200 characters of a file name, so these stay just under that.
const LONG_FILE_RESUME = `${'my-resume-final-final-really-final-'.repeat(5)}${'R'.repeat(17)}.pdf`; // 196
const LONG_FILE_TRANSCRIPT = `${'T'.repeat(180)}.pdf`; // 184
const LONG_WORDING = `Built${'W'.repeat(295)}`; // 300 characters, no spaces
const LONG_WORDING_SPACED = `${'Designed and documented an embedded firmware pipeline for sensor fusion. '.repeat(5)}`.slice(0, 300).trim();

/* ------------------------------------------------------------------ */
/* Seeding through the API                                             */
/* ------------------------------------------------------------------ */

type ApiResponse = Awaited<ReturnType<APIRequestContext['get']>>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ok(responseOrCall: ApiResponse | (() => Promise<ApiResponse>)): Promise<any> {
  let response: ApiResponse;
  if (typeof responseOrCall === 'function') {
    // The dev server sometimes answers a route that is being recompiled with an HTML 500 page
    // ("Unexpected end of JSON input" while it rewrites a build manifest). That is the test server,
    // not the app, so such a response is retried; any JSON error from the app fails at once.
    for (let attempt = 0; ; attempt++) {
      response = await responseOrCall();
      const html = (response.headers()['content-type'] ?? '').includes('text/html');
      if (!(response.status() >= 500 && html) || attempt >= 4) break;
    }
  } else {
    response = responseOrCall;
  }
  expect(response.ok(), `${response.url()} ${response.status()} ${(await response.text()).slice(0, 300)}`).toBe(true);
  return response.json();
}

async function waitForAnalysis(request: APIRequestContext) {
  await expect
    .poll(
      async () => {
        const body = await ok(() => request.get('/api/analysis'));
        return body.analysis?.status as string | undefined;
      },
      { timeout: SLOW, intervals: [250, 500, 1000] },
    )
    .toMatch(/^(COMPLETED|FAILED)$/);
  const { analysis } = await ok(() => request.get('/api/analysis'));
  expect(analysis.status).toBe('COMPLETED');
  return analysis;
}

type Seeded = { recommendationIds: string[]; projectTitles: string[]; wording: string };

/**
 * Builds the extreme session: long file names, the 400-character entry, 60 courses, 40 requirements,
 * a completed analysis, a 300-character accepted recommendation and an updated resume.
 */
async function seedExtreme(page: Page, opts: { createResume?: boolean } = {}): Promise<Seeded> {
  const request = page.request;
  await ok(() => request.post('/api/session'));
  await ok(() => request.post('/api/documents/resume', {
      multipart: { file: { name: LONG_FILE_RESUME, mimeType: 'application/pdf', buffer: readFixture('resume_A.pdf') } },
    }),
  );
  await ok(() => request.post('/api/documents/transcript', {
      multipart: {
        file: { name: LONG_FILE_TRANSCRIPT, mimeType: 'application/pdf', buffer: readFixture('transcript_A.pdf') },
      },
    }),
  );
  await ok(() => request.post('/api/documents/job', { data: { text: FIXTURE_TEXT.job_A } }));

  await ok(() => request.post('/api/resume-entries', { data: { section: 'SKILLS', text: LONG_ENTRY } }));
  await ok(() => request.post('/api/resume-entries', {
      data: { section: 'EXPERIENCE', text: `Research assistant ${'https://example.edu/very/long/path/'.repeat(10)}` },
    }),
  );

  const extracted = await ok(() => request.get('/api/extracted'));
  const courseCount: number = extracted.courses.length;
  for (let i = courseCount; i < 60; i++) {
    const title =
      i % 3 === 0
        ? `Advanced${'Q'.repeat(112)}`.slice(0, 120) // no spaces
        : `Special Topics in Distributed Embedded Real Time Operating Systems and Formal Verification Methods ${i}`.slice(0, 120);
    await ok(() => request.post('/api/courses', {
        data: { code: `CMPE${String(100 + i).padStart(3, '0')}XLONGCODE`.slice(0, 20), title, units: 3, term: 'Fall Semester 2026 Session B', grade: 'A-' },
      }),
    );
  }

  const reqCount: number = extracted.job.requirements.length;
  for (let i = reqCount; i < 40; i++) {
    const text =
      i % 4 === 0
        ? `Experience${'K'.repeat(190)}` // 200 characters, no spaces
        : `Working knowledge of hardware software co design for low power wireless sensor networks number ${i}`;
    await ok(() => request.post('/api/requirements', { data: { text, priority: i % 2 ? 'PREFERRED' : 'REQUIRED' } }));
  }
  // A long job title and company as well.
  await ok(() => request.patch('/api/job', {
      data: { title: `Embedded${'J'.repeat(140)}`, company: `Company${'C'.repeat(140)}` },
    }),
  );

  await ok(() => request.post('/api/analysis'));
  const analysis = await waitForAnalysis(request);
  const recommendationIds: string[] = analysis.recommendations.map((r: { id: string }) => r.id);
  const projectTitles: string[] = analysis.projectIdeas.map((p: { title: string }) => p.title);

  let wording = LONG_WORDING;
  if (recommendationIds.length > 0) {
    let response = await request.patch(`/api/recommendations/${recommendationIds[0]}`, {
      data: { wording, status: 'ACCEPTED', affirmed: true },
    });
    if (!response.ok()) {
      wording = LONG_WORDING_SPACED;
      response = await request.patch(`/api/recommendations/${recommendationIds[0]}`, {
        data: { wording, status: 'ACCEPTED', affirmed: true },
      });
    }
    await ok(response);
  }
  if (opts.createResume !== false && recommendationIds.length > 0) {
    await ok(() => request.post('/api/updated-resume'));
  }
  return { recommendationIds, projectTitles, wording };
}

/* ------------------------------------------------------------------ */
/* Pages and their loaded state                                        */
/* ------------------------------------------------------------------ */

const LOADED: Record<string, (page: Page) => Promise<void>> = {
  '/': async (page) => {
    await expect(page.getByTestId('courses-table')).toBeVisible({ timeout: SLOW });
    await expect(page.getByTestId('requirement-row').first()).toBeVisible();
  },
  '/analysis': async (page) => {
    await expect(page.getByTestId('analysis-results')).toBeVisible({ timeout: SLOW });
  },
  '/recommendations': async (page) => {
    await expect(page.getByTestId('recommendation-list')).toBeVisible({ timeout: SLOW });
    await expect(page.getByTestId('project-list')).toBeVisible();
  },
  '/review': async (page) => {
    await expect(page.getByTestId('create-resume-panel')).toBeVisible({ timeout: SLOW });
  },
  '/resume': async (page) => {
    await expect(page.getByTestId('resume-preview')).toBeVisible({ timeout: SLOW });
  },
};

async function openLoaded(page: Page, path: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await page.goto(path);
    if (!response || response.status() < 500) break; // see ok(): a dev-server recompile hiccup
  }
  try {
    await LOADED[path](page);
  } catch {
    // A data request that hit a dev-server recompile leaves the screen waiting on a retry; load it again once.
    await page.reload();
    await LOADED[path](page);
  }
  await page.evaluate(() => document.fonts.ready);
}

/* ------------------------------------------------------------------ */
/* Layout measurements (run in the page)                                */
/* ------------------------------------------------------------------ */

type LayoutReport = {
  viewport: number;
  scrollWidth: number;
  outsideViewport: string[];
  outsideCard: string[];
  clipped: string[];
  covered: string[];
};

/** One pass over the page: sideways scroll, elements out of the viewport or their card, clipped text, covered controls. */
async function measure(page: Page, { checkCovered = true } = {}): Promise<LayoutReport> {
  return page.evaluate((checkCovered) => {
    const root = document.documentElement;
    const viewport = root.clientWidth;
    const describe = (el: Element) => {
      const id = el.getAttribute('data-testid');
      const label = el.getAttribute('aria-label');
      const text = (el.textContent ?? '').trim().slice(0, 40);
      return `${el.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ''}${label ? `[aria-label="${label.slice(0, 40)}"]` : ''} "${text}"`;
    };
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    /** Nearest ancestor (below body) that scrolls or clips horizontally. */
    const scroller = (el: Element, stop?: Element | null) => {
      for (let p = el.parentElement; p && p !== document.body && p !== root; p = p.parentElement) {
        if (p === stop) return null;
        if (getComputedStyle(p).overflowX !== 'visible') return p;
      }
      return null;
    };
    const all = Array.from(document.body.querySelectorAll('*')).filter(visible);

    const outsideViewport: string[] = [];
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if ((r.right > viewport + 1 || r.left < -1) && !scroller(el)) outsideViewport.push(describe(el));
    }

    const outsideCard: string[] = [];
    const cards = Array.from(document.querySelectorAll('[data-testid$="-card"], [data-testid$="-panel"], section, article'));
    for (const card of cards) {
      if (!visible(card)) continue;
      const box = card.getBoundingClientRect();
      for (const el of Array.from(card.querySelectorAll('*'))) {
        if (!visible(el)) continue;
        if (getComputedStyle(el).position === 'fixed') continue;
        const r = el.getBoundingClientRect();
        if ((r.right > box.right + 1 || r.left < box.left - 1) && !scroller(el, card)) outsideCard.push(`${describe(el)} in ${describe(card)}`);
      }
    }

    const clipped: string[] = [];
    for (const el of all) {
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT') continue;
      const style = getComputedStyle(el);
      if (style.clipPath !== 'none') continue; // visually-hidden helpers (skip link)
      const he = el as HTMLElement;
      const clipsX = style.overflowX === 'hidden' || style.overflowX === 'clip';
      const clipsY = style.overflowY === 'hidden' || style.overflowY === 'clip';
      if (clipsX && he.scrollWidth > he.clientWidth + 1 && el.getAttribute('role') !== 'progressbar') clipped.push(`x: ${describe(el)}`);
      if (clipsY && he.scrollHeight > he.clientHeight + 2) clipped.push(`y: ${describe(el)} (${he.scrollHeight} > ${he.clientHeight})`);
    }

    const covered: string[] = [];
    if (checkCovered) {
      const controls = all.filter((el) =>
        el.matches('button, a[href], input:not([type=hidden]):not([type=file]), textarea, select, summary') &&
        getComputedStyle(el).clipPath === 'none',
      );
      const startX = window.scrollX;
      const startY = window.scrollY;
      for (const el of controls) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
        const y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
        const hit = document.elementFromPoint(x, y);
        const labelFor = hit?.closest('label');
        const ok =
          hit !== null &&
          (el === hit || el.contains(hit) || hit.contains(el) || (labelFor !== null && labelFor !== undefined && labelFor.contains(el)));
        if (!ok) covered.push(`${describe(el)} under ${hit ? describe(hit) : 'nothing'}`);
      }
      window.scrollTo(startX, startY);
    }

    return { viewport, scrollWidth: root.scrollWidth, outsideViewport, outsideCard, clipped, covered };
  }, checkCovered);
}

function expectClean(report: LayoutReport, where: string) {
  expect(report.scrollWidth, `${where}: page scrolls sideways; widest: ${report.outsideViewport.slice(0, 5).join(' | ')}`).toBeLessThanOrEqual(report.viewport);
  expect(report.outsideViewport, `${where}: elements outside the viewport`).toEqual([]);
  expect(report.outsideCard, `${where}: elements sticking out of their card`).toEqual([]);
  expect(report.clipped, `${where}: clipped content`).toEqual([]);
  expect(report.covered, `${where}: covered or unreachable controls`).toEqual([]);
}

/* ------------------------------------------------------------------ */
/* Probes                                                              */
/* ------------------------------------------------------------------ */

test.describe.configure({ timeout: 240_000 });

async function seedBaseline(page: Page) {
  const request = page.request;
  await ok(() => request.post('/api/session'));
  await ok(() => request.post('/api/documents/resume', { multipart: { file: { name: 'resume_A.pdf', mimeType: 'application/pdf', buffer: readFixture('resume_A.pdf') } } }));
  await ok(() => request.post('/api/documents/transcript', { multipart: { file: { name: 'transcript_A.pdf', mimeType: 'application/pdf', buffer: readFixture('transcript_A.pdf') } } }));
  await ok(() => request.post('/api/documents/job', { data: { text: FIXTURE_TEXT.job_A } }));
  await ok(() => request.post('/api/analysis'));
  const analysis = await waitForAnalysis(request);
  await ok(() => request.patch(`/api/recommendations/${analysis.recommendations[0].id}`, { data: { status: 'ACCEPTED', affirmed: true } }));
  await ok(() => request.post('/api/updated-resume'));
}


for (const path of Object.keys(LOADED)) {
  test(`baseline content ${path}: no sideways scroll and nothing outside the screen at 320-1920`, async ({ page }) => {
    await seedBaseline(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await openLoaded(page, path);
      expectClean(await measure(page), `${path} @${width}`);
    }
  });
}

for (const path of Object.keys(LOADED)) {
  test(`extreme content ${path}: fits every width, nothing overflows its card, is clipped or covered`, async ({ page }) => {
    await seedExtreme(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await openLoaded(page, path);
      expectClean(await measure(page), `${path} @${width}`);
    }
  });
}

test('extreme content: the seeded data is really on screen (the probes measure what they claim to)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const seeded = await seedExtreme(page);
  await openLoaded(page, '/');
  await expect(page.getByTestId('course-row')).toHaveCount(60);
  await expect(page.getByTestId('requirement-row')).toHaveCount(40);
  await expect(page.getByTestId('resume-entry').filter({ hasText: LONG_ENTRY })).toHaveCount(1);
  await expect(uploadCard(page, 'resume').getByTestId('document-name')).toHaveText(LONG_FILE_RESUME);
  // The transcript's own file name is never shown (it may carry a student ID); a fixed name is used instead.
  await expect(uploadCard(page, 'transcript').getByTestId('document-name')).toHaveText('Unofficial transcript.pdf');
  await openLoaded(page, '/recommendations');
  const first = page.getByTestId('recommendation-card').first();
  await expect(first.getByLabel('Wording for your resume')).toHaveValue(seeded.wording);
  await expect(page.getByTestId('project-card')).toHaveCount(seeded.projectTitles.length);
  expect(seeded.projectTitles.length).toBeGreaterThan(0);
});

test('long file names are shown in full and wrap inside the upload card at 320 (chosen through the picker)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openDocuments(page);
  const name = `${'a'.repeat(190)}.pdf`; // the server keeps at most 200 characters of a name
  await uploadOk(page, 'resume', { name, mimeType: 'application/pdf', buffer: readFixture('resume_A.pdf') });
  const card = uploadCard(page, 'resume');
  const nameBox = await card.getByTestId('document-name').boundingBox();
  const cardBox = await card.boundingBox();
  expect(nameBox && cardBox).toBeTruthy();
  expect(nameBox!.x + nameBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);
  expectClean(await measure(page), '/ @320 long file name');
});

test('courses table at 320 (baseline transcript): the table scrolls inside its frame instead of widening the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedBaseline(page);
  await openLoaded(page, '/');
  const frame = page.getByTestId('courses-table').locator('xpath=..');
  expect(['auto', 'scroll']).toContain(await frame.evaluate((el) => getComputedStyle(el).overflowX));
  const frameBox = (await frame.boundingBox())!;
  expect(frameBox.x + frameBox.width, 'the scrolling frame itself must fit the screen').toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('courses table at 320: Edit on the last of 60 rows opens the course form within reach', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/');
  const last = page.getByTestId('course-row').last();
  const code = (await last.locator('td').first().innerText()).trim();
  await last.getByRole('button', { name: `Edit course ${code}` }).click();
  const form = page.getByRole('form', { name: `Edit course ${code}` });
  const title = form.getByLabel('Course title');
  await expect(title).toBeVisible();
  await title.scrollIntoViewIfNeeded();
  await expect(title).toBeInViewport();
  const save = form.getByRole('button').first();
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
});

test('courses table at 320: the scrolling frame can be reached and scrolled with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/');
  const lastRow = page.getByTestId('course-row').last();
  const code = (await lastRow.locator('td').first().innerText()).trim();
  const del = lastRow.getByRole('button', { name: `Delete course ${code}` });
  // Tab into the button: the frame must scroll it into view so a keyboard user sees what is focused.
  await del.focus();
  await expect(del).toBeFocused();
  await expect(del).toBeInViewport();
});

test('requirement rows with a 200-character unbroken requirement keep Edit and Delete inside the row at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/');
  const rows = page.getByTestId('requirement-row').filter({ hasText: /K{100}/ });
  expect(await rows.count()).toBeGreaterThan(0);
  const row = rows.first();
  const rowBox = (await row.boundingBox())!;
  for (const button of await row.getByRole('button').all()) {
    const b = (await button.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(rowBox.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport({ ratio: 1 });
  }
});

for (const [w, h] of [[640, 400], [512, 384]] as const) {
  for (const path of Object.keys(LOADED)) {
    test(`200% zoom (${w} x ${h}) ${path}: fits with extreme content`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await seedExtreme(page);
      await openLoaded(page, path);
      expectClean(await measure(page), `${path} @${w}x${h}`);
    });
  }
}

test('200% zoom: the Delete My Data dialog fits the screen and both buttons are reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 360 });
  await openDocuments(page);
  await page.getByRole('button', { name: 'Delete My Data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete all of your data?' });
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  for (const name of ['Delete everything', 'Cancel']) {
    const button = dialog.getByRole('button', { name });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
});

test('reduced motion: no animation or transition runs longer than a moment, including the analysis spinner', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 800 });
  const request = page.request;
  await ok(() => request.post('/api/session'));
  await ok(() => request.post('/api/documents/resume', { multipart: { file: { name: 'resume_A.pdf', mimeType: 'application/pdf', buffer: readFixture('resume_A.pdf') } } }));
  await ok(() => request.post('/api/documents/transcript', { multipart: { file: { name: 'transcript_A.pdf', mimeType: 'application/pdf', buffer: readFixture('transcript_A.pdf') } } }));
  await ok(() => request.post('/api/documents/job', { data: { text: FIXTURE_TEXT.job_A } }));
  await control(request, { scenario: 'slow', scenarioOptions: { delayMs: 20_000 } });
  await ok(() => request.post('/api/analysis'));
  await page.goto('/analysis');
  await expect(page.getByTestId('analysis-progress')).toBeVisible({ timeout: SLOW });

  const longMotion = await page.evaluate(() => {
    const seconds = (value: string) =>
      Math.max(0, ...value.split(',').map((part) => (part.trim().endsWith('ms') ? parseFloat(part) / 1000 : parseFloat(part))));
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const pseudo of [null, '::before', '::after'] as const) {
        const style = getComputedStyle(el, pseudo);
        const animated = style.animationName !== 'none' && seconds(style.animationDuration) > 0.01;
        const transitioned = style.transitionProperty !== 'none' && seconds(style.transitionDuration) > 0.01;
        if (animated || transitioned) offenders.push(`${el.tagName.toLowerCase()}${pseudo ?? ''} ${el.className}`);
      }
    }
    return offenders;
  });
  expect(longMotion).toEqual([]);
  // The progress text still says what is happening (motion is not the only cue).
  await expect(page.getByTestId('progress-row').first()).toBeVisible();
});

test('reduced motion: the skip link and in-page scrolling do not use smooth scrolling', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDocuments(page);
  const behaviours = await page.evaluate(() =>
    Array.from(document.querySelectorAll('*'))
      .filter((el) => getComputedStyle(el).scrollBehavior === 'smooth')
      .map((el) => el.tagName),
  );
  expect(behaviours).toEqual([]);
});

test('resume preview at 375 with a 300-character unbroken accepted wording: the sheet stays on screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedExtreme(page);
  await openLoaded(page, '/resume');
  const sheet = (await page.getByTestId('resume-preview').boundingBox())!;
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(375);
  const list = (await page.getByTestId('change-list').boundingBox())!;
  expect(list.x + list.width).toBeLessThanOrEqual(375);
});

test('resume preview at 375: readable size, lines wrap inside the sheet, and a line can be edited and saved', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedBaseline(page);
  await openLoaded(page, '/resume');
  const preview = page.getByTestId('resume-preview');
  const sheet = (await preview.boundingBox())!;
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(375);

  const fields = await preview.locator('textarea').evaluateAll((els) =>
    els.map((el) => {
      const t = el as HTMLTextAreaElement;
      const r = t.getBoundingClientRect();
      return {
        value: t.value.slice(0, 30),
        width: r.width,
        fontSize: parseFloat(getComputedStyle(t).fontSize),
        clippedY: t.scrollHeight > t.clientHeight + 2,
        clippedX: t.scrollWidth > t.clientWidth + 1,
      };
    }),
  );
  expect(fields.length).toBeGreaterThan(5);
  for (const f of fields) {
    expect(f.width, `line "${f.value}" is too narrow to read`).toBeGreaterThanOrEqual(200);
    expect(f.fontSize, `line "${f.value}" font size`).toBeGreaterThanOrEqual(12);
    expect(f.clippedY, `line "${f.value}" is cut off vertically`).toBe(false);
    expect(f.clippedX, `line "${f.value}" is cut off horizontally`).toBe(false);
  }

  // The 400-character entry wraps (several lines tall) instead of stretching the sheet.
  const longLine = preview.locator('textarea').filter({ hasText: /Z{50}/ });
  if ((await longLine.count()) > 0) {
    const h = (await longLine.first().boundingBox())!.height;
    expect(h).toBeGreaterThan(40);
  }

  // Edit an added line by keyboard and save.
  const added = preview.getByTestId('added-item').first();
  await expect(added).toBeVisible();
  const field = added.locator('textarea').first();
  await field.click();
  // Caret to the very end of the text (End only reaches the end of the wrapped visual line).
  await field.evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    t.setSelectionRange(t.value.length, t.value.length);
  });
  await page.keyboard.type(' at 375');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByTestId('save-state')).toHaveText('All changes saved.', { timeout: SLOW });
  await page.reload();
  await LOADED['/resume'](page);
  await expect(page.getByTestId('resume-preview').getByTestId('added-item').first().locator('textarea').first()).toHaveValue(/ at 375$/);
  expectClean(await measure(page), '/resume @375 after save');
});

test('resume preview: narrowing the window (rotating a phone, zooming in) never cuts off a line', async ({ page }) => {
  // 1920 -> 1024 keeps the two-column layout (so the change list cannot widen the sheet) but makes the
  // sheet narrower, so the long lines need more rows.
  await page.setViewportSize({ width: 1920, height: 900 });
  await seedExtreme(page);
  await openLoaded(page, '/resume');
  await page.setViewportSize({ width: 1024, height: 800 });
  // Let layout settle after the resize (no fixed sleep: wait for two frames).
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const clipped = await page
    .getByTestId('resume-preview')
    .locator('textarea')
    .evaluateAll((els) =>
      els
        .filter((el) => el.scrollHeight > el.clientHeight + 2)
        .map((el) => `${(el as HTMLTextAreaElement).value.slice(0, 40)} (${el.scrollHeight} > ${el.clientHeight})`),
    );
  expect(clipped).toEqual([]);
});

test('recommendation card: a 300-character unbroken wording stays inside the card and Accept/Reject stay reachable at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const seeded = await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/recommendations');
  const card = page.getByTestId('recommendation-card').first();
  const textbox = card.getByLabel('Wording for your resume');
  await expect(textbox).toHaveValue(seeded.wording);
  const cardBox = (await card.boundingBox())!;
  const tb = (await textbox.boundingBox())!;
  expect(tb.x + tb.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
  // Change it back to Pending and accept again through the UI at this width.
  await card.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(card.getByText('Status: Rejected', { exact: true })).toBeVisible();
  await card.getByLabel(ACCEPT_AFFIRMATION).check();
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(card.getByText('Status: Accepted', { exact: true })).toBeVisible();
  expectClean(await measure(page), '/recommendations @320 after accept');
});

test('project idea cards: long titles wrap inside the card; the completion form fits at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/recommendations');
  const cards = page.getByTestId('project-card');
  const n = await cards.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const card = cards.nth(i);
    const box = (await card.boundingBox())!;
    const title = (await card.getByRole('heading', { level: 3 }).boundingBox())!;
    expect(title.x + title.width).toBeLessThanOrEqual(box.x + box.width + 1);
  }
  const card = cards.first();
  await card.getByRole('button', { name: 'Mark as completed' }).click();
  const form = card.getByRole('form', { name: 'Confirm project completion' });
  await expect(form).toBeVisible();
  await form.getByLabel('Project description for your resume').fill('D'.repeat(300));
  expectClean(await measure(page), '/recommendations @320 completion form');
});

test('analysis page at 320: the summary table scrolls inside its frame and the status filter is reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/analysis');
  const table = page.getByTestId('summary-table');
  await expect(table).toBeVisible();
  const tableBox = (await table.boundingBox())!;
  const frameBox = (await table.locator('xpath=..').boundingBox())!;
  expect(frameBox.x + frameBox.width).toBeLessThanOrEqual(320);
  expect(tableBox.width).toBeGreaterThan(0);
  const results = page.getByTestId('match-result');
  expect(await results.count()).toBeGreaterThanOrEqual(40);
  expectClean(await measure(page), '/analysis @320');
});

test('stale banner with extreme content at 320: banner and its action fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await seedExtreme(page);
  // Any source change makes the analysis stale.
  await ok(() => page.request.post('/api/requirements', { data: { text: 'Rust', priority: 'REQUIRED' } }));
  for (const path of ['/recommendations', '/review', '/resume']) {
    await page.goto(path);
    const banner = page.getByTestId('stale-banner');
    await expect(banner).toBeVisible({ timeout: SLOW });
    await expect(banner).toContainText(STALE_MESSAGE);
    const outside = await banner.evaluate((el) =>
      [el, ...Array.from(el.querySelectorAll('*'))]
        .filter((child) => {
          const r = child.getBoundingClientRect();
          return r.width > 1 && (r.right > document.documentElement.clientWidth + 1 || r.left < -1);
        })
        .map((child) => (child.textContent ?? '').slice(0, 40)),
    );
    expect(outside, `${path} @320 stale banner`).toEqual([]);
    for (const control of await banner.getByRole('button').or(banner.getByRole('link')).all()) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  }
});

test('keyboard at 320: tabbing through the Documents page never moves focus to something off screen sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedExtreme(page, { createResume: false });
  await openLoaded(page, '/');
  const offscreen: string[] = [];
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const r = el.getBoundingClientRect();
      return { right: r.right, left: r.left, vw: document.documentElement.clientWidth, name: el.getAttribute('aria-label') ?? el.textContent?.slice(0, 30) };
    });
    if (info && (info.right > info.vw + 1 || info.left < -1)) offscreen.push(`${info.name}`);
  }
  expect(offscreen).toEqual([]);
});


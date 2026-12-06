'use client';

/**
 * Courses read from the transcript, in a table, with add, edit and delete (FR-6, FR-7, FR-8).
 * The status comes from the server; Not Credited rows are shown but marked as unused.
 */
import { useEffect, useRef, useState } from 'react';
import { api, type CourseInput } from '@/lib/client/api';
import { COURSE_STATUS_LABELS, type CourseDTO, type CourseStatus } from '@/lib/types';
import { Badge, Button, Card, ErrorNotice, TextField, cx, type Tone } from '@/components/ui';
import { InlineForm } from './InlineForm';
import { useSave } from './useSave';

const STATUS_TONES: Record<CourseStatus, Tone> = {
  COMPLETED: 'teal',
  IN_PROGRESS: 'amber',
  NOT_CREDITED: 'red',
};

const COLUMN_COUNT = 7;

export function CoursesEditor({ courses }: { courses: CourseDTO[] }) {
  const [adding, setAdding] = useState(false);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // The Add button mounts on the next render, so focus it after that (keyboard users stay in place).
  const closeAddForm = () => {
    setAdding(false);
    requestAnimationFrame(() => addButtonRef.current?.focus());
  };
  const sorted = [...courses].sort((a, b) => a.position - b.position);

  return (
    <Card
      title="Courses"
      description="Check the courses we read from your transcript. Fix, delete or add courses before running the analysis."
      data-testid="courses"
    >
      {sorted.length === 0 ? (
        <p className="mb-3 text-sm text-ink-soft">No courses yet. Add a course below.</p>
      ) : (
        <div className="relative mb-3 overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full text-left text-sm" data-testid="courses-table">
            <caption className="sr-only">
              Courses from your transcript
            </caption>
            <thead className="bg-paper text-xs uppercase tracking-wide text-ink-soft">
              <tr>
                <th scope="col" className="px-3 py-2">Code</th>
                <th scope="col" className="px-3 py-2">Title</th>
                <th scope="col" className="px-3 py-2">Units</th>
                <th scope="col" className="px-3 py-2">Term</th>
                <th scope="col" className="px-3 py-2">Grade</th>
                <th scope="col" className="px-3 py-2">Status</th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {sorted.map((course) => (
                <CourseRow key={course.id} course={course} onDeleted={() => addButtonRef.current?.focus()} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding ? (
        <CourseForm
          formLabel="Add a course"
          submitLabel="Add course"
          initial={{ code: '', title: '', units: '', term: '', grade: '' }}
          send={(input) => api.createCourse(input)}
          successMessage="Course added."
          onDone={closeAddForm}
          onCancel={closeAddForm}
        />
      ) : (
        <Button ref={addButtonRef} variant="ghost" size="sm" onClick={() => setAdding(true)}>
          Add course
        </Button>
      )}
    </Card>
  );
}

function CourseRow({ course, onDeleted }: { course: CourseDTO; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const remove = useSave();
  const notCredited = course.status === 'NOT_CREDITED';

  function stopEditing() {
    setEditing(false);
    requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  async function handleDelete() {
    const ok = await remove.save(() => api.deleteCourse(course.id), `Course ${course.code} deleted.`);
    if (ok) onDeleted();
  }

  if (editing) {
    return (
      <tr>
        <td colSpan={COLUMN_COUNT} className="p-3">
          <CourseForm
            formLabel={`Edit course ${course.code}`}
            submitLabel="Save course"
            initial={{
              code: course.code,
              title: course.title,
              units: course.units === null ? '' : String(course.units),
              term: course.term ?? '',
              grade: course.grade ?? '',
            }}
            send={(input) => api.updateCourse(course.id, input)}
            successMessage="Course saved."
            onDone={stopEditing}
            onCancel={stopEditing}
          />
        </td>
      </tr>
    );
  }

  return (
    <tr className={cx(notCredited && 'bg-paper text-ink-soft')} data-testid="course-row">
      <td className="whitespace-nowrap px-3 py-2 font-semibold">{course.code}</td>
      <td className="px-3 py-2">{course.title}</td>
      <td className="px-3 py-2">{course.units ?? <EmptyCell />}</td>
      <td className="whitespace-nowrap px-3 py-2">{course.term ?? <EmptyCell />}</td>
      <td className="px-3 py-2">{course.grade ?? <EmptyCell label="No grade yet" />}</td>
      <td className="px-3 py-2">
        <Badge tone={STATUS_TONES[course.status]}>{COURSE_STATUS_LABELS[course.status]}</Badge>
        {/* FR-7: Not Credited courses are shown but ignored. */}
        {notCredited ? <p className="mt-1 text-xs">Not used in the analysis</p> : null}
      </td>
      <td className="px-3 py-2">
        <div className="flex justify-end gap-1">
          <Button
            ref={editButtonRef}
            variant="ghost"
            size="sm"
            onClick={() => setEditing(true)}
            aria-label={`Edit course ${course.code}`}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="sm"
            loading={remove.busy}
            onClick={handleDelete}
            aria-label={`Delete course ${course.code}`}
          >
            Delete
          </Button>
        </div>
        <ErrorNotice error={remove.error} className="mt-2" />
      </td>
    </tr>
  );
}

function EmptyCell({ label = 'Not listed' }: { label?: string }) {
  return (
    <>
      <span aria-hidden="true">-</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

interface CourseFormValue {
  code: string;
  title: string;
  units: string;
  term: string;
  grade: string;
}

function CourseForm({
  formLabel,
  submitLabel,
  initial,
  send,
  successMessage,
  onDone,
  onCancel,
}: {
  formLabel: string;
  submitLabel: string;
  initial: CourseFormValue;
  send: (input: CourseInput) => Promise<unknown>;
  successMessage: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const codeRef = useRef<HTMLInputElement>(null);
  const { busy, error, save } = useSave();

  useEffect(() => codeRef.current?.focus(), []);

  const field = (key: keyof CourseFormValue) => ({
    value: value[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setValue({ ...value, [key]: event.target.value }),
  });

  async function submit() {
    // Blank optional fields are sent as null; the server validates and returns field errors (TC-010).
    const input: CourseInput = {
      code: value.code,
      title: value.title,
      units: value.units.trim() === '' ? null : value.units.trim(),
      term: value.term.trim() === '' ? null : value.term,
      grade: value.grade.trim() === '' ? null : value.grade,
    };
    if (await save(() => send(input), successMessage)) onDone();
  }

  return (
    <InlineForm
      label={formLabel}
      submitLabel={submitLabel}
      busy={busy}
      error={error}
      onSubmit={submit}
      onCancel={onCancel}
      className="mb-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField ref={codeRef} label="Course code" placeholder="CMPE 146" {...field('code')} />
        <TextField label="Course title" placeholder="Embedded Systems" {...field('title')} />
        <TextField label="Units" inputMode="decimal" {...field('units')} />
        <TextField label="Term" placeholder="Fall 2026" {...field('term')} />
        <TextField
          label="Grade"
          hint="Leave blank for a course in progress. F, W, WU and NC are Not Credited."
          {...field('grade')}
        />
      </div>
    </InlineForm>
  );
}

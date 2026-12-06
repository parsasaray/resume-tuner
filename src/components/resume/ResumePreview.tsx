'use client';

/**
 * The updated resume as a single-column sheet of paper (FR-38, FR-39).
 * Every header line, heading and item is editable in place. Added items are
 * highlighted and also carry a visible "Added" badge, so colour is not the only cue.
 */
import { Badge, cx } from '@/components/ui';
import { MAX_ENTRY_CHARS, MAX_RESUME_LABEL_CHARS, SECTION_LABELS, type ResumeDocument, type ResumeItem, type ResumeSection } from '@/lib/types';
import { AutoGrowText } from './AutoGrowText';
import { setGroupLabel, setHeaderLine, setHeading, setItemText } from './editDocument';

interface PreviewProps {
  doc: ResumeDocument;
  onChange: (next: ResumeDocument) => void;
  readOnly: boolean;
  invalidHeadings: number[];
}

export function ResumePreview({ doc, onChange, readOnly, invalidHeadings }: PreviewProps) {
  return (
    <article
      aria-label="Updated resume preview"
      data-testid="resume-preview"
      className="mx-auto max-w-[8.5in] rounded-sm border border-line bg-white px-8 py-10 font-serif text-[0.95rem] leading-snug text-ink shadow-card sm:px-12"
    >
      <header className="mb-4 space-y-0.5 text-center">
        {doc.header.map((line, index) => (
          <AutoGrowText
            key={index}
            label={`Name and contact, line ${index + 1}`}
            value={line}
            readOnly={readOnly}
            maxLength={MAX_ENTRY_CHARS}
            onValueChange={(text) => onChange(setHeaderLine(doc, index, text))}
            className={cx('text-center', index === 0 ? 'text-2xl font-bold' : 'text-sm')}
          />
        ))}
      </header>
      {doc.sections.map((section, sectionIndex) => (
        <PreviewSection
          key={section.id}
          section={section}
          readOnly={readOnly}
          invalid={invalidHeadings.includes(sectionIndex)}
          onHeadingChange={(heading) => onChange(setHeading(doc, sectionIndex, heading))}
          onItemChange={(itemIndex, text) => onChange(setItemText(doc, sectionIndex, itemIndex, text))}
          onGroupChange={(itemIndex, label) => onChange(setGroupLabel(doc, sectionIndex, itemIndex, label))}
        />
      ))}
    </article>
  );
}

function PreviewSection({
  section,
  readOnly,
  invalid,
  onHeadingChange,
  onItemChange,
  onGroupChange,
}: {
  section: ResumeSection;
  readOnly: boolean;
  invalid: boolean;
  onHeadingChange: (heading: string) => void;
  onItemChange: (itemIndex: number, text: string) => void;
  onGroupChange: (startItemIndex: number, label: string) => void;
}) {
  const sectionLabel = SECTION_LABELS[section.key];
  const errorId = `heading-error-${section.id}`;
  return (
    <section className="mt-5">
      <div className="border-b border-ink/60 pb-0.5">
        <AutoGrowText
          label={`${sectionLabel} section heading`}
          value={section.heading}
          readOnly={readOnly}
          invalid={invalid}
          maxLength={MAX_RESUME_LABEL_CHARS}
          aria-describedby={invalid ? errorId : undefined}
          onValueChange={onHeadingChange}
          className="text-base font-bold uppercase tracking-wide"
        />
      </div>
      {invalid ? (
        <p id={errorId} className="mt-1 font-sans text-xs font-semibold text-red-800">
          A section heading cannot be blank.
        </p>
      ) : null}
      <ul className="mt-1.5 space-y-0.5">
        {section.items.map((item, itemIndex) => (
          <PreviewItem
            key={item.id}
            item={item}
            groupStart={startsGroup(section.items, itemIndex)}
            label={`${sectionLabel}, item ${itemIndex + 1}`}
            groupLabel={`${sectionLabel}, sub-label before item ${itemIndex + 1}`}
            readOnly={readOnly}
            onChange={(text) => onItemChange(itemIndex, text)}
            onGroupChange={(text) => onGroupChange(itemIndex, text)}
          />
        ))}
      </ul>
    </section>
  );
}

/** The group sub-label ("Relevant Coursework") is shown, editable, before the first item of each run. */
function startsGroup(items: ResumeItem[], index: number): string | null {
  const group = items[index].group;
  if (group === undefined) return null;
  return index === 0 || items[index - 1].group !== group ? group : null;
}

function PreviewItem({
  item,
  groupStart,
  label,
  groupLabel,
  readOnly,
  onChange,
  onGroupChange,
}: {
  item: ResumeItem;
  groupStart: string | null;
  label: string;
  groupLabel: string;
  readOnly: boolean;
  onChange: (text: string) => void;
  onGroupChange: (text: string) => void;
}) {
  return (
    <li>
      {groupStart !== null ? (
        <AutoGrowText
          label={groupLabel}
          value={groupStart}
          readOnly={readOnly}
          maxLength={MAX_RESUME_LABEL_CHARS}
          onValueChange={onGroupChange}
          className="mt-2 font-semibold italic"
        />
      ) : null}
      <div
        className={cx('flex items-start gap-2 rounded', item.added && 'rt-added pl-1')}
        data-testid={item.added ? 'added-item' : undefined}
      >
        <AutoGrowText label={label} value={item.text} readOnly={readOnly} maxLength={MAX_ENTRY_CHARS} onValueChange={onChange} />
        {item.added ? (
          <Badge tone="amber" className="mt-1 font-sans">
            Added
          </Badge>
        ) : null}
      </div>
    </li>
  );
}

import type { Metadata } from 'next';
import { UpdatedResumeScreen } from '@/components/resume/UpdatedResumeScreen';

// Each step has its own page title (WCAG 2.4.2); the layout adds " | Resume Tuner".
export const metadata: Metadata = { title: 'Updated resume' };

export default function UpdatedResumePage() {
  return <UpdatedResumeScreen />;
}

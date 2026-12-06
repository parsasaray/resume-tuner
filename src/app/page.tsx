import type { Metadata } from 'next';
import { DocumentsScreen } from '@/components/documents/DocumentsScreen';

// Each step has its own page title (WCAG 2.4.2); the layout adds " | Resume Tuner".
export const metadata: Metadata = { title: 'Documents' };

export default function DocumentsPage() {
  return <DocumentsScreen />;
}

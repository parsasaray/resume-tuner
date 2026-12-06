import type { Metadata } from 'next';
import { AnalysisScreen } from '@/components/analysis/AnalysisScreen';

// Each step has its own page title (WCAG 2.4.2); the layout adds " | Resume Tuner".
export const metadata: Metadata = { title: 'Analysis' };

export default function AnalysisPage() {
  return <AnalysisScreen />;
}

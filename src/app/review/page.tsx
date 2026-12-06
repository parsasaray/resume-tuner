import type { Metadata } from 'next';
import { ReviewScreen } from '@/components/review/ReviewScreen';

// Each step has its own page title (WCAG 2.4.2); the layout adds " | Resume Tuner".
export const metadata: Metadata = { title: 'Review' };

export default function ReviewPage() {
  return <ReviewScreen />;
}

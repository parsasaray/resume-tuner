import type { Metadata } from 'next';
import { RecommendationsScreen } from '@/components/recommendations/RecommendationsScreen';

// Each step has its own page title (WCAG 2.4.2); the layout adds " | Resume Tuner".
export const metadata: Metadata = { title: 'Recommendations' };

export default function RecommendationsPage() {
  return <RecommendationsScreen />;
}

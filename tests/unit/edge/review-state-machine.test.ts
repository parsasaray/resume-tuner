/**
 * Pure probes of the review library: regeneration counts (FR-30, 3 to 5 rule) and ranking ties (FR-27).
 */
import { describe, expect, it } from 'vitest';
import { rankRecommendations } from '@/lib/analysis/recommendations';
import { MAX_PROJECT_IDEAS, MIN_PROJECT_IDEAS } from '@/lib/analysis/projects';
import { regenerationCount } from '@/lib/server/review';

describe('regenerationCount', () => {
  it.each([
    [5, 0, 5],
    [3, 0, 3],
    [0, 0, 3],
    [1, 0, 3],
    [2, 2, 2],
    [0, 2, 1],
    [3, 2, 3],
    [3, 4, 1],
    [0, 5, 0],
    [2, 5, 0],
    [0, 7, 0],
  ])('pending %i, kept %i -> %i', (pending, kept, expected) => {
    expect(regenerationCount(pending, kept)).toBe(expected);
  });

  it('never asks for more than fits under five, and always reaches three when it can', () => {
    for (let pending = 0; pending <= 5; pending++) {
      for (let kept = 0; kept + pending <= 5; kept++) {
        const n = regenerationCount(pending, kept);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(kept + n).toBeLessThanOrEqual(MAX_PROJECT_IDEAS);
        expect(kept + n).toBeGreaterThanOrEqual(Math.min(MIN_PROJECT_IDEAS, MAX_PROJECT_IDEAS));
      }
    }
  });
});

describe('rankRecommendations ties', () => {
  type Item = { id: string; coversRequired: boolean; coverageCount: number; type: string; name: string };
  const mk = (id: string, coversRequired: boolean, coverageCount: number, type = 'SKILL', name = id): Item => ({
    id,
    coversRequired,
    coverageCount,
    type,
    name,
  });

  it('Required first, then wider coverage, regardless of input order', () => {
    const items = [mk('a', false, 9), mk('b', true, 1), mk('c', true, 3), mk('d', false, 1)];
    const forward = rankRecommendations(items).map((i) => i.id);
    const backward = rankRecommendations([...items].reverse()).map((i) => i.id);
    expect(forward.slice(0, 2)).toEqual(['c', 'b']);
    expect(forward.slice(2)).toEqual(['a', 'd']);
    expect(backward).toEqual(forward);
  });

  it('full ties give the same order whatever the input order, and the input is not mutated', () => {
    const items = Array.from({ length: 50 }, (_, i) => mk(`id${i}`, i % 2 === 0, i % 3, 'SKILL', `name ${String(i).padStart(2, '0')}`));
    const copy = items.map((i) => ({ ...i }));
    const a = rankRecommendations(items).map((i) => i.id);
    const b = rankRecommendations([...items].reverse()).map((i) => i.id);
    expect(b).toEqual(a);
    expect(items).toEqual(copy);
  });

  it('handles an empty list and many items quickly', () => {
    expect(rankRecommendations([])).toEqual([]);
    const many = Array.from({ length: 5000 }, (_, i) => mk(`x${i}`, i % 7 === 0, i % 11));
    const ranked = rankRecommendations(many);
    expect(ranked.length).toBe(5000);
    for (let i = 1; i < ranked.length; i++) {
      const p = ranked[i - 1];
      const q = ranked[i];
      if (p.coversRequired !== q.coversRequired) expect(p.coversRequired).toBe(true);
      else expect(p.coverageCount).toBeGreaterThanOrEqual(q.coverageCount);
    }
  });
});

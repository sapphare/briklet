import { useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { applyActivity, type ActivityInput } from '../lib/gamification';
import type { StreakAction } from '../types';

/**
 * Thin wrapper over `AppContext.updateGamification` that injects the current
 * vocabulary/texts for achievement checks, so views emit a single intrinsic
 * action ("a review card was answered") instead of open-coding the XP / streak
 * / goal / achievement plumbing.
 */
export const useGamification = () => {
  const { vocabulary, texts, updateGamification } = useApp();

  const recordActivity = useCallback((input: ActivityInput) => {
    updateGamification(g => applyActivity(g, { vocabulary, texts }, input));
  }, [updateGamification, vocabulary, texts]);

  /** Register a streak-only activity (e.g. finishing a review session). */
  const recordStreak = useCallback((action: StreakAction) => {
    updateGamification(g => applyActivity(g, { vocabulary, texts }, { streak: action }));
  }, [updateGamification, vocabulary, texts]);

  /** Award `minutes` of reading: +1 XP each, reading goal +minutes, streak. */
  const recordReading = useCallback((minutes: number) => {
    if (minutes <= 0) return;
    updateGamification(g => applyActivity(g, { vocabulary, texts }, {
      xp: { amount: minutes, source: 'reading', description: 'gamification.xp.reading' },
      goal: { type: 'reading_minutes', increment: minutes },
      streak: 'reading',
    }));
  }, [updateGamification, vocabulary, texts]);

  return { recordActivity, recordStreak, recordReading };
};

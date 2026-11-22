// Unit tests for the gamification core (src/lib/gamification.ts).
// Run: npm run test:gamification
import { assert } from './test-helpers.mjs';
import {
  createDefaultGamification,
  calculateLevel,
  getLevelThresholds,
  updateStreak,
  currentStreak,
  awardXp,
  updateDailyGoal,
  updateWeeklyGoal,
  resetDailyGoalIfNeeded,
  resetWeeklyGoalIfNeeded,
  checkAchievements,
  grantAchievements,
  applyActivity,
  diffGamificationNotifications,
} from '../src/lib/gamification.ts';

// Local-time timestamps (the streak logic uses the device timezone).
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0).getTime();

const emptyApp = { vocabulary: {}, texts: [] };
const oneWordApp = {
  vocabulary: { a_en: { id: 'a', word: 'a', translation: 'x', tags: [], status: 'new', language: 'en', createdAt: 1, updatedAt: 1 } },
  texts: [],
};

// --- levels -----------------------------------------------------------------

assert(calculateLevel(0) === 1, 'level 1 at 0 XP');
assert(calculateLevel(99) === 1, 'level 1 just below the threshold');
assert(calculateLevel(100) === 2, 'level 2 at 100 XP');
assert(calculateLevel(300) === 3, 'level 3 at 300 XP');
assert(calculateLevel(600) === 4, 'level 4 at 600 XP');
assert(calculateLevel(1000) === 5, 'level 5 at 1000 XP');

{
  const t2 = getLevelThresholds(2);
  assert(t2.current === 100 && t2.next === 300, 'level 2 spans 100 → 300 XP');
}

// --- streak -----------------------------------------------------------------

{
  let s = createDefaultGamification().streak;
  assert(s.current === 0 && s.lastActiveDate === '', 'fresh streak is empty');

  s = updateStreak(s, at(2026, 1, 1));
  assert(s.current === 1 && s.lastActiveDate === '2026-01-01', 'first activity starts a 1-day streak');

  const sameDay = updateStreak(s, at(2026, 1, 1, 22));
  assert(sameDay.current === 1, 'a second activity the same day does not double-count');
  assert(sameDay === s, 'same-day update returns the identical object');

  s = updateStreak(s, at(2026, 1, 2));
  assert(s.current === 2 && s.longest === 2, 'consecutive day continues the streak');
  assert(!s.freezeAvailable, 'freeze stays unavailable while the setting is off');
  assert(s.history.at(-1) === '2026-01-02', 'consecutive day is appended to history');

  s = updateStreak(s, at(2026, 1, 4)); // skipped Jan 3
  assert(s.current === 1, 'a missed day resets the current streak');
  assert(s.longest === 2, 'the all-time best survives a break');
  assert(s.history.includes('2026-01-04'), 'the active date is recorded in history');
}

{
  const originalTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const seed = { ...createDefaultGamification().streak, current: 2, longest: 2 };
    const spring = updateStreak({ ...seed, lastActiveDate: '2026-03-08' }, new Date(2026, 2, 9, 0, 30).getTime());
    assert(spring.current === 3 && spring.lastActiveDate === '2026-03-09', 'spring-forward yesterday is the previous calendar day');

    const fall = updateStreak({ ...seed, lastActiveDate: '2026-11-01' }, new Date(2026, 10, 2, 0, 30).getTime());
    assert(fall.current === 3 && fall.lastActiveDate === '2026-11-02', 'fall-back repeated hour uses the previous calendar date');
  } finally {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  }
}

{
  const seed = { ...createDefaultGamification().streak, current: 5, longest: 7, lastActiveDate: '2026-01-01', freezeAvailable: true };
  const off = updateStreak(seed, at(2026, 1, 3));
  assert(off.current === 1 && off.longest === 7 && off.freezeAvailable === false, 'freeze off resets and preserves availability and longest');

  const frozen = updateStreak(seed, at(2026, 1, 3), true);
  assert(frozen.current === 6 && frozen.longest === 7 && !frozen.freezeAvailable, 'freeze counts the return day and consumes availability');
  assert(frozen.lastActiveDate === '2026-01-03' && frozen.history.at(-1) === '2026-01-03', 'freeze records the resumed day');
  const replenished = updateStreak(frozen, at(2026, 1, 4), true);
  assert(replenished.current === 7 && replenished.freezeAvailable, 'consecutive day replenishes the freeze');
  const spent = updateStreak(frozen, at(2026, 1, 5), true);
  assert(spent.current === 1 && !spent.freezeAvailable, 'a second gap with a spent freeze resets');
  const longGap = updateStreak(seed, at(2026, 1, 4), true);
  assert(longGap.current === 1 && !longGap.freezeAvailable, 'two missed days reset even when a freeze is available');
  assert(updateStreak(seed, at(2025, 12, 31), true) === seed, 'clock rollback leaves the streak untouched');
  assert(updateStreak(frozen, at(2026, 1, 3, 22), true) === frozen, 'same-day call after a freeze does not spend it twice');

  const first = updateStreak({ ...createDefaultGamification().streak, freezeAvailable: true }, at(2026, 1, 3), true);
  assert(first.current === 1 && first.freezeAvailable, 'first activity does not spend freeze; gap=2 needed to consume');

  const enabled = createDefaultGamification();
  enabled.settings.streakFreeze = true;
  enabled.streak = seed;
  const viaActivity = applyActivity(enabled, emptyApp, { streak: 'review_card', now: at(2026, 1, 3) });
  assert(viaActivity.streak.current === 6 && !viaActivity.streak.freezeAvailable, 'activity passes the freeze setting to updateStreak');
  const rollback = applyActivity(enabled, emptyApp, { xp: { amount: 10, source: 'review', description: 'x' }, goal: { type: 'review_cards', increment: 1 }, streak: 'review_card', now: at(2025, 12, 31) });
  assert(rollback === enabled, 'clock rollback does not award XP or goal credit');

  assert(currentStreak(seed, at(2026, 1, 3), false) === 0, 'expired streak displays as zero with freeze off');
  assert(currentStreak(seed, at(2026, 1, 3), true) === 5, 'earned freeze keeps yesterday eligible');
  assert(currentStreak(seed, at(2026, 1, 4), true) === 0, 'two missed days expire even an earned freeze');
  assert(currentStreak(seed, at(2026, 1, 2)) === 5, 'yesterday remains eligible');
  let earned = updateStreak(createDefaultGamification().streak, at(2026, 1, 1), true);
  assert(!earned.freezeAvailable, 'enabling freeze does not grant one on the first day');
  earned = updateStreak(earned, at(2026, 1, 2), true);
  assert(earned.freezeAvailable, 'second consecutive active day earns a freeze');

  const fullHistory = { ...seed, lastActiveDate: '2026-01-01', history: Array(365).fill('2026-01-01') };
  const capped = updateStreak(fullHistory, at(2026, 1, 2));
  assert(capped.history.length === 365 && capped.history.at(-1) === '2026-01-02', 'streak history remains capped at 365');
}

// --- XP ---------------------------------------------------------------------

{
  let xp = createDefaultGamification().xp;
  xp = awardXp(xp, 10, 'review', 'gamification.xp.reviewCorrect');
  assert(xp.total === 10 && xp.history.length === 1, 'awardXp adds to the total and records an event');
  assert(xp.history[0].source === 'review' && xp.history[0].amount === 10, 'event keeps its source and amount');

  // History is capped at 100 events, newest first.
  for (let i = 0; i < 150; i++) xp = awardXp(xp, 1, 'reading', 'x');
  assert(xp.history.length === 100, 'XP history is capped at 100');

  const leveled = awardXp(createDefaultGamification().xp, 100, 'review', 'x');
  assert(leveled.level === 2, 'crossing 100 XP levels up to 2');
  assert(leveled.currentLevelXp === 0, 'XP within the new level resets to 0');
  assert(leveled.nextLevelXp === 200, 'the next level needs 200 more XP from level 2');
}

// --- goals ------------------------------------------------------------------

{
  let daily = createDefaultGamification().goals.daily;
  daily = updateDailyGoal(daily, 'review_cards', 20, 1, at(2026, 1, 1));
  assert(daily.current === 1 && daily.date === '2026-01-01', 'daily goal starts counting on first activity');
  daily = updateDailyGoal(daily, 'review_cards', 20, 5, at(2026, 1, 1, 23));
  assert(daily.current === 6, 'daily goal accumulates within the day');

  const nextDay = updateDailyGoal(daily, 'review_cards', 20, 2, at(2026, 1, 2));
  assert(nextDay.current === 2 && nextDay.date === '2026-01-02', 'a new day restarts the count');

  const completed = updateDailyGoal(createDefaultGamification().goals.daily, 'review_cards', 3, 3, at(2026, 1, 1));
  assert(completed.completed === true, 'reaching the target completes the daily goal');

  const reset = resetDailyGoalIfNeeded(completed, at(2026, 1, 2));
  assert(reset.current === 0 && reset.completed === false, 'resetDailyGoalIfNeeded clears a stale day');
  assert(resetDailyGoalIfNeeded(completed, at(2025, 12, 31)) === completed, 'rollback preserves the daily goal');
}

{
  // 2026-01-05 is a Monday.
  let weekly = createDefaultGamification().goals.weekly;
  weekly = updateWeeklyGoal(weekly, 'review_cards', 100, 10, at(2026, 1, 5));
  assert(weekly.current === 10 && weekly.weekStart === '2026-01-05', 'weekly goal uses the Monday week start');
  const nextWeek = updateWeeklyGoal(weekly, 'review_cards', 100, 3, at(2026, 1, 12));
  assert(nextWeek.current === 3 && nextWeek.weekStart === '2026-01-12', 'a new week restarts the count');

  const reset = resetWeeklyGoalIfNeeded(nextWeek, at(2026, 1, 19)); // the following Monday
  assert(reset.current === 0, 'resetWeeklyGoalIfNeeded clears a stale week');
  assert(resetWeeklyGoalIfNeeded(nextWeek, at(2026, 1, 5)) === nextWeek, 'rollback preserves the weekly goal');
}

// --- achievements -----------------------------------------------------------

{
  const g = createDefaultGamification();
  assert(checkAchievements(g, emptyApp).length === 0, 'no achievements on a fresh state');
  assert(checkAchievements(g, oneWordApp).includes('first_word'), 'the first word unlocks first_word');
}

{
  // first_word (+50 XP) is granted through grantAchievements.
  const g = grantAchievements(createDefaultGamification(), oneWordApp);
  assert(g.achievements.unlocked.includes('first_word'), 'grantAchievements unlocks first_word');
  assert(g.xp.total === 50, 'the achievement XP reward is applied');
  // Idempotent: running again does not re-award.
  const again = grantAchievements(g, oneWordApp);
  assert(again.xp.total === 50, 'an already-unlocked achievement is not re-awarded');
}

// --- applyActivity ----------------------------------------------------------

{
  const disabled = createDefaultGamification();
  disabled.settings.enabled = false;
  const result = applyActivity(disabled, oneWordApp, { xp: { amount: 10, source: 'review', description: 'x' } });
  assert(result === disabled, 'applyActivity is a no-op when gamification is disabled');
}

{
  const g = createDefaultGamification();
  assert(g.settings.streakActions.includes('review_card'), 'review_card is enabled by default');
  const next = applyActivity(g, emptyApp, {
    xp: { amount: 10, source: 'review', description: 'gamification.xp.reviewCorrect' },
    goal: { type: 'review_cards', increment: 1 },
    streak: 'review_card',
    now: at(2026, 1, 1),
  });
  assert(next.xp.total === 10, 'applyActivity awards XP');
  assert(next.goals.daily.current === 1, 'applyActivity advances the matching daily goal');
  assert(next.streak.current === 1, 'applyActivity registers the streak');
  const sameDaySession = applyActivity(next, emptyApp, { streak: 'review_session', now: at(2026, 1, 1, 22) });
  assert(sameDaySession.streak === next.streak, 'session completion does not double-count a review card day');
}

{
  // Streak action NOT in settings → no streak change.
  const g = createDefaultGamification();
  g.settings.streakActions = ['reading'];
  const next = applyActivity(g, emptyApp, { streak: 'review_card', now: at(2026, 1, 1) });
  assert(next.streak.current === 0, 'a disabled streak action does not advance the streak');
}

{
  // An "earn XP" goal counts awarded XP automatically.
  const g = createDefaultGamification();
  g.settings.dailyGoal = { type: 'xp_earned', target: 100 };
  g.goals.daily = { type: 'xp_earned', target: 100, current: 0, date: '2026-01-01', completed: false };
  const next = applyActivity(g, emptyApp, { xp: { amount: 30, source: 'reading', description: 'x' }, now: at(2026, 1, 1) });
  assert(next.goals.daily.current === 30, 'an XP goal tracks awarded XP');
}

// --- notifications ----------------------------------------------------------

{
  const prev = createDefaultGamification();
  const next = createDefaultGamification();
  next.streak.current = 3;
  next.xp.level = 2;
  next.goals.daily.completed = true;
  next.achievements.unlocked = ['first_word'];

  const notes = diffGamificationNotifications(prev, next);
  const keys = notes.map(n => n.key);
  assert(keys.includes('toasts.streakMilestone'), 'streak milestone produces a toast');
  assert(keys.includes('toasts.levelUp'), 'level up produces a toast');
  assert(keys.includes('toasts.dailyGoalComplete'), 'goal completion produces a toast');
  assert(keys.includes('toasts.achievementUnlocked'), 'achievement unlock produces a toast');

  for (const day of [3, 7, 14, 30, 60, 100, 365]) {
    const before = createDefaultGamification();
    const after = createDefaultGamification();
    before.streak.current = day - 1;
    after.streak.current = day;
    assert(diffGamificationNotifications(before, after).some(n => n.key === 'toasts.streakMilestone' && n.params?.day === day), `day ${day} produces a milestone toast`);
  }

  next.settings.notifications = false;
  assert(diffGamificationNotifications(prev, next).length === 0, 'notifications off silences all toasts');

  // A non-milestone continued streak is info-level, not a milestone.
  for (const day of [2, 4, 5, 6]) {
    const before = createDefaultGamification();
    const after = createDefaultGamification();
    before.streak.current = day - 1;
    after.streak.current = day;
    const contNotes = diffGamificationNotifications(before, after);
    assert(contNotes.length === 1 && contNotes[0].key === 'toasts.streakContinued' && contNotes[0].type === 'info', `day ${day} is a quiet continued-streak toast`);
  }

  const shortBreak = createDefaultGamification();
  shortBreak.streak.current = 2;
  shortBreak.streak.lastActiveDate = '2026-01-01';
  const afterShortBreak = createDefaultGamification();
  afterShortBreak.streak.current = 1;
  afterShortBreak.streak.lastActiveDate = '2026-01-03';
  assert(diffGamificationNotifications(shortBreak, afterShortBreak).length === 0, 'short streak break is quiet');

  const longBreak = createDefaultGamification();
  longBreak.streak.current = 7;
  longBreak.streak.lastActiveDate = '2026-01-01';
  const breakNotes = diffGamificationNotifications(longBreak, afterShortBreak);
  assert(breakNotes.length === 1 && breakNotes[0].key === 'toasts.streakBroken' && breakNotes[0].type === 'info', 'breaking a seven-day streak gives an info toast');
  afterShortBreak.settings.notifications = false;
  assert(diffGamificationNotifications(longBreak, afterShortBreak).length === 0, 'notifications off silences break toast');
}

console.log('\nALL GAMIFICATION ASSERTIONS PASSED ✅');
console.log(JSON.stringify({
  levels: '1 @ 0, 2 @ 100, 3 @ 300, 5 @ 1000',
  streak: 'same-day idempotent, consecutive increments, gap resets, best preserved',
  xp: 'total/level/history cap 100',
  goals: 'daily resets on new day, weekly on Monday',
  achievements: 'first_word on first word, reward applied once',
  activity: 'disabled no-op, XP+goal+streak, xp_earned goal, action gating',
  notifications: 'milestones/level/goal/achievement, silenced when off',
}, null, 2));

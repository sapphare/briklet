import { chatComplete } from './aiClient.ts';
import type { AiMessage, AiOptions } from './aiClient.ts';
import { requestGrammarReply } from './grammar.ts';
import type { GrammarFeedback } from './grammar.ts';

/** Roleplay caps (§24): 10 LEARNER turns (each gets one character reply),
    so a session gives the learner ten opportunities to respond; 512 output
    tokens per reply. */
export const ROLEPLAY_MAX_TURNS = 10;
export const ROLEPLAY_MAX_TOKENS = 512;

export interface RoleplayScenario {
  id: string;
  icon: string;
  /** i18n keys: the strings are localized by the UI, the prompt gets resolved text. */
  titleKey: string;
  situationKey: string;
  aiRoleKey: string;
  learnerRoleKey: string;
  objectiveKey: string;
}

/** Nine fixed local scenarios. No remote catalog, no search. */
export const ROLEPLAY_SCENARIOS: RoleplayScenario[] = [
  { id: 'cafe', icon: '☕', titleKey: 'aiRoleplay.scenario.cafe.title', situationKey: 'aiRoleplay.scenario.cafe.situation', aiRoleKey: 'aiRoleplay.scenario.cafe.aiRole', learnerRoleKey: 'aiRoleplay.scenario.cafe.learnerRole', objectiveKey: 'aiRoleplay.scenario.cafe.objective' },
  { id: 'airport', icon: '✈', titleKey: 'aiRoleplay.scenario.airport.title', situationKey: 'aiRoleplay.scenario.airport.situation', aiRoleKey: 'aiRoleplay.scenario.airport.aiRole', learnerRoleKey: 'aiRoleplay.scenario.airport.learnerRole', objectiveKey: 'aiRoleplay.scenario.airport.objective' },
  { id: 'hotel', icon: '🏨', titleKey: 'aiRoleplay.scenario.hotel.title', situationKey: 'aiRoleplay.scenario.hotel.situation', aiRoleKey: 'aiRoleplay.scenario.hotel.aiRole', learnerRoleKey: 'aiRoleplay.scenario.hotel.learnerRole', objectiveKey: 'aiRoleplay.scenario.hotel.objective' },
  { id: 'shopping', icon: '🛍', titleKey: 'aiRoleplay.scenario.shopping.title', situationKey: 'aiRoleplay.scenario.shopping.situation', aiRoleKey: 'aiRoleplay.scenario.shopping.aiRole', learnerRoleKey: 'aiRoleplay.scenario.shopping.learnerRole', objectiveKey: 'aiRoleplay.scenario.shopping.objective' },
  { id: 'interview', icon: '💼', titleKey: 'aiRoleplay.scenario.interview.title', situationKey: 'aiRoleplay.scenario.interview.situation', aiRoleKey: 'aiRoleplay.scenario.interview.aiRole', learnerRoleKey: 'aiRoleplay.scenario.interview.learnerRole', objectiveKey: 'aiRoleplay.scenario.interview.objective' },
  { id: 'doctor', icon: '🩺', titleKey: 'aiRoleplay.scenario.doctor.title', situationKey: 'aiRoleplay.scenario.doctor.situation', aiRoleKey: 'aiRoleplay.scenario.doctor.aiRole', learnerRoleKey: 'aiRoleplay.scenario.doctor.learnerRole', objectiveKey: 'aiRoleplay.scenario.doctor.objective' },
  { id: 'train', icon: '🚉', titleKey: 'aiRoleplay.scenario.train.title', situationKey: 'aiRoleplay.scenario.train.situation', aiRoleKey: 'aiRoleplay.scenario.train.aiRole', learnerRoleKey: 'aiRoleplay.scenario.train.learnerRole', objectiveKey: 'aiRoleplay.scenario.train.objective' },
  { id: 'meeting', icon: '👋', titleKey: 'aiRoleplay.scenario.meeting.title', situationKey: 'aiRoleplay.scenario.meeting.situation', aiRoleKey: 'aiRoleplay.scenario.meeting.aiRole', learnerRoleKey: 'aiRoleplay.scenario.meeting.learnerRole', objectiveKey: 'aiRoleplay.scenario.meeting.objective' },
  { id: 'restaurant', icon: '🍽', titleKey: 'aiRoleplay.scenario.restaurant.title', situationKey: 'aiRoleplay.scenario.restaurant.situation', aiRoleKey: 'aiRoleplay.scenario.restaurant.aiRole', learnerRoleKey: 'aiRoleplay.scenario.restaurant.learnerRole', objectiveKey: 'aiRoleplay.scenario.restaurant.objective' },
];

/** Localized text the prompt needs; resolved by the caller from the i18n bundle. */
export interface ResolvedScenario {
  title: string;
  situation: string;
  aiRole: string;
  learnerRole: string;
  objective: string;
}

export interface RoleplayTurn {
  role: 'character' | 'learner';
  text: string;
  /** Grammar feedback for this learner message (corrections mode only). */
  correction?: GrammarFeedback | null;
}

/** In-memory only: a session is never written to AppState, backups or storage. */
export interface RoleplaySession {
  id: string;
  scenarioId: string;
  language: string;
  level: string;
  corrections: boolean;
  turns: RoleplayTurn[];
  startedAt: number;
}

export interface RoleplayReply {
  reply: string;
  /** Present only when the session runs with corrections on. */
  correction?: GrammarFeedback;
}

/** Scenario system prompt + the last 10 learner exchanges (character →
 *  assistant, learner → user). The tutor history is never part of this
 *  message list. An empty session asks the character to open the scene. */
export function buildRoleplayMessages(session: RoleplaySession, scenario: ResolvedScenario): AiMessage[] {
  const system = [
    'You are running a short language roleplay for a learner.',
    `Scenario: ${scenario.title}. Situation: ${scenario.situation}.`,
    `Your role: ${scenario.aiRole}. The learner's role: ${scenario.learnerRole}.`,
    `Objective: ${scenario.objective}.`,
    `Speak only ${session.language}${session.level ? ` at ${session.level} level` : ''}.`,
    'Write one short in-character message. No stage directions, no narration, no translation, and never correct or grade the learner.',
    ...(session.turns.length === 0
      ? ['Open the scene yourself with a short in-character first message that invites the learner to respond.']
      : []),
  ].join(' ');
  const history = session.turns
    .slice(-(ROLEPLAY_MAX_TURNS * 2))
    .map(turn => ({ role: turn.role === 'character' ? 'assistant' as const : 'user' as const, content: turn.text }));
  // Anthropic requires a non-empty messages array starting with `user`
  // (AI-05): on turn 0, and whenever the character opened first, seed the
  // opening user turn right after system. Learner-first sessions (the
  // common flow) are unchanged.
  const needsOpeningUser = history.length === 0 || history[0].role === 'assistant';
  return [
    { role: 'system', content: system },
    ...(needsOpeningUser ? [{ role: 'user' as const, content: 'Please open the scene in character.' }] : []),
    ...history,
  ];
}

/** Exactly one provider request per learner message. With corrections on it is
 *  the P1 structured grammar call (one request that returns both the reply and
 *  the feedback); off is a plain chat call. No second correction subsystem. */
export async function requestRoleplayTurn(
  session: RoleplaySession,
  scenario: ResolvedScenario,
  opts: AiOptions,
): Promise<RoleplayReply> {
  const messages = buildRoleplayMessages(session, scenario);
  if (session.corrections) {
    const result = await requestGrammarReply(messages, { ...opts, maxTokens: ROLEPLAY_MAX_TOKENS });
    return { reply: result.reply, correction: result.feedback };
  }
  const reply = await chatComplete(messages, { ...opts, maxTokens: ROLEPLAY_MAX_TOKENS });
  return { reply };
}

/** Appends the learner turn and, when present, attaches the correction to it.
 *  Character replies are appended only after a completed request — a failed or
 *  aborted call never leaves a half-finished character turn. */
export function appendRoleplayTurn(session: RoleplaySession, turn: RoleplayTurn): RoleplaySession {
  return { ...session, turns: [...session.turns, turn] };
}

export function setLastLearnerCorrection(session: RoleplaySession, correction: GrammarFeedback | null): RoleplaySession {
  const turns = [...session.turns];
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i].role === 'learner') {
      turns[i] = { ...turns[i], correction };
      break;
    }
  }
  return { ...session, turns };
}

export function roleplayTurnCount(session: RoleplaySession | null): number {
  return session ? session.turns.length : 0;
}

/** Learner turns only (§24): character replies never consume the cap. */
export function learnerTurnCount(session: RoleplaySession | null): number {
  return session ? session.turns.filter(turn => turn.role === 'learner').length : 0;
}

export function roleplayAtCap(session: RoleplaySession | null): boolean {
  return learnerTurnCount(session) >= ROLEPLAY_MAX_TURNS;
}

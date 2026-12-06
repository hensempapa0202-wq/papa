import type { BreakdownByType, KompleksScoringMode, QuestionAnswerKey, QuestionType } from '../types';

export interface GradingResult {
  score: number; // Skala 0-100 (dibulatkan 2 desimal)
  earnedWeight: number;
  maxWeight: number;
  breakdownByType: BreakdownByType;
}

function setsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

export function gradeSessionAnswers(
  answers: Record<string, string[]>,
  answerKeys: QuestionAnswerKey[],
  kompleksScoringMode: KompleksScoringMode
): GradingResult {
  const breakdown: BreakdownByType = {
    pg: { earned: 0, max: 0, correct: 0, total: 0 },
    pg_kompleks: { earned: 0, max: 0, correct: 0, total: 0 },
    benar_salah: { earned: 0, max: 0, correct: 0, total: 0 },
  };

  let earnedWeight = 0;
  let maxWeight = 0;

  for (const keyDoc of answerKeys) {
    const qType: QuestionType = keyDoc.type;
    const weight = Number(keyDoc.weight) > 0 ? Number(keyDoc.weight) : 1;
    const expected = Array.from(new Set((keyDoc.correctAnswers || []).map((v) => String(v).trim())));
    const selected = Array.from(new Set((answers?.[keyDoc.id] || []).map((v) => String(v).trim())));

    breakdown[qType].total += 1;
    breakdown[qType].max += weight;
    maxWeight += weight;

    let questionEarned = 0;
    let isExact = false;

    if (qType === 'pg' || qType === 'benar_salah') {
      isExact = expected.length > 0 && selected.length === 1 && expected.includes(selected[0]);
      questionEarned = isExact ? weight : 0;
    } else if (qType === 'pg_kompleks') {
      isExact = expected.length > 0 && setsEqual(selected, expected);
      if (kompleksScoringMode === 'all_or_nothing') {
        questionEarned = isExact ? weight : 0;
      } else {
        // partial_proportional:
        // Setiap pilihan benar bernilai +weight/expected.length, pilihan salah mengurangi -weight/expected.length, minimal 0.
        if (expected.length > 0 && selected.length > 0) {
          const expectedSet = new Set(expected);
          let rightCount = 0;
          let wrongCount = 0;
          for (const sel of selected) {
            if (expectedSet.has(sel)) rightCount += 1;
            else wrongCount += 1;
          }
          const rawRatio = Math.max(0, (rightCount - wrongCount) / expected.length);
          questionEarned = Math.round(rawRatio * weight * 100) / 100;
        }
      }
    }

    if (isExact) {
      breakdown[qType].correct += 1;
    }
    breakdown[qType].earned = Math.round((breakdown[qType].earned + questionEarned) * 100) / 100;
    earnedWeight = Math.round((earnedWeight + questionEarned) * 100) / 100;
  }

  const score = maxWeight > 0 ? Math.round((earnedWeight / maxWeight) * 10000) / 100 : 0;

  return {
    score,
    earnedWeight,
    maxWeight,
    breakdownByType: breakdown,
  };
}

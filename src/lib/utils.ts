import type { Timestamp } from 'firebase/firestore';
import type { QuestionType, SessionStatus } from '../types';

function hashString(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function slugifySafe(value: string, maxLen = 32): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'x').slice(0, maxLen);
}

export function buildSessionId(examId: string, studentClass: string, studentName: string): string {
  const normName = studentName.trim().toLowerCase().replace(/\s+/g, ' ');
  const normClass = studentClass.trim().toUpperCase();
  const digest = hashString(`${examId}|${normClass}|${normName}`);
  const id = `${slugifySafe(examId, 32)}_${slugifySafe(normClass, 12)}_${slugifySafe(normName, 36)}_${digest}`;
  return id.slice(0, 120);
}

export function generateSafeId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  return `${slugifySafe(prefix, 20)}_${Date.now().toString(36)}_${rand}`.slice(0, 64);
}

export function generateStudentSecret(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const arr = new Uint8Array(28);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export function shuffleDeterministic<T>(items: T[], seedText: string): T[] {
  const result = [...items];
  let seed = 0;
  for (let i = 0; i < seedText.length; i++) {
    seed = (seed * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  const nextRand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatDateTimeId(ts?: Timestamp | null): string {
  if (!ts) return '-';
  try {
    const d = ts.toDate();
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(d);
  } catch {
    return '-';
  }
}

export function getQuestionTypeLabel(type: QuestionType): string {
  switch (type) {
    case 'pg':
      return 'Pilihan Ganda';
    case 'pg_kompleks':
      return 'Pilihan Ganda Kompleks';
    case 'benar_salah':
      return 'Benar / Salah';
  }
}

export function getSessionStatusLabel(status: SessionStatus): string {
  switch (status) {
    case 'in_progress':
      return 'Sedang Mengerjakan';
    case 'submitted':
      return 'Selesai';
    case 'timeout':
      return 'Waktu Habis';
    case 'kicked':
      return 'Dikeluarkan';
    case 'ended_by_teacher':
      return 'Diakhiri Pengawas';
  }
}

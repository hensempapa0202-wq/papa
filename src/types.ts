import type { Timestamp } from 'firebase/firestore';

export type QuestionType = 'pg' | 'pg_kompleks' | 'benar_salah';
export type KompleksScoringMode = 'all_or_nothing' | 'partial_proportional';
export type ExamStatus = 'draft' | 'active' | 'ended';
export type SessionStatus = 'in_progress' | 'submitted' | 'timeout' | 'kicked' | 'ended_by_teacher';
export type ActivityEvent =
  | 'entered'
  | 'answer_saved'
  | 'submitted'
  | 'timeout'
  | 'kicked'
  | 'reopened'
  | 'ended_by_teacher'
  | 'tab_blur';

export const DEFAULT_CLASSES = ['5A', '5B', '5C', '5D', '6A', '6B', '6C', '6D'];

export const DEFAULT_SCHOOL_SETTINGS: Omit<SchoolSettings, 'updatedAt'> = {
  schoolName: 'SD NEGERI 003 BATAM KOTA',
  academicYear: '2026/2027',
  examTitlePrefix: 'SAS ONLINE PAI',
  logoUrl: '',
  classes: DEFAULT_CLASSES,
};

export interface SchoolSettings {
  schoolName: string;
  academicYear: string;
  examTitlePrefix: string;
  logoUrl?: string | null;
  classes: string[];
  updatedAt?: Timestamp | null;
}

export interface QuestionOption {
  id: string;
  text: string;
}

export interface QuestionPublic {
  id: string;
  order: number;
  type: QuestionType;
  prompt: string;
  options: QuestionOption[];
  weight: number;
  updatedAt?: Timestamp | null;
}

export interface QuestionAnswerKey {
  id: string;
  type: QuestionType;
  correctAnswers: string[];
  weight: number;
  updatedAt?: Timestamp | null;
}

export interface QuestionFull extends QuestionPublic {
  correctAnswers: string[];
}

export interface Exam {
  id: string;
  title: string;
  subject: string;
  targetClasses: string[];
  examDate: string;
  startTime: string;
  durationMinutes: number;
  questionCount: number;
  instructions: string;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  kompleksScoringMode: KompleksScoringMode;
  status: ExamStatus;
  endedAt?: Timestamp | null;
  createdBy: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TypeBreakdown {
  earned: number;
  max: number;
  correct: number;
  total: number;
}

export type BreakdownByType = Record<QuestionType, TypeBreakdown>;

export interface ExamSession {
  id: string;
  examId: string;
  examTitle: string;
  studentName: string;
  studentClass: string;
  studentSecret: string;
  status: SessionStatus;
  startedAt?: Timestamp | null;
  lastActivityAt?: Timestamp | null;
  submittedAt?: Timestamp | null;
  kickedAt?: Timestamp | null;
  kickedReason?: string | null;
  reopenedAt?: Timestamp | null;
  answers: Record<string, string[]>;
  questionOrder: string[];
  currentIndex: number;
  score?: number | null;
  maxScore?: number | null;
  breakdownByType?: BreakdownByType | null;
  gradedAt?: Timestamp | null;
}

export interface ActivityLog {
  id: string;
  event: ActivityEvent;
  detail: string;
  actor: 'student' | 'teacher' | 'system';
  createdAt?: Timestamp | null;
}

export interface TeacherInvite {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'pengawas';
  createdAt?: Timestamp | null;
}

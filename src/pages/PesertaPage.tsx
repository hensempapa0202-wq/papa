import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  FileCheck2,
  ListChecks,
  Lock,
  Send,
  UserCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  buildSessionId,
  formatClock,
  formatDateTimeId,
  generateSafeId,
  generateStudentSecret,
  getQuestionTypeLabel,
  shuffleDeterministic,
} from '../lib/utils';
import type {
  ActivityEvent,
  Exam,
  ExamSession,
  QuestionPublic,
  SchoolSettings,
} from '../types';

interface PesertaPageProps {
  settings: SchoolSettings;
  onExamLockChange?: (locked: boolean) => void;
}

type StudentStage = 'login' | 'select_exam' | 'briefing' | 'taking' | 'locked' | 'completed';

const SECRET_STORAGE_PREFIX = 'sas_pai_secret_';
const STUDENT_PROFILE_KEY = 'sas_pai_student_profile';

export function PesertaPage({ settings, onExamLockChange }: PesertaPageProps) {
  const [studentName, setStudentName] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STUDENT_PROFILE_KEY);
      return saved ? JSON.parse(saved).name || '' : '';
    } catch {
      return '';
    }
  });
  const [studentClass, setStudentClass] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STUDENT_PROFILE_KEY);
      const parsed = saved ? JSON.parse(saved).kelas : '';
      return parsed || settings.classes[0] || '5A';
    } catch {
      return settings.classes[0] || '5A';
    }
  });

  const [stage, setStage] = useState<StudentStage>('login');
  const [activeExams, setActiveExams] = useState<Exam[]>([]);
  const [loadingExams, setLoadingExams] = useState(false);
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [questions, setQuestions] = useState<QuestionPublic[]>([]);
  const [session, setSession] = useState<ExamSession | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [uiError, setUiError] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [startingExam, setStartingExam] = useState(false);

  // Server clock synchronization
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const latestAnswersRef = useRef<Record<string, string[]>>({});
  const autoTimeoutTriggeredRef = useRef(false);

  useEffect(() => {
    if (!settings.classes.includes(studentClass) && settings.classes.length > 0) {
      setStudentClass(settings.classes[0]);
    }
  }, [settings.classes, studentClass]);

  useEffect(() => {
    onExamLockChange?.(stage === 'taking');
    return () => onExamLockChange?.(false);
  }, [stage, onExamLockChange]);

  // Sync server time offset once on mount
  useEffect(() => {
    let active = true;
    const syncTime = async () => {
      try {
        const t0 = Date.now();
        const res = await fetch('/api/time', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { serverTimeMs: number };
        const t1 = Date.now();
        const rtt = t1 - t0;
        if (active && typeof data.serverTimeMs === 'number') {
          setServerOffsetMs(data.serverTimeMs + Math.round(rtt / 2) - t1);
        }
      } catch {
        // Fallback ke waktu lokal jika /api/time tidak terjangkau
      }
    };
    void syncTime();
    return () => {
      active = false;
    };
  }, []);

  // Load active exams when entering select_exam
  useEffect(() => {
    if (stage !== 'select_exam') return;
    setLoadingExams(true);
    const q = query(
      collection(db, 'exams'),
      where('status', '==', 'active'),
      limit(30)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Exam[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Exam, 'id'>),
        }));
        const filtered = list.filter(
          (ex) =>
            Array.isArray(ex.targetClasses) &&
            ex.targetClasses.includes(studentClass)
        );
        setActiveExams(filtered);
        setLoadingExams(false);
      },
      (error) => {
        setLoadingExams(false);
        handleFirestoreError(error, OperationType.LIST, 'exams');
      }
    );
    return unsub;
  }, [stage, studentClass]);

  const appendStudentLog = useCallback(
    async (sessionId: string, event: ActivityEvent, detail: string) => {
      try {
        const logId = generateSafeId('log');
        await setDoc(doc(db, 'sessions', sessionId, 'logs', logId), {
          event,
          detail: detail.slice(0, 300),
          actor: 'student',
          createdAt: serverTimestamp(),
        });
      } catch {
        // Abaikan kegagalan log minor saat status berubah
      }
    },
    []
  );

  // Real-time listener on selected exam (detects if teacher ends exam globally)
  useEffect(() => {
    if (!selectedExam?.id || (stage !== 'taking' && stage !== 'briefing')) return;
    const unsub = onSnapshot(
      doc(db, 'exams', selectedExam.id),
      (snap) => {
        if (!snap.exists()) {
          setStage('locked');
          return;
        }
        const data = snap.data() as Omit<Exam, 'id'>;
        setSelectedExam({ id: snap.id, ...data });
        if (data.status !== 'active' && stage === 'taking') {
          setStage('completed');
        }
      },
      () => {
        // Jika exam berakhir, aturan keamanan menolak akses non-guru; langsung akhiri sesi di tampilan peserta
        if (stage === 'taking') {
          setStage('completed');
        }
      }
    );
    return unsub;
  }, [selectedExam?.id, stage]);

  // Real-time listener on student session (detects kick, reopen, teacher end, and score updates)
  useEffect(() => {
    if (!session?.id) return;
    const unsub = onSnapshot(
      doc(db, 'sessions', session.id),
      (snap) => {
        if (!snap.exists()) return;
        const nextSession: ExamSession = {
          id: snap.id,
          ...(snap.data() as Omit<ExamSession, 'id'>),
        };
        setSession(nextSession);

        if (nextSession.status === 'kicked') {
          setStage('locked');
        } else if (
          nextSession.status === 'submitted' ||
          nextSession.status === 'timeout' ||
          nextSession.status === 'ended_by_teacher'
        ) {
          setStage('completed');
        } else if (nextSession.status === 'in_progress' && stage === 'locked') {
          // Guru membuka kembali akses peserta!
          setAnswers(nextSession.answers || {});
          latestAnswersRef.current = nextSession.answers || {};
          setCurrentIndex(nextSession.currentIndex || 0);
          setStage('taking');
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `sessions/${session.id}`);
      }
    );
    return unsub;
  }, [session?.id, stage]);

  // Track tab blur during active exam
  useEffect(() => {
    if (stage !== 'taking' || !session?.id) return;
    const onVisibilityChange = () => {
      if (document.hidden && session.id) {
        void appendStudentLog(
          session.id,
          'tab_blur',
          'Peserta berpindah jendela atau meminimalkan layar.'
        );
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [stage, session?.id, appendStudentLog]);

  const flushAnswersToFirestore = useCallback(
    async (
      targetSession: ExamSession,
      nextAnswers: Record<string, string[]>,
      nextIndex: number
    ) => {
      if (targetSession.status !== 'in_progress') return;
      setSavingState('saving');
      try {
        await updateDoc(doc(db, 'sessions', targetSession.id), {
          answers: nextAnswers,
          currentIndex: nextIndex,
          lastActivityAt: serverTimestamp(),
        });
        setSavingState('saved');
      } catch (error) {
        setSavingState('error');
        // Jika ditolak karena dikeluarkan/ujian berakhir, listener onSnapshot akan mengunci tampilan
        console.error('Gagal menyimpan jawaban otomatis:', error);
      }
    },
    []
  );

  const finalizeExamSession = useCallback(
    async (finalStatus: 'submitted' | 'timeout') => {
      if (!session || session.status !== 'in_progress') return;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSubmitting(true);
      try {
        await appendStudentLog(
          session.id,
          finalStatus,
          finalStatus === 'timeout'
            ? 'Waktu pengerjaan habis, ujian dikumpulkan otomatis.'
            : 'Peserta menekan tombol selesai dan mengumpulkan ujian.'
        );
        await updateDoc(doc(db, 'sessions', session.id), {
          answers: latestAnswersRef.current,
          currentIndex,
          status: finalStatus,
          submittedAt: serverTimestamp(),
          lastActivityAt: serverTimestamp(),
        });
        setConfirmSubmitOpen(false);
        setStage('completed');
      } catch (error) {
        setUiError(
          'Pengumpulan ditolak karena sesi telah dikunci atau ujian sudah diakhiri pengawas.'
        );
        console.error(error);
      } finally {
        setSubmitting(false);
      }
    },
    [session, currentIndex, appendStudentLog]
  );

  // Countdown timer effect
  useEffect(() => {
    if (stage !== 'taking' || !session?.startedAt || !selectedExam) {
      setRemainingMs(null);
      return;
    }
    autoTimeoutTriggeredRef.current = false;

    const startMs = session.startedAt.toMillis();
    const deadlineMs = startMs + selectedExam.durationMinutes * 60 * 1000;

    const tick = () => {
      const serverNow = Date.now() + serverOffsetMs;
      const diff = Math.max(0, deadlineMs - serverNow);
      setRemainingMs(diff);
      if (diff <= 0 && !autoTimeoutTriggeredRef.current) {
        autoTimeoutTriggeredRef.current = true;
        void finalizeExamSession('timeout');
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [stage, session?.startedAt, selectedExam, serverOffsetMs, finalizeExamSession]);

  const handleStudentLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = studentName.trim().replace(/\s+/g, ' ');
    if (trimmed.length < 2) {
      setUiError('Masukkan nama lengkap minimal 2 huruf.');
      return;
    }
    if (!studentClass) {
      setUiError('Pilih kelas terlebih dahulu.');
      return;
    }
    setUiError(null);
    setStudentName(trimmed);
    try {
      localStorage.setItem(
        STUDENT_PROFILE_KEY,
        JSON.stringify({ name: trimmed, kelas: studentClass })
      );
    } catch {
      // Abaikan jika storage terbatas
    }
    setStage('select_exam');
  };

  const handleSelectExam = (exam: Exam) => {
    setUiError(null);
    setSelectedExam(exam);
    setStage('briefing');
  };

  const handleStartOrResumeExam = async () => {
    if (!selectedExam) return;
    setUiError(null);
    setStartingExam(true);

    try {
      // 1. Cek status ujian terkini dari server
      const examSnap = await getDoc(doc(db, 'exams', selectedExam.id));
      if (!examSnap.exists() || examSnap.data().status !== 'active') {
        setUiError('Maaf, ujian ini sudah berakhir atau belum dibuka oleh pengawas.');
        setStartingExam(false);
        return;
      }

      // 2. Ambil daftar soal publik (tanpa kunci jawaban!)
      const qSnap = await getDocs(
        query(collection(db, 'exams', selectedExam.id, 'questions'), limit(200))
      );
      const loadedQuestions: QuestionPublic[] = qSnap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<QuestionPublic, 'id'>),
        }))
        .sort((a, b) => a.order - b.order);

      if (loadedQuestions.length === 0) {
        setUiError('Soal untuk ujian ini belum tersedia. Hubungi pengawas.');
        setStartingExam(false);
        return;
      }

      const sessionId = buildSessionId(selectedExam.id, studentClass, studentName);
      const sessionRef = doc(db, 'sessions', sessionId);
      const existingSnap = await getDoc(sessionRef);

      let secret = '';
      try {
        secret = localStorage.getItem(`${SECRET_STORAGE_PREFIX}${sessionId}`) || '';
      } catch {
        secret = '';
      }

      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as Omit<ExamSession, 'id'>;
        const existingSession: ExamSession = { id: existingSnap.id, ...existingData };

        setQuestions(loadedQuestions);
        setSession(existingSession);

        if (existingSession.status === 'kicked') {
          setStage('locked');
          setStartingExam(false);
          return;
        }
        if (
          existingSession.status === 'submitted' ||
          existingSession.status === 'timeout' ||
          existingSession.status === 'ended_by_teacher'
        ) {
          setStage('completed');
          setStartingExam(false);
          return;
        }

        // Sesi masih in_progress
        if (secret && secret !== existingSession.studentSecret) {
          setUiError(
            'Sesi ujian atas nama dan kelas ini sudah aktif di perangkat lain. Hubungi pengawas jika Anda berpindah perangkat.'
          );
          setStartingExam(false);
          return;
        }
        if (!secret) {
          // Jika siswa membuka di browser yang tidak memiliki token lokal, cek apakah diizinkan lanjut
          try {
            localStorage.setItem(
              `${SECRET_STORAGE_PREFIX}${sessionId}`,
              existingSession.studentSecret
            );
          } catch {
            // ignore
          }
        }

        setAnswers(existingSession.answers || {});
        latestAnswersRef.current = existingSession.answers || {};
        setCurrentIndex(
          Math.min(existingSession.currentIndex || 0, loadedQuestions.length - 1)
        );
        await appendStudentLog(
          sessionId,
          'entered',
          'Peserta melanjutkan sesi ujian yang sedang berjalan.'
        );
        setStage('taking');
      } else {
        // Buat satu sesi ujian baru
        const newSecret = generateStudentSecret();
        try {
          localStorage.setItem(`${SECRET_STORAGE_PREFIX}${sessionId}`, newSecret);
        } catch {
          // ignore
        }

        const baseIds = loadedQuestions.map((q) => q.id);
        const questionOrder = selectedExam.shuffleQuestions
          ? shuffleDeterministic(baseIds, sessionId)
          : baseIds;

        const payload = {
          examId: selectedExam.id,
          examTitle: selectedExam.title,
          studentName,
          studentClass,
          studentSecret: newSecret,
          status: 'in_progress' as const,
          startedAt: serverTimestamp(),
          lastActivityAt: serverTimestamp(),
          submittedAt: null,
          kickedAt: null,
          kickedReason: null,
          reopenedAt: null,
          answers: {},
          questionOrder,
          currentIndex: 0,
          score: null,
          maxScore: null,
          breakdownByType: null,
          gradedAt: null,
        };

        await setDoc(sessionRef, payload);
        const freshSnap = await getDoc(sessionRef);
        const createdSession: ExamSession = {
          id: freshSnap.id,
          ...(freshSnap.data() as Omit<ExamSession, 'id'>),
        };

        await appendStudentLog(
          sessionId,
          'entered',
          `Peserta masuk ujian dari kelas ${studentClass}.`
        );

        setQuestions(loadedQuestions);
        setSession(createdSession);
        setAnswers({});
        latestAnswersRef.current = {};
        setCurrentIndex(0);
        setStage('taking');
      }
    } catch (error) {
      setUiError(
        'Tidak dapat memulai ujian saat ini. Pastikan ujian masih aktif dan koneksi internet stabil.'
      );
      console.error(error);
    } finally {
      setStartingExam(false);
    }
  };

  // Ordered questions & options based on session settings
  const orderedQuestions = useMemo(() => {
    if (!questions.length) return [];
    const map = new Map(questions.map((q) => [q.id, q]));
    const orderIds =
      session?.questionOrder && session.questionOrder.length > 0
        ? session.questionOrder
        : questions.map((q) => q.id);

    const arranged: QuestionPublic[] = [];
    for (const id of orderIds) {
      const found = map.get(id);
      if (found) arranged.push(found);
    }
    for (const q of questions) {
      if (!orderIds.includes(q.id)) arranged.push(q);
    }

    return arranged.map((q) => {
      if (selectedExam?.shuffleOptions && q.type !== 'benar_salah') {
        return {
          ...q,
          options: shuffleDeterministic(q.options, `${session?.id || 's'}_${q.id}`),
        };
      }
      return q;
    });
  }, [questions, session?.questionOrder, session?.id, selectedExam?.shuffleOptions]);

  const currentQuestion = orderedQuestions[currentIndex] || null;

  const answeredCount = useMemo(() => {
    return orderedQuestions.filter((q) => (answers[q.id] || []).length > 0).length;
  }, [orderedQuestions, answers]);

  const handleSelectAnswer = (question: QuestionPublic, optionId: string) => {
    if (!session || session.status !== 'in_progress') return;
    const prevList = answers[question.id] || [];
    let nextList: string[];

    if (question.type === 'pg_kompleks') {
      nextList = prevList.includes(optionId)
        ? prevList.filter((id) => id !== optionId)
        : [...prevList, optionId];
    } else {
      nextList = [optionId];
    }

    const nextAnswers = { ...answers, [question.id]: nextList };
    setAnswers(nextAnswers);
    latestAnswersRef.current = nextAnswers;

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushAnswersToFirestore(session, nextAnswers, currentIndex);
    }, 350);
  };

  const handleGoToQuestion = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= orderedQuestions.length) return;
    setCurrentIndex(nextIdx);
    if (session && session.status === 'in_progress') {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      void flushAnswersToFirestore(session, latestAnswersRef.current, nextIdx);
    }
  };

  // --- RENDER: STAGE 1 - LOGIN SISWA ---
  if (stage === 'login') {
    return (
      <main className="max-w-xl mx-auto px-4 py-8 sm:py-12">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="h-2 bg-gradient-to-r from-[#0B2447] via-[#133463] to-[#D4AF37]" />
          <div className="p-6 sm:p-8">
            <div className="mb-6">
              <p className="text-xs font-semibold text-[#B48A1E] tracking-wide mb-1">
                {settings.examTitlePrefix} · Tahun Pelajaran {settings.academicYear}
              </p>
              <h1 className="text-xl sm:text-2xl font-bold text-[#0B2447] leading-snug">
                Masuk Ruang Ujian Peserta
              </h1>
              <p className="text-sm text-slate-600 mt-1.5">
                {settings.schoolName}. Isi nama lengkap dan pilih kelas Anda dengan benar sebelum memilih ujian.
              </p>
            </div>

            {uiError && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{uiError}</span>
              </div>
            )}

            <form onSubmit={handleStudentLoginSubmit} className="space-y-5">
              <div>
                <label
                  htmlFor="student-name"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Nama Lengkap Peserta
                </label>
                <input
                  id="student-name"
                  type="text"
                  required
                  maxLength={100}
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="Contoh: Ahmad Fauzan"
                  className="w-full px-3.5 py-3 rounded-lg border border-slate-300 text-slate-900 text-base focus:outline-none focus:border-[#0B2447] focus:ring-2 focus:ring-[#0B2447]/15"
                />
              </div>

              <div>
                <label
                  htmlFor="student-class"
                  className="block text-sm font-semibold text-slate-800 mb-1.5"
                >
                  Pilih Kelas
                </label>
                <select
                  id="student-class"
                  value={studentClass}
                  onChange={(e) => setStudentClass(e.target.value)}
                  className="w-full px-3.5 py-3 rounded-lg border border-slate-300 bg-white text-slate-900 text-base focus:outline-none focus:border-[#0B2447] focus:ring-2 focus:ring-[#0B2447]/15"
                >
                  {settings.classes.map((cls) => (
                    <option key={cls} value={cls}>
                      Kelas {cls}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                className="w-full py-3.5 px-5 rounded-lg bg-[#0B2447] text-white font-semibold text-base hover:bg-[#133463] transition-colors flex items-center justify-center gap-2 cursor-pointer min-h-[48px]"
              >
                <UserCheck className="w-5 h-5" />
                Lanjut Pilih Ujian
              </button>
            </form>
          </div>
        </div>
      </main>
    );
  }

  // --- RENDER: STAGE 2 - PILIH UJIAN ---
  if (stage === 'select_exam') {
    return (
      <main className="max-w-3xl mx-auto px-4 py-8">
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#B48A1E]">Identitas Peserta</p>
            <h1 className="text-lg sm:text-xl font-bold text-[#0B2447] mt-0.5">
              {studentName} · Kelas {studentClass}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setStage('login')}
            className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 cursor-pointer"
          >
            Ubah Nama / Kelas
          </button>
        </div>

        <h2 className="text-base font-bold text-slate-900 mb-3">
          Daftar Ujian Aktif untuk Kelas {studentClass}
        </h2>

        {loadingExams ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            Memuat daftar ujian yang tersedia...
          </div>
        ) : activeExams.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <BookOpen className="w-9 h-9 text-slate-400 mx-auto mb-3" />
            <p className="font-semibold text-slate-800">
              Belum ada ujian yang dibuka untuk Kelas {studentClass}
            </p>
            <p className="text-sm text-slate-500 mt-1">
              Tunggu pengawas mengaktifkan paket ujian, halaman ini akan diperbarui otomatis.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {activeExams.map((exam) => (
              <div
                key={exam.id}
                className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-[#0B2447]/40 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                    <span className="font-semibold text-[#0B2447]">{exam.subject}</span>
                    <span aria-hidden="true">·</span>
                    <span>Tanggal {exam.examDate}</span>
                    <span aria-hidden="true">·</span>
                    <span>Pukul {exam.startTime}</span>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">{exam.title}</h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 mt-2">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#B48A1E]" />
                      Durasi {exam.durationMinutes} menit
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <ListChecks className="w-3.5 h-3.5 text-[#0B2447]" />
                      {exam.questionCount} soal
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectExam(exam)}
                  className="px-5 py-3 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] transition-colors shrink-0 cursor-pointer min-h-[44px]"
                >
                  Pilih Ujian
                </button>
              </div>
            ))}
          </div>
        )}
      </main>
    );
  }

  // --- RENDER: STAGE 3 - PETUNJUK & MULAI UJIAN ---
  if (stage === 'briefing' && selectedExam) {
    return (
      <main className="max-w-2xl mx-auto px-4 py-8">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="h-2 bg-gradient-to-r from-[#0B2447] to-[#D4AF37]" />
          <div className="p-6 sm:p-8">
            <button
              type="button"
              onClick={() => setStage('select_exam')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#0B2447] mb-5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Kembali ke Daftar Ujian
            </button>

            <p className="text-xs font-semibold text-[#B48A1E] mb-1">
              {selectedExam.subject} · Kelas {studentClass}
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-[#0B2447]">
              {selectedExam.title}
            </h1>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-6 p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <p className="text-xs text-slate-500">Peserta</p>
                <p className="text-sm font-semibold text-slate-900 truncate">{studentName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Durasi Ujian</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">
                  {selectedExam.durationMinutes} Menit
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Jumlah Soal</p>
                <p className="text-sm font-semibold text-slate-900 tabular-nums">
                  {selectedExam.questionCount} Soal
                </p>
              </div>
            </div>

            <div className="mb-6">
              <h2 className="text-sm font-bold text-slate-900 mb-2">Petunjuk Pengerjaan</h2>
              <div className="p-4 rounded-lg bg-amber-50/60 border border-amber-200/80 text-sm text-slate-700 whitespace-pre-line leading-relaxed">
                {selectedExam.instructions ||
                  '1. Bacalah basmalah dan doa sebelum mengerjakan.\n2. Kerjakan soal dengan jujur dan teliti.\n3. Jawaban tersimpan otomatis setiap kali Anda memilih jawaban.\n4. Waktu berjalan mundur secara otomatis dan ujian akan dikumpulkan saat waktu habis.'}
              </div>
            </div>

            {uiError && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{uiError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={startingExam}
              onClick={handleStartOrResumeExam}
              className="w-full py-3.5 px-6 rounded-lg bg-[#0B2447] text-white font-bold text-base hover:bg-[#133463] disabled:opacity-60 transition-colors cursor-pointer min-h-[48px]"
            >
              {startingExam ? 'Menyiapkan Soal Ujian...' : 'Mulai Ujian Sekarang'}
            </button>
          </div>
        </div>
      </main>
    );
  }

  // --- RENDER: STAGE 4 - TERKUNCI / DIKELUARKAN ---
  if (stage === 'locked') {
    return (
      <main className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-red-200 rounded-xl p-6 sm:p-8 text-center shadow-sm">
          <div className="w-14 h-14 rounded-full bg-red-50 border border-red-200 flex items-center justify-center text-red-700 mx-auto mb-4">
            <Ban className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">
            Sesi Ujian Dikunci oleh Pengawas
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed mb-5">
            Akses pengerjaan ujian Anda telah dihentikan sementara oleh pengawas. Jawaban Anda yang sudah masuk tetap tersimpan aman.
          </p>

          <div className="text-left bg-slate-50 border border-slate-200 rounded-lg p-4 text-sm space-y-2 mb-6">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Peserta</span>
              <span className="font-semibold text-slate-900">
                {studentName} ({studentClass})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Waktu Dikeluarkan</span>
              <span className="font-mono text-xs text-slate-800">
                {formatDateTimeId(session?.kickedAt)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block mb-0.5">Alasan Pengawas:</span>
              <p className="font-medium text-red-800">
                {session?.kickedReason || 'Dikeluarkan oleh pengawas ruang ujian.'}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Jika pengawas membuka kembali akses Anda, halaman ini akan otomatis kembali ke soal ujian.
          </p>
        </div>
      </main>
    );
  }

  // --- RENDER: STAGE 5 - SELESAI ---
  if (stage === 'completed') {
    const bd = session?.breakdownByType;
    const isGraded = typeof session?.score === 'number' && session?.gradedAt != null;

    return (
      <main className="max-w-2xl mx-auto px-4 py-8 sm:py-10">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="h-2 bg-gradient-to-r from-emerald-600 via-[#0B2447] to-[#D4AF37]" />
          <div className="p-6 sm:p-8">
            <div className="flex items-start gap-4 mb-6">
              <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-[#0B2447]">
                  Ujian Telah Selesai
                </h1>
                <p className="text-sm text-slate-600 mt-1">
                  Jawaban Anda telah dikumpulkan dan tidak dapat diubah lagi.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm mb-6">
              <div>
                <p className="text-xs text-slate-500">Nama Peserta</p>
                <p className="font-semibold text-slate-900">{session?.studentName || studentName}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Kelas</p>
                <p className="font-semibold text-slate-900">Kelas {session?.studentClass || studentClass}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Paket Ujian</p>
                <p className="font-semibold text-slate-900">{session?.examTitle || selectedExam?.title}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Waktu Dikumpulkan</p>
                <p className="font-mono text-xs text-slate-800 mt-0.5">
                  {formatDateTimeId(session?.submittedAt || session?.lastActivityAt)}
                </p>
              </div>
            </div>

            {isGraded ? (
              <div className="border border-slate-200 rounded-xl p-5 mb-6">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Nilai Akhir</p>
                    <p className="text-3xl font-bold text-[#0B2447] font-mono tabular-nums mt-0.5">
                      {session?.score}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-slate-500">Skor Terkumpul</p>
                    <p className="text-sm font-semibold text-slate-800 tabular-nums">
                      {Math.round((bd ? (bd.pg.earned + bd.pg_kompleks.earned + bd.benar_salah.earned) : 0) * 100) / 100} / {session?.maxScore || 0} poin
                    </p>
                  </div>
                </div>

                {bd && (
                  <div className="mt-4 space-y-2.5">
                    <p className="text-xs font-bold text-slate-700">Rekap Per Jenis Soal</p>
                    {bd.pg.total > 0 && (
                      <div className="flex items-center justify-between text-sm py-1.5 border-b border-slate-100">
                        <span className="text-slate-700">Pilihan Ganda Biasa</span>
                        <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                          Benar {bd.pg.correct}/{bd.pg.total} · {bd.pg.earned}/{bd.pg.max} poin
                        </span>
                      </div>
                    )}
                    {bd.pg_kompleks.total > 0 && (
                      <div className="flex items-center justify-between text-sm py-1.5 border-b border-slate-100">
                        <span className="text-slate-700">Pilihan Ganda Kompleks</span>
                        <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                          Tepat {bd.pg_kompleks.correct}/{bd.pg_kompleks.total} · {bd.pg_kompleks.earned}/{bd.pg_kompleks.max} poin
                        </span>
                      </div>
                    )}
                    {bd.benar_salah.total > 0 && (
                      <div className="flex items-center justify-between text-sm py-1.5">
                        <span className="text-slate-700">Benar / Salah</span>
                        <span className="font-mono text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                          Benar {bd.benar_salah.correct}/{bd.benar_salah.total} · {bd.benar_salah.earned}/{bd.benar_salah.max} poin
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900 mb-6 flex items-start gap-2.5">
                <FileCheck2 className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
                <span>
                  Jawaban Anda telah tercatat di sistem. Nilai akhir akan otomatis tampil di layar ini segera setelah diproses oleh pengawas ujian.
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setSession(null);
                setSelectedExam(null);
                setQuestions([]);
                setStage('select_exam');
              }}
              className="w-full py-3 px-4 rounded-lg border border-slate-300 text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Kembali ke Daftar Ujian
            </button>
          </div>
        </div>
      </main>
    );
  }

  // --- RENDER: STAGE 6 - MENGERJAKAN SOAL ---
  const selectedIds = currentQuestion ? answers[currentQuestion.id] || [] : [];
  const isUrgentTime = remainingMs !== null && remainingMs <= 5 * 60 * 1000;

  return (
    <main className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-6">
      {/* Status bar ringkas: identitas + penghitung waktu mundur */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 mb-4 flex flex-wrap items-center justify-between gap-3 sticky top-2 z-20 shadow-sm">
        <div className="min-w-0">
          <p className="text-xs text-slate-500 truncate">
            {studentName} · Kelas {studentClass}
          </p>
          <p className="text-sm font-bold text-[#0B2447] truncate">
            {selectedExam?.title}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs text-slate-500 hidden sm:inline">
            {savingState === 'saving'
              ? 'Menyimpan...'
              : savingState === 'saved'
              ? 'Tersimpan otomatis'
              : savingState === 'error'
              ? 'Gagal simpan, coba lagi'
              : `${answeredCount}/${orderedQuestions.length} dijawab`}
          </span>

          <div
            className={`px-3.5 py-1.5 rounded-lg border font-mono text-sm sm:text-base font-bold tabular-nums flex items-center gap-1.5 ${
              isUrgentTime
                ? 'bg-red-50 border-red-300 text-red-700'
                : 'bg-[#0B2447] border-[#0B2447] text-amber-300'
            }`}
            aria-label="Sisa waktu ujian"
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>{remainingMs !== null ? formatClock(remainingMs) : '--:--'}</span>
          </div>
        </div>
      </div>

      {uiError && (
        <div className="mb-4 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{uiError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Kolom Soal Aktif */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-7 shadow-sm">
          {currentQuestion ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-200">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-bold text-[#0B2447] tabular-nums">
                    Soal {currentIndex + 1} dari {orderedQuestions.length}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="text-slate-600 font-medium">
                    {getQuestionTypeLabel(currentQuestion.type)}
                  </span>
                </div>
                <span className="text-xs text-slate-500 tabular-nums">
                  Bobot {currentQuestion.weight}
                </span>
              </div>

              <div className="text-base sm:text-lg text-slate-900 font-medium leading-relaxed whitespace-pre-line mb-6">
                {currentQuestion.prompt}
              </div>

              {currentQuestion.type === 'pg_kompleks' && (
                <p className="text-xs font-semibold text-[#B48A1E] mb-3">
                  Petunjuk: Anda dapat memilih lebih dari satu jawaban yang benar.
                </p>
              )}

              <div className="space-y-3">
                {currentQuestion.options.map((opt, optIdx) => {
                  const isSelected = selectedIds.includes(opt.id);
                  const letterLabel =
                    currentQuestion.type === 'benar_salah'
                      ? ''
                      : String.fromCharCode(65 + optIdx);

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectAnswer(currentQuestion, opt.id)}
                      className={`w-full text-left p-4 rounded-xl border transition-colors flex items-start gap-3.5 cursor-pointer min-h-[52px] ${
                        isSelected
                          ? 'bg-[#0B2447]/5 border-[#0B2447] ring-1 ring-[#0B2447]'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/70'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 mt-0.5 shrink-0 flex items-center justify-center border text-xs font-bold ${
                          currentQuestion.type === 'pg_kompleks'
                            ? 'rounded-md'
                            : 'rounded-full'
                        } ${
                          isSelected
                            ? 'bg-[#0B2447] border-[#0B2447] text-white'
                            : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {isSelected ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          letterLabel || (opt.id === 'Benar' ? 'B' : 'S')
                        )}
                      </span>
                      <span className="text-sm sm:text-base text-slate-900 leading-snug pt-0.5">
                        {opt.text}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Navigasi Sebelumnya / Berikutnya / Selesai */}
              <div className="mt-8 pt-5 border-t border-slate-200 flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => handleGoToQuestion(currentIndex - 1)}
                  className="px-4 py-3 rounded-lg border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2 cursor-pointer min-h-[44px]"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Sebelumnya
                </button>

                {currentIndex < orderedQuestions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => handleGoToQuestion(currentIndex + 1)}
                    className="px-5 py-3 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] inline-flex items-center gap-2 cursor-pointer min-h-[44px]"
                  >
                    Berikutnya
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="px-5 py-3 rounded-lg bg-[#D4AF37] text-[#0B2447] text-sm font-bold hover:bg-amber-300 inline-flex items-center gap-2 cursor-pointer min-h-[44px]"
                  >
                    <Send className="w-4 h-4" />
                    Selesai & Kumpulkan
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">Memuat soal...</p>
          )}
        </section>

        {/* Panel Navigasi Nomor Soal */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-[#0B2447]">Daftar Nomor Soal</h2>
            <span className="text-xs font-medium text-slate-600 tabular-nums">
              {answeredCount}/{orderedQuestions.length} terjawab
            </span>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-5 gap-2 mb-4">
            {orderedQuestions.map((q, idx) => {
              const isAnswered = (answers[q.id] || []).length > 0;
              const isCurrent = idx === currentIndex;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => handleGoToQuestion(idx)}
                  aria-label={`Soal ${idx + 1}, ${isAnswered ? 'sudah dijawab' : 'belum dijawab'}`}
                  className={`h-11 rounded-lg border text-sm font-bold tabular-nums transition-colors flex flex-col items-center justify-center cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0B2447] border-[#0B2447] text-white ring-2 ring-[#D4AF37]'
                      : isAnswered
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-900 hover:bg-emerald-100'
                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>{idx + 1}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5 text-xs text-slate-600 border-t border-slate-200 pt-3 mb-4">
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded bg-emerald-50 border border-emerald-400 inline-block shrink-0" />
              <span>Sudah dijawab ({answeredCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded bg-slate-50 border border-slate-300 inline-block shrink-0" />
              <span>Belum dijawab ({orderedQuestions.length - answeredCount})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded bg-[#0B2447] border border-[#0B2447] inline-block shrink-0" />
              <span>Soal sedang dibuka</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setConfirmSubmitOpen(true)}
            className="w-full py-3 px-4 rounded-lg bg-[#D4AF37] text-[#0B2447] text-sm font-bold hover:bg-amber-300 transition-colors flex items-center justify-center gap-2 cursor-pointer min-h-[44px]"
          >
            <Lock className="w-4 h-4" />
            Selesai & Kumpulkan Ujian
          </button>
        </aside>
      </div>

      {/* Modal Konfirmasi Pengumpulan */}
      {confirmSubmitOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-lg">
            <h2 id="submit-modal-title" className="text-lg font-bold text-[#0B2447] mb-2">
              Konfirmasi Pengumpulan Ujian
            </h2>
            <p className="text-sm text-slate-600 mb-4 leading-relaxed">
              Setelah ujian dikumpulkan, Anda tidak dapat kembali atau mengubah jawaban. Pastikan seluruh jawaban sudah diperiksa.
            </p>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-sm space-y-1.5 mb-5">
              <div className="flex justify-between">
                <span className="text-slate-600">Total Soal</span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {orderedQuestions.length} soal
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Sudah Dijawab</span>
                <span className="font-bold text-emerald-700 tabular-nums">
                  {answeredCount} soal
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Belum Dijawab</span>
                <span className="font-bold text-amber-700 tabular-nums">
                  {orderedQuestions.length - answeredCount} soal
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void finalizeExamSession('submitted')}
                className="px-5 py-2.5 rounded-lg bg-[#0B2447] text-white text-sm font-bold hover:bg-[#133463] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Mengumpulkan...' : 'Ya, Kumpulkan Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

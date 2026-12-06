import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Ban,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  HelpCircle,
  KeyRound,
  LogOut,
  MailCheck,
  Play,
  Plus,
  PowerOff,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { QuestionManager } from '../components/QuestionManager';
import { SessionDetailModal } from '../components/SessionDetailModal';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import { exportSessionsToExcel } from '../lib/excel';
import { gradeSessionAnswers } from '../lib/grading';
import { formatDateTimeId, generateSafeId, getSessionStatusLabel } from '../lib/utils';
import {
  DEFAULT_CLASSES,
  type Exam,
  type ExamSession,
  type ExamStatus,
  type KompleksScoringMode,
  type QuestionAnswerKey,
  type SchoolSettings,
  type TeacherInvite,
} from '../types';

interface PengawasPageProps {
  settings: SchoolSettings;
}

type TeacherTab = 'monitoring' | 'exams' | 'settings';

const OWNER_ADMIN_EMAILS = ['hensempapa.0202@gmail.com', 'hemsempapa.0202@gmail.com'];

export function PengawasPage({ settings }: PengawasPageProps) {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAuthorizedTeacher, setIsAuthorizedTeacher] = useState<boolean | null>(null);
  const [checkingRole, setCheckingRole] = useState(false);

  // Login form state
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<TeacherTab>('monitoring');
  const [exams, setExams] = useState<Exam[]>([]);
  const [sessions, setSessions] = useState<ExamSession[]>([]);
  const [teacherInvites, setTeacherInvites] = useState<TeacherInvite[]>([]);

  // Monitoring filters
  const [selectedExamFilter, setSelectedExamFilter] = useState<string>('ALL');
  const [searchName, setSearchName] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');

  // Modals
  const [kickTarget, setKickTarget] = useState<ExamSession | null>(null);
  const [kickReason, setKickReason] = useState('');
  const [kickSubmitting, setKickSubmitting] = useState(false);
  const [detailSession, setDetailSession] = useState<ExamSession | null>(null);
  const [endExamConfirm, setEndExamConfirm] = useState<Exam | null>(null);
  const [endingExam, setEndingExam] = useState(false);

  // Exam builder state
  const [managingQuestionsExam, setManagingQuestionsExam] = useState<Exam | null>(null);
  const [examFormOpen, setExamFormOpen] = useState(false);
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [examTitle, setExamTitle] = useState('');
  const [examSubject, setExamSubject] = useState('Pendidikan Agama Islam');
  const [examTargetClasses, setExamTargetClasses] = useState<string[]>(settings.classes);
  const [examDate, setExamDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [examStartTime, setExamStartTime] = useState('08:00');
  const [examDuration, setExamDuration] = useState(60);
  const [examQuestionCount, setExamQuestionCount] = useState(20);
  const [examInstructions, setExamInstructions] = useState(
    '1. Bacalah basmalah sebelum mulai mengerjakan.\n2. Jawablah setiap soal dengan teliti dan jujur.\n3. Jawaban tersimpan otomatis di sistem.'
  );
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [kompleksScoringMode, setKompleksScoringMode] =
    useState<KompleksScoringMode>('partial_proportional');
  const [savingExam, setSavingExam] = useState(false);

  // Settings state
  const [schoolNameInput, setSchoolNameInput] = useState(settings.schoolName);
  const [academicYearInput, setAcademicYearInput] = useState(settings.academicYear);
  const [prefixInput, setPrefixInput] = useState(settings.examTitlePrefix);
  const [logoUrlInput, setLogoUrlInput] = useState(settings.logoUrl || '');
  const [classesInput, setClassesInput] = useState<string[]>(settings.classes);
  const [newClassInput, setNewClassInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState<string | null>(null);

  // Teacher invite state
  const [newTeacherEmail, setNewTeacherEmail] = useState('');
  const [newTeacherName, setNewTeacherName] = useState('');
  const [addingTeacher, setAddingTeacher] = useState(false);

  const answerKeyCacheRef = useRef<Map<string, QuestionAnswerKey[]>>(new Map());
  const gradingInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSchoolNameInput(settings.schoolName);
    setAcademicYearInput(settings.academicYear);
    setPrefixInput(settings.examTitlePrefix);
    setLogoUrlInput(settings.logoUrl || '');
    setClassesInput(settings.classes);
  }, [settings]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Verify teacher authorization once authenticated
  useEffect(() => {
    if (!authReady) return;
    if (!authUser) {
      setIsAuthorizedTeacher(null);
      return;
    }
    if (!authUser.emailVerified) {
      setIsAuthorizedTeacher(false);
      return;
    }

    let active = true;
    const verifyRole = async () => {
      setCheckingRole(true);
      try {
        const email = (authUser.email || '').toLowerCase();
        if (OWNER_ADMIN_EMAILS.includes(email)) {
          if (active) setIsAuthorizedTeacher(true);
          return;
        }
        const [tDoc, eDoc] = await Promise.all([
          getDoc(doc(db, 'teachers', authUser.uid)),
          email ? getDoc(doc(db, 'teacherEmails', email)) : Promise.resolve(null),
        ]);
        const allowed = Boolean(tDoc.exists() || eDoc?.exists());
        if (active) setIsAuthorizedTeacher(allowed);
      } catch {
        if (active) setIsAuthorizedTeacher(false);
      } finally {
        if (active) setCheckingRole(false);
      }
    };
    void verifyRole();
    return () => {
      active = false;
    };
  }, [authReady, authUser]);

  // Real-time listeners for authorized teacher
  useEffect(() => {
    if (!authReady || !authUser || !isAuthorizedTeacher) return;

    const unsubExams = onSnapshot(
      query(collection(db, 'exams'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        const list: Exam[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Exam, 'id'>),
        }));
        setExams(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'exams')
    );

    const unsubSessions = onSnapshot(
      query(collection(db, 'sessions'), orderBy('startedAt', 'desc'), limit(300)),
      (snap) => {
        const list: ExamSession[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ExamSession, 'id'>),
        }));
        setSessions(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'sessions')
    );

    const unsubInvites = onSnapshot(
      query(collection(db, 'teacherEmails'), limit(50)),
      (snap) => {
        const list: TeacherInvite[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TeacherInvite, 'id'>),
        }));
        setTeacherInvites(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'teacherEmails')
    );

    return () => {
      unsubExams();
      unsubSessions();
      unsubInvites();
    };
  }, [authReady, authUser, isAuthorizedTeacher]);

  const fetchAnswerKeysForExam = useCallback(async (examId: string): Promise<QuestionAnswerKey[]> => {
    const cached = answerKeyCacheRef.current.get(examId);
    if (cached) return cached;
    const snap = await getDocs(
      query(collection(db, 'exams', examId, 'answerKeys'), limit(200))
    );
    const list: QuestionAnswerKey[] = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<QuestionAnswerKey, 'id'>),
    }));
    answerKeyCacheRef.current.set(examId, list);
    return list;
  }, []);

  const gradeSingleSession = useCallback(
    async (sessionItem: ExamSession, forceFreshKeys = false) => {
      if (forceFreshKeys) {
        answerKeyCacheRef.current.delete(sessionItem.examId);
      }
      const examObj = exams.find((e) => e.id === sessionItem.examId);
      const mode: KompleksScoringMode = examObj?.kompleksScoringMode || 'partial_proportional';
      const keys = await fetchAnswerKeysForExam(sessionItem.examId);
      if (keys.length === 0) return;

      const result = gradeSessionAnswers(sessionItem.answers || {}, keys, mode);
      await updateDoc(doc(db, 'sessions', sessionItem.id), {
        score: result.score,
        maxScore: result.maxWeight,
        breakdownByType: result.breakdownByType,
        gradedAt: serverTimestamp(),
      });
    },
    [exams, fetchAnswerKeysForExam]
  );

  // Automatic real-time grading when finished sessions arrive ungraded
  useEffect(() => {
    if (!isAuthorizedTeacher || exams.length === 0) return;

    const pending = sessions.filter(
      (s) =>
        (s.status === 'submitted' || s.status === 'timeout' || s.status === 'ended_by_teacher') &&
        !s.gradedAt &&
        !gradingInFlightRef.current.has(s.id)
    );

    pending.forEach((s) => {
      gradingInFlightRef.current.add(s.id);
      void gradeSingleSession(s)
        .catch((err) => console.error('Auto-grade error:', err))
        .finally(() => {
          gradingInFlightRef.current.delete(s.id);
        });
    });
  }, [sessions, exams, isAuthorizedTeacher, gradeSingleSession]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      await signInWithEmailAndPassword(auth, emailInput.trim(), passwordInput);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('operation-not-allowed')) {
        setLoginError(
          'Login Email/Kata Sandi belum diaktifkan di Firebase Console (Authentication → Sign-in method → Email/Password). Gunakan tombol Masuk dengan Google atau aktifkan penyedia Email/Password terlebih dahulu.'
        );
      } else if (msg.includes('invalid-credential') || msg.includes('wrong-password') || msg.includes('user-not-found')) {
        setLoginError('Email atau kata sandi salah. Periksa kembali akun guru Anda.');
      } else {
        setLoginError('Gagal masuk. Periksa koneksi dan kredensial akun Anda.');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setLoginError(null);
    setLoginLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!msg.includes('popup-closed-by-user')) {
        setLoginError('Gagal masuk dengan akun Google. Silakan coba kembali.');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleSendVerification = async () => {
    if (!authUser) return;
    try {
      await sendEmailVerification(authUser);
      setVerificationSent(true);
    } catch {
      setLoginError('Gagal mengirim email verifikasi. Coba beberapa saat lagi.');
    }
  };

  const handleReloadVerification = async () => {
    if (!authUser) return;
    await authUser.reload();
    setAuthUser(auth.currentUser);
  };

  // Filtered sessions for monitoring table
  const filteredSessions = useMemo(() => {
    const qName = searchName.trim().toLowerCase();
    return sessions.filter((s) => {
      if (selectedExamFilter !== 'ALL' && s.examId !== selectedExamFilter) return false;
      if (classFilter !== 'ALL' && s.studentClass !== classFilter) return false;
      if (qName && !s.studentName.toLowerCase().includes(qName)) return false;
      return true;
    });
  }, [sessions, selectedExamFilter, classFilter, searchName]);

  const kpiStats = useMemo(() => {
    const scope =
      selectedExamFilter === 'ALL'
        ? sessions
        : sessions.filter((s) => s.examId === selectedExamFilter);
    return {
      totalEntered: scope.length,
      inProgress: scope.filter((s) => s.status === 'in_progress').length,
      completed: scope.filter(
        (s) =>
          s.status === 'submitted' ||
          s.status === 'timeout' ||
          s.status === 'ended_by_teacher'
      ).length,
      kicked: scope.filter((s) => s.status === 'kicked').length,
    };
  }, [sessions, selectedExamFilter]);

  const handleKickStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kickTarget) return;
    const reason = kickReason.trim() || 'Pelanggaran tata tertib ujian.';
    setKickSubmitting(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'sessions', kickTarget.id), {
        status: 'kicked',
        kickedAt: serverTimestamp(),
        kickedReason: reason.slice(0, 300),
        lastActivityAt: serverTimestamp(),
      });
      const logId = generateSafeId('log');
      batch.set(doc(db, 'sessions', kickTarget.id, 'logs', logId), {
        event: 'kicked',
        detail: `Dikeluarkan oleh pengawas (${authUser?.email || 'guru'}): ${reason}`.slice(0, 300),
        actor: 'teacher',
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setKickTarget(null);
      setKickReason('');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `sessions/${kickTarget.id}`);
    } finally {
      setKickSubmitting(false);
    }
  };

  const handleReopenStudent = async (target: ExamSession) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'sessions', target.id), {
        status: 'in_progress',
        reopenedAt: serverTimestamp(),
        lastActivityAt: serverTimestamp(),
      });
      const logId = generateSafeId('log');
      batch.set(doc(db, 'sessions', target.id, 'logs', logId), {
        event: 'reopened',
        detail: `Akses dibuka kembali oleh pengawas (${authUser?.email || 'guru'}).`.slice(0, 300),
        actor: 'teacher',
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `sessions/${target.id}`);
    }
  };

  const handleEndExamGlobally = async () => {
    if (!endExamConfirm) return;
    setEndingExam(true);
    try {
      // 1. Kunci status ujian jadi ended
      await updateDoc(doc(db, 'exams', endExamConfirm.id), {
        status: 'ended',
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2. Akhiri seluruh sesi yang masih in_progress pada ujian ini dan hitung nilai
      const activeSessions = sessions.filter(
        (s) => s.examId === endExamConfirm.id && s.status === 'in_progress'
      );
      const keys = await fetchAnswerKeysForExam(endExamConfirm.id);

      for (const s of activeSessions) {
        const grading =
          keys.length > 0
            ? gradeSessionAnswers(s.answers || {}, keys, endExamConfirm.kompleksScoringMode)
            : null;
        const batch = writeBatch(db);
        batch.update(doc(db, 'sessions', s.id), {
          status: 'ended_by_teacher',
          submittedAt: serverTimestamp(),
          lastActivityAt: serverTimestamp(),
          ...(grading
            ? {
                score: grading.score,
                maxScore: grading.maxWeight,
                breakdownByType: grading.breakdownByType,
                gradedAt: serverTimestamp(),
              }
            : {}),
        });
        batch.set(doc(db, 'sessions', s.id, 'logs', generateSafeId('log')), {
          event: 'ended_by_teacher',
          detail: 'Ujian diakhiri serentak oleh pengawas.',
          actor: 'teacher',
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }
      setEndExamConfirm(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `exams/${endExamConfirm.id}`);
    } finally {
      setEndingExam(false);
    }
  };

  const openNewExamForm = () => {
    setEditingExamId(null);
    setExamTitle('');
    setExamSubject('Pendidikan Agama Islam');
    setExamTargetClasses(settings.classes);
    setExamDate(new Date().toISOString().slice(0, 10));
    setExamStartTime('08:00');
    setExamDuration(60);
    setExamQuestionCount(20);
    setExamInstructions(
      '1. Bacalah basmalah sebelum mulai mengerjakan.\n2. Jawablah setiap soal dengan teliti dan jujur.\n3. Jawaban tersimpan otomatis di sistem.'
    );
    setShuffleQuestions(true);
    setShuffleOptions(true);
    setKompleksScoringMode('partial_proportional');
    setExamFormOpen(true);
  };

  const openEditExamForm = (ex: Exam) => {
    setEditingExamId(ex.id);
    setExamTitle(ex.title);
    setExamSubject(ex.subject);
    setExamTargetClasses(ex.targetClasses);
    setExamDate(ex.examDate);
    setExamStartTime(ex.startTime);
    setExamDuration(ex.durationMinutes);
    setExamQuestionCount(ex.questionCount);
    setExamInstructions(ex.instructions);
    setShuffleQuestions(ex.shuffleQuestions);
    setShuffleOptions(ex.shuffleOptions);
    setKompleksScoringMode(ex.kompleksScoringMode);
    setExamFormOpen(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser) return;
    if (examTargetClasses.length === 0) return;

    setSavingExam(true);
    try {
      const id = editingExamId || generateSafeId('ujian');
      if (editingExamId) {
        await updateDoc(doc(db, 'exams', id), {
          title: examTitle.trim().slice(0, 160),
          subject: examSubject.trim().slice(0, 80),
          targetClasses: examTargetClasses,
          examDate,
          startTime: examStartTime,
          durationMinutes: Number(examDuration) || 60,
          questionCount: Number(examQuestionCount) || 0,
          instructions: examInstructions.trim().slice(0, 2000),
          shuffleQuestions,
          shuffleOptions,
          kompleksScoringMode,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'exams', id), {
          title: examTitle.trim().slice(0, 160),
          subject: examSubject.trim().slice(0, 80),
          targetClasses: examTargetClasses,
          examDate,
          startTime: examStartTime,
          durationMinutes: Number(examDuration) || 60,
          questionCount: Number(examQuestionCount) || 0,
          instructions: examInstructions.trim().slice(0, 2000),
          shuffleQuestions,
          shuffleOptions,
          kompleksScoringMode,
          status: 'draft' as ExamStatus,
          endedAt: null,
          createdBy: authUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setExamFormOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'exams');
    } finally {
      setSavingExam(false);
    }
  };

  const handleChangeExamStatus = async (ex: Exam, nextStatus: ExamStatus) => {
    try {
      await updateDoc(doc(db, 'exams', ex.id), {
        status: nextStatus,
        endedAt: nextStatus === 'ended' ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `exams/${ex.id}`);
    }
  };

  const handleDeleteExam = async (ex: Exam) => {
    try {
      await deleteDoc(doc(db, 'exams', ex.id));
      if (managingQuestionsExam?.id === ex.id) {
        setManagingQuestionsExam(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `exams/${ex.id}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (classesInput.length === 0) return;
    setSavingSettings(true);
    setSettingsSuccess(null);
    try {
      await setDoc(doc(db, 'settings', 'school'), {
        schoolName: schoolNameInput.trim().slice(0, 160),
        academicYear: academicYearInput.trim().slice(0, 40),
        examTitlePrefix: prefixInput.trim().slice(0, 100),
        logoUrl: logoUrlInput.trim().slice(0, 500) || null,
        classes: classesInput,
        updatedAt: serverTimestamp(),
      });
      setSettingsSuccess('Pengaturan sekolah dan daftar kelas berhasil disimpan.');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/school');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddTeacherEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = newTeacherEmail.trim().toLowerCase();
    const displayName = newTeacherName.trim() || email;
    if (!email.includes('@')) return;
    setAddingTeacher(true);
    try {
      await setDoc(doc(db, 'teacherEmails', email), {
        email,
        displayName: displayName.slice(0, 120),
        role: 'pengawas',
        createdAt: serverTimestamp(),
      });
      setNewTeacherEmail('');
      setNewTeacherName('');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `teacherEmails/${email}`);
    } finally {
      setAddingTeacher(false);
    }
  };

  const handleRemoveTeacherEmail = async (email: string) => {
    try {
      await deleteDoc(doc(db, 'teacherEmails', email));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `teacherEmails/${email}`);
    }
  };

  // --- GATE 1: LOADING AUTH ---
  if (!authReady || checkingRole) {
    return (
      <main className="max-w-md mx-auto px-4 py-16 text-center text-sm text-slate-600">
        Memeriksa sesi autentikasi guru...
      </main>
    );
  }

  // --- GATE 2: BELUM LOGIN ---
  if (!authUser) {
    return (
      <main className="max-w-lg mx-auto px-4 py-8 sm:py-12">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="h-2 bg-gradient-to-r from-[#0B2447] via-[#133463] to-[#D4AF37]" />
          <div className="p-6 sm:p-8">
            <div className="mb-6">
              <p className="text-xs font-semibold text-[#B48A1E] mb-1">
                Portal Pengawas & Manajemen Soal
              </p>
              <h1 className="text-xl sm:text-2xl font-bold text-[#0B2447]">
                Login Guru / Pengawas
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Masuk menggunakan akun guru dan kata sandi untuk mengelola soal dan memantau jalannya ujian secara real-time.
              </p>
            </div>

            {loginError && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div>
                <label
                  htmlFor="teacher-email"
                  className="block text-sm font-semibold text-slate-800 mb-1"
                >
                  Email Akun Guru
                </label>
                <input
                  id="teacher-email"
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="guru.pai@sdn003batam.sch.id"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-[#0B2447] focus:ring-2 focus:ring-[#0B2447]/15"
                />
              </div>

              <div>
                <label
                  htmlFor="teacher-password"
                  className="block text-sm font-semibold text-slate-800 mb-1"
                >
                  Kata Sandi
                </label>
                <input
                  id="teacher-password"
                  type="password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-[#0B2447] focus:ring-2 focus:ring-[#0B2447]/15"
                />
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full py-3 px-4 rounded-lg bg-[#0B2447] text-white text-sm font-bold hover:bg-[#133463] disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {loginLoading ? 'Memproses...' : 'Masuk dengan Akun & Kata Sandi'}
              </button>
            </form>

            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-slate-500">atau masuk cepat dengan Google</span>
              </div>
            </div>

            <button
              type="button"
              disabled={loginLoading}
              onClick={handleGoogleLogin}
              className="w-full py-2.5 px-4 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Masuk dengan Akun Google Guru
            </button>

            <div className="mt-6 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B2447] hover:underline cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                {showGuide ? 'Sembunyikan Panduan Akun Guru' : 'Cara Mengatur Akun & Kata Sandi Guru'}
              </button>

              {showGuide && (
                <div className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1.5 leading-relaxed">
                  <p className="font-bold text-slate-900">Langkah Menambah Akun Guru di Firebase Console:</p>
                  <p>1. Buka Firebase Console proyek ini → menu <strong>Authentication</strong> → tab <strong>Sign-in method</strong> → aktifkan <strong>Email/Password</strong>.</p>
                  <p>2. Pada tab <strong>Users</strong>, klik <strong>Add user</strong> lalu isi email guru dan kata sandi.</p>
                  <p>3. Admin utama masuk terlebih dahulu (via Google), buka tab <strong>Pengaturan</strong> di halaman pengawas, lalu daftarkan email guru tersebut agar mendapat izin akses penuh.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    );
  }

  // --- GATE 3: EMAIL BELUM TERVERIFIKASI ---
  if (!authUser.emailVerified) {
    return (
      <main className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-amber-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 mb-4">
            <MailCheck className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 mb-2">
            Verifikasi Email Akun Guru Diperlukan
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed mb-5">
            Untuk menjaga keamanan soal dan kunci jawaban, akun <strong>{authUser.email}</strong> harus memverifikasi alamat email terlebih dahulu sebelum mengakses ruang pengawas.
          </p>

          {verificationSent && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              Tautan verifikasi telah dikirim ke {authUser.email}. Periksa kotak masuk atau folder spam Anda.
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={handleSendVerification}
              className="flex-1 py-2.5 px-4 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] cursor-pointer"
            >
              Kirim Email Verifikasi
            </button>
            <button
              type="button"
              onClick={handleReloadVerification}
              className="flex-1 py-2.5 px-4 rounded-lg border border-slate-300 text-slate-800 text-sm font-semibold hover:bg-slate-50 cursor-pointer"
            >
              Saya Sudah Verifikasi
            </button>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="mt-4 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Keluar dan ganti akun
          </button>
        </div>
      </main>
    );
  }

  // --- GATE 4: BUKAN GURU TERDAFTAR ---
  if (!isAuthorizedTeacher) {
    return (
      <main className="max-w-lg mx-auto px-4 py-12">
        <div className="bg-white border border-red-200 rounded-xl p-6 sm:p-8 shadow-sm text-center">
          <div className="w-12 h-12 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-700 mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 mb-2">
            Akses Pengawas Ditolak
          </h1>
          <p className="text-sm text-slate-600 mb-5">
            Akun <strong>{authUser.email}</strong> belum terdaftar dalam daftar guru/pengawas. Peserta ujian hanya diperbolehkan masuk melalui halaman peserta.
          </p>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="px-5 py-2.5 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] cursor-pointer"
          >
            Keluar Akun
          </button>
        </div>
      </main>
    );
  }

  // --- MAIN TEACHER WORKSPACE ---
  const selectedExamObject =
    selectedExamFilter !== 'ALL' ? exams.find((e) => e.id === selectedExamFilter) || null : null;

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Header Workspace & Tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs font-semibold text-[#B48A1E]">
            Ruang Pengawas · {authUser.email}
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0B2447]">
            Dasbor Pengawas & Bank Soal
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('monitoring')}
              className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'monitoring'
                  ? 'bg-white text-[#0B2447] shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Pengawasan Live
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('exams')}
              className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'exams'
                  ? 'bg-white text-[#0B2447] shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Ujian & Soal
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-white text-[#0B2447] shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              Pengaturan
            </button>
          </div>

          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Keluar
          </button>
        </div>
      </div>

      {/* ==================== TAB 1: MONITORING REAL-TIME ==================== */}
      {activeTab === 'monitoring' && (
        <div className="space-y-6">
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
                <span>Sudah Masuk</span>
                <Users className="w-4 h-4 text-[#0B2447]" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-[#0B2447] font-mono tabular-nums">
                {kpiStats.totalEntered}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
                <span>Sedang Mengerjakan</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-amber-700 font-mono tabular-nums">
                {kpiStats.inProgress}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
                <span>Selesai</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-emerald-700 font-mono tabular-nums">
                {kpiStats.completed}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
                <span>Dikeluarkan</span>
                <Ban className="w-4 h-4 text-red-600" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-red-700 font-mono tabular-nums">
                {kpiStats.kicked}
              </p>
            </div>
          </div>

          {/* Toolbar Filter & Aksi Massal */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchName}
                  onChange={(e) => setSearchName(e.target.value)}
                  placeholder="Cari nama peserta..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:border-[#0B2447]"
                />
              </div>

              <select
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">Semua Kelas</option>
                {settings.classes.map((c) => (
                  <option key={c} value={c}>
                    Kelas {c}
                  </option>
                ))}
              </select>

              <select
                value={selectedExamFilter}
                onChange={(e) => setSelectedExamFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm max-w-[240px]"
              >
                <option value="ALL">Semua Paket Ujian</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({ex.status === 'active' ? 'Aktif' : ex.status === 'ended' ? 'Berakhir' : 'Draft'})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectedExamObject && selectedExamObject.status === 'active' && (
                <button
                  type="button"
                  onClick={() => setEndExamConfirm(selectedExamObject)}
                  className="px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs sm:text-sm font-semibold hover:bg-red-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <PowerOff className="w-4 h-4" />
                  Akhiri Ujian Ini
                </button>
              )}

              {selectedExamFilter === 'ALL' && exams.some((e) => e.status === 'active') && (
                <button
                  type="button"
                  onClick={() => {
                    const firstActive = exams.find((e) => e.status === 'active');
                    if (firstActive) setEndExamConfirm(firstActive);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs sm:text-sm font-semibold hover:bg-red-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <PowerOff className="w-4 h-4" />
                  Akhiri Ujian Aktif
                </button>
              )}

              <button
                type="button"
                disabled={filteredSessions.length === 0}
                onClick={() =>
                  void exportSessionsToExcel(
                    selectedExamObject?.title || 'Semua_Ujian_PAI',
                    filteredSessions
                  )
                }
                className="px-3.5 py-2 rounded-lg bg-[#0B2447] text-white text-xs sm:text-sm font-semibold hover:bg-[#133463] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Unduh Rekap Excel
              </button>
            </div>
          </div>

          {/* Tabel Peserta Real-Time */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">Nama Peserta</th>
                    <th className="py-3 px-4">Kelas</th>
                    <th className="py-3 px-4">Ujian</th>
                    <th className="py-3 px-4">Waktu Masuk</th>
                    <th className="py-3 px-4">Status Ujian</th>
                    <th className="py-3 px-4 text-right">Nilai</th>
                    <th className="py-3 px-4 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredSessions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 px-4 text-center text-slate-500">
                        Belum ada peserta yang masuk sesuai filter yang dipilih. Data akan tampil secara real-time begitu peserta masuk ujian.
                      </td>
                    </tr>
                  ) : (
                    filteredSessions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {s.studentName}
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                          {s.studentClass}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-[220px] truncate">
                          {s.examTitle}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTimeId(s.startedAt)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                              s.status === 'in_progress'
                                ? 'text-amber-700'
                                : s.status === 'kicked'
                                ? 'text-red-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {s.status === 'in_progress' ? (
                              <Clock className="w-3.5 h-3.5" />
                            ) : s.status === 'kicked' ? (
                              <Ban className="w-3.5 h-3.5" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            {getSessionStatusLabel(s.status)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#0B2447] tabular-nums">
                          {typeof s.score === 'number' ? s.score : '-'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailSession(s)}
                              className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detail
                            </button>

                            {s.status === 'in_progress' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setKickTarget(s);
                                  setKickReason('');
                                }}
                                className="px-2.5 py-1.5 rounded-md border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                Keluarkan
                              </button>
                            )}

                            {s.status === 'kicked' && (
                              <button
                                type="button"
                                onClick={() => void handleReopenStudent(s)}
                                className="px-2.5 py-1.5 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Unlock className="w-3.5 h-3.5" />
                                Buka Akses
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: MANAJEMEN UJIAN & SOAL ==================== */}
      {activeTab === 'exams' && (
        <div className="space-y-6">
          {managingQuestionsExam ? (
            <QuestionManager
              exam={managingQuestionsExam}
              onClose={() => setManagingQuestionsExam(null)}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#0B2447]">Daftar Paket Ujian</h2>
                  <p className="text-xs text-slate-600">
                    Buat paket ujian baru, atur kelas sasaran, durasi, aturan nilai, lalu masukkan soal.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewExamForm}
                  className="px-4 py-2.5 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Buat Ujian Baru
                </button>
              </div>

              {examFormOpen && (
                <form
                  onSubmit={handleSaveExam}
                  className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm space-y-4"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                    <h3 className="text-base font-bold text-[#0B2447]">
                      {editingExamId ? 'Edit Pengaturan Ujian' : 'Buat Paket Ujian Baru'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setExamFormOpen(false)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Judul Ujian
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={160}
                        value={examTitle}
                        onChange={(e) => setExamTitle(e.target.value)}
                        placeholder="Contoh: SAS PAI Kelas 5 Semester Ganjil"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Mata Pelajaran
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={examSubject}
                        onChange={(e) => setExamSubject(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Kelas Sasaran
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {settings.classes.map((cls) => {
                        const checked = examTargetClasses.includes(cls);
                        return (
                          <button
                            key={cls}
                            type="button"
                            onClick={() =>
                              setExamTargetClasses((prev) =>
                                checked ? prev.filter((c) => c !== cls) : [...prev, cls]
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                              checked
                                ? 'bg-[#0B2447] border-[#0B2447] text-white'
                                : 'bg-white border-slate-300 text-slate-700'
                            }`}
                          >
                            {cls}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Tanggal
                      </label>
                      <input
                        type="date"
                        required
                        value={examDate}
                        onChange={(e) => setExamDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Waktu Mulai
                      </label>
                      <input
                        type="time"
                        required
                        value={examStartTime}
                        onChange={(e) => setExamStartTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Durasi (Menit)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={300}
                        required
                        value={examDuration}
                        onChange={(e) => setExamDuration(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Target Jumlah Soal
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={examQuestionCount}
                        onChange={(e) => setExamQuestionCount(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Petunjuk Pengerjaan
                    </label>
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={examInstructions}
                      onChange={(e) => setExamInstructions(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                    <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shuffleQuestions}
                        onChange={(e) => setShuffleQuestions(e.target.checked)}
                        className="w-4 h-4 rounded"
                      />
                      Acak urutan soal
                    </label>

                    <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shuffleOptions}
                        onChange={(e) => setShuffleOptions(e.target.checked)}
                        className="w-4 h-4 rounded"
                      />
                      Acak pilihan jawaban
                    </label>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Penilaian PG Kompleks
                      </label>
                      <select
                        value={kompleksScoringMode}
                        onChange={(e) =>
                          setKompleksScoringMode(e.target.value as KompleksScoringMode)
                        }
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="partial_proportional">
                          Proporsional (sesuai pilihan benar)
                        </option>
                        <option value="all_or_nothing">
                          Harus Tepat Semua (Benar mutlak)
                        </option>
                      </select>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="submit"
                      disabled={savingExam || examTargetClasses.length === 0}
                      className="px-5 py-2.5 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] disabled:opacity-60 cursor-pointer"
                    >
                      {savingExam ? 'Menyimpan...' : 'Simpan Paket Ujian'}
                    </button>
                  </div>
                </form>
              )}

              {exams.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                  <BookOpen className="w-10 h-10 text-slate-400 mx-auto mb-3" />
                  <p className="font-semibold text-slate-800">Belum ada paket ujian</p>
                  <p className="text-sm text-slate-500 mt-1 mb-4">
                    Klik tombol &ldquo;Buat Ujian Baru&rdquo; untuk menyiapkan ujian SAS PAI.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4">
                  {exams.map((ex) => (
                    <div
                      key={ex.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
                          <span
                            className={`font-bold ${
                              ex.status === 'active'
                                ? 'text-emerald-700'
                                : ex.status === 'ended'
                                ? 'text-slate-600'
                                : 'text-amber-700'
                            }`}
                          >
                            {ex.status === 'active'
                              ? 'Aktif (Dibuka untuk Peserta)'
                              : ex.status === 'ended'
                              ? 'Berakhir (Terkunci)'
                              : 'Draft (Belum Dibuka)'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{ex.subject}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {ex.examDate} ({ex.startTime})
                          </span>
                        </div>
                        <h3 className="text-lg font-bold text-[#0B2447]">{ex.title}</h3>
                        <p className="text-xs text-slate-600 mt-1 tabular-nums">
                          Kelas: {ex.targetClasses.join(', ')} · Durasi {ex.durationMinutes} menit ·{' '}
                          {ex.questionCount} soal
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setManagingQuestionsExam(ex)}
                          className="px-3.5 py-2 rounded-lg bg-[#0B2447] text-white text-xs font-semibold hover:bg-[#133463] cursor-pointer"
                        >
                          Kelola Soal
                        </button>

                        {ex.status !== 'active' && (
                          <button
                            type="button"
                            onClick={() => void handleChangeExamStatus(ex, 'active')}
                            className="px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Aktifkan
                          </button>
                        )}

                        {ex.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => setEndExamConfirm(ex)}
                            className="px-3 py-2 rounded-lg border border-red-300 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <PowerOff className="w-3.5 h-3.5" />
                            Akhiri Ujian
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditExamForm(ex)}
                          className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                          title="Edit ujian"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteExam(ex)}
                          className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                          title="Hapus ujian"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 3: PENGATURAN SEKOLAH, KELAS & GURU ==================== */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
              <Settings className="w-5 h-5 text-[#0B2447]" />
              <h2 className="text-base font-bold text-[#0B2447]">
                Identitas Sekolah & Pilihan Kelas
              </h2>
            </div>

            {settingsSuccess && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {settingsSuccess}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Sekolah
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={schoolNameInput}
                onChange={(e) => setSchoolNameInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Judul Program Ujian
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={prefixInput}
                  onChange={(e) => setPrefixInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tahun Pelajaran
                </label>
                <input
                  type="text"
                  required
                  maxLength={40}
                  value={academicYearInput}
                  onChange={(e) => setAcademicYearInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                URL Logo Sekolah (Opsional)
              </label>
              <input
                type="url"
                maxLength={500}
                value={logoUrlInput}
                onChange={(e) => setLogoUrlInput(e.target.value)}
                placeholder="https://... (kosongkan untuk memakai lambang bawaan)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Daftar Kelas Peserta
                </label>
                <button
                  type="button"
                  onClick={() => setClassesInput(DEFAULT_CLASSES)}
                  className="text-xs text-[#0B2447] font-semibold hover:underline cursor-pointer"
                >
                  Reset 5A–6D
                </button>
              </div>
              <div className="flex flex-wrap gap-2 mb-3">
                {classesInput.map((cls) => (
                  <span
                    key={cls}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-800"
                  >
                    {cls}
                    {classesInput.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setClassesInput((prev) => prev.filter((item) => item !== cls))
                        }
                        className="text-slate-500 hover:text-red-600 cursor-pointer"
                        aria-label={`Hapus kelas ${cls}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={20}
                  value={newClassInput}
                  onChange={(e) => setNewClassInput(e.target.value)}
                  placeholder="Tambah kelas (misal: 5E)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = newClassInput.trim().toUpperCase();
                    if (clean && !classesInput.includes(clean)) {
                      setClassesInput((prev) => [...prev, clean]);
                      setNewClassInput('');
                    }
                  }}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Tambah
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full py-2.5 px-4 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] disabled:opacity-60 cursor-pointer"
            >
              {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </form>

          {/* Kelola Akun Guru */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
              <ShieldCheck className="w-5 h-5 text-[#0B2447]" />
              <h2 className="text-base font-bold text-[#0B2447]">
                Daftar Email Guru & Pengawas
              </h2>
            </div>

            <form onSubmit={handleAddTeacherEmail} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="email"
                  required
                  value={newTeacherEmail}
                  onChange={(e) => setNewTeacherEmail(e.target.value)}
                  placeholder="Email guru baru"
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={newTeacherName}
                  onChange={(e) => setNewTeacherName(e.target.value)}
                  placeholder="Nama guru (opsional)"
                  className="px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={addingTeacher}
                className="px-4 py-2 rounded-lg bg-[#0B2447] text-white text-xs font-semibold hover:bg-[#133463] cursor-pointer"
              >
                {addingTeacher ? 'Menambahkan...' : 'Izinkan Email Guru'}
              </button>
            </form>

            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              <div className="px-3.5 py-2.5 flex items-center justify-between text-xs bg-slate-50">
                <div>
                  <p className="font-bold text-slate-900">{OWNER_ADMIN_EMAILS[0]}</p>
                  <p className="text-slate-500">Admin Utama Sekolah</p>
                </div>
                <span className="text-emerald-700 font-semibold">Aktif</span>
              </div>
              {teacherInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{inv.email}</p>
                    <p className="text-slate-500">{inv.displayName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveTeacherEmail(inv.id)}
                    className="text-red-600 hover:underline font-semibold cursor-pointer"
                  >
                    Hapus
                  </button>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 text-xs text-slate-700 space-y-1 leading-relaxed">
              <p className="font-bold text-[#0B2447]">Catatan Pengaturan Kata Sandi Guru:</p>
              <p>
                Untuk masuk dengan Email & Kata Sandi, pastikan metode login <strong>Email/Password</strong> sudah diaktifkan di Firebase Console → Authentication → Sign-in method, lalu tambahkan akun di tab Users dan daftarkan emailnya pada daftar di atas.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL KELUARKAN PESERTA ==================== */}
      {kickTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleKickStudent}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl"
          >
            <h2 className="text-lg font-bold text-red-700 mb-1">
              Keluarkan Peserta dari Ujian
            </h2>
            <p className="text-sm text-slate-600 mb-4">
              Sesi milik <strong>{kickTarget.studentName}</strong> ({kickTarget.studentClass}) akan langsung dikunci. Jawaban dan riwayat sebelumnya tetap tersimpan aman dan tidak dihapus.
            </p>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Alasan Pengeluaran (wajib dicatat)
            </label>
            <textarea
              required
              rows={3}
              maxLength={300}
              value={kickReason}
              onChange={(e) => setKickReason(e.target.value)}
              placeholder="Contoh: Membuka aplikasi lain selama ujian berlangsung."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm mb-4"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                disabled={kickSubmitting}
                onClick={() => setKickTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={kickSubmitting}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {kickSubmitting ? 'Mengunci Sesi...' : 'Keluarkan & Kunci Sesi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL AKHIRI UJIAN SERENTAK ==================== */}
      {endExamConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h2 className="text-lg font-bold text-red-700 mb-2">
              Akhiri Ujian untuk Seluruh Peserta?
            </h2>
            <p className="text-sm text-slate-600 mb-5 leading-relaxed">
              Paket ujian <strong>{endExamConfirm.title}</strong> akan langsung ditutup. Seluruh peserta yang masih mengerjakan akan otomatis dikumpulkan dan dinilai dari jawaban terakhir yang tersimpan.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                disabled={endingExam}
                onClick={() => setEndExamConfirm(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={endingExam}
                onClick={() => void handleEndExamGlobally()}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {endingExam ? 'Mengakhiri...' : 'Ya, Akhiri Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL DETAIL PESERTA ==================== */}
      {detailSession && (
        <SessionDetailModal
          session={detailSession}
          onClose={() => setDetailSession(null)}
          onRegrade={async (s) => {
            await gradeSingleSession(s, true);
          }}
        />
      )}
    </main>
  );
}

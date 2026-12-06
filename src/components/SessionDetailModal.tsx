import React, { useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { RefreshCw, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { formatDateTimeId, getQuestionTypeLabel, getSessionStatusLabel } from '../lib/utils';
import type {
  ActivityLog,
  ExamSession,
  QuestionAnswerKey,
  QuestionPublic,
} from '../types';

interface SessionDetailModalProps {
  session: ExamSession;
  onClose: () => void;
  onRegrade: (session: ExamSession) => Promise<void>;
}

export function SessionDetailModal({
  session,
  onClose,
  onRegrade,
}: SessionDetailModalProps) {
  const [questions, setQuestions] = useState<QuestionPublic[]>([]);
  const [keysMap, setKeysMap] = useState<Map<string, QuestionAnswerKey>>(new Map());
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [regrading, setRegrading] = useState(false);

  useEffect(() => {
    let active = true;
    const loadDetails = async () => {
      setLoading(true);
      try {
        const [qSnap, kSnap, lSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'exams', session.examId, 'questions'),
              orderBy('order', 'asc'),
              limit(200)
            )
          ),
          getDocs(query(collection(db, 'exams', session.examId, 'answerKeys'), limit(200))),
          getDocs(
            query(
              collection(db, 'sessions', session.id, 'logs'),
              orderBy('createdAt', 'desc'),
              limit(50)
            )
          ),
        ]);

        if (!active) return;

        setQuestions(
          qSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuestionPublic, 'id'>) }))
        );
        const km = new Map<string, QuestionAnswerKey>();
        kSnap.docs.forEach((d) => {
          km.set(d.id, { id: d.id, ...(d.data() as Omit<QuestionAnswerKey, 'id'>) });
        });
        setKeysMap(km);
        setLogs(
          lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityLog, 'id'>) }))
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `sessions/${session.id}`);
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadDetails();
    return () => {
      active = false;
    };
  }, [session.id, session.examId]);

  const handleRegradeClick = async () => {
    setRegrading(true);
    try {
      await onRegrade(session);
    } finally {
      setRegrading(false);
    }
  };

  const bd = session.breakdownByType;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0B2447] text-white flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-amber-300 font-semibold">
              Detail Jawaban & Riwayat Peserta
            </p>
            <h2 className="text-base sm:text-lg font-bold">
              {session.studentName} · Kelas {session.studentClass}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-200 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Tutup detail"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {/* Ringkasan */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div>
              <p className="text-slate-500">Status</p>
              <p className="font-bold text-slate-900 mt-0.5">
                {getSessionStatusLabel(session.status)}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Waktu Masuk</p>
              <p className="font-mono text-slate-900 mt-0.5">
                {formatDateTimeId(session.startedAt)}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Waktu Selesai</p>
              <p className="font-mono text-slate-900 mt-0.5">
                {formatDateTimeId(session.submittedAt)}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Nilai Akhir</p>
              <p className="font-mono text-base font-bold text-[#0B2447] mt-0.5 tabular-nums">
                {typeof session.score === 'number' ? session.score : '-'}
              </p>
            </div>
          </div>

          {session.kickedReason && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
              <span className="font-bold">Catatan Pengeluaran ({formatDateTimeId(session.kickedAt)}): </span>
              {session.kickedReason}
            </div>
          )}

          {bd && (
            <div className="border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-bold text-slate-700">Rekap Per Jenis Soal</h3>
                <button
                  type="button"
                  disabled={regrading}
                  onClick={handleRegradeClick}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B2447] hover:underline cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {regrading ? 'Menghitung...' : 'Hitung Ulang Nilai'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">PG Biasa</p>
                  <p className="font-bold text-slate-900 tabular-nums mt-0.5">
                    {bd.pg.correct}/{bd.pg.total} tepat ({bd.pg.earned}/{bd.pg.max})
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">PG Kompleks</p>
                  <p className="font-bold text-slate-900 tabular-nums mt-0.5">
                    {bd.pg_kompleks.correct}/{bd.pg_kompleks.total} tepat ({bd.pg_kompleks.earned}/{bd.pg_kompleks.max})
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-slate-500">Benar / Salah</p>
                  <p className="font-bold text-slate-900 tabular-nums mt-0.5">
                    {bd.benar_salah.correct}/{bd.benar_salah.total} tepat ({bd.benar_salah.earned}/{bd.benar_salah.max})
                  </p>
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <p className="text-sm text-slate-500 text-center py-6">Memuat rincian jawaban...</p>
          ) : (
            <>
              <div>
                <h3 className="text-sm font-bold text-[#0B2447] mb-3">
                  Jawaban Peserta ({questions.length} soal)
                </h3>
                <div className="space-y-2.5">
                  {questions.map((q, idx) => {
                    const ans = session.answers?.[q.id] || [];
                    const keyDoc = keysMap.get(q.id);
                    const expected = keyDoc?.correctAnswers || [];
                    const isExact =
                      expected.length > 0 &&
                      ans.length === expected.length &&
                      expected.every((k) => ans.includes(k));

                    return (
                      <div
                        key={q.id}
                        className="p-3.5 rounded-lg border border-slate-200 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800">
                            Soal {idx + 1} · {getQuestionTypeLabel(q.type)}
                          </span>
                          <span
                            className={`font-semibold ${
                              ans.length === 0
                                ? 'text-slate-500'
                                : isExact
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {ans.length === 0
                              ? 'Tidak dijawab'
                              : isExact
                              ? 'Tepat'
                              : 'Kurang/Salah'}
                          </span>
                        </div>
                        <p className="text-slate-700">{q.prompt}</p>
                        <div className="flex flex-wrap gap-4 pt-1 text-slate-600">
                          <span>
                            Jawaban Peserta:{' '}
                            <strong className="text-slate-900">
                              {ans.length > 0 ? ans.join(', ') : '-'}
                            </strong>
                          </span>
                          <span>
                            Kunci Jawaban:{' '}
                            <strong className="text-emerald-700">
                              {expected.join(', ') || '-'}
                            </strong>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-bold text-[#0B2447] mb-2.5">
                  Riwayat Aktivitas Sesi
                </h3>
                {logs.length === 0 ? (
                  <p className="text-xs text-slate-500">Belum ada riwayat aktivitas.</p>
                ) : (
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {logs.map((log) => (
                      <div
                        key={log.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{log.event}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="text-slate-600">{log.detail}</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          {formatDateTimeId(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

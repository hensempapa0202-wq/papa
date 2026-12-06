import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { downloadQuestionTemplateExcel, parseQuestionsFromFile } from '../lib/excel';
import { generateSafeId, getQuestionTypeLabel } from '../lib/utils';
import type {
  Exam,
  QuestionAnswerKey,
  QuestionFull,
  QuestionOption,
  QuestionPublic,
  QuestionType,
} from '../types';

interface QuestionManagerProps {
  exam: Exam;
  onClose: () => void;
}

const DEFAULT_OPTIONS_PG: QuestionOption[] = [
  { id: 'A', text: '' },
  { id: 'B', text: '' },
  { id: 'C', text: '' },
  { id: 'D', text: '' },
];

export function QuestionManager({ exam, onClose }: QuestionManagerProps) {
  const [questions, setQuestions] = useState<QuestionFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const [qType, setQType] = useState<QuestionType>('pg');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState<QuestionOption[]>(DEFAULT_OPTIONS_PG);
  const [correctAnswers, setCorrectAnswers] = useState<string[]>(['A']);
  const [weight, setWeight] = useState<number>(10);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadQuestionsAndKeys = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [qSnap, kSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'exams', exam.id, 'questions'),
            orderBy('order', 'asc'),
            limit(200)
          )
        ),
        getDocs(query(collection(db, 'exams', exam.id, 'answerKeys'), limit(200))),
      ]);

      const keyMap = new Map<string, QuestionAnswerKey>();
      kSnap.docs.forEach((d) => {
        keyMap.set(d.id, { id: d.id, ...(d.data() as Omit<QuestionAnswerKey, 'id'>) });
      });

      const merged: QuestionFull[] = qSnap.docs.map((d) => {
        const pub = d.data() as Omit<QuestionPublic, 'id'>;
        const key = keyMap.get(d.id);
        return {
          id: d.id,
          ...pub,
          correctAnswers: key?.correctAnswers || [],
        };
      });

      setQuestions(merged);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `exams/${exam.id}/questions`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQuestionsAndKeys();
  }, [exam.id]);

  const resetForm = (type: QuestionType = 'pg') => {
    setEditingId(null);
    setQType(type);
    setPrompt('');
    setWeight(10);
    if (type === 'benar_salah') {
      setOptions([
        { id: 'Benar', text: 'Benar' },
        { id: 'Salah', text: 'Salah' },
      ]);
      setCorrectAnswers(['Benar']);
    } else {
      setOptions([
        { id: 'A', text: '' },
        { id: 'B', text: '' },
        { id: 'C', text: '' },
        { id: 'D', text: '' },
      ]);
      setCorrectAnswers(['A']);
    }
  };

  const handleOpenNew = () => {
    resetForm('pg');
    setFormOpen(true);
  };

  const handleEdit = (q: QuestionFull) => {
    setEditingId(q.id);
    setQType(q.type);
    setPrompt(q.prompt);
    setOptions(q.options.map((o) => ({ ...o })));
    setCorrectAnswers([...q.correctAnswers]);
    setWeight(q.weight);
    setFormOpen(true);
  };

  const handleTypeChange = (nextType: QuestionType) => {
    setQType(nextType);
    if (nextType === 'benar_salah') {
      setOptions([
        { id: 'Benar', text: 'Benar' },
        { id: 'Salah', text: 'Salah' },
      ]);
      setCorrectAnswers(['Benar']);
    } else {
      if (options.length === 2 && options[0].id === 'Benar') {
        setOptions([
          { id: 'A', text: '' },
          { id: 'B', text: '' },
          { id: 'C', text: '' },
          { id: 'D', text: '' },
        ]);
      }
      setCorrectAnswers(['A']);
    }
  };

  const toggleCorrectAnswer = (id: string) => {
    if (qType === 'pg_kompleks') {
      setCorrectAnswers((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      );
    } else {
      setCorrectAnswers([id]);
    }
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setErrorMessage('Teks pertanyaan wajib diisi.');
      return;
    }

    const cleanOptions = options
      .map((o) => ({ id: o.id.trim(), text: o.text.trim() }))
      .filter((o) => o.text.length > 0);

    if (cleanOptions.length < 2) {
      setErrorMessage('Minimal harus ada 2 pilihan jawaban yang terisi.');
      return;
    }

    const validIds = new Set(cleanOptions.map((o) => o.id));
    const cleanCorrect = correctAnswers.filter((id) => validIds.has(id));
    if (cleanCorrect.length === 0) {
      setErrorMessage('Pilih minimal satu kunci jawaban yang benar.');
      return;
    }

    const cleanWeight = Number(weight) > 0 && Number(weight) <= 100 ? Number(weight) : 10;
    setSaving(true);

    try {
      const qId = editingId || generateSafeId('q');
      const existingQ = questions.find((q) => q.id === editingId);
      const orderNum = existingQ ? existingQ.order : questions.length + 1;

      const batch = writeBatch(db);
      batch.set(doc(db, 'exams', exam.id, 'questions', qId), {
        order: orderNum,
        type: qType,
        prompt: cleanPrompt.slice(0, 3000),
        options: cleanOptions,
        weight: cleanWeight,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'exams', exam.id, 'answerKeys', qId), {
        type: qType,
        correctAnswers: cleanCorrect,
        weight: cleanWeight,
        updatedAt: serverTimestamp(),
      });

      const nextCount = editingId ? questions.length : questions.length + 1;
      batch.update(doc(db, 'exams', exam.id), {
        questionCount: nextCount,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setFormOpen(false);
      resetForm('pg');
      setStatusMessage(editingId ? 'Soal berhasil diperbarui.' : 'Soal baru berhasil ditambahkan.');
      await loadQuestionsAndKeys();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `exams/${exam.id}/questions`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteQuestion = async (qId: string) => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'exams', exam.id, 'questions', qId));
      batch.delete(doc(db, 'exams', exam.id, 'answerKeys', qId));

      const remaining = questions.filter((q) => q.id !== qId);
      remaining.forEach((item, idx) => {
        if (item.order !== idx + 1) {
          batch.update(doc(db, 'exams', exam.id, 'questions', item.id), {
            order: idx + 1,
            updatedAt: serverTimestamp(),
          });
        }
      });

      batch.update(doc(db, 'exams', exam.id), {
        questionCount: remaining.length,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setStatusMessage('Soal berhasil dihapus.');
      await loadQuestionsAndKeys();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `exams/${exam.id}/questions/${qId}`);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const parsed = await parseQuestionsFromFile(file);
      if (parsed.length === 0) {
        setErrorMessage(
          'Tidak ada soal valid yang terbaca. Gunakan template Excel/CSV yang disediakan.'
        );
        setImporting(false);
        return;
      }

      const startOrder = questions.length + 1;
      const batch = writeBatch(db);

      parsed.slice(0, 100).forEach((row, idx) => {
        const qId = generateSafeId('qi');
        batch.set(doc(db, 'exams', exam.id, 'questions', qId), {
          order: startOrder + idx,
          type: row.type,
          prompt: row.prompt,
          options: row.options,
          weight: row.weight,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'exams', exam.id, 'answerKeys', qId), {
          type: row.type,
          correctAnswers: row.correctAnswers,
          weight: row.weight,
          updatedAt: serverTimestamp(),
        });
      });

      const totalAfter = questions.length + Math.min(parsed.length, 100);
      batch.update(doc(db, 'exams', exam.id), {
        questionCount: totalAfter,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setStatusMessage(
        `${Math.min(parsed.length, 100)} soal berhasil diimpor dari berkas ${file.name}.`
      );
      await loadQuestionsAndKeys();
    } catch (error) {
      console.error(error);
      setErrorMessage('Gagal membaca berkas. Pastikan format .xlsx atau .csv sesuai template.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      <div className="p-5 sm:p-6 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#B48A1E]">Kelola Butir Soal & Kunci Jawaban</p>
          <h2 className="text-lg font-bold text-[#0B2447]">{exam.title}</h2>
          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
            Total {questions.length} soal tersimpan · Kunci jawaban terenkapsulasi khusus guru
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void downloadQuestionTemplateExcel()}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Template Excel
          </button>

          <label className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Mengimpor...' : 'Impor Excel / CSV'}
            <input
              type="file"
              accept=".xlsx,.csv,.txt"
              onChange={handleImportFile}
              disabled={importing}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={handleOpenNew}
            className="px-3.5 py-2 rounded-lg bg-[#0B2447] text-white text-xs font-semibold hover:bg-[#133463] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Soal
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {statusMessage && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}
        {errorMessage && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            {errorMessage}
          </div>
        )}

        {formOpen && (
          <form
            onSubmit={handleSaveQuestion}
            className="mb-6 p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B2447]">
                {editingId ? 'Edit Soal' : 'Tambah Soal Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Batal
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Soal
                </label>
                <select
                  value={qType}
                  onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                >
                  <option value="pg">Pilihan Ganda Biasa (1 jawaban)</option>
                  <option value="pg_kompleks">Pilihan Ganda Kompleks (&gt;1 jawaban)</option>
                  <option value="benar_salah">Benar / Salah</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bobot Nilai
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  step="0.5"
                  value={weight}
                  onChange={(e) => setWeight(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pertanyaan
              </label>
              <textarea
                rows={3}
                required
                maxLength={3000}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Tuliskan teks soal di sini..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Pilihan Jawaban & Kunci Jawaban ({qType === 'pg_kompleks' ? 'Centang semua yang benar' : 'Pilih satu kunci benar'})
              </label>

              <div className="space-y-2.5">
                {options.map((opt, idx) => {
                  const isKey = correctAnswers.includes(opt.id);
                  return (
                    <div key={opt.id} className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => toggleCorrectAnswer(opt.id)}
                        className={`px-2.5 py-2 rounded-lg border text-xs font-bold shrink-0 cursor-pointer ${
                          isKey
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                        title="Tandai sebagai kunci jawaban"
                      >
                        {opt.id} {isKey ? '✓' : ''}
                      </button>

                      {qType === 'benar_salah' ? (
                        <input
                          type="text"
                          readOnly
                          value={opt.text}
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-200 bg-slate-100 text-sm text-slate-700"
                        />
                      ) : (
                        <input
                          type="text"
                          required={idx < 2}
                          maxLength={1000}
                          value={opt.text}
                          onChange={(e) => {
                            const val = e.target.value;
                            setOptions((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, text: val } : item))
                            );
                          }}
                          placeholder={`Teks pilihan ${opt.id}`}
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-lg bg-[#0B2447] text-white text-sm font-semibold hover:bg-[#133463] disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Soal'}
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-slate-500 py-6 text-center">Memuat daftar soal...</p>
        ) : questions.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-slate-300 rounded-xl">
            <FileSpreadsheet className="w-9 h-9 text-slate-400 mx-auto mb-2.5" />
            <p className="text-sm font-semibold text-slate-800">
              Belum ada butir soal di paket ujian ini
            </p>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              Tambahkan soal satu per satu atau impor sekaligus melalui berkas Excel/CSV.
            </p>
            <button
              type="button"
              onClick={handleOpenNew}
              className="px-4 py-2 rounded-lg bg-[#0B2447] text-white text-xs font-semibold hover:bg-[#133463] cursor-pointer"
            >
              Tambah Soal Pertama
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {questions.map((q, idx) => (
              <div
                key={q.id}
                className="p-4 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1.5">
                    <span className="font-bold text-[#0B2447] tabular-nums">No. {idx + 1}</span>
                    <span aria-hidden="true">·</span>
                    <span>{getQuestionTypeLabel(q.type)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Bobot {q.weight}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-emerald-700">
                      Kunci: {q.correctAnswers.join(', ') || '-'}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 whitespace-pre-line">
                    {q.prompt}
                  </p>
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600">
                    {q.options.map((opt) => {
                      const isKey = q.correctAnswers.includes(opt.id);
                      return (
                        <div
                          key={opt.id}
                          className={`px-2.5 py-1.5 rounded border ${
                            isKey
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-semibold'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          {opt.id}. {opt.text}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleEdit(q)}
                    className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    title="Edit soal"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteQuestion(q.id)}
                    className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                    title="Hapus soal"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

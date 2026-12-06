import ExcelJS from 'exceljs';
import type { ExamSession, QuestionOption, QuestionType } from '../types';
import { formatDateTimeId, getSessionStatusLabel } from './utils';

export interface ImportedQuestionRow {
  type: QuestionType;
  prompt: string;
  options: QuestionOption[];
  correctAnswers: string[];
  weight: number;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportSessionsToExcel(
  examTitle: string,
  sessions: ExamSession[]
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SAS ONLINE PAI SD NEGERI 003 BATAM KOTA';
  const sheet = workbook.addWorksheet('Rekap Hasil Ujian');

  sheet.columns = [
    { header: 'No', key: 'no', width: 6 },
    { header: 'Nama Peserta', key: 'name', width: 28 },
    { header: 'Kelas', key: 'kelas', width: 10 },
    { header: 'Ujian', key: 'examTitle', width: 32 },
    { header: 'Waktu Masuk', key: 'startedAt', width: 22 },
    { header: 'Waktu Selesai', key: 'submittedAt', width: 22 },
    { header: 'Status Ujian', key: 'status', width: 20 },
    { header: 'Nilai Akhir', key: 'score', width: 14 },
    { header: 'PG Biasa (Benar/Total)', key: 'pg', width: 20 },
    { header: 'PG Kompleks (Benar/Total)', key: 'pgKompleks', width: 22 },
    { header: 'Benar/Salah (Benar/Total)', key: 'bs', width: 22 },
    { header: 'Alasan Dikeluarkan', key: 'kickedReason', width: 30 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0B2447' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow.height = 24;

  sessions.forEach((s, index) => {
    const bd = s.breakdownByType;
    sheet.addRow({
      no: index + 1,
      name: s.studentName,
      kelas: s.studentClass,
      examTitle: s.examTitle,
      startedAt: formatDateTimeId(s.startedAt),
      submittedAt: formatDateTimeId(s.submittedAt),
      status: getSessionStatusLabel(s.status),
      score: typeof s.score === 'number' ? s.score : '-',
      pg: bd?.pg ? `${bd.pg.correct}/${bd.pg.total} (${bd.pg.earned}/${bd.pg.max})` : '-',
      pgKompleks: bd?.pg_kompleks
        ? `${bd.pg_kompleks.correct}/${bd.pg_kompleks.total} (${bd.pg_kompleks.earned}/${bd.pg_kompleks.max})`
        : '-',
      bs: bd?.benar_salah
        ? `${bd.benar_salah.correct}/${bd.benar_salah.total} (${bd.benar_salah.earned}/${bd.benar_salah.max})`
        : '-',
      kickedReason: s.kickedReason || '-',
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const safeName = examTitle.replace(/[^a-zA-Z0-9_\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Rekap_Ujian';
  triggerBlobDownload(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    `Rekap_${safeName}.xlsx`
  );
}

export async function downloadQuestionTemplateExcel(): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Template Soal');

  sheet.columns = [
    { header: 'Jenis (pg / pg_kompleks / benar_salah)', key: 'type', width: 28 },
    { header: 'Pertanyaan', key: 'prompt', width: 48 },
    { header: 'Opsi A', key: 'optA', width: 24 },
    { header: 'Opsi B', key: 'optB', width: 24 },
    { header: 'Opsi C', key: 'optC', width: 24 },
    { header: 'Opsi D', key: 'optD', width: 24 },
    { header: 'Kunci Jawaban (misal: A atau A,C atau Benar)', key: 'key', width: 32 },
    { header: 'Bobot Nilai', key: 'weight', width: 12 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0B2447' },
  };

  sheet.addRow({
    type: 'pg',
    prompt: 'Rukun Islam yang pertama adalah...',
    optA: 'Mengucapkan dua kalimat syahadat',
    optB: 'Melaksanakan salat lima waktu',
    optC: 'Membayar zakat fitrah',
    optD: 'Berpuasa di bulan Ramadan',
    key: 'A',
    weight: 10,
  });
  sheet.addRow({
    type: 'pg_kompleks',
    prompt: 'Pilihlah perilaku yang mencerminkan sifat jujur (lebih dari satu):',
    optA: 'Mengakui kesalahan jika bersalah',
    optB: 'Menyontek saat ulangan',
    optC: 'Mengembalikan barang temuan kepada pemiliknya',
    optD: 'Berbicara sesuai kenyataan',
    key: 'A,C,D',
    weight: 15,
  });
  sheet.addRow({
    type: 'benar_salah',
    prompt: 'Salat Subuh berjumlah dua rakaat.',
    optA: 'Benar',
    optB: 'Salah',
    optC: '',
    optD: '',
    key: 'Benar',
    weight: 10,
  });

  const buffer = await workbook.xlsx.writeBuffer();
  triggerBlobDownload(
    new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'Template_Import_Soal_PAI.xlsx'
  );
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function normalizeImportedRow(cells: string[]): ImportedQuestionRow | null {
  const rawType = (cells[0] || '').trim().toLowerCase();
  let type: QuestionType = 'pg';
  if (rawType.includes('kompleks')) type = 'pg_kompleks';
  else if (rawType.includes('benar') || rawType.includes('salah') || rawType === 'bs') type = 'benar_salah';
  else if (rawType === 'pg' || rawType.includes('ganda')) type = 'pg';
  else return null;

  const prompt = (cells[1] || '').trim();
  if (!prompt) return null;

  const weightNum = Number(cells[7]);
  const weight = Number.isFinite(weightNum) && weightNum > 0 && weightNum <= 100 ? weightNum : 10;
  const rawKey = (cells[6] || '').trim();

  if (type === 'benar_salah') {
    const keyUpper = rawKey.toLowerCase();
    const ans = keyUpper.startsWith('s') || keyUpper === 'b' ? 'Salah' : 'Benar';
    return {
      type,
      prompt: prompt.slice(0, 3000),
      options: [
        { id: 'Benar', text: 'Benar' },
        { id: 'Salah', text: 'Salah' },
      ],
      correctAnswers: [ans],
      weight,
    };
  }

  const optionIds = ['A', 'B', 'C', 'D'];
  const options: QuestionOption[] = [];
  for (let i = 0; i < 4; i++) {
    const txt = (cells[2 + i] || '').trim();
    if (txt) {
      options.push({ id: optionIds[i], text: txt.slice(0, 1000) });
    }
  }
  if (options.length < 2) return null;

  const validIds = new Set(options.map((o) => o.id));
  const parsedKeys = rawKey
    .split(/[,;/\s]+/)
    .map((k) => k.trim().toUpperCase())
    .filter((k) => validIds.has(k));

  const correctAnswers =
    parsedKeys.length > 0 ? Array.from(new Set(parsedKeys)) : [options[0].id];

  return {
    type,
    prompt: prompt.slice(0, 3000),
    options,
    correctAnswers: type === 'pg' ? [correctAnswers[0]] : correctAnswers,
    weight,
  };
}

export async function parseQuestionsFromFile(file: File): Promise<ImportedQuestionRow[]> {
  const lower = file.name.toLowerCase();
  const rows: string[][] = [];

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    rows.push(...parseCsvLines(text));
  } else {
    const buffer = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];
    sheet.eachRow((row) => {
      const vals: string[] = [];
      for (let col = 1; col <= 8; col++) {
        const cellVal = row.getCell(col).text ?? '';
        vals.push(String(cellVal).trim());
      }
      if (vals.some((v) => v.length > 0)) rows.push(vals);
    });
  }

  if (rows.length === 0) return [];

  // Skip header row if first cell looks like header
  const firstCell = (rows[0][0] || '').toLowerCase();
  const startIdx = firstCell.includes('jenis') || firstCell.includes('type') ? 1 : 0;

  const parsed: ImportedQuestionRow[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const item = normalizeImportedRow(rows[i]);
    if (item) parsed.push(item);
  }
  return parsed;
}

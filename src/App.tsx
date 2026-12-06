import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { ArrowRight, BookOpenCheck, ShieldCheck } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SchoolCrest, SchoolHeader } from './components/SchoolHeader';
import { db } from './firebase';
import { AppLink, useRoute } from './lib/router';
import { PengawasPage } from './pages/PengawasPage';
import { PesertaPage } from './pages/PesertaPage';
import { DEFAULT_SCHOOL_SETTINGS, type SchoolSettings } from './types';

function LandingPage({ settings }: { settings: SchoolSettings }) {
  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="h-2.5 bg-gradient-to-r from-[#0B2447] via-[#133463] to-[#D4AF37]" />
        <div className="p-6 sm:p-10 lg:p-12">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-6">
            <SchoolCrest logoUrl={settings.logoUrl} />
            <div>
              <p className="text-xs sm:text-sm font-bold text-[#B48A1E] tracking-wide">
                Tahun Pelajaran {settings.academicYear}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#0B2447] leading-tight">
                {settings.examTitlePrefix} · {settings.schoolName}
              </h1>
            </div>
          </div>

          <p className="text-base text-slate-600 max-w-2xl leading-relaxed mb-8">
            Sistem ujian online resmi Pendidikan Agama Islam yang ringan, aman, dan dapat diakses langsung dari ponsel maupun komputer sekolah. Pilih portal sesuai peran Anda di bawah ini.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <AppLink
              to="/peserta"
              className="group p-6 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-[#0B2447] transition-all flex flex-col justify-between"
            >
              <div>
                <div className="w-11 h-11 rounded-lg bg-[#0B2447] text-amber-300 flex items-center justify-center mb-4">
                  <BookOpenCheck className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-[#0B2447] mb-1.5">
                  Halaman Peserta Ujian
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed mb-5">
                  Khusus murid kelas 5 dan 6. Masuk menggunakan nama lengkap dan kelas untuk mengerjakan soal SAS PAI secara langsung.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2447] group-hover:translate-x-0.5 transition-transform">
                Masuk Ruang Peserta
                <ArrowRight className="w-4 h-4" />
              </span>
            </AppLink>

            <AppLink
              to="/pengawas"
              className="group p-6 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-[#B48A1E] transition-all flex flex-col justify-between"
            >
              <div>
                <div className="w-11 h-11 rounded-lg bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[#0B2447] flex items-center justify-center mb-4">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-[#0B2447] mb-1.5">
                  Halaman Pengawas & Guru
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed mb-5">
                  Khusus guru dan pengawas ruang. Kelola paket ujian, bank soal, pantau peserta real-time, dan unduh rekap nilai Excel.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B2447] group-hover:translate-x-0.5 transition-transform">
                Masuk Portal Pengawas
                <ArrowRight className="w-4 h-4" />
              </span>
            </AppLink>
          </div>
        </div>
      </div>
    </main>
  );
}

export default function App() {
  const route = useRoute();
  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS);
  const [examLocked, setExamLocked] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'school'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<SchoolSettings>;
          setSettings({
            schoolName: data.schoolName || DEFAULT_SCHOOL_SETTINGS.schoolName,
            academicYear: data.academicYear || DEFAULT_SCHOOL_SETTINGS.academicYear,
            examTitlePrefix: data.examTitlePrefix || DEFAULT_SCHOOL_SETTINGS.examTitlePrefix,
            logoUrl: data.logoUrl || '',
            classes:
              Array.isArray(data.classes) && data.classes.length > 0
                ? data.classes
                : DEFAULT_SCHOOL_SETTINGS.classes,
            updatedAt: data.updatedAt || null,
          });
        }
      },
      () => {
        // Fallback ke default settings jika dokumen belum dibuat oleh guru
      }
    );
    return unsub;
  }, []);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <SchoolHeader
          settings={settings}
          currentRoute={route}
          lockedMode={route === '/peserta' && examLocked}
        />

        <div className="flex-1">
          {route === '/peserta' ? (
            <PesertaPage settings={settings} onExamLockChange={setExamLocked} />
          ) : route === '/pengawas' ? (
            <PengawasPage settings={settings} />
          ) : (
            <LandingPage settings={settings} />
          )}
        </div>

        <footer className="border-t border-slate-200 bg-white py-4 px-4 text-center text-xs text-slate-500">
          {settings.examTitlePrefix} · {settings.schoolName} · Tahun Pelajaran {settings.academicYear}
        </footer>
      </div>
    </ErrorBoundary>
  );
}

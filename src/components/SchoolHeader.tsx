import React from 'react';
import { AppLink, type AppRoutePath } from '../lib/router';
import type { SchoolSettings } from '../types';

interface SchoolHeaderProps {
  settings: SchoolSettings;
  currentRoute: AppRoutePath;
  lockedMode?: boolean;
  rightAction?: React.ReactNode;
}

export function SchoolCrest({ logoUrl }: { logoUrl?: string | null }) {
  const [imgError, setImgError] = React.useState(false);

  if (logoUrl && !imgError) {
    return (
      <img
        src={logoUrl}
        alt="Logo Sekolah"
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 border border-amber-300/60 shrink-0"
      />
    );
  }

  return (
    <div
      className="w-9 h-9 rounded-lg bg-gradient-to-br from-[#133463] to-[#0B2447] border border-amber-400/70 flex items-center justify-center shrink-0"
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="w-5 h-5" fill="none">
        <path
          d="M16 3L27 7.5V15.5C27 22.1 22.3 27.6 16 29.5C9.7 27.6 5 22.1 5 15.5V7.5L16 3Z"
          stroke="#FBBF24"
          strokeWidth="1.8"
          fill="#0B2447"
        />
        <path
          d="M10.5 13.5C12.5 12 14.5 12 16 13.5C17.5 12 19.5 12 21.5 13.5V21C19.5 19.8 17.5 19.8 16 21C14.5 19.8 12.5 19.8 10.5 21V13.5Z"
          stroke="#FFFFFF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="8.5" r="1.4" fill="#FBBF24" />
      </svg>
    </div>
  );
}

export function SchoolHeader({
  settings,
  currentRoute,
  lockedMode = false,
  rightAction,
}: SchoolHeaderProps) {
  return (
    <header className="bg-[#0B2447] text-white border-b-2 border-[#D4AF37]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
        <AppLink
          to={lockedMode ? '/peserta' : '/'}
          className="flex items-center gap-3 min-w-0 shrink-0 focus-visible:outline-2 focus-visible:outline-amber-300 rounded-md"
        >
          <SchoolCrest logoUrl={settings.logoUrl} />
          <span className="font-bold text-sm sm:text-base tracking-tight text-white whitespace-nowrap truncate max-w-[200px] sm:max-w-xs">
            {settings.examTitlePrefix} · {settings.schoolName}
          </span>
        </AppLink>

        {!lockedMode && (
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-200">
            <AppLink
              to="/"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-amber-300 ${
                currentRoute === '/' ? 'text-amber-300 underline underline-offset-4' : ''
              }`}
            >
              Beranda
            </AppLink>
            <AppLink
              to="/peserta"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-amber-300 ${
                currentRoute === '/peserta' ? 'text-amber-300 underline underline-offset-4' : ''
              }`}
            >
              Halaman Peserta
            </AppLink>
            <AppLink
              to="/pengawas"
              className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-amber-300 ${
                currentRoute === '/pengawas' ? 'text-amber-300 underline underline-offset-4' : ''
              }`}
            >
              Halaman Pengawas
            </AppLink>
          </nav>
        )}

        <div className="flex items-center gap-3 shrink-0">
          {rightAction ? (
            rightAction
          ) : (
            <AppLink
              to={currentRoute === '/pengawas' ? '/peserta' : '/pengawas'}
              className="px-3.5 py-2 rounded-lg bg-[#D4AF37] text-[#0B2447] text-xs sm:text-sm font-bold hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0"
            >
              {currentRoute === '/pengawas' ? 'Mode Peserta' : 'Portal Pengawas'}
            </AppLink>
          )}
        </div>
      </div>
    </header>
  );
}

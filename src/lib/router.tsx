import React, { useEffect, useState } from 'react';

export type AppRoutePath = '/' | '/peserta' | '/pengawas';

function normalizePath(pathname: string): AppRoutePath {
  const cleaned = pathname.replace(/\/+$/, '') || '/';
  if (cleaned === '/peserta') return '/peserta';
  if (cleaned === '/pengawas') return '/pengawas';
  return '/';
}

export function navigateTo(path: AppRoutePath) {
  if (normalizePath(window.location.pathname) === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, behavior: 'auto' });
}

export function useRoute(): AppRoutePath {
  const [route, setRoute] = useState<AppRoutePath>(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return route;
}

interface AppLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  to: AppRoutePath;
  children: React.ReactNode;
}

export function AppLink({ to, onClick, children, ...rest }: AppLinkProps) {
  return (
    <a
      href={to}
      onClick={(e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          navigateTo(to);
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

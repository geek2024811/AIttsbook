import { useState } from 'react';
import { HomePage } from './pages/HomePage';
import { ReaderPage } from './pages/ReaderPage';
import { AdminPage } from './pages/AdminPage';
import type { Book } from './types';

type ViewState =
  | { type: 'home' }
  | { type: 'reader'; book: Book }
  | { type: 'admin' };

export function App() {
  const [view, setView] = useState<ViewState>(() =>
    window.location.hash === '#/admin' ? { type: 'admin' } : { type: 'home' }
  );

  const goHome = () => {
    window.location.hash = '';
    setView({ type: 'home' });
  };

  const goAdmin = () => {
    window.location.hash = '#/admin';
    setView({ type: 'admin' });
  };

  if (view.type === 'admin') {
    return <AdminPage onBackToFront={goHome} />;
  }

  if (view.type === 'reader') {
    return <ReaderPage book={view.book} onBack={goHome} onOpenAdmin={goAdmin} />;
  }

  return (
    <HomePage
      onOpenBook={(book) => setView({ type: 'reader', book })}
      onOpenAdmin={goAdmin}
    />
  );
}

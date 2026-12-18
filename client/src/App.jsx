import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import LoginForm from './components/LoginForm.jsx';
import QuoteBuilderPage from './pages/QuoteBuilderPage.jsx';

function AppShell() {
  const { user, checking, logout } = useAuth();

  if (checking) return <p className="loading-text">Loading...</p>;
  if (!user) return <LoginForm />;

  return (
    <div className="app-shell">
      <nav className="top-nav">
        <span className="brand">QuoteBrace</span>
        <span className="signed-in-as">{user.displayName}</span>
        <button type="button" onClick={logout}>Sign out</button>
      </nav>
      <main>
        <QuoteBuilderPage />
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

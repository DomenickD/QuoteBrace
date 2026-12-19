import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import LoginForm from './components/LoginForm.jsx';
import QuoteBuilderPage from './pages/QuoteBuilderPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

function AppShell() {
  const { user, checking, logout } = useAuth();
  const [view, setView] = React.useState('quotes');

  const [dark,setDark]=React.useState(()=>localStorage.getItem('qb.theme')==='dark');
  React.useEffect(()=>{
    document.documentElement.dataset.theme=dark?'dark':'light';
    localStorage.setItem('qb.theme',dark?'dark':'light');
  },[dark]);

  if (checking) return <p className="loading-text">Loading...</p>;
  if (!user) return <LoginForm />;

  return (
    <div className="app-shell">
      <nav className="top-nav">
        <span className="brand">QuoteBrace</span>
        <span className="signed-in-as">{user.displayName}</span>
        <button type="button" className="link" aria-pressed={view==='settings'} onClick={()=>setView(view==='settings'?'quotes':'settings')}>
          {view==='settings'?'Quotes':'Settings'}</button>
        <button type="button" aria-pressed={dark} onClick={()=>setDark(!dark)}>Dark mode</button>
        <button type="button" onClick={logout}>Sign out</button>
      </nav>
      <main>
        {view==='settings' ? <SettingsPage /> : <QuoteBuilderPage />}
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

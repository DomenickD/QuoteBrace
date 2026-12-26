import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import LoginForm from './components/LoginForm.jsx';
import QuoteBuilderPage from './pages/QuoteBuilderPage.jsx';
import Billing from './pages/Billing';
import {GmailProvider} from './components/Gmail';
import SettingsPage from './pages/SettingsPage.jsx';

function AppShell() {
  const { user, checking, logout } = useAuth();
  const [view, setView] = React.useState(['freshbooks','gmail'].some(key=>new URLSearchParams(location.search).has(key))?'settings':'quotes');
  const [quote,setQuote]=React.useState(null);
  const dirty=React.useRef(false);
  function go(next,id=null){
    if(dirty.current&&!window.confirm('Leave this quote and discard unsaved changes?'))return;
    dirty.current=false;
    setQuote(id);
    setView(next);
  }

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
        <a className="brand" href="/" aria-label="QuoteBrace home">QuoteBrace</a>
        <span className="signed-in-as">{user.displayName}</span>
        {['quotes','customers','invoices','settings'].map(v=>
          <button key={v} type="button" aria-pressed={view===v} onClick={()=>view!==v&&go(v)}>{v[0].toUpperCase()+v.slice(1)}</button>)}
        <button type="button" aria-pressed={dark} onClick={()=>setDark(!dark)}>Dark mode</button>
        <button type="button" onClick={logout}>Sign out</button>
      </nav>
      <GmailProvider key={user.id}><main>
        {view==='settings' ? <SettingsPage /> : view==='quotes'? <QuoteBuilderPage initial={quote} dirtyRef={dirty}/> : <Billing key={view} view={view} go={go}/>}
      </main></GmailProvider>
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

import React, { useEffect, useState } from 'react';
import {GmailSettings} from '../components/Gmail';
import {FreshBooksSettings} from '../components/FreshBooks';
import InvoiceThemePreview from '../components/InvoiceThemePreview';
import { api } from '../api.js';

export default function SettingsPage() {
  const [profile, setProfile] = useState(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.settings().then(s => setProfile(s.profile || {})).catch(e => setError(e.message));
  }, []);

  function edit(patch) {
    setProfile({ ...profile, ...patch });
    setSaved(false);
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      setProfile(await api.businessProfile(profile));
      setSaved(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return <p className="loading-text">Loading...</p>;

  return (
    <fieldset disabled={busy}>
      <header><div><small>Workspace</small><h1>Settings</h1></div></header>
      {error && <p className="error-text">{error}</p>}
      <nav className="actions" aria-label="Integration settings">
        <a href="#gmail-settings">Gmail setup</a>
        <a href="#freshbooks-settings">FreshBooks setup</a>
      </nav>
      <section>
        <h2>Business profile</h2>
        <p>Shown on every invoice you issue. Changes never affect invoices already issued.</p>
        <div className="grid">
          <label>Business name<input value={profile.businessName || ''} onChange={e => edit({ businessName: e.target.value })} /></label>
          <label>Owner / contact phone<input value={profile.phone || ''} onChange={e => edit({ phone: e.target.value })} /></label>
          <label>Email<input type="email" value={profile.email || ''} onChange={e => edit({ email: e.target.value })} /></label>
          <label>Website<input value={profile.website || ''} onChange={e => edit({ website: e.target.value })} /></label>
          <label>License number (optional)<input value={profile.license || ''} onChange={e => edit({ license: e.target.value })} /></label>
        </div>
        <label>Business address<textarea value={profile.address || ''} onChange={e => edit({ address: e.target.value })} /></label>
        <label>Default payment terms / invoice notes<textarea value={profile.defaultTerms || ''} onChange={e => edit({ defaultTerms: e.target.value })} /></label>
        <InvoiceThemePreview theme={profile.invoiceTheme || 'classic'}
          onChange={invoiceTheme=>edit({invoiceTheme})}/>
        <button onClick={save}>Save business profile</button>
        {saved && <p role="status">Saved.</p>}
      </section>
      <GmailSettings/>
      <FreshBooksSettings/>
    </fieldset>
  );
}

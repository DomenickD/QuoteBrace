import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function CustomerQuoteView({ quoteId, onBack }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api.getCustomerView(quoteId).then(setView).catch((err) => setError(err.message));
  }, [quoteId]);

  function buildCopyText() {
    if (!view) return '';
    const lines = [
      `Quote: ${view.jobType || 'Job'}`,
      view.dimensions ? `Dimensions: ${view.dimensions.length} x ${view.dimensions.width} x ${view.dimensions.height} ${view.dimensions.unit}` : null,
      view.materialPreferences ? `Materials: ${view.materialPreferences}` : null,
      '',
      'Scope:',
      ...view.scopeSummary.map((s) => `- ${s.name} (${s.quantityNeeded} ${s.unit})`),
      '',
      `Total: $${view.total.toFixed(2)}`,
    ].filter((l) => l !== null);
    return lines.join('\n');
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(buildCopyText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy to clipboard - select and copy the text manually.');
    }
  }

  return (
    <section className="panel customer-view-panel">
      <div className="customer-view-header">
        <h2>Customer quote</h2>
        <button type="button" onClick={onBack}>Back to builder</button>
      </div>
      {error && <p className="error-text">{error}</p>}
      {view && (
        <>
          <p className="customer-note">
            This view never shows crew pay, overhead, or profit - only the job description and bottom-line price.
          </p>
          <div className="customer-quote-card">
            <h3>{view.jobType || 'Job'}</h3>
            {view.dimensions && (
              <p>Dimensions: {view.dimensions.length} x {view.dimensions.width} x {view.dimensions.height} {view.dimensions.unit}</p>
            )}
            {view.materialPreferences && <p>Materials: {view.materialPreferences}</p>}
            <h4>Scope</h4>
            <ul>
              {view.scopeSummary.map((s, i) => <li key={i}>{s.name} ({s.quantityNeeded} {s.unit})</li>)}
            </ul>
            <p className="customer-total">Total: ${view.total.toFixed(2)}</p>
          </div>
          <button type="button" onClick={handleCopy}>{copied ? 'Copied!' : 'Copy for customer'}</button>
        </>
      )}
    </section>
  );
}

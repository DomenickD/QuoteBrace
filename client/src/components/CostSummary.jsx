import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function CostSummary({ quote, onQuoteUpdated, onFinalized }) {
  const [totals, setTotals] = useState(null);
  const [error, setError] = useState(null);
  const [finalizing, setFinalizing] = useState(false);

  const totalsKey = JSON.stringify({
    materials: quote.materials.map((m) => [m.priceStatus, m.unitPrice, m.quantityNeeded, m.packSize, m.wastePercent]),
    crew: quote.crew,
    otherCosts: quote.otherCosts,
    targetMarginPercent: quote.targetMarginPercent,
  });

  useEffect(() => {
    api.getTotals(quote.id).then(setTotals).catch((err) => setError(err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.id, totalsKey]);

  async function saveAssumptions(fields) {
    try {
      const saved = await api.updateAssumptions(quote.id, {
        otherCosts: fields.otherCosts ?? quote.otherCosts,
        targetMarginPercent: fields.targetMarginPercent ?? quote.targetMarginPercent,
      });
      onQuoteUpdated({ ...quote, ...saved });
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleFinalize() {
    setFinalizing(true);
    setError(null);
    try {
      const finalized = await api.finalize(quote.id);
      onFinalized(finalized);
    } catch (err) {
      setError(err.message);
      if (err.body && err.body.errors) setTotals((t) => ({ ...t, readyToFinalize: { ready: false, errors: err.body.errors } }));
    } finally {
      setFinalizing(false);
    }
  }

  const ready = totals && totals.readyToFinalize && totals.readyToFinalize.ready;

  return (
    <section className="panel cost-summary-panel">
      <h2>Private cost summary</h2>
      <div className="assumptions-row">
        <label>
          Other costs / overhead ($)
          <input
            type="number"
            min="0"
            step="any"
            value={quote.otherCosts ?? ''}
            disabled={quote.status === 'finalized'}
            onChange={(e) => onQuoteUpdated({ ...quote, otherCosts: e.target.value === '' ? null : Number(e.target.value) })}
            onBlur={(e) => saveAssumptions({ otherCosts: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
        <label>
          Target margin (%)
          <input
            type="number"
            min="0"
            max="99"
            step="any"
            value={quote.targetMarginPercent ?? ''}
            disabled={quote.status === 'finalized'}
            onChange={(e) => onQuoteUpdated({ ...quote, targetMarginPercent: e.target.value === '' ? null : Number(e.target.value) })}
            onBlur={(e) => saveAssumptions({ targetMarginPercent: e.target.value === '' ? null : Number(e.target.value) })}
          />
        </label>
      </div>

      {totals && (
        <dl className="totals-list">
          <dt>Materials total</dt><dd>{totals.materialsTotal != null ? `$${totals.materialsTotal.toFixed(2)}` : '-'}</dd>
          <dt>Crew total</dt><dd>{totals.crewTotal != null ? `$${totals.crewTotal.toFixed(2)}` : '-'}</dd>
          <dt>Estimated cost</dt><dd>{totals.estimatedCost != null ? `$${totals.estimatedCost.toFixed(2)}` : '-'}</dd>
          <dt>Pre-tax quote</dt><dd className="quote-total">{totals.preTaxQuote != null ? `$${totals.preTaxQuote.toFixed(2)}` : '-'}</dd>
          <dt>Estimated profit</dt><dd>{totals.estimatedProfit != null ? `$${totals.estimatedProfit.toFixed(2)}` : '-'}</dd>
        </dl>
      )}

      {totals && !ready && totals.readyToFinalize.errors.length > 0 && (
        <ul className="blocking-errors">
          {totals.readyToFinalize.errors.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
      )}

      {error && <p className="error-text">{error}</p>}

      {quote.status === 'finalized' ? (
        <p className="finalized-note">This quote is finalized.</p>
      ) : (
        <button
          type="button"
          disabled={!ready || finalizing}
          title={!ready && totals ? totals.readyToFinalize.errors.join('\n') : ''}
          onClick={handleFinalize}
        >
          {finalizing ? 'Finalizing...' : 'Finalize quote'}
        </button>
      )}
    </section>
  );
}

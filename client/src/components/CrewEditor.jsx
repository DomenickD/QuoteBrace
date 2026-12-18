import React, { useState } from 'react';
import { api } from '../api.js';

export default function CrewEditor({ quote, onQuoteUpdated, readOnly }) {
  const [error, setError] = useState(null);

  async function save(crew) {
    try {
      const saved = await api.updateCrew(quote.id, crew);
      onQuoteUpdated({ ...quote, crew: saved });
    } catch (err) {
      setError(err.message);
    }
  }

  function updateLocal(crew) {
    onQuoteUpdated({ ...quote, crew });
  }

  function updateWorker(index, field, value) {
    const crew = quote.crew.map((w, i) => (i === index ? { ...w, [field]: value } : w));
    updateLocal(crew);
  }

  function addWorker() {
    save([...quote.crew, { name: `Worker ${quote.crew.length + 1}`, dayRate: null, days: null }]);
  }

  function removeWorker(index) {
    save(quote.crew.filter((_, i) => i !== index));
  }

  return (
    <section className="panel crew-panel">
      <h2>Crew</h2>
      {error && <p className="error-text">{error}</p>}
      {quote.crew.length === 0 && <p className="chat-empty">No crew members yet.</p>}
      {quote.crew.map((worker, i) => (
        <div key={worker.id || i} className="crew-row">
          <input
            value={worker.name}
            disabled={readOnly}
            onChange={(e) => updateWorker(i, 'name', e.target.value)}
            onBlur={() => save(quote.crew)}
            placeholder="Name/role"
          />
          <label>
            Day rate ($)
            <input
              type="number"
              min="0"
              step="any"
              value={worker.dayRate ?? ''}
              disabled={readOnly}
              onChange={(e) => updateWorker(i, 'dayRate', e.target.value === '' ? null : Number(e.target.value))}
              onBlur={() => save(quote.crew)}
            />
          </label>
          <label>
            Days
            <input
              type="number"
              min="0"
              step="any"
              value={worker.days ?? ''}
              disabled={readOnly}
              onChange={(e) => updateWorker(i, 'days', e.target.value === '' ? null : Number(e.target.value))}
              onBlur={() => save(quote.crew)}
            />
          </label>
          {!readOnly && (
            <button type="button" className="remove-link" onClick={() => removeWorker(i)}>Remove</button>
          )}
        </div>
      ))}
      {!readOnly && <button type="button" onClick={addWorker}>+ Add crew member</button>}
    </section>
  );
}

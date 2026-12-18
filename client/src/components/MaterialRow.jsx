import React, { useState } from 'react';
import { api } from '../api.js';
import PriceStatusBadge from './PriceStatusBadge.jsx';

export default function MaterialRow({ quote, material, onChanged, readOnly }) {
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [manualPrice, setManualPrice] = useState(material.unitPrice ?? '');
  const [manualSource, setManualSource] = useState('');

  async function patch(fields) {
    try {
      const updated = await api.updateMaterial(quote.id, material.id, fields);
      onChanged(updated);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSearch() {
    setSearching(true);
    setError(null);
    try {
      const result = await api.searchMaterialPrice(quote.id, material.id);
      onChanged({ ...material, searchCandidates: result.candidates, _usingFixtures: result.usingFixtures });
    } catch (err) {
      setError(err.message);
    } finally {
      setSearching(false);
    }
  }

  async function useCandidate(candidate) {
    try {
      const updated = await api.confirmMaterialPrice(quote.id, material.id, {
        unitPrice: candidate.unitPrice,
        sourceUrl: candidate.sourceUrl,
        sourceTitle: candidate.sourceTitle,
        source: 'search',
      });
      onChanged(updated);
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveManualPrice() {
    const price = Number(manualPrice);
    if (!price || Number.isNaN(price)) {
      setError('Enter a valid manual price.');
      return;
    }
    try {
      const updated = await api.confirmMaterialPrice(quote.id, material.id, {
        unitPrice: price,
        source: 'manual',
        sourceTitle: manualSource || 'Manually entered by owner',
      });
      onChanged(updated);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="material-row">
      <div className="material-fields">
        <input
          className="material-name"
          value={material.name}
          disabled={readOnly}
          onChange={(e) => onChanged({ ...material, name: e.target.value })}
          onBlur={(e) => patch({ name: e.target.value })}
          placeholder="Material name"
        />
        <input
          value={material.specNotes || ''}
          disabled={readOnly}
          onChange={(e) => onChanged({ ...material, specNotes: e.target.value })}
          onBlur={(e) => patch({ specNotes: e.target.value })}
          placeholder="Spec notes"
        />
        <div className="material-qty-row">
          <label>
            Qty
            <input
              type="number"
              min="0"
              step="any"
              value={material.quantityNeeded}
              disabled={readOnly}
              onChange={(e) => onChanged({ ...material, quantityNeeded: Number(e.target.value) })}
              onBlur={(e) => patch({ quantityNeeded: Number(e.target.value) })}
            />
          </label>
          <label>
            Unit
            <input
              value={material.unit}
              disabled={readOnly}
              onChange={(e) => onChanged({ ...material, unit: e.target.value })}
              onBlur={(e) => patch({ unit: e.target.value })}
            />
          </label>
          <label>
            Pack size
            <input
              type="number"
              min="0.01"
              step="any"
              value={material.packSize}
              disabled={readOnly}
              onChange={(e) => onChanged({ ...material, packSize: Number(e.target.value) })}
              onBlur={(e) => patch({ packSize: Number(e.target.value) })}
            />
          </label>
          <label>
            Waste %
            <input
              type="number"
              min="0"
              step="any"
              value={material.wastePercent}
              disabled={readOnly}
              onChange={(e) => onChanged({ ...material, wastePercent: Number(e.target.value) })}
              onBlur={(e) => patch({ wastePercent: Number(e.target.value) })}
            />
          </label>
        </div>
      </div>

      <div className="material-price">
        <PriceStatusBadge status={material.priceStatus} />
        {material.priceStatus === 'confirmed' && (
          <p className="price-confirmed-line">
            ${material.unitPrice} / pack
            {material.sourceUrl && (
              <> - <a href={material.sourceUrl} target="_blank" rel="noreferrer">source</a></>
            )}
            {material.checkedAt && <span className="checked-at"> (checked {new Date(material.checkedAt).toLocaleString()})</span>}
          </p>
        )}

        {!readOnly && (
          <>
            <button type="button" onClick={handleSearch} disabled={searching}>
              {searching ? 'Searching...' : 'Find material prices'}
            </button>

            {material.searchCandidates && material.searchCandidates.length > 0 && (
              <ul className="candidate-list">
                {material.searchCandidates.map((c, i) => (
                  <li key={i} className="candidate">
                    {c.isFixture && <span className="fixture-tag">FIXTURE DEMO DATA</span>}
                    <div>{c.productName}</div>
                    {c.sku && <div className="candidate-sku">SKU: {c.sku}</div>}
                    {c.packSize && <div>Pack size: {c.packSize} {c.unit || ''}</div>}
                    {c.unitPrice !== undefined ? (
                      <div>
                        Candidate price: ${c.unitPrice}
                        {c.sourceUrl && <> - <a href={c.sourceUrl} target="_blank" rel="noreferrer">{c.sourceTitle || 'source'}</a></>}
                      </div>
                    ) : (
                      <div className="no-price-text">No confirmable price/link found for this result.</div>
                    )}
                    <PriceStatusBadge status={c.status} />
                    {c.unitPrice !== undefined && c.hasSourceLink && (
                      <button type="button" onClick={() => useCandidate(c)}>Use this price</button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div className="manual-price-row">
              <label>
                Manual price
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value)}
                />
              </label>
              <label>
                Source note
                <input
                  type="text"
                  placeholder="e.g. called store, quoted in person"
                  value={manualSource}
                  onChange={(e) => setManualSource(e.target.value)}
                />
              </label>
              <button type="button" onClick={saveManualPrice}>Confirm / enter price</button>
            </div>
          </>
        )}
        {error && <p className="error-text">{error}</p>}
      </div>
    </div>
  );
}

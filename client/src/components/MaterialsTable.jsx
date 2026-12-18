import React from 'react';
import { api } from '../api.js';
import MaterialRow from './MaterialRow.jsx';

export default function MaterialsTable({ quote, onQuoteUpdated, readOnly }) {
  function updateMaterialLocally(updated) {
    const materials = quote.materials.map((m) => (m.id === updated.id ? updated : m));
    onQuoteUpdated({ ...quote, materials });
  }

  async function addMaterial() {
    const material = await api.addMaterial(quote.id);
    onQuoteUpdated({ ...quote, materials: [...quote.materials, material] });
  }

  async function removeMaterial(materialId) {
    await api.deleteMaterial(quote.id, materialId);
    onQuoteUpdated({ ...quote, materials: quote.materials.filter((m) => m.id !== materialId) });
  }

  return (
    <section className="panel materials-panel">
      <h2>Materials</h2>
      {quote.materials.map((material) => (
        <div key={material.id} className="material-row-wrapper">
          <MaterialRow quote={quote} material={material} onChanged={updateMaterialLocally} readOnly={readOnly} />
          {!readOnly && (
            <button type="button" className="remove-link" onClick={() => removeMaterial(material.id)}>
              Remove
            </button>
          )}
        </div>
      ))}
      {!readOnly && (
        <button type="button" onClick={addMaterial}>+ Add material</button>
      )}
    </section>
  );
}

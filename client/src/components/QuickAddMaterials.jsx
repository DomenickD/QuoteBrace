import React, {useRef, useState} from 'react';
import {choices, fresh, sameArea} from '../../../server/src/quotes/estimate.mjs';
import {usePrice} from './Estimator';

const framing = [
  ['2x4', [8,10,12,16]], ['2x6', [8,10,12,16]], ['2x8', [8,10,12,16]],
  ['2x10', [10,12]], ['2x12', [12,16]]
];

function boards(name, sizes) {
  return sizes.flatMap(([size, lengths]) => lengths.map(length => ({
    name, specNotes: `${size} x ${length} ft`, unit: 'each'
  })));
}

const groups = [
  ['Southern yellow pine (SYP)', boards('Southern yellow pine lumber', framing)],
  ['Pressure-treated lumber (PT)', boards('Pressure-treated lumber', [['1x4', [8,10,12]], ...framing])],
  ['Plywood sheathing', ['1/2','3/8','5/8','3/4'].map(thickness => ({
    name: 'Plywood sheathing', specNotes: `${thickness} in 4 x 8 ft`, unit: 'sheet'
  }))],
  ['Concrete accessories', [
    ...['3/8','1/2','5/8','3/4'].map(diameter => ({
      name: 'Rebar', specNotes: `${diameter} in x 16 ft`, unit: 'each'
    })),
    {name: 'Expansion joint', specNotes: '', unit: 'each'},
    ...[4,6,10].map(mil => ({name: 'Visqueen', specNotes: mil+' mil', unit: 'roll'})),
    {name: 'Rebar chair', specNotes: '', unit: 'each'}
  ]]
];

const items = groups.flatMap(([,rows]) => rows);
const label = item => [item.name,item.specNotes].filter(Boolean).join(' ');

export default function QuickAddMaterials({q,settings,change}) {
  const panel = useRef(null);
  const [values,setValues] = useState({});
  const [added,setAdded] = useState(0);
  const selected = items.filter(item => Number(values[label(item)]?.value) > 0);
  const remaining = 100 - q.materials.length;
  const overLimit = selected.length > remaining;
  const invalid = Object.values(values).some(entry => !entry.valid);

  function add() {
    const lines = selected.map(item => {
      const line = {...item, id:crypto.randomUUID(), quantityNeeded:Number(values[label(item)].value),
        packSize:1, wastePercent:0, unitPrice:null, priceStatus:'unpriced'};
      const price = choices(line,settings.catalog,settings.prefs,q.preferredStore)
        .find(p => fresh(p) && sameArea(p.area,q.preferredStore));
      return price ? {...line,...usePrice(price),priceStatus:'needs_confirmation'} : line;
    });
    change({materials:[...q.materials,...lines]});
    setValues({});
    setAdded(lines.length);
    panel.current.open = false;
    panel.current.querySelector('summary').focus();
  }

  return <details className="tool quick-add" ref={panel} onToggle={e=>{
    if(e.currentTarget.open) setAdded(0);
  }}>
    <summary>Quick Add Materials {added ? '· Added '+added : selected.length ? '· '+selected.length+' selected' : ''}</summary>
    <p>Enter quantities for the items you need. Blank boxes and zeros are skipped. Each selection adds a new line.</p>
    {groups.map(([title,rows])=>{
      const count = rows.filter(item=>selected.includes(item)).length;
      return <details key={title}>
        <summary>{title} · {count ? count+' selected' : rows.length}</summary>
        <div className="quick-items">
          {rows.map(item=>{
            const id = label(item);
            return <label key={id}>
              <span>{item.name.includes('lumber') || item.unit==='sheet' ? item.specNotes : id}
                <small>{item.unit}</small>
              </span>
              <input aria-label={id+' quantity'} type="number" inputMode="numeric" placeholder="0"
                min="0" max="1000000" step="1" value={values[id]?.value??''}
                onChange={e=>{
                  const input = e.target;
                  setValues({...values,[id]:{value:input.value,valid:input.validity.valid}});
                }}/>
            </label>;
          })}
        </div>
      </details>;
    })}
    <div className="quick-submit">
      {invalid&&<p role="alert">Enter whole quantities from 0 to 1,000,000.</p>}
      {overLimit&&<p role="alert">Only {remaining} more lines fit on this quote. Reduce your selection.</p>}
      <button type="button" disabled={invalid||overLimit||!selected.length} onClick={add}>
        Add selected materials to quote ({selected.length})
      </button>
    </div>
  </details>;
}

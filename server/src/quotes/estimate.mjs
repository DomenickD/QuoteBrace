export const referenceDate='2026-12-19';
import {round2,materialLineTotal} from './calc.mjs';
export const stores=["Lowe's","Home Depot","Mobile Home Depot"];
export const tiers=['Budget','Standard','Premium','My preferred products'];
// Defaults are editable estimating assumptions. Area always means actual surface area.
export const jobs={
  Concrete:{'Thickness (in)':4,'Base depth (in)':0,'Bag yield (cu ft)':0.6,'Form length (ft)':8,'Stake spacing (ft)':2,'Reinforcement coverage (sq ft, 0 to omit)':0,'Stakes per pack':1},
  Deck:{'Board face (in)':5.5,'Board length (ft)':12,'Joist spacing (in)':16,'Posts per plan':0,'Fasteners per crossing':2},
  Flooring:{'Box coverage (sq ft)':20,'Underlay roll (sq ft)':100,'Transitions':1},
  Painting:{'Coats':2,'Coverage per gallon (sq ft)':350,'Primer coats':1,'Roller covers':2,'Tape rolls':1},
  Drywall:{'Sheet area (sq ft)':32,'Screws per sheet':32,'Compound coverage (sq ft)':400,'Tape coverage (sq ft)':200},
  Fencing:{'Panel span (ft)':8,'Concrete bags per post':2,'Brackets per panel':4},
  Roofing:{'Bundle coverage (sq ft)':33.33,'Underlay roll (sq ft)':400,'Flashing run (ft)':0,'Nails per square':320},
  Tile:{'Box coverage (sq ft)':10,'Mortar coverage (sq ft)':50,'Grout coverage (sq ft)':100,'Spacers per sq ft':4}
};
export function calculate(job,length,width,waste,values) {
  const defaults=jobs[job];
  if(!defaults) return [];
  const args=Object.keys(defaults).map(k=>values[k]);
  if (![length,width,waste,...args].every(n=>Number.isFinite(n)&&n>=0&&n<=100000)
      || !length || !width || waste>100 || args.some((n,i)=>!n&&Object.values(defaults)[i]!==0)) return [];
  const [a,b,c,d,e,f,g]=args;
  const area=length*width, perimeter=2*(length+width);
  const ceil=Math.ceil;
  const lines=[];
  function add(name,quantity,unit='each',packSize=1,wastePercent=waste,specNotes=''){
    if(quantity>0) lines.push({name,quantityNeeded:Number(quantity.toPrecision(12)),unit,packSize,wastePercent,specNotes});
  }
  switch(job){
    case 'Concrete':
      add('Concrete mix',area*a/12,'cu ft',c,waste,'Bag yield '+c+' cu ft');
      add('Gravel base',area*b/324,'cu yd',1);
      add('Form board',perimeter,'ft',d);
      add('Form stake',2*(ceil(length/e)+ceil(width/e)),'each',g,0);
      if(f) add('Reinforcement mesh',area,'sq ft',f);
      break;
    case 'Deck': {
      const rows=ceil(width*12/a), joists=ceil(length*12/c)+1;
      add('Deck board',rows*length,'ft',b);
      add('Joist',joists,'each',1,0,width+' ft');
      add('Post',d,'each',1,0);
      add('Deck screw',rows*joists*e,'each',100);
      break;
    }
    case 'Flooring':
      add('Flooring',area,'sq ft',a); add('Underlayment',area,'sq ft',b); add('Transition strip',c,'each',1,0); break;
    case 'Painting':
      add('Paint',area*a/b,'gal'); add('Primer',area*c/b,'gal'); add('Roller cover',d,'each',1,0); add('Painter tape',e,'roll',1,0); break;
    case 'Drywall':
      add('Drywall',area,'sq ft',a); add('Drywall screw',ceil(area/a)*b,'each',100);
      add('Joint compound',area,'sq ft',c); add('Drywall tape',area,'sq ft',d); break;
    case 'Fencing': {
      const panels=ceil(length/a);
      add('Fence panel',panels,'each',1,0,a+' ft'); add('Fence post',panels+1,'each',1,0);
      add('Post concrete',(panels+1)*b,'bag'); add('Panel bracket',panels*c,'each',1,0); break;
    }
    case 'Roofing':
      add('Shingles',area,'sq ft',a); add('Roof underlayment',area,'sq ft',b);
      add('Flashing',c,'ft',10); add('Roof nail',area*d/100,'each',100); break;
    case 'Tile':
      add('Tile',area,'sq ft',a); add('Tile mortar',area,'sq ft',b); add('Grout',area,'sq ft',c); add('Tile spacer',area*d,'each',100);
  }
  return lines.every(m=>m.quantityNeeded>=0.001&&m.quantityNeeded<=1e7&&m.packSize>=0.001&&m.quantityNeeded/m.packSize<=1e6)?lines:[];
}

const norm=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
export const key=m=>JSON.stringify([norm(m.name),norm(m.specNotes),norm(m.unit),m.packSize]);
export function interval(p){
  const name=norm(p.name);
  if(/lumber|board|joist|plywood|timber|stud/.test(name)) return 1;
  if(/concrete|cement|ready.mix/.test(name)) return 3;
  if(/hardware|screw|nail|bracket|bolt|hinge/.test(name)) return 14;
  return 7;
}
export const fresh=p=>Date.now()-Date.parse(p.date)<interval(p)*86400000;
export const sameArea=(a,b)=>norm(a)===norm(b);
export const productKey=p=>JSON.stringify([p.store,norm(p.area),norm(p.unit),p.packSize,
  p.sku?['sku',norm(p.sku)]:p.productId?['product',norm(p.productId)]:[key(p),norm(p.brand),p.tier]]);
export function compatible(m,p){
  if(norm(m.unit)!==norm(p.unit)||m.packSize!==p.packSize) return false;
  if(m.store&&m.store===p.store){
    if(m.sku&&p.sku) return norm(m.sku)===norm(p.sku);
    if(m.productId&&p.productId) return norm(m.productId)===norm(p.productId);
  }
  return key(m)===key(p);
}
const domains=['lowes.com','homedepot.com','mobilehomedepot.net'];
export function productUrl(store,value){
  if(!value) return null;
  try {
    const u=new URL(value);
    const domain=domains[stores.indexOf(store)];
    if(domain&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
      (u.hostname===domain||u.hostname==='www.'+domain)) return u.href;
  } catch {}
  return null;
}
export function storeLink(store,m){
  const query=encodeURIComponent(m.sku||m.productId||[m.brand,m.name,m.specNotes].filter(Boolean).join(' '));
  return productUrl(store,m.sourceUrl)||[
    'https://www.lowes.com/search?searchTerm=',
    'https://www.homedepot.com/s/',
    'https://www.google.com/search?q=site%3Amobilehomedepot.net%20'
  ][stores.indexOf(store)]+query;
}
export function choices(m,catalog,prefs,area){
  const brands=(prefs.brands||'').split(',').map(norm).filter(Boolean);
  const seen=new Set();
  const list=catalog.filter(p=>{
    const id=productKey(p);
    if(seen.has(id)) return false;
    seen.add(id); return compatible(m,p);
  });
  function rank(p){
    const favorite=brands.includes(norm(p.brand));
    return (fresh(p)?0:100)+(norm(p.area)===norm(area)?0:50)
      +(prefs.tier==='My preferred products' ? (favorite?0:10)
        : prefs.tier==='Budget'?0:p.tier===(prefs.tier||'Standard')?0:10)
      +(prefs.tier==='Budget'?0:(p.store===prefs.store?0:2)+(favorite?0:1));
  }
  return list.sort((a,b)=>rank(a)-rank(b)||a.unitPrice-b.unitPrice);
}

export function baskets(lines,catalog,prefs,area){
  const options=lines.map(m=>choices(m,catalog,prefs,area).filter(p=>fresh(p)&&norm(p.area)===norm(area)));
  return ['',...stores].map(store=>{
    const picks=options.map(list=>list.find(p=>!store||p.store===store));
    if(!lines.length||!picks.every(Boolean)) return null;
    const total=round2(picks.reduce((sum,p,i)=>sum+materialLineTotal({...lines[i],unitPrice:p.unitPrice}).lineTotal,0));
    return {store:store||'Best matches',total,picks};
  }).filter(Boolean);
}

const starters=require('../../../client/src/starter.json');
const {jobs,calculate,key,choices,sameArea,fresh,referenceDate}=require('./estimate.mjs');

// Send only the shared pack definitions. Resolve money and private product details locally.
const packs=starters.map(({name,unit,packSize,specNotes,detail},i)=>[i,name,unit,packSize,specNotes,detail]);
const byKey=new Map(starters.map(p=>[key(p),p]));
function matchPack(m){
  const p=Number.isInteger(m.starterId)&&starters[m.starterId];
  if(!p||key({...m,specNotes:p.specNotes})!==key(p)||m.specNotes&&key(m)!==key(p))return m;
  return {...m,name:p.name,unit:p.unit,specNotes:p.specNotes};
}
function reference(m,store){
  const starter=byKey.get(key(m));
  const p=starter?.products[store];
  if(!p?.price)return null;
  return {store,unitPrice:p.price,sourceUrl:p.sourceUrl,sku:p.sku||'',productId:'',brand:p.brand||'',
    sourceTitle:['Starter reference',store,starter.detail,p.model,referenceDate].filter(Boolean).join(' · '),checkedAt:referenceDate,
    starterPrice:true,priceId:null,tier:'Standard'};
}
function suggest(m,{catalog,prefs},area){
  if(m.unitPrice!=null)return m;
  const local=choices(m,catalog,prefs,area).find(p=>fresh(p)&&sameArea(p.area,area));
  if(local){
    const {store,unitPrice,sourceUrl,sourceTitle,sku,productId,brand,tier,date,id}=local;
    return {...m,store,unitPrice,sourceUrl,sourceTitle,sku,productId,brand,tier,checkedAt:date,
      priceId:id,priceStatus:'needs_confirmation'};
  }
  const starter=byKey.get(key(m));
  if(!starter)return m;
  const refs=Object.keys(starter.products).map(store=>reference(m,store)).filter(Boolean);
  const best=choices(m,refs.map(p=>({...m,...p,date:referenceDate})),prefs,'')[0];
  return best?{...m,...reference(m,best.store),priceStatus:'needs_confirmation'}:m;
}

function measuredJob(measurements,previous,tools,area){
  const {job,lengthFt:length,widthFt,thicknessIn,coats,baseDepthIn,wastePercent}=measurements;
  const width=job==='Fencing'?1:widthFt;
  const prior=previous?.job===job?previous:null;
  const values={...jobs[job],...prior?.values};
  if(job==='Concrete'){
    values['Thickness (in)']=thicknessIn;
    // Prefer a locally priced individual stake when available, otherwise price whole bundles.
    if(!prior&&tools&&!suggest({name:'Form stake',unit:'each',packSize:1},tools,area).unitPrice){
      values['Stakes per pack']=20;
    }
    if(baseDepthIn!=null)values['Base depth (in)']=baseDepthIn;
  }
  if(job==='Painting'&&coats!=null)values.Coats=coats;
  const waste=wastePercent??prior?.waste??10;
  const lines=calculate(job,length,width,waste,values);
  return {lines,calculation:{job,length,width,waste,values}};
}
// A measured job has one calculator quantity per supply. Gemini can repeat it
// with a different pack or description, so compare roles only against calculated lines.
function extras(materials,lines){
  const role=name=>{
    const normalized=name.toLowerCase().trim().replace(/[-_ ]+/g,' ').replace(/s$/,'');
    if(/^(?:wood(?:en)? |concrete )?form(?:ing)? (board|stake)$/.test(normalized)){
      return normalized.endsWith('stake')?'form stake':'form board';
    }
    if(/^(?:bagged )?(?:concrete|cement)(?: mix| bag)?$/.test(normalized))return 'concrete mix';
    return normalized;
  };
  const calculated=new Set(lines.map(m=>role(m.name)));
  return materials.filter(m=>!calculated.has(role(m.name)));
}
module.exports={extras,packs,matchPack,suggest,reference,measuredJob};

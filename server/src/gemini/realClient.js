const { GoogleGenAI } = require('@google/genai');
const { GEMINI_API_KEY, GEMINI_MODEL } = require('../config');
const { SYSTEM_INSTRUCTION, schema } = require('./intakeTool');
const { buildPriceSearchPrompt } = require('./allowlist');
const { extractPriceCandidates } = require('./grounding');
const { validateMaterial, blankMaterial, text, number, check } = require('../quotes/model');
const {computeTotals,crewTotal} = require('../quotes/calc.mjs');

const ai = new GoogleGenAI({ apiKey:GEMINI_API_KEY, httpOptions:{timeout:45000} });
const stores = [
  ["Lowe's",'lowes.com'], ['Home Depot','homedepot.com'], ['Mobile Home Depot','mobilehomedepot.net']
];

async function runIntakeTurn({quote:q,userMessage,plan}, models=ai.models) {
  const context = {
    job:q.jobType, dimensions:q.dimensions, workers:q.crew.length, idealDays:q.baseDays,
    bufferDays:q.bufferDays, labor:crewTotal(q.crew), otherCosts:q.otherCosts,
    marginPercent:q.targetMarginPercent, totals:computeTotals(q),
    materials:q.materials.map(({name,specNotes,unit,quantityNeeded,packSize,wastePercent,unitPrice})=>
      ({name,specNotes,unit,quantityNeeded,packSize,wastePercent,unitPrice}))
  };
  try {
    const response = await models.generateContent({
      model:GEMINI_MODEL,
      contents:[
        ...q.chatHistory.slice(-12).map(t=>({role:t.role,parts:[{text:t.text}]})),
        {role:'user',parts:[{text:JSON.stringify({context,plan,userMessage})}]}
      ],
      config:{systemInstruction:SYSTEM_INSTRUCTION,responseMimeType:'application/json',responseJsonSchema:schema}
    });
    const result = JSON.parse(response.text);
    const suggestion = {};
    if (plan || result.bufferDays != null) {
      suggestion.bufferDays = number(result.bufferDays,plan ? 0.01 : 0,3650);
      suggestion.bufferNote = text(result.bufferNote || result.reply,2000);
    }
    suggestion.materials = (result.materials || []).slice(0,30).map(({name,unit,quantityNeeded,packSize,wastePercent,specNotes})=>
      validateMaterial(blankMaterial({name,unit,quantityNeeded,packSize,wastePercent,specNotes:specNotes || ''})));
    check(result.reply);
    return {reply:text(result.reply,8000),suggestion};
  } catch (err) {
    if (err?.status) throw err; // a check() failure above - keep its message/status
    // eslint-disable-next-line no-console
    console.error('[gemini] runIntakeTurn failed:', err);
    check(false,'Gemini could not return a valid estimate. Check the key, model and quota, or retry.',502);
  }
}

function matchesDomain(candidate,domain) {
  try {
    const url = new URL(candidate.sourceUrl);
    if (url.protocol !== 'https:') return false;
    // Google Search citations can be redirects with the publisher domain as title.
    const host = url.hostname==='vertexaisearch.cloud.google.com' && url.pathname.startsWith('/grounding-api-redirect/')
      ? candidate.sourceTitle.toLowerCase() : url.hostname;
    return host===domain || host.endsWith('.'+domain) && /^[a-z0-9.-]+$/.test(host);
  } catch { return false; }
}

async function searchMaterialPrice(context, models=ai.models) {
  const results = await Promise.all(stores.map(async ([store,domain])=>{
    try {
      const response = await models.generateContent({
        model:GEMINI_MODEL,contents:buildPriceSearchPrompt(context,domain),
        config:{tools:[{googleSearch:{}}]}
      });
      const matches = extractPriceCandidates('',response.candidates?.[0]?.groundingMetadata)
        .filter(c=>c.unitPrice>0 && matchesDomain(c,domain))
        .slice(0,3).map(c=>({...c,store}));
      return {store,matches,status:matches.length?'Found':'No cited price'};
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[gemini] price search failed for ${store}:`, err);
      return {store,matches:[],status:'Search failed'};
    }
  }));
  return {isFixture:false,candidates:results.flatMap(r=>r.matches),
    report:results.map(({store,status})=>({store,status}))};
}

module.exports = {runIntakeTurn,searchMaterialPrice};

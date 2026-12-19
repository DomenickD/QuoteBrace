const fs = require('fs');
const path = require('path');

const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures');

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8'));
}

const intakeScript = loadJson('intake-conversation.json');

// Deterministic: advance through the scripted conversation based on how many
// model turns have already happened, ignoring the literal text the user
// typed. This is a working demo path, not NLU - real understanding requires
// a live GEMINI_API_KEY (see realClient.js).
async function runIntakeTurn({ history }) {
  const modelTurnsSoFar = history.filter((h) => h.role === 'model').length;
  const nextTurn = intakeScript.turns[modelTurnsSoFar] || intakeScript.turns[intakeScript.turns.length - 1];
  return {
    reply: nextTurn.text,
    functionCall: nextTurn.functionCall || null,
    done: modelTurnsSoFar >= intakeScript.turns.length - 1,
  };
}

function priceFixtureFor(materialName) {
  const name = (materialName || '').toLowerCase();
  if (name.includes('board') || name.includes('deck') || name.includes('lumber')) {
    return loadJson('price-search-deck-boards.json');
  }
  return loadJson('price-search-vanity-cabinet.json');
}

// Fill-out-with-Gemini intake always requires a live key (see client.js) - this
// stub only exists so the dispatcher has something to call if that guard is ever bypassed.
async function runFullIntakeTurn() {
  throw Object.assign(new Error(), {publicMessage:'Configure GEMINI_API_KEY to enable the assistant.',status:503});
}

async function searchMaterialPrice({ material }) {
  const fixture = priceFixtureFor(material && material.name);
  return { isFixture: true, candidates: fixture.candidates };
}

function getDefaultMaterialTemplate() {
  return intakeScript.defaultMaterialTemplate;
}

module.exports = { runIntakeTurn, runFullIntakeTurn, searchMaterialPrice, getDefaultMaterialTemplate };

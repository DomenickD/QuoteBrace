const { GEMINI_API_KEY } = require('../config');
const fixtureClient = require('./fixtureClient');

const USE_FIXTURES = !GEMINI_API_KEY;

// Lazily require realClient only when needed so the app can boot (and tests
// can run) without @google/genai ever touching a missing API key.
function getActiveClient() {
  if (USE_FIXTURES) return fixtureClient;
  // eslint-disable-next-line global-require
  return require('./realClient');
}

async function runIntakeTurn(args) {
  return getActiveClient().runIntakeTurn(args);
}

async function runFullIntakeTurn(args) {
  return getActiveClient().runFullIntakeTurn(args);
}

async function searchMaterialPrice(args) {
  return getActiveClient().searchMaterialPrice(args);
}

function isUsingFixtures() {
  return USE_FIXTURES;
}

function getDefaultMaterialTemplate() {
  return fixtureClient.getDefaultMaterialTemplate();
}

module.exports = { photo:(kind,image)=>getActiveClient().photo(kind,image), runIntakeTurn, runFullIntakeTurn, searchMaterialPrice, isUsingFixtures, getDefaultMaterialTemplate };

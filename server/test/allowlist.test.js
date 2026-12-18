const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { toSearchContext, buildPriceSearchPrompt } = require('../src/gemini/allowlist');

function fullQuote() {
  return {
    id: 'quote_1',
    jobType: 'Bathroom vanity install',
    preferredStore: "Lowe's - Main St",
    customer: { name: 'Jane Customer', address: '123 Secret St', phone: '555-0100' },
    otherCosts: 50,
    targetMarginPercent: 25,
    crew: [
      { id: 'crew_1', name: 'Lead', dayRate: 400, days: 1 },
      { id: 'crew_2', name: 'Helper', dayRate: 200, days: 1 },
    ],
    materials: [
      { id: 'mat_1', name: 'Shaker bathroom vanity cabinet', specNotes: '36 in wide', quantityNeeded: 1, unit: 'each' },
    ],
  };
}

describe('toSearchContext (payroll/PII exclusion)', () => {
  test('only includes jobType, preferredStore, and an allowlisted subset of the material', () => {
    const context = toSearchContext(fullQuote(), 'mat_1');
    assert.deepEqual(context, {
      jobType: 'Bathroom vanity install',
      preferredStore: "Lowe's - Main St",
      material: {
        name: 'Shaker bathroom vanity cabinet',
        specNotes: '36 in wide',
        quantityNeeded: 1,
        unit: 'each',
      },
    });
  });

  test('throws if the material id does not exist on the quote', () => {
    assert.throws(() => toSearchContext(fullQuote(), 'mat_missing'));
  });
});

describe('buildPriceSearchPrompt (no payroll or customer data ever reaches the prompt string)', () => {
  test('prompt never contains crew names, day rates, customer info, other costs, or margin', () => {
    const context = toSearchContext(fullQuote(), 'mat_1');
    const prompt = buildPriceSearchPrompt(context);

    const forbidden = ['400', '200', 'Lead', 'Helper', 'Jane Customer', '123 Secret St', '555-0100', 'otherCosts', 'targetMarginPercent', '50', '25'];
    for (const term of forbidden) {
      assert.ok(!prompt.includes(term), `prompt leaked forbidden term: "${term}"\nprompt: ${prompt}`);
    }
  });

  test('prompt does include the material name and preferred store (needed for a useful search)', () => {
    const context = toSearchContext(fullQuote(), 'mat_1');
    const prompt = buildPriceSearchPrompt(context);
    assert.ok(prompt.includes('Shaker bathroom vanity cabinet'));
    assert.ok(prompt.includes("Lowe's - Main St"));
  });
});

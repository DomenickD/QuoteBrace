const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/quotes/calc.mjs');

describe('roundUpToPacks', () => {
  test('rounds up when quantity is not an exact multiple of pack size', () => {
    assert.equal(calc.roundUpToPacks(10, 4), 12);
  });

  test('does NOT over-round when quantity is an exact multiple of pack size', () => {
    assert.equal(calc.roundUpToPacks(12, 4), 12);
    assert.notEqual(calc.roundUpToPacks(12, 4), 16);
  });

  test('single-unit packs pass through unchanged', () => {
    assert.equal(calc.roundUpToPacks(1, 1), 1);
  });
});

describe('materialLineTotal (waste + pack rounding combined)', () => {
  test('100 sqft at 10% waste, pack size 25 -> 5 packs / 125 units', () => {
    const result = calc.materialLineTotal({ quantityNeeded: 100, wastePercent: 10, packSize: 25, unitPrice: 20 });
    assert.equal(result.packsToBuy, 5);
    assert.equal(result.roundedQuantity, 125);
    assert.equal(result.lineTotal, 100);
  });

  test('deck boards: need 10, sold in packs of 4 -> buy 12 (3 packs)', () => {
    const result = calc.materialLineTotal({ quantityNeeded: 10, wastePercent: 0, packSize: 4, unitPrice: 42 });
    assert.equal(result.packsToBuy, 3);
    assert.equal(result.roundedQuantity, 12);
    assert.equal(result.lineTotal, 126);
  });

  test('throws if unitPrice is missing (never silently prices an unconfirmed material)', () => {
    assert.throws(() => calc.materialLineTotal({ quantityNeeded: 10, packSize: 4, unitPrice: null }));
  });
});

describe('crewMemberCost (daily / hourly / weekly pay types)', () => {
  test('daily: dayRate x days (default pay type)', () => {
    assert.equal(calc.crewMemberCost({ dayRate: 300, days: 2 }), 600);
  });

  test('hourly: dayRate x hoursPerDay x days', () => {
    assert.equal(calc.crewMemberCost({ payType: 'hourly', dayRate: 20, hoursPerDay: 8, days: 3 }), 480);
  });

  test('hourly: defaults hoursPerDay to 8 when omitted', () => {
    assert.equal(calc.crewMemberCost({ payType: 'hourly', dayRate: 20, days: 3 }), 480);
  });

  test('weekly: dayRate x (days / 5), prorated, no rounding to whole weeks', () => {
    assert.equal(calc.crewMemberCost({ payType: 'weekly', dayRate: 1000, days: 3 }), 600);
  });
});

describe('crewTotal (mixed day rates)', () => {
  test('sums dayRate x days across workers with different rates', () => {
    const total = calc.crewTotal([
      { dayRate: 400, days: 1 },
      { dayRate: 200, days: 1 },
      { dayRate: 150, days: 2 },
    ]);
    assert.equal(total, 900);
  });

  test('empty crew totals zero', () => {
    assert.equal(calc.crewTotal([]), 0);
  });
});

describe('estimatedCost', () => {
  test('adds materials + crew + other costs', () => {
    assert.equal(calc.estimatedCost(500, 900, 50), 1450);
  });
});

describe('preTaxQuote (margin formula)', () => {
  test('$1,000 estimated cost at 25% target margin -> $1,333.33 (divide by 1 - margin)', () => {
    const quote = calc.preTaxQuote(1000, 25);
    assert.equal(quote, 1333.33);
  });

  test('is NOT the naive cost x (1 + margin) calculation ($1,250)', () => {
    assert.notEqual(calc.preTaxQuote(1000, 25), 1250);
  });

  test('0% margin returns the cost unchanged', () => {
    assert.equal(calc.preTaxQuote(1000, 0), 1000);
  });

  test('throws for a 100%+ margin (division by zero or negative)', () => {
    assert.throws(() => calc.preTaxQuote(1000, 100));
  });
});

describe('estimatedProfit', () => {
  test('profit is pre-tax quote minus estimated cost', () => {
    assert.equal(calc.estimatedProfit(1333.33, 1000), 333.33);
  });
});

describe('validateReadyToFinalize (missing/unconfirmed prices block finalize)', () => {
  function baseQuote(overrides = {}) {
    return {
      baseDays: 1,
      materials: [
        { name: 'Vanity cabinet', priceStatus: 'confirmed', unitPrice: 349 },
      ],
      crew: [{ name: 'Lead', dayRate: 400, days: 1 }],
      otherCosts: 50,
      targetMarginPercent: 25,
      ...overrides,
    };
  }

  test('ready when every material is confirmed and crew/costs/margin are set', () => {
    const { ready, errors } = calc.validateReadyToFinalize(baseQuote());
    assert.equal(ready, true);
    assert.deepEqual(errors, []);
  });

  test('blocks finalize when a material price is only "needs_confirmation"', () => {
    const quote = baseQuote({
      materials: [{ name: 'Vanity cabinet', priceStatus: 'needs_confirmation', unitPrice: undefined }],
    });
    const { ready, errors } = calc.validateReadyToFinalize(quote);
    assert.equal(ready, false);
    assert.ok(errors.some((e) => e.includes('Vanity cabinet')));
  });

  test('blocks finalize when a material has no price at all (unpriced)', () => {
    const quote = baseQuote({
      materials: [{ name: 'Mystery item', priceStatus: 'unpriced', unitPrice: null }],
    });
    const { ready, errors } = calc.validateReadyToFinalize(quote);
    assert.equal(ready, false);
    assert.ok(errors.length > 0);
  });

  test('blocks finalize with no materials, no crew, missing costs/margin', () => {
    const { ready, errors } = calc.validateReadyToFinalize({ baseDays: 1, materials: [], crew: [], otherCosts: null, targetMarginPercent: null });
    assert.equal(ready, false);
    assert.equal(errors.length, 4);
  });

  test('blocks finalize when a crew member is missing a day rate', () => {
    const quote = baseQuote({ crew: [{ name: 'Helper', dayRate: null, days: 1 }] });
    const { ready, errors } = calc.validateReadyToFinalize(quote);
    assert.equal(ready, false);
    assert.ok(errors.some((e) => e.includes('Helper')));
  });
});

describe('allocateAmounts (deterministic customer-facing line allocation)', () => {
  test('sums exactly to the total cent, even with an odd split across unequal weights', () => {
    const amounts = calc.allocateAmounts([1, 1, 1], 100);
    const sum = calc.round2(amounts.reduce((a, b) => a + b, 0));
    assert.equal(sum, 100);
    assert.deepEqual(amounts.sort(), [33.33, 33.33, 33.34].sort());
  });

  test('falls back to an even split when all weights are zero', () => {
    const amounts = calc.allocateAmounts([0, 0, 0], 10);
    assert.equal(calc.round2(amounts.reduce((a, b) => a + b, 0)), 10);
  });

  test('is deterministic for the same input', () => {
    const weights = [120.5, 30, 45.25];
    assert.deepEqual(calc.allocateAmounts(weights, 999.99), calc.allocateAmounts(weights, 999.99));
  });
});

describe('computeTotals', () => {
  test('returns null totals (not a thrown error) when not ready', () => {
    const totals = calc.computeTotals({ materials: [], crew: [], otherCosts: null, targetMarginPercent: null });
    assert.equal(totals.readyToFinalize.ready, false);
    assert.equal(totals.estimatedCost, null);
  });

  test('matches the sample job: materials 349 + crew 900 + other 50 = 1299 cost, 25% margin -> 1732.00', () => {
    const quote = {
      baseDays: 1,
      materials: [{ name: 'Vanity cabinet', priceStatus: 'confirmed', unitPrice: 349, quantityNeeded: 1, packSize: 1, wastePercent: 0 }],
      crew: [{ name: 'Lead', dayRate: 400, days: 1 }, { name: 'Helper', dayRate: 200, days: 1 }],
      otherCosts: 50,
      targetMarginPercent: 25,
    };
    const totals = calc.computeTotals(quote);
    assert.equal(totals.materialsTotal, 349);
    assert.equal(totals.crewTotal, 600);
    assert.equal(totals.estimatedCost, 999);
    assert.equal(totals.preTaxQuote, 1332);
    assert.equal(totals.estimatedProfit, 333);
  });
});

test('saved quote pays full buffer shifts and fixed job hours even after roster changes',()=>{
  const {createQuote,updateDraft}=require('../src/quotes/model');
  const q=createQuote('tester');
  const workers=['Lead','Jan'].map(name=>({id:name,name,payType:'daily',dayRate:200,hoursPerDay:6}));
  const crew=workers.map(w=>({...w,payType:'hourly',hoursPerDay:8,dayRate:w.name==='Jan'?30:20}));
  crew[1].hoursMode='job';
  updateDraft(q,{...q,crew,baseDays:3,bufferDays:1},workers);
  assert.equal(calc.crewHours(q.crew[0]),32);
  assert.ok(calc.validateReadyToFinalize(q).errors.some(e=>e.includes('Jan')));
  crew[1].totalHours=3;
  updateDraft(q,{...q,crew},workers);
  assert.equal(calc.crewTotal(q.crew),730);
  updateDraft(q,{...q,bufferDays:2},workers);
  assert.equal(calc.crewTotal(q.crew),890);
  assert.equal(workers[1].payType,'daily');
});

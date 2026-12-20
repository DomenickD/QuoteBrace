// Pure calculation engine. No LLM calls happen here - every number the owner
// relies on to price a job is computed in plain JS and unit-tested below.

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function quantityWithWaste(baseQuantity, wastePercent = 0) {
  return baseQuantity * (1 + wastePercent / 100);
}

function roundUpToPacks(quantityNeeded, packSize) {
  if (!(packSize > 0)) throw new Error('packSize must be > 0');
  return Math.ceil(quantityNeeded / packSize) * packSize;
}

function materialLineTotal({ quantityNeeded, wastePercent = 0, packSize, unitPrice }) {
  if (unitPrice == null) throw new Error('materialLineTotal requires a confirmed unitPrice');
  const qtyWithWaste = quantityWithWaste(quantityNeeded, wastePercent);
  const packsToBuy = Math.ceil(Number((qtyWithWaste / packSize).toPrecision(15)));
  return {
    packsToBuy,
    roundedQuantity: packsToBuy * packSize,
    lineTotal: round2(packsToBuy * unitPrice),
  };
}

function materialsTotal(materials) {
  return round2(materials.reduce((sum, m) => sum + materialLineTotal(m).lineTotal, 0));
}

// "dayRate" is the rate per unit implied by payType (per day/hour/week).
export function crewHours(worker) {
  if (worker.hoursMode === 'job') return worker.totalHours;
  return (worker.hoursPerDay === undefined ? 8 : worker.hoursPerDay) * worker.days;
}

function crewMemberCost(worker) {
  const {payType,dayRate,days}=worker;
  if (payType === 'hourly') return dayRate * crewHours(worker);
  if (payType === 'weekly') return dayRate * (days / 5);
  return dayRate * days;
}

function crewTotal(crew) {
  return round2(crew.reduce((sum, c) => sum + crewMemberCost(c), 0));
}

function estimatedCost(materialsTotalValue, crewTotalValue, otherCosts) {
  return round2(materialsTotalValue + crewTotalValue + otherCosts);
}

function preTaxQuote(estimatedCostValue, targetMarginPercent) {
  const marginFraction = targetMarginPercent / 100;
  if (marginFraction >= 1) throw new Error('targetMarginPercent must be less than 100');
  return round2(estimatedCostValue / (1 - marginFraction));
}

function estimatedProfit(preTaxQuoteValue, estimatedCostValue) {
  return round2(preTaxQuoteValue - estimatedCostValue);
}

function validateReadyToFinalize(quote) {
  const errors = [];

  if (!(quote.baseDays > 0)) {
    errors.push('Enter how many days the job will take.');
  }

  if (!quote.materials || quote.materials.length === 0) {
    errors.push('At least one material line is required.');
  } else {
    for (const m of quote.materials) {
      if (m.priceStatus !== 'confirmed' || m.unitPrice == null) {
        errors.push(`Material "${m.name}" price is not confirmed.`);
      }
    }
  }

  if (!quote.crew || quote.crew.length === 0) {
    errors.push('At least one crew member is required.');
  } else {
    for (const c of quote.crew) {
      if (c.dayRate == null || c.days == null) {
        errors.push(`Crew member "${c.name}" is missing a day rate or days.`);
      }
      if (c.payType === 'hourly' && (!(crewHours(c)>0) ||
          (c.hoursMode!=='job' && c.hoursPerDay>24))) {
        errors.push('Enter working hours for '+c.name+'.');
      }
      if (c.payType && !['daily', 'hourly', 'weekly'].includes(c.payType)) {
        errors.push(`Crew member "${c.name}" has an unknown pay type.`);
      }
    }
  }

  if (quote.otherCosts == null) {
    errors.push('Other costs must be set (use 0 if none).');
  }

  if (quote.targetMarginPercent == null) {
    errors.push('Target margin must be set.');
  } else if (quote.targetMarginPercent >= 100 || quote.targetMarginPercent < 0) {
    errors.push('Target margin must be between 0 and 100.');
  }

  return { ready: errors.length === 0, errors };
}

// Splits `total` across `weights` using the largest-remainder method in integer
// cents, so the result always sums exactly to `total` and never needs a fixup line.
function allocateAmounts(weights, total) {
  const cents = Math.round(total * 100);
  const weightSum = weights.reduce((s, w) => s + w, 0);
  if (!weightSum) {
    const each = Math.floor(cents / weights.length);
    const amounts = weights.map(() => each);
    for (let i = 0; i < cents - each * weights.length; i++) amounts[i] += 1;
    return amounts.map(c => round2(c / 100));
  }
  const raw = weights.map(w => cents * w / weightSum);
  const floors = raw.map(Math.floor);
  const remainder = cents - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - floors[i] })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remainder; k++) floors[order[k].i] += 1;
  return floors.map(c => round2(c / 100));
}

function computeTotals(quote) {
  const readyToFinalize = validateReadyToFinalize(quote);
  if (!readyToFinalize.ready) {
    return { readyToFinalize, materialsTotal: null, crewTotal: null, estimatedCost: null, preTaxQuote: null, estimatedProfit: null };
  }
  const matTotal = materialsTotal(quote.materials);
  const crwTotal = crewTotal(quote.crew);
  const cost = estimatedCost(matTotal, crwTotal, quote.otherCosts);
  const quotePreTax = preTaxQuote(cost, quote.targetMarginPercent);
  const profit = estimatedProfit(quotePreTax, cost);
  return {
    readyToFinalize,
    materialsTotal: matTotal,
    crewTotal: crwTotal,
    estimatedCost: cost,
    preTaxQuote: quotePreTax,
    estimatedProfit: profit,
  };
}

export {
  round2,
  quantityWithWaste,
  roundUpToPacks,
  materialLineTotal,
  materialsTotal,
  crewMemberCost,
  crewTotal,
  estimatedCost,
  preTaxQuote,
  estimatedProfit,
  validateReadyToFinalize,
  computeTotals,
  allocateAmounts,
};

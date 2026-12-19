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

function crewTotal(crew) {
  return round2(crew.reduce((sum, c) => sum + c.dayRate * c.days, 0));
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
  crewTotal,
  estimatedCost,
  preTaxQuote,
  estimatedProfit,
  validateReadyToFinalize,
  computeTotals,
};

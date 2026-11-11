'use strict';

function priceUnitLabel(value) {
  if (typeof value !== 'string' || /\b(?:class|series|preferred|preference|ADS|ADR|depositary)\b/i.test(value)) return value;
  return value
    .replace(/\bper\s+(?:[A-Za-z][\w’'-]*\s+){0,5}(?:common|ordinary)\s+share\b/gi, 'per share')
    .replace(/\bper share of\s+(?:[A-Za-z][\w’'-]*\s+){0,5}(?:common|ordinary)\s+(?:stock|shares?)\b/gi, 'per share');
}

module.exports = {priceUnitLabel};

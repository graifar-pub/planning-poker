// Fibonacci voting scale shared by client and server.
// "?" = unsure, "coffee" = need a break. Non-numeric values are excluded from averages.

const FIBONACCI = ['0', '1', '2', '3', '5', '8', '13', '21', '?', 'coffee'];

const NUMERIC_CARDS = FIBONACCI.filter((c) => !Number.isNaN(Number(c)));

function numericValue(card) {
  const n = Number(card);
  return Number.isFinite(n) ? n : null;
}

function computeStats(values) {
  const nums = values.map(numericValue).filter((n) => n !== null);
  if (nums.length === 0) {
    return { count: values.length, numericCount: 0, average: null, total: 0, suggested: null };
  }
  const total = nums.reduce((a, b) => a + b, 0);
  const average = total / nums.length;
  // Snap average up to the nearest Fibonacci card (conservative estimate).
  const numericCards = NUMERIC_CARDS.map(Number).sort((a, b) => a - b);
  const suggested = String(numericCards.find((c) => c >= average) ?? numericCards[numericCards.length - 1]);
  return {
    count: values.length,
    numericCount: nums.length,
    average,
    total,
    suggested,
  };
}

module.exports = { FIBONACCI, NUMERIC_CARDS, numericValue, computeStats };

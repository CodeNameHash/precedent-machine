'use strict';

function signedPriceMatches(row, price) {
  if (row.label !== 'Signed price' || row.category !== 'Bid history' || !price ||
      row.status === 'conflict' || price.status === 'conflict' || !/^\d+(?:\.\d+)?$/.test(price.value)) return false;
  const match = /^Lowest bid \(\$\) · (\d+(?:\.\d+)?)\s+Highest bid \(\$\) · (\d+(?:\.\d+)?)$/.exec(row.value);
  return Boolean(match && Number(match[1]) === Number(price.value) && Number(match[2]) === Number(price.value));
}

function processRecords(rows, all) {
  const price = all.find(row => row.label === 'Price per share ($)');
  const records = rows.filter(row => !signedPriceMatches(row,price));
  const initial = records.find(row => row.label === 'Initial bid');
  const other = initial && records.find(row => row.label === 'First bid' && row.category === initial.category &&
    row.value === initial.value && row.sourceId === initial.sourceId && row.origin === initial.origin &&
    row.status !== 'conflict' && initial.status !== 'conflict');
  return {records:records.filter(row => row !== other), paired:other ? new Map([[initial.id,other]]) : new Map()};
}

module.exports = {signedPriceMatches,processRecords};

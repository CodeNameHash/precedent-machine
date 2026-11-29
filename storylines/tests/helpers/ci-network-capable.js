const test = require('node:test');

function skipIfCi(t, label) {
  if (process.env.CI === 'true') {
    t.skip(`${label} is opt-in outside CI because the default CI test gate forbids sockets and live services`);
    return true;
  }
  return false;
}

module.exports = { skipIfCi };

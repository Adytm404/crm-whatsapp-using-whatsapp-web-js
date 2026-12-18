// The time every billing decision uses (trial end, grace, daily meter, top-up
// expiry). Smoke tests move it forward instead of waiting days.
let offsetMs = 0;

function now() {
  return Date.now() + offsetMs;
}

// Test hook: shift billing time by `ms` (cumulative). Returns the new offset.
function advance(ms) {
  offsetMs += Number(ms) || 0;
  return offsetMs;
}

function reset() {
  offsetMs = 0;
}

function getOffset() {
  return offsetMs;
}

module.exports = { now, advance, reset, getOffset };

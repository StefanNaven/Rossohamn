// ============================================================
// validate-data.js
//
// Rossohamn data validation.
//
// Standard mode:
//   Validate JSON structure and API compatibility.
//
// Freshness mode (--freshness):
//   Validate dates, freshness, completeness and interpolation.
// ============================================================

import { readFileSync } from 'node:fs';

import {
  dateKey,
  addDays,
  validDate,
  ageStatus,
  DEFAULT_SITE
} from '../assets/js/core.js';

import {
  inspectPrice,
  validateTariff
} from '../assets/js/energy.js';

import {
  inspectGarbage,
  inspectTable
} from '../assets/js/garbage-data.js';

// ============================================================
// SETTINGS
// ============================================================

const MAX_MISSING_PERCENT = 5;

const fresh = process.argv.includes('--freshness');

const now = new Date();
const errors = [];
const warnings = [];

let todayPriceData = null;

console.log('========================================');
console.log('ROSSOHAMN - DATA VALIDATION');
console.log('========================================');

console.log(`Freshness validation: ${fresh}`);
console.log(`Current date: ${dateKey(now)}`);
console.log(`Current time: ${now.toISOString()}`);
console.log(`Maximum missing raw data: ${MAX_MISSING_PERCENT}%`);

// ============================================================
// HELPER: READ JSON FILE
// ============================================================

function read(path) {
  try {
    return JSON.parse(
      readFileSync(
        new URL('../' + path, import.meta.url),
        'utf8'
      )
    );

  } catch (e) {
    errors.push(`${path}: ${e.message}`);

    return null;
  }
}

// ============================================================
// HELPER: REGISTER WARNING
// ============================================================

function warn(message) {
  warnings.push(message);

  console.log(`WARNING: ${message}`);
}

// ============================================================
// HELPER: VALIDATE INTERPOLATION
// ============================================================

function validateInterpolation(data) {

  const { expected, present } = data.meta;

  const raw = data.raw.points;
  const extra = data.extrapolated?.points;

  // Validate raw data structure.

  if (
    !Number.isInteger(expected) ||
    expected <= 0 ||
    !Number.isInteger(present) ||
    present < 0 ||
    present > expected ||
    !Array.isArray(raw) ||
    raw.length !== expected ||
    !Array.isArray(data.timeline) ||
    data.timeline.length !== expected
  ) {
    return {
      ok: false,
      reason: 'Invalid raw data structure'
    };
  }

  // Verify raw data count.

  const actualPresent = raw.filter(
    p => Number.isFinite(p?.oreKwh)
  ).length;

  if (actualPresent !== present) {
    return {
      ok: false,
      reason: 'Raw count mismatch'
    };
  }

  // Calculate missing percentage.

  const missing = expected - present;
  const percent = 100 * missing / expected;

  console.log(`Raw intervals: ${present}/${expected}`);
  console.log(`Missing intervals: ${missing}`);
  console.log(`Missing percentage: ${percent.toFixed(2)}%`);

  // Reject excessive missing raw data.

  if (percent > MAX_MISSING_PERCENT) {
    return {
      ok: false,
      reason: 'Too many missing raw values'
    };
  }

  // Verify interpolated series length.

  if (
    !Array.isArray(extra) ||
    extra.length !== expected
  ) {
    return {
      ok: false,
      reason: 'Incomplete interpolated series'
    };
  }

  // Verify all interpolated intervals.

  for (let i = 0; i < expected; i++) {

    const p = extra[i];

    if (
      !Number.isFinite(p?.oreKwh) ||
      Date.parse(p.utc) !==
        Date.parse(data.timeline[i].utc)
    ) {
      return {
        ok: false,
        reason: `Invalid interpolated interval ${i + 1}`
      };
    }

    // Existing raw values must remain unchanged.

    if (
      Number.isFinite(raw[i]?.oreKwh) &&
      raw[i].oreKwh !== p.oreKwh
    ) {
      return {
        ok: false,
        reason:
          `Original raw value changed at interval ${i + 1}`
      };
    }
  }

  console.log(
    `Interpolated intervals: ${extra.length}/${expected}`
  );

  console.log('Original raw values preserved: OK');

  return {
    ok: true,
    missing,
    percent
  };
}

// ============================================================
// HELPER: VALIDATE HISTORY AGAINST DAILY RAW DATA
// ============================================================

function historyMatches(day, data) {

  if (
    !day ||
    day.expected !== data.meta.expected ||
    day.resolutionMinutes !== data.meta.resolutionMinutes ||
    day.present !== data.meta.present ||
    !Array.isArray(day.points) ||
    day.points.length !== day.expected
  ) {
    return false;
  }

  return day.points.every((p, i) => {

    const raw = data.raw.points[i];

    const t = Date.parse(
      data.timeline[i].utc
    );

    // Existing price values must match.

    if (Number.isFinite(raw?.oreKwh)) {
      return (
        Number.isFinite(p?.oreKwh) &&
        p.oreKwh === raw.oreKwh &&
        Date.parse(p.utc) === t
      );
    }

    // Missing raw values are allowed in history.

    return (
      p === null ||
      (
        p &&
        p.oreKwh === null &&
        Date.parse(p.utc) === t
      )
    );
  });
}

// ============================================================
// 1. VALIDATE CONFIGURATION
// ============================================================

console.log('');
console.log('1. VALIDATING CONFIGURATION');

const site =
  read('config/site.json') ?? DEFAULT_SITE;

const tariff =
  read('config/energy.json');

if (
  site.schemaVersion !== 1 ||
  !site.freshnessHours ||
  !['prices', 'garbage', 'garbageTable'].every(k =>
    Number.isFinite(site.freshnessHours?.[k]) &&
    site.freshnessHours[k] > 0
  )
) {
  errors.push('Invalid site config');

} else {
  console.log('Site configuration: OK');
}

if (
  tariff?.schemaVersion !== 1 ||
  !validateTariff(tariff)
) {
  errors.push('Invalid tariff config');

} else {
  console.log('Energy configuration: OK');
}

// ============================================================
// 2. READ ELECTRICITY PRICE FILES
// ============================================================

console.log('');
console.log('2. READING ELECTRICITY PRICE FILES');

const priceFiles = [
  'spotprices/api/today.json',
  'spotprices/api/tomorrow.json'
].map(path => ({
  path,
  data: read(path)
}));

for (const { path, data } of priceFiles) {

  if (!data) {
    continue;
  }

  console.log(
    `${path}: ${data.meta?.date ?? 'Unknown date'}`
  );
}

// ============================================================
// 3. VALIDATE PRICE DATA STRUCTURE
// ============================================================

console.log('');
console.log('3. VALIDATING PRICE DATA STRUCTURE');

for (const { path, data } of priceFiles) {

  if (!data) {
    continue;
  }

  try {

    if (!validDate(data.meta?.date)) {
      throw new Error('Invalid metadata date');
    }

    const checked = inspectPrice(
      data,
      data.meta.date,
      {
        now: new Date(data.meta?.updatedAt),

        maxHours:
          site.freshnessHours.prices,

        expectedAfterHour:
          site.tomorrowExpectedAfterHour
      }
    );

    console.log(
      path,
      checked.label,
      checked.detail
    );

    if (checked.state === 'error') {
      errors.push(
        `${path}: ${checked.label}`
      );
    }

    // Preserve compatibility with existing integrations.

    if (
      !Array.isArray(data.extrapolated?.points) ||
      !data.windows?.raw ||
      !data.windows?.extrapolated
    ) {
      errors.push(
        `${path}: legacy API contract missing`
      );
    }

  } catch (e) {
    errors.push(`${path}: ${e.message}`);
  }
}

// ============================================================
// 4. VALIDATE PRICE DATA FRESHNESS
//
// Select files by meta.date instead of filename.
// Allow limited missing raw data when interpolation is valid.
// ============================================================

if (fresh) {

  console.log('');
  console.log('4. VALIDATING PRICE DATA FRESHNESS');

  const today = dateKey(now);

  const expectedDays = [
    [today, false],
    [addDays(today, 1), true]
  ];

  for (const [key, tomorrow] of expectedDays) {

    const ordered = tomorrow
      ? [...priceFiles].reverse()
      : priceFiles;

    const match = ordered.find(
      file => file.data?.meta?.date === key
    );

    const label = tomorrow
      ? 'Tomorrow'
      : 'Today';

    const path = match?.path
      ?? 'No matching date';

    console.log('');
    console.log(`${label}: ${key}`);
    console.log(`Selected file: ${path}`);

    try {

      const checked = inspectPrice(
        match ? match.data : { meta: {} },
        key,
        {
          now,

          maxHours:
            site.freshnessHours.prices,

          expectedAfterHour:
            site.tomorrowExpectedAfterHour,

          tomorrow
        }
      );

      console.log(`Status: ${checked.label}`);
      console.log(`Details: ${checked.detail}`);

      // Tomorrow may be unpublished before the deadline.

      if (
        tomorrow &&
        checked.label === 'Inväntar publicering'
      ) {
        console.log('Waiting for scheduled publication');

        continue;
      }

      // Reject all other errors except incomplete raw data.

      const acceptableState =
        checked.state === 'ok' ||
        (
          checked.state === 'warn' &&
          checked.label === 'Ofullständig'
        );

      if (!acceptableState || !match) {
        errors.push(
          `${label} ${key}: ` +
          `${checked.label} (${path})`
        );

        continue;
      }

      // Validate interpolation even when raw data is complete.

      const result =
        validateInterpolation(match.data);

      if (!result.ok) {
        errors.push(
          `${label} ${key}: ${result.reason}`
        );

        continue;
      }

      // Save validated current-day data for history comparison.

      if (!tomorrow) {
        todayPriceData = match.data;
      }

      // Missing raw data within tolerance is a warning only.

      if (result.missing > 0) {

        warn(
          `${label} ${key}: ` +
          `${result.missing} missing raw intervals ` +
          `(${result.percent.toFixed(2)}%). ` +
          `Interpolation complete and accepted.`
        );

        console.log('Result: ACCEPTED WITH WARNING');

      } else {
        console.log('Result: OK');
      }

    } catch (e) {
      errors.push(
        `${label} ${key}: ${e.message}`
      );
    }
  }

} else {

  console.log('');
  console.log('4. PRICE FRESHNESS CHECK SKIPPED');
}

// ============================================================
// 5. VALIDATE ELECTRICITY PRICE HISTORY
//
// History contains raw data. Missing values are accepted
// when the daily API provides a validated interpolated series.
// ============================================================

console.log('');
console.log('5. VALIDATING PRICE HISTORY');

const hist = read('spotprices/history.json');

if (hist) {

  if (
    !hist.meta ||
    !hist.days ||
    typeof hist.days !== 'object'
  ) {
    errors.push(
      'history.json: missing metadata/days'
    );

  } else if (fresh) {

    const today = dateKey(now);
    const day = hist.days[today];

    if (!day) {
      errors.push(
        `history.json: missing current day (${today})`
      );

    } else {

      console.log(`Date: ${today}`);

      console.log(
        `Published intervals: ` +
        `${day.present}/${day.expected}`
      );

      const age = ageStatus(
        hist.meta.updatedAt,
        site.freshnessHours.prices,
        now
      );

      console.log(`Freshness: ${age.label}`);

      // History must still be fresh.

      if (age.state !== 'ok') {
        errors.push(
          `history.json: ${age.label}`
        );
      }

      // Verify consistency with the validated daily price data.

      if (!todayPriceData) {
        errors.push(
          'history.json: current day has no validated price series'
        );

      } else if (
        !historyMatches(day, todayPriceData)
      ) {
        errors.push(
          'history.json: current day does not match daily raw data'
        );

      } else {

        console.log('History matches daily raw data: OK');

        if (day.present < day.expected) {

          console.log(
            'Missing historical raw values accepted: ' +
            'validated interpolation is available'
          );

        } else {
          console.log('History completeness: OK');
        }
      }
    }

  } else {
    console.log('History structure: OK');
  }
}

// ============================================================
// 6. VALIDATE GARBAGE COLLECTION
//
// Check pickup dates, not the age of the published file.
// ============================================================

console.log('');
console.log('6. VALIDATING GARBAGE COLLECTION');

const garbage =
  read('garbagecollection/data/latest.json');

if (garbage) {

  const status = inspectGarbage(
    garbage,
    site,
    now
  );

  console.log(`Status: ${status.label}`);
  console.log(`Details: ${status.detail}`);

  if (
    status.state === 'error' ||
    (fresh && status.state !== 'ok')
  ) {
    errors.push(
      `garbage latest: ${status.label}`
    );
  }
}

// ============================================================
// 7. VALIDATE ALTERNATIVE COLLECTION SCHEDULE
// ============================================================

console.log('');
console.log('7. VALIDATING COLLECTION SCHEDULE');

const garbageTable =
  read('garbagecollection/data/garbagetable.json');

if (garbageTable) {

  const status = inspectTable(
    garbageTable,
    site,
    now
  );

  console.log(`Status: ${status.label}`);
  console.log(`Details: ${status.detail}`);

  if (status.state === 'error') {
    errors.push(
      `garbage table: ${status.label}`
    );

  } else if (status.state === 'warn') {

    warn(
      `Garbage collection schedule: ${status.label}`
    );
  }
}

// ============================================================
// 8. VALIDATE LEGACY API COMPATIBILITY
// ============================================================

console.log('');
console.log('8. VALIDATING LEGACY API FILES');

const legacyFiles = [
  'spotprices/spotprices.json',
  'GarbageCollection/data/garbagetable.json'
];

for (const path of legacyFiles) {

  const data = read(path);

  if (data) {
    console.log(`${path}: OK`);
  }
}

// ============================================================
// 9. FINAL RESULT
// ============================================================

console.log('');
console.log('========================================');
console.log('VALIDATION RESULT');
console.log('========================================');

console.log(`Errors: ${errors.length}`);
console.log(`Warnings: ${warnings.length}`);

if (warnings.length) {

  console.log('');
  console.log('WARNINGS:');

  for (const [index, warning] of warnings.entries()) {
    console.log(
      `${index + 1}. ${warning}`
    );
  }
}

if (errors.length) {

  console.error('');
  console.error(`FAILED: ${errors.length} error(s)`);

  for (const [index, error] of errors.entries()) {
    console.error(
      `${index + 1}. ${error}`
    );
  }

  process.exitCode = 1;

} else if (warnings.length) {

  console.log('');
  console.log('SUCCESS: Data validation passed with warnings.');

} else {

  console.log('');
  console.log('SUCCESS: Data validation passed.');
}

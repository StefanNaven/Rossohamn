// ============================================================
// validate-data.js
//
// Validate published data on Rossohamn.
//
// Standard mode:
//   Validate JSON structure and API compatibility.
//
// Freshness mode (--freshness):
//   Also validate dates, completeness and freshness.
// ============================================================

import { readFileSync } from 'node:fs';

import {
  dateKey,
  addDays,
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

const fresh = process.argv.includes('--freshness');

const now = new Date();
const errors = [];

console.log('========================================');
console.log('ROSSOHAMN - DATA VALIDATION');
console.log('========================================');
console.log(`Freshness validation: ${fresh}`);
console.log(`Current date: ${dateKey(now)}`);
console.log(`Current time: ${now.toISOString()}`);

// ============================================================
// READ JSON FILE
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
//
// Validate each file using its own meta.date.
// Do not assume that the filename matches today's date.
// ============================================================

console.log('');
console.log('3. VALIDATING PRICE DATA STRUCTURE');

for (const { path, data } of priceFiles) {
  if (!data) {
    continue;
  }

  try {
    const checked = inspectPrice(
      data,
      data.meta?.date,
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
// Select the correct file using meta.date.
//
// Before the next daily publication, today's prices may
// still be located in yesterday's tomorrow.json.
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

    // Prefer the normal filename, but allow either file
    // to contain the requested date.

    const ordered = tomorrow
      ? [...priceFiles].reverse()
      : priceFiles;

    const match = ordered.find(
      file => file.data?.meta?.date === key
    );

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

    const label = tomorrow
      ? 'Tomorrow'
      : 'Today';

    const path = match?.path
      ?? 'No matching date';

    console.log('');
    console.log(`${label}: ${key}`);
    console.log(`Selected file: ${path}`);
    console.log(`Status: ${checked.label}`);
    console.log(`Details: ${checked.detail}`);

    // Tomorrow's prices are allowed to be unpublished
    // before the configured publication deadline.

    const awaitingPublication =
      tomorrow &&
      checked.label === 'Inväntar publicering';

    if (
      checked.state !== 'ok' &&
      !awaitingPublication
    ) {
      errors.push(
        `${label} ${key}: ` +
        `${checked.label} (${path})`
      );
    }
  }

} else {
  console.log('');
  console.log('4. PRICE FRESHNESS CHECK SKIPPED');
}

// ============================================================
// 5. VALIDATE ELECTRICITY PRICE HISTORY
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

      const complete =
        Array.isArray(day.points) &&
        day.present === day.expected &&
        day.points.filter(
          p => Number.isFinite(p?.oreKwh)
        ).length === day.present;

      const age = ageStatus(
        hist.meta.updatedAt,
        site.freshnessHours.prices,
        now
      );

      console.log(`Freshness: ${age.label}`);

      if (!complete) {
        errors.push(
          `history.json: incomplete current day ` +
          `(${day.present}/${day.expected} intervals)`
        );
      }

      if (age.state !== 'ok') {
        errors.push(
          `history.json: ${age.label}`
        );
      }
    }

  } else {
    console.log('History structure: OK');
  }
}

// ============================================================
// 6. VALIDATE GARBAGE COLLECTION
//
// Garbage collection is only published when dates change.
// Validity is checked against pickup dates, not file age.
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
//
// An old table generates a warning, not a validation error.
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
    console.log(
      'WARNING: Stale table - warning only'
    );
  }
}

// ============================================================
// 8. VALIDATE LEGACY API COMPATIBILITY
//
// Keep existing JSON files available for older integrations.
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

if (errors.length) {
  console.error(
    `FAILED: ${errors.length} error(s)`
  );

  console.error('');

  for (const [index, error] of errors.entries()) {
    console.error(
      `${index + 1}. ${error}`
    );
  }

  process.exitCode = 1;

} else {
  console.log('SUCCESS: Data validation passed.');
}

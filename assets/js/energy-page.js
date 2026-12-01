// ============================================================
// energy-page.js
//
// Electricity tariff settings and EV charging calculator.
// ============================================================

import {
  initializeTariff,
  tariffSettings,
  tariffSource,
  saveTariff,
  resetTariff,
  TARIFF_KEYS
} from './energy.js';

import {
  setText,
  numberText
} from './core.js';

// ============================================================
// ELEMENTS AND STATE
// ============================================================

const form = document.getElementById('tariffForm');

const ev = document.getElementById('evForm');

const evKwh = document.getElementById('evKwh');

const evPrice = document.getElementById('evSpot');

let manualPrice = false;

// ============================================================
// LOAD TARIFF SETTINGS INTO FORM
// ============================================================

function fill() {

  const settings = tariffSettings();

  for (const key of TARIFF_KEYS) {

    form.elements.namedItem(key).value =
      settings[key];
  }

  setText(
    'tariffSource',
    tariffSource()
  );
}

// ============================================================
// CALCULATE EV CHARGING COST
//
// The price field contains the total variable electricity
// price in SEK/kWh, including VAT and variable fees.
//
// Do not add VAT or fees again.
// ============================================================

function computeEv() {

  const kwh = evKwh.valueAsNumber;

  const price = evPrice.valueAsNumber;

  if (
    !Number.isFinite(kwh) ||
    kwh < 0 ||
    !Number.isFinite(price)
  ) {
    setText('evResult', '—');

    return;
  }

  const totalCost = kwh * price;

  if (!Number.isFinite(totalCost)) {

    setText('evResult', '—');

    return;
  }

  setText(
    'evResult',
    `${numberText(totalCost)} kr`
  );
}

// ============================================================
// RECEIVE SELECTED PRICE FROM CHART
// ============================================================

function handleSelectedPrice(event) {

  const {
    totalSek,
    label,
    selectionChanged
  } = event.detail ?? {};

  if (!Number.isFinite(totalSek)) {
    return;
  }

  // Preserve manually entered prices when tariffs change.
  // A new chart selection always replaces the manual price.

  if (!selectionChanged && manualPrice) {
    return;
  }

  manualPrice = false;

  evPrice.value = String(
    Number(totalSek.toFixed(6))
  );

  setText(
    'evPriceSource',
    `Vald grafpunkt: ${label || '—'}`
  );

  computeEv();
}

// ============================================================
// REFRESH AFTER TARIFF CHANGES
// ============================================================

function changed() {

  window.dispatchEvent(
    new Event('rossohamn:tariff-changed')
  );

  computeEv();
}

// ============================================================
// LISTEN FOR CHART SELECTIONS
// ============================================================

window.addEventListener(
  'rossohamn:price-selected',
  handleSelectedPrice
);

// ============================================================
// AUTOMATIC EV CALCULATION
// ============================================================

evKwh.addEventListener(
  'input',
  computeEv
);

evPrice.addEventListener(
  'input',
  () => {

    manualPrice = true;

    setText(
      'evPriceSource',
      evPrice.value === ''
        ? 'Inget pris valt.'
        : 'Manuellt angivet totalpris.'
    );

    computeEv();
  }
);

// ------------------------------------------------------------
// Prevent page reload when pressing Enter.
// ------------------------------------------------------------

ev.addEventListener(
  'submit',
  event => {

    event.preventDefault();

    computeEv();
  }
);

// ============================================================
// INITIALIZE TARIFF SETTINGS
// ============================================================

await initializeTariff();

fill();

computeEv();

// ============================================================
// SAVE LOCAL TARIFF SETTINGS
// ============================================================

form.addEventListener(
  'submit',
  event => {

    event.preventDefault();

    try {

      const settings = Object.fromEntries(

        TARIFF_KEYS.map(key => [
          key,
          form.elements.namedItem(key).valueAsNumber
        ])
      );

      const saved = saveTariff(settings);

      setText(
        'tariffMessage',
        saved
          ? 'Sparat i denna webbläsare.'
          : 'Kunde inte spara i webbläsaren.'
      );

      fill();

      changed();

    } catch (error) {

      setText(
        'tariffMessage',
        error.message
      );
    }
  }
);

// ============================================================
// RESET TO PUBLISHED TARIFF SETTINGS
// ============================================================

document
  .getElementById('resetTariff')
  .addEventListener(
    'click',
    () => {

      resetTariff();

      fill();

      setText(
        'tariffMessage',
        'Grundvärden återställda.'
      );

      changed();
    }
  );

// ============================================================
// REFRESH WHEN LOCAL STORAGE CHANGES
// ============================================================

window.addEventListener(
  'storage',
  () => {

    fill();

    computeEv();
  }
);

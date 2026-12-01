// ============================================================
// cost-examples.js
//
// Calculate electricity costs from selected chart intervals.
// Share selected total price with the EV charging calculator.
// ============================================================

import {
  initializeTariff,
  tariffSettings,
  calcPrice,
  metricToOre
} from '../assets/js/energy.js';

import {
  element,
  numberText
} from '../assets/js/core.js';

// ============================================================
// SETTINGS
// ============================================================

let current = null;

const examples = [
  ['Diskmaskin', 1.35],
  ['Tvättmaskin', 0.98],
  ['Torktumlare', 4.5],
  ['Dusch, 10 minuter', 1.42]
];

// ============================================================
// CREATE TABLE
// ============================================================

function table(head, rows) {

  const t = element('table');
  const thead = element('thead');
  const headerRow = element('tr');

  for (const h of head) {
    headerRow.append(
      element('th', h)
    );
  }

  thead.append(headerRow);

  const tbody = element('tbody');

  for (const row of rows) {

    const tr = element('tr');

    for (const value of row) {
      tr.append(
        element('td', value)
      );
    }

    tbody.append(tr);
  }

  t.append(thead, tbody);

  return t;
}

// ============================================================
// RENDER SELECTED ELECTRICITY PRICE
// ============================================================

function render(selectionChanged = false) {

  if (!current) {
    return;
  }

  const {
    card,
    label,
    spot
  } = current;

  const settings = tariffSettings();

  const price = calcPrice(
    spot,
    settings
  );

  if (!price) {
    return;
  }

  // ----------------------------------------------------------
  // Share selected price with the EV charging calculator.
  //
  // totalSek already includes:
  // - Spot price
  // - Supplier markup
  // - VAT
  // - Grid transfer
  // - Energy tax
  // ----------------------------------------------------------

  window.dispatchEvent(
    new CustomEvent(
      'rossohamn:price-selected',
      {
        detail: {
          label,
          spotOre: spot,
          totalOre: price.totalOre,
          totalSek: price.totalSek,
          selectionChanged
        }
      }
    )
  );

  // ----------------------------------------------------------
  // Display the selected price interval.
  // ----------------------------------------------------------

  card.style.display = 'block';

  const when = card.querySelector('#costWhen');
  const body = card.querySelector('#costBody');

  if (when) {
    when.textContent = label || '—';
  }

  if (!body) {
    return;
  }

  const heading = element(
    'p',
    `${numberText(price.totalSek, 4)} kr/kWh`,
    'metric'
  );

  // ----------------------------------------------------------
  // ELECTRICITY PRICE BREAKDOWN
  // ----------------------------------------------------------

  const breakdown = table(
    ['Del av priset', 'öre/kWh'],
    [
      [
        'Spotpris exkl. moms',
        numberText(spot)
      ],
      [
        'Elhandelspåslag exkl. moms',
        numberText(settings.supplierMarkupOreExVat)
      ],
      [
        `Moms (${settings.vatPercent} %)`,
        numberText(price.vatOre)
      ],
      [
        'Nätöverföring inkl. moms',
        numberText(settings.gridTransferOreIncVat)
      ],
      [
        'Energiskatt inkl. moms',
        numberText(settings.energyTaxOreIncVat)
      ],
      [
        'Totalt rörligt elpris',
        numberText(price.totalOre)
      ]
    ]
  );

  // ----------------------------------------------------------
  // HOUSEHOLD COST EXAMPLES
  // ----------------------------------------------------------

  const costs = table(
    ['Exempel', 'Förbrukning', 'Kostnad'],

    examples.map(([name, kwh]) => [
      name,
      `${numberText(kwh)} kWh`,
      `${numberText(kwh * price.totalSek)} kr`
    ])
  );

  const note = element(
    'p',
    'Exempel vid oförändrat elpris. ' +
    'Faktisk kostnad beror på energianvändning ' +
    'och aktuella prisintervall. ' +
    'Fasta avgifter och eventuell effekttariff ingår inte.',
    'small'
  );

  const link = element(
    'a',
    'Ändra avgifter'
  );

  link.href = '#energy-settings';

  body.replaceChildren(
    heading,
    breakdown,
    element('h3', 'Kostnadsexempel'),
    costs,
    note,
    link
  );
}

// ============================================================
// REFRESH WHEN TARIFF SETTINGS CHANGE
// ============================================================

initializeTariff().then(
  () => render()
);

window.addEventListener(
  'rossohamn:tariff-changed',
  () => render()
);

window.addEventListener(
  'storage',
  () => render()
);

// ============================================================
// CONNECT CHART CLICK EVENTS
// ============================================================

export function attachCostExamples({
  chartGetter,
  labelGetter,
  valueGetter,
  metricGetter,
  eursekGetter,
  metricLabelGetter,
  cardElementId = 'costCard'
}) {

  const card = document.getElementById(
    cardElementId
  );

  if (!card) {
    return undefined;
  }

  return {

    bind() {

      const chart = chartGetter();

      if (!chart) {
        return;
      }

      chart.options.onClick = event => {

        const hit = chart.getElementsAtEventForMode(
          event,
          'nearest',
          { intersect: true },
          true
        );

        if (!hit?.length) {
          return;
        }

        const index = hit[0].index;

        const spot = metricToOre(
          metricGetter(),
          valueGetter(chart, index),
          eursekGetter()
        );

        if (spot === null) {
          return;
        }

        current = {
          card,
          label: labelGetter(chart, index),
          spot
        };

        // New selection from either chart.

        render(true);
      };

      chart.update();
    },

    recalcAndRender: () => render()
  };
}

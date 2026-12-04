import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { addDays, dateKey, TZ } from '../assets/js/core.js';
import { calcPrice, inspectPrice, validateTariff } from '../assets/js/energy.js';

const root = new URL('../', import.meta.url);

const readJson = async path => JSON.parse(await readFile(new URL(path, root), 'utf8'));

export function buildPriceFeed(tariff, inputDays, now = new Date()) {
  if (tariff.schemaVersion !== 1 || !validateTariff(tariff)) {
    throw new Error('Ogiltig avgiftskonfiguration i config/energy.json');
  }

  const today = dateKey(now);
  const days = [today, addDays(today, 1)].flatMap((date, index) => {
    const data = inputDays.find(day => day.meta?.date === date);
    const inspected = inspectPrice(data, date, { now, tomorrow: index === 1 });
    if (inspected.points.length === 0) return [];

    const points = inspected.points.map(({ t, end, ore }, slot) => {
      const estimated = data.extrapolated?.points?.[slot];
      const interpolated = ore === null &&
        data.extrapolated?.method === 'linear-internal-only' &&
        data.extrapolated.filled?.[slot] === true &&
        Date.parse(estimated?.utc) === t &&
        Number.isFinite(estimated.oreKwh);
      const total = calcPrice(interpolated ? estimated.oreKwh : ore, tariff);
      return {
        start: new Date(t).toISOString(),
        end: new Date(end).toISOString(),
        priceSekKwh: total?.totalSek ?? null,
        interpolated
      };
    });

    return [{
      date,
      updatedAt: data.meta.updatedAt,
      resolutionMinutes: data.meta.resolutionMinutes,
      points
    }];
  });

  return { schemaVersion: 1, area: 'SE3', timeZone: TZ, days };
}

const tariff = await readJson('config/energy.json');
const inputDays = await Promise.all(['today', 'tomorrow'].map(async name => {
  try {
    return await readJson(`spotprices/api/${name}.json`);
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}));

const feed = buildPriceFeed(tariff, inputDays);
const output = new URL('spotprices/api/ditt-elpris.json', root);
await mkdir(new URL('./', output), { recursive: true });
await writeFile(output, JSON.stringify(feed) + '\n');
console.log(`Skrev ditt-elpris.json för ${feed.days.map(day => day.date).join(', ') || 'inga giltiga prisdagar'}.`);

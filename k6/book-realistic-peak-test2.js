import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { SharedArray } from 'k6/data';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const PEAK_VUS = parseInt(__ENV.PEAK_VUS, 10) || 2500;
const RAMP_UP = __ENV.RAMP_UP || '5m';
const HOLD = __ENV.HOLD || '12m';
const RAMP_DOWN = __ENV.RAMP_DOWN || '3m';

const WARMUP_WINDOW_MS = 7.5 * 60 * 1000;

const listWarmup = new Trend('list_duration_warmup', true);
const listSteady = new Trend('list_duration_steady', true);
const detailWarmup = new Trend('detail_duration_warmup', true);
const detailSteady = new Trend('detail_duration_steady', true);
const pageWarmup = new Trend('page_duration_warmup', true);
const pageSteady = new Trend('page_duration_steady', true);

const catalog = new SharedArray('catalog', () => JSON.parse(open('./catalog.json')));

export const options = {
  discardResponseBodies: true,
  scenarios: {
    realisticPeak2: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: RAMP_UP, target: PEAK_VUS },
        { duration: HOLD, target: PEAK_VUS },
        { duration: RAMP_DOWN, target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

export const setup = () => {
  return { startTime: Date.now() };
};

export default (data) => {
  const book = catalog[Math.floor(Math.random() * catalog.length)];
  const roll = Math.random();
  const isWarmup = Date.now() - data.startTime < WARMUP_WINDOW_MS;

  if (roll < 0.1) {
    const randomCursor = catalog[Math.floor(Math.random() * catalog.length)].id;
    const res = http.get(`${BASE_URL}/api/books?limit=20&cursor=${randomCursor}`);
    (isWarmup ? listWarmup : listSteady).add(res.timings.duration);
    check(res, { 'list status 200': (r) => r.status === 200 });
  } else if (roll < 0.3) {
    const res = http.get(`${BASE_URL}/api/books/${book.id}`);
    (isWarmup ? detailWarmup : detailSteady).add(res.timings.duration);
    check(res, { 'detail status 200': (r) => r.status === 200 });
  } else {
    const pageNumber = Math.floor(Math.random() * book.totalPages) + 1;
    const res = http.get(`${BASE_URL}/api/books/${book.id}/pages/${pageNumber}`);
    (isWarmup ? pageWarmup : pageSteady).add(res.timings.duration);
    check(res, { 'page status 200': (r) => r.status === 200 });
  }

  sleep(30 + Math.random() * 30);
};

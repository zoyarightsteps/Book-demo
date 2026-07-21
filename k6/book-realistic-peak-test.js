import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';

const listTrend = new Trend('list_duration', true);
const detailTrend = new Trend('detail_duration', true);
const pageTrend = new Trend('page_duration', true);

export const options = {
  scenarios: {
    realisticPeak: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 300 },
        { duration: '2m', target: 300 },
        { duration: '1m', target: 800 },
        { duration: '2m', target: 800 },
        { duration: '1m', target: 1500 },
        { duration: '3m', target: 1500 },
        { duration: '1m', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

export const setup = () => {
  const catalog = [];
  let cursor;
  do {
    const url = cursor
      ? `${BASE_URL}/api/books?limit=100&cursor=${cursor}`
      : `${BASE_URL}/api/books?limit=100`;
    const res = http.get(url);
    const data = res.json('data');
    catalog.push(...data.items.map((book) => ({ id: book.id, totalPages: book.totalPages })));
    cursor = data.pagination.nextCursor;
  } while (cursor);
  return { catalog };
};

export default (data) => {
  const { catalog } = data;
  const book = catalog[Math.floor(Math.random() * catalog.length)];
  const roll = Math.random();

  if (roll < 0.1) {
    const randomCursor = catalog[Math.floor(Math.random() * catalog.length)].id;
    const res = http.get(`${BASE_URL}/api/books?limit=20&cursor=${randomCursor}`);
    listTrend.add(res.timings.duration);
    check(res, { 'list status 200': (r) => r.status === 200 });
  } else if (roll < 0.3) {
    const res = http.get(`${BASE_URL}/api/books/${book.id}`);
    detailTrend.add(res.timings.duration);
    check(res, { 'detail status 200': (r) => r.status === 200 });
  } else {
    const pageNumber = Math.floor(Math.random() * book.totalPages) + 1;
    const res = http.get(`${BASE_URL}/api/books/${book.id}/pages/${pageNumber}`);
    pageTrend.add(res.timings.duration);
    check(res, { 'page status 200': (r) => r.status === 200 });
  }

  sleep(30 + Math.random() * 30);
};

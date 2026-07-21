import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { faker } from '@faker-js/faker';
import { Pool } from 'pg';
import { getWriteDB } from '../src/config/databases.js';

const TOTAL_BOOKS = 1000;
const TOTAL_USERS = 100;
const BOOK_BATCH_SIZE = 200;
const PAGE_PARAMS_PER_ROW = 4;
const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 2000;

const db = getWriteDB();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  keepAlive: true,
  idleTimeoutMillis: 30000,
});

pool.on('error', (error) => {
  console.error('Idle pg client error (ignored, pool will recover):', error.message);
});

pool.on('connect', (client) => {
  client.query('SET synchronous_commit TO OFF').catch(() => {});
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async (fn) => {
  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      console.error(`Attempt ${attempt}/${MAX_RETRIES} failed: ${error.message}`);
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }
  throw lastError;
};

const buildUser = () => ({
  id: randomUUID(),
  name: faker.person.fullName(),
  email: `${faker.string.alphanumeric(10)}@${faker.internet.domainName()}`,
});

const buildBook = () => {
  const totalPages = faker.number.int({ min: 100, max: 400 });
  return {
    id: randomUUID(),
    title: faker.book.title(),
    author: faker.book.author(),
    coverUrl: `https://picsum.photos/seed/${faker.string.alphanumeric(10)}/400/600`,
    appendix: faker.lorem.paragraphs({ min: 2, max: 4 }),
    totalPages,
  };
};

const buildPagesForBook = (bookId, totalPages) => {
  const pages = [];
  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
    const wordCount = faker.number.int({ min: 200, max: 300 });
    pages.push([randomUUID(), bookId, pageNumber, faker.lorem.words(wordCount)]);
  }
  return pages;
};

const insertPagesRaw = async (rows) => {
  const maxRowsPerQuery = Math.floor(60000 / PAGE_PARAMS_PER_ROW);
  for (let i = 0; i < rows.length; i += maxRowsPerQuery) {
    const chunk = rows.slice(i, i + maxRowsPerQuery);
    const values = [];
    const params = [];
    let paramIndex = 1;
    for (const row of chunk) {
      values.push(`($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++})`);
      params.push(...row);
    }
    await withRetry(() =>
      pool.query(
        `INSERT INTO "Page" ("id", "bookId", "pageNumber", "content") VALUES ${values.join(',')}`,
        params,
      ),
    );
  }
};

const seedUsers = async () => {
  const users = Array.from({ length: TOTAL_USERS }, buildUser);
  await db.user.createMany({ data: users });
  console.log(`Seeded ${TOTAL_USERS} users`);
};

const seedBooks = async () => {
  let booksDone = 0;
  let pagesDone = 0;
  const startedAt = Date.now();

  for (let i = 0; i < TOTAL_BOOKS; i += BOOK_BATCH_SIZE) {
    const batchSize = Math.min(BOOK_BATCH_SIZE, TOTAL_BOOKS - i);
    const books = Array.from({ length: batchSize }, buildBook);

    await withRetry(() =>
      db.book.createMany({
        data: books.map(({ id, title, author, coverUrl, appendix, totalPages }) => ({
          id,
          title,
          author,
          coverUrl,
          appendix,
          totalPages,
        })),
      }),
    );

    const pageRows = books.flatMap((book) => buildPagesForBook(book.id, book.totalPages));
    await insertPagesRaw(pageRows);

    booksDone += batchSize;
    pagesDone += pageRows.length;

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    const rate = (pagesDone / (Date.now() - startedAt)) * 1000;
    console.log(
      `Books: ${booksDone}/${TOTAL_BOOKS} | Pages: ${pagesDone} | Elapsed: ${elapsedSec}s | ${rate.toFixed(0)} pages/sec`,
    );
  }

  return { booksDone, pagesDone };
};

const run = async () => {
  const startedAt = Date.now();
  await seedUsers();
  const { booksDone, pagesDone } = await seedBooks();
  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`Done. Books: ${booksDone}, Pages: ${pagesDone}, Total time: ${totalSec}s`);
  await pool.end();
  await db.$disconnect();
};

run().catch(async (error) => {
  console.error('Seed failed:', error);
  await pool.end();
  await db.$disconnect();
  process.exit(1);
});

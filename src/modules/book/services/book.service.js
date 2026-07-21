

import { getReadDB, getWriteDB } from '../../../config/databases.js';
import { CacheManager } from '../../../config/redis.js';

const cache = new CacheManager();

const assertSequentialPageNumbers = (pages) => {
  const sorted = pages.map((page) => page.pageNumber).sort((a, b) => a - b);
  const isSequential = sorted.every((pageNumber, index) => pageNumber === index + 1);
  if (!isSequential) {
    const error = new Error(
      'pages must have sequential pageNumber values starting at 1, with no gaps or duplicates',
    );
    error.statusCode = 400;
    throw error;
  }
};

const getBooksService = async (cursor, limit) => {
  const cacheKey = `books:list:${cursor || 'start'}:${limit}`;
  const cached = await cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const db = getReadDB();
  const filter = { isActive: true };
  const where = cursor ? { ...filter, id: { gt: cursor } } : filter;

  const [total, items] = await Promise.all([
    db.book.count({ where: filter }),
    db.book.findMany({
      where,
      select: { id: true, title: true, author: true, coverUrl: true, totalPages: true },
      orderBy: { id: 'asc' },
      take: limit,
    }),
  ]);

  const nextCursor = items.length === limit ? items[items.length - 1].id : null;
  const result = {
    items,
    pagination: { total, limit, hasNextPage: Boolean(nextCursor), nextCursor },
  };

  await cache.set(cacheKey, result, 60);
  return result;
};

const getBookByIdService = async (id) => {
  const cacheKey = `book:${id}`;
  const cached = await cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const db = getReadDB();
  const book = await db.book.findFirst({
    where: { id, isActive: true },
    select: {
      id: true,
      title: true,
      author: true,
      coverUrl: true,
      appendix: true,
      totalPages: true,
    },
  });

  if (!book) {
    const error = new Error('Book not found');
    error.statusCode = 404;
    throw error;
  }

  await cache.set(cacheKey, book, 3600);
  return book;
};

const getBookPageService = async (bookId, pageNumber) => {
  const cacheKey = `book:${bookId}:page:${pageNumber}`;
  const cached = await cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const db = getReadDB();
  const page = await db.page.findUnique({
    where: { bookId_pageNumber: { bookId, pageNumber } },
    select: { pageNumber: true, content: true },
  });

  if (!page) {
    const error = new Error('Page not found');
    error.statusCode = 404;
    throw error;
  }

  await cache.set(cacheKey, page, 3600);
  return page;
};

const createBookService = async ({ title, author, coverUrl, appendix, pages }) => {
  assertSequentialPageNumbers(pages);

  const db = getWriteDB();
  const book = await db.$transaction(async (tx) => {
    const created = await tx.book.create({
      data: { title, author, coverUrl, appendix, totalPages: pages.length },
      select: {
        id: true,
        title: true,
        author: true,
        coverUrl: true,
        appendix: true,
        totalPages: true,
      },
    });

    await tx.page.createMany({
      data: pages.map((page) => ({
        bookId: created.id,
        pageNumber: page.pageNumber,
        content: page.content,
      })),
    });

    return created;
  });

  return book;
};

export { getBooksService, getBookByIdService, getBookPageService, createBookService };

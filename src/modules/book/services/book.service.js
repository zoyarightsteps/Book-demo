

import { getReadDB } from '../../../config/databases.js';
import { CacheManager } from '../../../config/redis.js';

const cache = new CacheManager();

const getBooksService = async (page, limit) => {
  const db = getReadDB();
  const filter = { isActive: true };
  const skip = (page - 1) * limit;

  const [total, items] = await Promise.all([
    db.book.count({ where: filter }),
    db.book.findMany({
      where: filter,
      select: { id: true, title: true, author: true, coverUrl: true, totalPages: true },
      skip,
      take: limit,
    }),
  ]);

  const hasNextPage = (page - 1) * limit + items.length < total;
  return { items, pagination: { total, page, limit, hasNextPage } };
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

export { getBooksService, getBookByIdService, getBookPageService };

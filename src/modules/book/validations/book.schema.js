import { z } from 'zod';

const listBooksSchema = z.object({
  query: z.object({
    cursor: z.string().min(1).max(50).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
  params: z.object({}),
});

const getBookByIdSchema = z.object({
  params: z.object({
    id: z.string().min(1).max(50),
  }),
  query: z.object({}),
});

const getBookPageSchema = z.object({
  params: z.object({
    id: z.string().min(1).max(50),
    pageNumber: z.coerce.number().int().min(1).max(100000),
  }),
  query: z.object({}),
});

const createBookSchema = z.object({
  params: z.object({}),
  query: z.object({}),
  body: z.object({
    title: z.string().min(1).max(500),
    author: z.string().min(1).max(300),
    coverUrl: z.string().url().max(2048),
    appendix: z.string().max(5000).optional().default(''),
    pages: z
      .array(
        z.object({
          pageNumber: z.coerce.number().int().min(1),
          content: z.string().min(1).max(5000),
        }),
      )
      .min(1)
      .max(1000),
  }),
});

export { listBooksSchema, getBookByIdSchema, getBookPageSchema, createBookSchema };

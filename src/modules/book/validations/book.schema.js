import { z } from 'zod';

const listBooksSchema = z.object({
  query: z.object({
    page: z.string().regex(/^\d+$/).optional(),
    limit: z.string().regex(/^\d+$/).optional(),
  }),
  params: z.object({}),
});

const getBookByIdSchema = z.object({
  params: z.object({
    id: z.string().min(1),
  }),
  query: z.object({}),
});

const getBookPageSchema = z.object({
  params: z.object({
    id: z.string().min(1),
    pageNumber: z.string().regex(/^\d+$/),
  }),
  query: z.object({}),
});

export { listBooksSchema, getBookByIdSchema, getBookPageSchema };

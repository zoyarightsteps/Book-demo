import { Router } from 'express';
import { validateRequest } from '../../../middlewares/validateRequest.middleware.js';
import {
  listBooksSchema,
  getBookByIdSchema,
  getBookPageSchema,
  createBookSchema,
} from '../validations/book.schema.js';
import { getBooks, getBookById, getBookPage, createBook } from '../controllers/book.controller.js';

const router = Router();

router.get('/', validateRequest(listBooksSchema), getBooks);
router.post('/', validateRequest(createBookSchema), createBook);
router.get('/:id', validateRequest(getBookByIdSchema), getBookById);
router.get('/:id/pages/:pageNumber', validateRequest(getBookPageSchema), getBookPage);

export { router as bookRoutes };

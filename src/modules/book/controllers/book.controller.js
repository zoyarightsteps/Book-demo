import { asyncHandler } from '../../../utils/asyncHandler.js';
import { httpResponse, httpError } from '../../../utils/httpResponse.js';
import { responseMessage } from '../../../utils/responseMessage.js';
import { logger } from '../../../utils/logger.js';
import {
  getBooksService,
  getBookByIdService,
  getBookPageService,
  createBookService,
} from '../services/book.service.js';

const getBooks = asyncHandler(async (req, res) => {
  try {
    const { cursor, limit } = req.validated.query;
    const result = await getBooksService(cursor, limit);
    logger.info('Books fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Books fetched'), result);
  } catch (error) {
    logger.error('Failed to fetch books', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

const getBookById = asyncHandler(async (req, res) => {
  try {
    const book = await getBookByIdService(req.validated.params.id);
    logger.info('Book fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Book fetched'), { book });
  } catch (error) {
    logger.error('Failed to fetch book', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

const getBookPage = asyncHandler(async (req, res) => {
  try {
    const { id, pageNumber } = req.validated.params;
    const page = await getBookPageService(id, pageNumber);
    logger.info('Page fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Page fetched'), { page });
  } catch (error) {
    logger.error('Failed to fetch page', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

const createBook = asyncHandler(async (req, res) => {
  try {
    const book = await createBookService(req.validated.body);
    logger.info('Book created', { requestId: req.requestId, bookId: book.id });
    return httpResponse(req, res, 201, responseMessage.custom('Book created'), { book });
  } catch (error) {
    logger.error('Failed to create book', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

export { getBooks, getBookById, getBookPage, createBook };

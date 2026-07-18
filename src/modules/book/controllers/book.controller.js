import { asyncHandler } from '../../../utils/asyncHandler.js';
import { httpResponse, httpError } from '../../../utils/httpResponse.js';
import { responseMessage } from '../../../utils/responseMessage.js';
import { logger } from '../../../utils/logger.js';
import {
  getBooksService,
  getBookByIdService,
  getBookPageService,
} from '../services/book.service.js';

const getBooks = asyncHandler(async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const limit = parseInt(req.query.limit, 10) || 20;
    const result = await getBooksService(page, limit);
    logger.info('Books fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Books fetched'), result);
  } catch (error) {
    logger.error('Failed to fetch books', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

const getBookById = asyncHandler(async (req, res) => {
  try {
    const book = await getBookByIdService(req.params.id);
    logger.info('Book fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Book fetched'), { book });
  } catch (error) {
    logger.error('Failed to fetch book', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

const getBookPage = asyncHandler(async (req, res) => {
  try {
    const pageNumber = parseInt(req.params.pageNumber, 10);
    const page = await getBookPageService(req.params.id, pageNumber);
    logger.info('Page fetched', { requestId: req.requestId });
    return httpResponse(req, res, 200, responseMessage.custom('Page fetched'), { page });
  } catch (error) {
    logger.error('Failed to fetch page', { stack: error.stack, requestId: req.requestId });
    return httpError(req, res, error, error.statusCode || 500);
  }
});

export { getBooks, getBookById, getBookPage };

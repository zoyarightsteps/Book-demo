import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import 'dotenv/config';
import { requestId } from './src/middlewares/requestId.middleware.js';
import { bookRoutes } from './src/modules/book/index.js';
import { disconnectDBs } from './src/config/databases.js';
import { getRedisClient } from './src/config/redis.js';
import { logger } from './src/utils/logger.js';

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim())
  : [];

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: parseInt(process.env.RATE_LIMIT_PER_MIN, 10) || 100,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(helmet());
app.use(compression());
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : false }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(requestId);
app.use(limiter);

app.get('/', (_req, res) => {
  return res.status(200).json({ success: true, message: 'Server is running' });
});

app.use('/api/books', bookRoutes);

app.use((_req, res) => {
  return res.status(404).json({ success: false, message: 'Route not found' });
});

app.use((error, req, res, _next) => {
  const statusCode = error.statusCode || 500;
  logger.error('Unhandled request error', {
    stack: error.stack,
    requestId: req.requestId,
    statusCode,
  });
  return res.status(statusCode).json({
    success: false,
    message: error.statusCode ? error.message : 'Something went wrong',
    requestId: req.requestId,
  });
});

const server = app.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT}`);
});

const shutdown = async (signal) => {
  logger.info(`${signal} received, shutting down gracefully`);
  server.close(async () => {
    await disconnectDBs();
    await getRedisClient().quit();
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

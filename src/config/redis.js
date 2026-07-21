import { createClient } from 'redis';
import 'dotenv/config';
import { logger } from '../utils/logger.js';

let redisClient;

const getRedisClient = () => {
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL });
    redisClient.on('error', (err) => {
      logger.error('Redis client error', { error: err.message });
    });
    redisClient.connect();
  }
  return redisClient;
};

class CacheManager {
  async get(key) {
    try {
      const client = getRedisClient();
      const value = await client.get(key);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      logger.error('Redis get failed', { key, error: error.message });
      return null;
    }
  }

  async set(key, data, ttlSeconds) {
    try {
      const client = getRedisClient();
      await client.set(key, JSON.stringify(data), { EX: ttlSeconds });
    } catch (error) {
      logger.error('Redis set failed', { key, error: error.message });
    }
  }

  async del(key) {
    try {
      const client = getRedisClient();
      await client.del(key);
    } catch (error) {
      logger.error('Redis del failed', { key, error: error.message });
    }
  }

  async exists(key) {
    try {
      const client = getRedisClient();
      return (await client.exists(key)) === 1;
    } catch (error) {
      logger.error('Redis exists failed', { key, error: error.message });
      return false;
    }
  }
}

export { getRedisClient, CacheManager };

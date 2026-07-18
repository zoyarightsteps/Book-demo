import { createClient } from 'redis';
import 'dotenv/config';

let redisClient;

const getRedisClient = () => {
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL });
    redisClient.on('error', (err) => {
      console.error('Redis error:', err.message);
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
      return null;
    }
  }

  async set(key, data, ttlSeconds) {
    try {
      const client = getRedisClient();
      await client.set(key, JSON.stringify(data), { EX: ttlSeconds });
    } catch (error) {
      return;
    }
  }

  async del(key) {
    try {
      const client = getRedisClient();
      await client.del(key);
    } catch (error) {
      return;
    }
  }

  async exists(key) {
    try {
      const client = getRedisClient();
      return (await client.exists(key)) === 1;
    } catch (error) {
      return false;
    }
  }
}

export { getRedisClient, CacheManager };

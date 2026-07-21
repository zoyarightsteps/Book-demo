import 'dotenv/config';
import { PrismaClient } from '../generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';

const POOL_MAX = parseInt(process.env.DATABASE_POOL_MAX, 10) || 10;

let writeDb;
let readDb;

const getWriteDB = () => {
  if (!writeDb) {
    const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, max: POOL_MAX });
    writeDb = new PrismaClient({ adapter });
  }
  return writeDb;
};

const getReadDB = () => {
  if (!process.env.DATABASE_READ_URL) {
    return getWriteDB();
  }
  if (!readDb) {
    const adapter = new PrismaPg({ connectionString: process.env.DATABASE_READ_URL, max: POOL_MAX });
    readDb = new PrismaClient({ adapter });
  }
  return readDb;
};

const disconnectDBs = async () => {
  await Promise.all([writeDb?.$disconnect(), readDb?.$disconnect()]);
};

export { getWriteDB, getReadDB, disconnectDBs };

import { randomUUID } from 'node:crypto';

const requestId = (req, res, next) => {
  req.requestId = randomUUID();
  next();
};

export { requestId };

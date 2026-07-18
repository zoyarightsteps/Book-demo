const info = (message, meta = {}) => {
  console.log(JSON.stringify({ level: 'info', message, ...meta }));
};

const error = (message, meta = {}) => {
  console.error(JSON.stringify({ level: 'error', message, ...meta }));
};

const logger = { info, error };

export { logger };

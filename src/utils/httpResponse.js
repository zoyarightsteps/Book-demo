const httpResponse = (req, res, statusCode, message, data) => {
  return res.status(statusCode).json({
    success: true,
    message,
    requestId: req.requestId,
    data,
  });
};

const httpError = (req, res, error, statusCode = 500) => {
  const isKnownError = Boolean(error.statusCode);
  return res.status(statusCode).json({
    success: false,
    message: isKnownError ? error.message : 'Something went wrong',
    requestId: req.requestId,
  });
};

export { httpResponse, httpError };

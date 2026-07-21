const validateRequest = (schema) => (req, res, next) => {
  const result = schema.safeParse({ params: req.params, query: req.query, body: req.body });
  if (!result.success) {
    const error = new Error(result.error.issues[0].message);
    error.statusCode = 400;
    return next(error);
  }
  req.validated = result.data;
  next();
};

export { validateRequest };

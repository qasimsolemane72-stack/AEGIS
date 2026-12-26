const mongoose = require('mongoose');

/**
 * Validate request body against a Zod schema, stripping unknown keys.
 */
function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || 'body',
        message: issue.message
      }));
      return res.status(400).json({
        error: details[0]?.message || 'Validation failed',
        details
      });
    }
    req.body = parsed.data;
    next();
  };
}

/**
 * Reject malformed Mongo ObjectIds in route parameters with HTTP 400.
 */
function validateObjectId(...paramNames) {
  const names = paramNames.length ? paramNames : ['id'];
  return (req, res, next) => {
    for (const name of names) {
      const val = req.params[name];
      if (!val || !mongoose.isValidObjectId(val)) {
        return res.status(400).json({ error: `Invalid ${name}` });
      }
    }
    next();
  };
}

module.exports = { validateBody, validateObjectId };

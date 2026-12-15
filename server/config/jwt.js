const PLACEHOLDER_SECRET = 'change-this-to-a-long-random-string-in-production';

/**
 * Resolve the JWT signing secret from environment variables.
 * Throws in production if JWT_SECRET is missing or left as the example placeholder.
 */
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret === PLACEHOLDER_SECRET || secret.length < 16) {
      throw new Error('JWT_SECRET must be configured with a strong secret in production');
    }
    return secret;
  }
  return secret || 'dev-secret-local-only';
}

module.exports = { getJwtSecret };

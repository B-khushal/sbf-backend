const crypto = require('crypto');
const { protect, admin } = require('./authMiddleware');

/**
 * Authenticates SEO Engine requests via EITHER:
 * 1. Dedicated service key header (`X-SEO-Service-Key` + optional HMAC `X-SEO-Signature`), OR
 * 2. Standard SBF Admin JWT (`Authorization: Bearer <token>` via existing `protect` + `admin`).
 *
 * Preserves 100% compatibility with existing SBF Admin Panel while enabling secure
 * machine-to-machine integration from https://seo-api.sbflorist.in.
 */
const safeCompare = (a, b) => {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const protectSeoAdminOrService = (req, res, next) => {
  const serviceKeyHeader = req.headers['x-seo-service-key'];
  const configuredKey = process.env.SBF_SEO_SERVICE_API_KEY;

  if (serviceKeyHeader && configuredKey) {
    if (!safeCompare(serviceKeyHeader, configuredKey)) {
      return res.status(401).json({ success: false, message: 'Invalid SEO service API key' });
    }

    const configuredSecret = process.env.SBF_SEO_SERVICE_SECRET;
    if (configuredSecret) {
      const timestamp = String(req.headers['x-seo-timestamp'] || '');
      const signature = String(req.headers['x-seo-signature'] || '');
      const tsNum = Number(timestamp);
      const nowSec = Math.floor(Date.now() / 1000);

      if (!timestamp || !signature || Number.isNaN(tsNum) || Math.abs(nowSec - tsNum) > 300) {
        return res.status(401).json({ success: false, message: 'Missing or expired SEO service signature timestamp' });
      }

      const rawBody =
        req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE'
          ? ''
          : JSON.stringify(req.body || {});
      const expectedSig = crypto
        .createHmac('sha256', configuredSecret)
        .update(`${timestamp}.${rawBody}`)
        .digest('hex');

      if (!safeCompare(signature, expectedSig)) {
        return res.status(401).json({ success: false, message: 'Invalid SEO service HMAC signature' });
      }
    }

    req.user = {
      id: 'sbf-seo-engine-service',
      email: 'seo-engine@sbflorist.in',
      role: 'platform_admin',
      isSeoService: true
    };
    return next();
  }

  return protect(req, res, (err) => {
    if (err) return next(err);
    return admin(req, res, next);
  });
};

module.exports = { protectSeoAdminOrService };

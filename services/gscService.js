// Spring Blossoms Florist - Google Search Console Search Analytics Service
// Secure server-side Service Account OAuth2 JWT integration using Node built-in crypto + fetch.
// Credentials stay strictly on the server (env vars) and are NEVER exposed to the frontend.
// Returns measured GSC data only when configured; never fabricates ranking metrics.

const crypto = require('crypto');
const prisma = require('../config/prisma');

const GSC_HISTORY_SETTING_KEY = 'seo_gsc_history';
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GSC_API_BASE = 'https://searchconsole.googleapis.com/webmasters/v3';

let tokenCache = {
  accessToken: null,
  expiresAt: 0,
};

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function resolveGscConfig() {
  let clientEmail = (process.env.GSC_CLIENT_EMAIL || '').trim();
  let privateKey = (process.env.GSC_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const siteUrl = (process.env.GSC_SITE_URL || 'sc-domain:sbflorist.in').trim();

  if ((!clientEmail || !privateKey) && process.env.GSC_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);
      clientEmail = clientEmail || String(parsed.client_email || '').trim();
      privateKey = privateKey || String(parsed.private_key || '').replace(/\\n/g, '\n').trim();
    } catch (err) {
      console.warn('[GSC] Invalid GSC_SERVICE_ACCOUNT_JSON:', err.message);
    }
  }

  return {
    configured: Boolean(clientEmail && privateKey),
    clientEmail,
    privateKey,
    siteUrl,
  };
}

async function getAccessToken(config) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (tokenCache.accessToken && tokenCache.expiresAt > nowSec + 60) {
    return tokenCache.accessToken;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: config.clientEmail,
      scope: GSC_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(config.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google OAuth token exchange failed (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  tokenCache = {
    accessToken: data.access_token,
    expiresAt: nowSec + Number(data.expires_in || 3500),
  };
  return tokenCache.accessToken;
}

async function querySearchAnalytics(accessToken, siteUrl, body) {
  const endpoint = `${GSC_API_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`GSC Search Analytics query failed (${response.status}): ${errText.slice(0, 250)}`);
  }

  const json = await response.json();
  return Array.isArray(json.rows) ? json.rows : [];
}

function formatDateYmd(date) {
  return date.toISOString().slice(0, 10);
}

function computePositionBuckets(queryRows) {
  const buckets = {
    pos1_3: 0,
    pos4_10: 0,
    pos11_20: 0,
    pos21_50: 0,
    pos51_100: 0,
    beyond100: 0,
  };

  for (const row of queryRows) {
    const pos = Number(row.position || 0);
    if (pos <= 0) continue;
    if (pos <= 3) buckets.pos1_3++;
    else if (pos <= 10) buckets.pos4_10++;
    else if (pos <= 20) buckets.pos11_20++;
    else if (pos <= 50) buckets.pos21_50++;
    else if (pos <= 100) buckets.pos51_100++;
    else buckets.beyond100++;
  }

  return buckets;
}

async function getGscHistory() {
  try {
    const record = await prisma.setting.findUnique({ where: { key: GSC_HISTORY_SETTING_KEY } });
    return Array.isArray(record?.data) ? record.data : [];
  } catch (_) {
    return [];
  }
}

async function saveGscSnapshot(snapshot) {
  try {
    const history = await getGscHistory();
    const dateKey = snapshot.capturedDate || formatDateYmd(new Date());
    const filtered = history.filter((item) => item.capturedDate !== dateKey);
    const updated = [...filtered, { ...snapshot, capturedDate: dateKey }].slice(-90);

    await prisma.setting.upsert({
      where: { key: GSC_HISTORY_SETTING_KEY },
      update: { data: updated },
      create: {
        id: GSC_HISTORY_SETTING_KEY,
        key: GSC_HISTORY_SETTING_KEY,
        data: updated,
      },
    });
    return updated;
  } catch (err) {
    console.warn('[GSC] Unable to save snapshot history:', err.message);
    return [];
  }
}

async function fetchGscAnalyticsReport(options = {}) {
  const days = Math.min(90, Math.max(7, Number(options.days) || 28));
  const saveHistory = Boolean(options.saveSnapshot);
  const config = resolveGscConfig();
  const history = await getGscHistory();

  const endDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000); // GSC data has ~2-day lag
  const startDate = new Date(endDate.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const dateRange = {
    startDate: formatDateYmd(startDate),
    endDate: formatDateYmd(endDate),
    days,
  };

  if (!config.configured) {
    return {
      configured: false,
      dataSource: 'unconfigured',
      siteUrl: config.siteUrl,
      dateRange,
      message:
        'Google Search Console API credentials are not configured yet. Add GSC_CLIENT_EMAIL, GSC_PRIVATE_KEY, and GSC_SITE_URL (e.g., sc-domain:sbflorist.in) to server environment variables and grant Read access to the service account in Google Search Console.',
      summary: null,
      positionBuckets: null,
      topQueries: [],
      topPages: [],
      countries: [],
      devices: [],
      history,
    };
  }

  try {
    const accessToken = await getAccessToken(config);
    const baseReq = {
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      searchType: 'web',
    };

    const [overallRows, queryRows, pageRows, countryRows, deviceRows] = await Promise.all([
      querySearchAnalytics(accessToken, config.siteUrl, { ...baseReq, rowLimit: 1 }),
      querySearchAnalytics(accessToken, config.siteUrl, { ...baseReq, dimensions: ['query'], rowLimit: 1000 }),
      querySearchAnalytics(accessToken, config.siteUrl, { ...baseReq, dimensions: ['page'], rowLimit: 250 }),
      querySearchAnalytics(accessToken, config.siteUrl, { ...baseReq, dimensions: ['country'], rowLimit: 50 }),
      querySearchAnalytics(accessToken, config.siteUrl, { ...baseReq, dimensions: ['device'], rowLimit: 10 }),
    ]);

    const totals = overallRows[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    const positionBuckets = computePositionBuckets(queryRows);

    const summary = {
      totalClicks: Math.round(Number(totals.clicks || 0)),
      totalImpressions: Math.round(Number(totals.impressions || 0)),
      averageCtr: Number((Number(totals.ctr || 0) * 100).toFixed(2)),
      averagePosition: Number(Number(totals.position || 0).toFixed(2)),
      uniqueQueries: queryRows.length,
    };

    const formatRow = (row) => ({
      key: row.keys?.[0] || '',
      clicks: Math.round(Number(row.clicks || 0)),
      impressions: Math.round(Number(row.impressions || 0)),
      ctr: Number((Number(row.ctr || 0) * 100).toFixed(2)),
      position: Number(Number(row.position || 0).toFixed(2)),
    });

    const topQueries = queryRows.slice(0, 100).map(formatRow);
    const topPages = pageRows.slice(0, 100).map(formatRow);
    const countries = countryRows.slice(0, 20).map(formatRow);
    const devices = deviceRows.map(formatRow);

    let updatedHistory = history;
    if (saveHistory) {
      updatedHistory = await saveGscSnapshot({
        capturedDate: formatDateYmd(new Date()),
        dateRange,
        summary,
        positionBuckets,
      });
    }

    return {
      configured: true,
      dataSource: 'google_search_console_api',
      siteUrl: config.siteUrl,
      dateRange,
      summary,
      positionBuckets,
      topQueries,
      topPages,
      countries,
      devices,
      history: updatedHistory,
    };
  } catch (err) {
    return {
      configured: true,
      dataSource: 'google_search_console_error',
      siteUrl: config.siteUrl,
      dateRange,
      error: err.message,
      summary: null,
      positionBuckets: null,
      topQueries: [],
      topPages: [],
      countries: [],
      devices: [],
      history,
    };
  }
}

module.exports = {
  resolveGscConfig,
  fetchGscAnalyticsReport,
  getGscHistory,
  saveGscSnapshot,
};

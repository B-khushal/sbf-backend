/**
 * Unified Client IP Extraction, User-Agent Parsing & Traffic Source Attribution
 * Classifies Paid Ads (Google Ads, Meta/Facebook Ads, Instagram Ads, Microsoft Ads),
 * Organic Search (Google, Bing, Yahoo, DuckDuckGo), AI Search (ChatGPT, Perplexity,
 * Claude, Google Gemini, Copilot), Social Media (Instagram, Facebook, Pinterest,
 * YouTube, X/Twitter, LinkedIn), Messaging (WhatsApp), Referral, and Direct traffic.
 */

const normalizeIp = (raw) => {
  if (!raw) return 'Unknown';
  let ip = String(raw).split(',')[0].trim();
  if (!ip) return 'Unknown';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  // Strip IPv4 port if present (e.g., 1.2.3.4:54321)
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip.slice(0, 120) || 'Unknown';
};

const extractClientIp = (req) => {
  if (!req) return 'Unknown';
  const headers = req.headers || {};
  const cfIp = headers['cf-connecting-ip'];
  if (cfIp) return normalizeIp(cfIp);
  const realIp = headers['x-real-ip'];
  if (realIp) return normalizeIp(realIp);
  const forwarded = headers['x-forwarded-for'];
  if (forwarded) return normalizeIp(forwarded);
  return normalizeIp(req.ip || (req.socket && req.socket.remoteAddress) || '');
};

const parseUserAgentDetails = (ua) => {
  if (!ua || typeof ua !== 'string') {
    return { device: 'Desktop', browser: 'Unknown', os: 'Unknown' };
  }
  const s = ua.toLowerCase();

  let device = 'Desktop';
  if (s.includes('ipad') || s.includes('tablet') || (s.includes('android') && !s.includes('mobile'))) {
    device = 'Tablet';
  } else if (s.includes('mobile') || s.includes('iphone') || s.includes('ipod') || s.includes('android')) {
    device = 'Mobile';
  }

  let os = 'Unknown';
  if (s.includes('android')) {
    const m = ua.match(/Android\s([\d.]+)/i);
    os = m ? `Android ${m[1].split('.')[0]}` : 'Android';
  } else if (s.includes('iphone') || s.includes('ipad') || s.includes('ipod')) {
    const m = ua.match(/OS\s(\d+[_\d]*)/i);
    os = m ? `iOS ${m[1].replace(/_/g, '.').split('.')[0]}` : 'iOS';
  } else if (s.includes('windows nt 10.0')) {
    os = 'Windows 10/11';
  } else if (s.includes('windows')) {
    os = 'Windows';
  } else if (s.includes('mac os x') || s.includes('macintosh')) {
    os = 'macOS';
  } else if (s.includes('linux')) {
    os = 'Linux';
  }

  let browser = 'Other';
  if (s.includes('whatsapp') || s.includes('wa4a')) browser = 'WhatsApp In-App';
  else if (s.includes('instagram')) browser = 'Instagram App';
  else if (s.includes('fbav') || s.includes('fban') || s.includes('fb_iab')) browser = 'Facebook App';
  else if (s.includes('pinterest')) browser = 'Pinterest App';
  else if (s.includes('edg/') || s.includes('edga/') || s.includes('edgios/')) browser = 'Edge';
  else if (s.includes('opr/') || s.includes('opera')) browser = 'Opera';
  else if (s.includes('samsungbrowser')) browser = 'Samsung Internet';
  else if (s.includes('crios') || (s.includes('chrome') && !s.includes('edg'))) browser = 'Chrome';
  else if (s.includes('firefox') || s.includes('fxios')) browser = 'Firefox';
  else if (s.includes('safari') && !s.includes('chrome')) browser = 'Safari';

  return { device, browser, os };
};

const safeParseUrl = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return new URL(raw.startsWith('http') ? raw : `https://sbflorist.in${raw.startsWith('/') ? '' : '/'}${raw}`);
  } catch {
    return null;
  }
};

const safeHost = (raw) => {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw);
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
};

const isInternalHost = (host) => {
  if (!host) return true;
  const h = host.toLowerCase();
  return (
    h === 'sbflorist.in' ||
    h.endsWith('.sbflorist.in') ||
    h === 'localhost' ||
    h === '127.0.0.1'
  );
};

const PAID_MEDIUM_RE = /\b(cpc|ppc|paid|paid_social|paidsocial|paid-social|display|shopping|pmax|retargeting|sponsored|ad|ads)\b/i;

const cleanParam = (val, maxLen = 160) => {
  if (!val) return null;
  const s = String(val).trim();
  return s ? s.slice(0, maxLen) : null;
};

/**
 * Classify where a click/visit originated (Paid Ads, Organic Google, AI Search/ChatGPT,
 * Instagram, Facebook, Pinterest, WhatsApp, Referral, Direct).
 */
const classifyTrafficSource = ({
  url = '',
  referrer = '',
  utmSource = '',
  utmMedium = '',
  utmCampaign = '',
  utmTerm = '',
  utmContent = '',
  gclid = '',
  gbraid = '',
  wbraid = '',
  gadSource = '',
  fbclid = '',
  msclkid = '',
  userAgent = '',
  fallbackSource = '',
} = {}) => {
  const parsedUrl = safeParseUrl(url);
  const qp = parsedUrl ? parsedUrl.searchParams : null;

  const q = (key) => (qp ? qp.get(key) || '' : '');

  const uSource = cleanParam(utmSource || q('utm_source'), 120) || '';
  const uMedium = cleanParam(utmMedium || q('utm_medium'), 120) || '';
  const uCampaign = cleanParam(utmCampaign || q('utm_campaign'), 160);
  const uTerm = cleanParam(utmTerm || q('utm_term'), 160);
  const uContent = cleanParam(utmContent || q('utm_content'), 160);

  const vGclid = cleanParam(gclid || q('gclid'), 180);
  const vGbraid = cleanParam(gbraid || q('gbraid'), 180);
  const vWbraid = cleanParam(wbraid || q('wbraid'), 180);
  const vGadSource = cleanParam(gadSource || q('gad_source'), 60);
  const vFbclid = cleanParam(fbclid || q('fbclid'), 180);
  const vMsclkid = cleanParam(msclkid || q('msclkid'), 180);

  const srcLower = uSource.toLowerCase();
  const medLower = uMedium.toLowerCase();
  const refLower = String(referrer || '').toLowerCase();
  const refHost = safeHost(referrer);
  const uaLower = String(userAgent || '').toLowerCase();
  const fbLower = String(fallbackSource || '').toLowerCase();

  let clickIdType = null;
  let clickId = null;
  if (vGclid) { clickIdType = 'gclid'; clickId = vGclid; }
  else if (vGbraid) { clickIdType = 'gbraid'; clickId = vGbraid; }
  else if (vWbraid) { clickIdType = 'wbraid'; clickId = vWbraid; }
  else if (vGadSource) { clickIdType = 'gad_source'; clickId = vGadSource; }
  else if (vFbclid) { clickIdType = 'fbclid'; clickId = vFbclid; }
  else if (vMsclkid) { clickIdType = 'msclkid'; clickId = vMsclkid; }

  const isPaidMedium = PAID_MEDIUM_RE.test(medLower);
  const result = (channelCategory, source, medium) => ({
    channelCategory,
    source,
    medium,
    campaign: uCampaign,
    term: uTerm,
    content: uContent,
    clickIdType,
    clickId,
    referrerHost: refHost && !isInternalHost(refHost) ? refHost : null,
  });

  // 1. PAID ADS (highest priority — click IDs or explicit paid UTMs)
  if (
    vGclid || vGbraid || vWbraid || vGadSource ||
    refHost.includes('googleadservices.com') ||
    refHost.includes('googlesyndication.com') ||
    ((srcLower.includes('google') || srcLower === 'adwords' || srcLower === 'gads') && isPaidMedium) ||
    fbLower === 'google ads'
  ) {
    return result('Paid Ads', 'Google Ads', medLower || 'cpc');
  }

  if (
    (srcLower === 'ig' || srcLower.includes('instagram') || uaLower.includes('instagram') || refHost.includes('instagram.com')) &&
    (isPaidMedium || Boolean(vFbclid) || Boolean(uCampaign && /ad|promo|sale|lead|conv/i.test(medLower)))
  ) {
    return result('Paid Ads', 'Instagram Ads', medLower || 'paid_social');
  }

  if (
    vFbclid ||
    ((srcLower === 'fb' || srcLower.includes('facebook') || srcLower.includes('meta')) && isPaidMedium) ||
    fbLower === 'meta ads' || fbLower === 'facebook ads'
  ) {
    return result('Paid Ads', 'Meta / Facebook Ads', medLower || 'paid_social');
  }

  if (vMsclkid || ((srcLower.includes('bing') || srcLower.includes('microsoft')) && isPaidMedium)) {
    return result('Paid Ads', 'Microsoft Ads', medLower || 'cpc');
  }

  if (isPaidMedium) {
    const label = uSource
      ? `${uSource.charAt(0).toUpperCase()}${uSource.slice(1)} Ads`
      : 'Paid Ads';
    return result('Paid Ads', label, medLower || 'paid');
  }

  // 2. AI SEARCH / LLM REFERRERS (ChatGPT, Perplexity, Claude, Gemini, Copilot)
  if (
    refHost.includes('chatgpt.com') ||
    refHost.includes('chat.openai.com') ||
    refHost.includes('openai.com') ||
    srcLower.includes('chatgpt') ||
    srcLower.includes('openai') ||
    fbLower === 'chatgpt'
  ) {
    return result('AI Search', 'ChatGPT', 'ai_search');
  }

  if (refHost.includes('perplexity.ai') || srcLower.includes('perplexity') || fbLower === 'perplexity') {
    return result('AI Search', 'Perplexity', 'ai_search');
  }

  if (refHost.includes('claude.ai') || refHost.includes('anthropic.com') || srcLower.includes('claude') || fbLower === 'claude') {
    return result('AI Search', 'Claude', 'ai_search');
  }

  if (refHost.includes('gemini.google.com') || refHost.includes('bard.google.com') || srcLower.includes('gemini') || fbLower === 'gemini') {
    return result('AI Search', 'Google Gemini', 'ai_search');
  }

  if (refHost.includes('copilot.microsoft.com') || srcLower.includes('copilot') || fbLower === 'copilot') {
    return result('AI Search', 'Microsoft Copilot', 'ai_search');
  }

  // 3. ORGANIC SEARCH (Google, Bing, Yahoo, DuckDuckGo)
  if (
    refHost === 'google.com' ||
    refHost.startsWith('google.') ||
    refHost.endsWith('.google.com') ||
    refHost.includes('google.co.') ||
    srcLower === 'google' ||
    fbLower === 'google' ||
    fbLower === 'google search' ||
    fbLower === 'google organic'
  ) {
    return result('Organic Search', 'Google Organic', 'organic');
  }

  if (refHost.includes('bing.com') || srcLower === 'bing') {
    return result('Organic Search', 'Bing Organic', 'organic');
  }

  if (refHost.includes('search.yahoo.com') || refHost.includes('yahoo.com') || srcLower === 'yahoo') {
    return result('Organic Search', 'Yahoo Organic', 'organic');
  }

  if (refHost.includes('duckduckgo.com') || srcLower === 'duckduckgo') {
    return result('Organic Search', 'DuckDuckGo', 'organic');
  }

  // 4. SOCIAL MEDIA (Instagram, Facebook, Pinterest, YouTube, X, LinkedIn)
  if (
    refHost.includes('instagram.com') ||
    srcLower === 'ig' ||
    srcLower.includes('instagram') ||
    uaLower.includes('instagram') ||
    fbLower === 'instagram'
  ) {
    return result('Social Media', 'Instagram', 'social');
  }

  if (
    refHost.includes('facebook.com') ||
    refHost === 'fb.com' ||
    refHost.endsWith('.fb.com') ||
    srcLower === 'fb' ||
    srcLower.includes('facebook') ||
    uaLower.includes('fban') ||
    uaLower.includes('fbav') ||
    fbLower === 'facebook'
  ) {
    return result('Social Media', 'Facebook', 'social');
  }

  if (
    refHost.includes('pinterest.') ||
    refHost === 'pin.it' ||
    srcLower.includes('pinterest') ||
    uaLower.includes('pinterest') ||
    fbLower === 'pinterest'
  ) {
    return result('Social Media', 'Pinterest', 'social');
  }

  if (refHost.includes('youtube.com') || refHost === 'youtu.be' || srcLower.includes('youtube')) {
    return result('Social Media', 'YouTube', 'social');
  }

  if (refHost === 't.co' || refHost.includes('twitter.com') || refHost === 'x.com' || srcLower === 'twitter' || srcLower === 'x') {
    return result('Social Media', 'X (Twitter)', 'social');
  }

  if (refHost.includes('linkedin.com') || refHost === 'lnkd.in' || srcLower.includes('linkedin')) {
    return result('Social Media', 'LinkedIn', 'social');
  }

  // 5. MESSAGING (WhatsApp)
  if (
    refHost.includes('whatsapp.com') ||
    refHost === 'wa.me' ||
    refLower.includes('whatsapp') ||
    srcLower.includes('whatsapp') ||
    uaLower.includes('whatsapp') ||
    uaLower.includes('wa4a') ||
    fbLower === 'whatsapp'
  ) {
    return result('Messaging', 'WhatsApp', 'messaging');
  }

  // 6. Explicit UTM source (Email / Partner / Custom)
  if (uSource) {
    if (medLower === 'email' || srcLower.includes('email') || srcLower.includes('newsletter')) {
      return result('Referral', 'Email', 'email');
    }
    const prettySource = uSource.charAt(0).toUpperCase() + uSource.slice(1);
    return result('Referral', prettySource, medLower || 'utm');
  }

  // 7. External Referral
  if (refHost && !isInternalHost(refHost)) {
    return result('Referral', refHost, 'referral');
  }

  // 8. Direct
  return result('Direct', 'Direct', 'direct');
};

module.exports = {
  normalizeIp,
  extractClientIp,
  parseUserAgentDetails,
  classifyTrafficSource,
};

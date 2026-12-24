// SBF Florist - Static & Location Pages SEO CRUD Service
// Stores overrides for built-in static/location pages AND brand-new custom static landing pages
// inside the existing Prisma `Setting` table (`key = 'seo_static_pages'`) — zero DB migration required.

const crypto = require('crypto');
const prisma = require('../config/prisma');
const { cleanText } = require('./productSeoGenerator');

const STATIC_PAGES_SETTING_KEY = 'seo_static_pages';
const SITE_URL = 'https://sbflorist.in';
const CACHE_TTL_MS = 60 * 1000;

let staticPagesCache = {
  data: null,
  expiresAt: 0
};

const invalidateStaticPagesCache = () => {
  staticPagesCache = { data: null, expiresAt: 0 };
};

// Reserved prefixes that cannot be overridden as new custom static pages
const DISALLOWED_CUSTOM_PREFIXES = [
  '/api',
  '/admin',
  '/vendor',
  '/marketing',
  '/checkout',
  '/cart',
  '/login',
  '/signup',
  '/profile',
  '/wishlist',
  '/track-order'
];

// Built-in static & location page registry (kept in sync with seoService.js STATIC_PAGE_DEFS)
const BUILTIN_STATIC_PAGES = [
  { path: '/', label: 'Home Page', pageType: 'core', defaultTitle: 'Flowers & Cakes Delivery in Hyderabad | Spring Blossoms Florist' },
  { path: '/shop', label: 'All Products Shop', pageType: 'core', defaultTitle: 'Shop Fresh Flowers, Cakes & Plants Online | SBFlorist' },
  { path: '/blog', label: 'Floral Blog & Guides', pageType: 'core', defaultTitle: 'Flower & Gifting Blog | Spring Blossoms Florist Hyderabad' },
  { path: '/flower-delivery-hyderabad', label: 'Flower Delivery in Hyderabad', pageType: 'location', defaultTitle: 'Online Flower Delivery in Hyderabad | Same-Day & Midnight | SBFlorist' },
  { path: '/cake-delivery-hyderabad', label: 'Cake Delivery in Hyderabad', pageType: 'location', defaultTitle: 'Online Cake Delivery in Hyderabad | Fresh Bakery Cakes | SBFlorist' },
  { path: '/flower-delivery-secunderabad', label: 'Flower Delivery in Secunderabad', pageType: 'location', defaultTitle: 'Flower Delivery in Secunderabad | Online Flowers & Cakes | Spring Blossoms Florist' },
  { path: '/cake-delivery-secunderabad', label: 'Cake Delivery in Secunderabad', pageType: 'location', defaultTitle: 'Online Cake Delivery in Secunderabad | Same-Day Delivery | SBFlorist' },
  { path: '/flower-delivery-mehdipatnam', label: 'Flower Delivery Mehdipatnam', pageType: 'location', defaultTitle: 'Flower Delivery in Mehdipatnam, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-banjara-hills', label: 'Flower Delivery Banjara Hills', pageType: 'location', defaultTitle: 'Flower Delivery in Banjara Hills, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-jubilee-hills', label: 'Flower Delivery Jubilee Hills', pageType: 'location', defaultTitle: 'Flower Delivery in Jubilee Hills, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-gachibowli', label: 'Flower Delivery Gachibowli', pageType: 'location', defaultTitle: 'Flower Delivery in Gachibowli, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-hitech-city', label: 'Flower Delivery HITEC City', pageType: 'location', defaultTitle: 'Flower Delivery in HITEC City, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-madhapur', label: 'Flower Delivery Madhapur', pageType: 'location', defaultTitle: 'Flower Delivery in Madhapur, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-abids', label: 'Flower Delivery Abids', pageType: 'location', defaultTitle: 'Flower Delivery in Abids, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-narsingi', label: 'Flower Delivery Narsingi', pageType: 'location', defaultTitle: 'Flower Delivery in Narsingi, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-manikonda', label: 'Flower Delivery Manikonda', pageType: 'location', defaultTitle: 'Flower Delivery in Manikonda, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-attapur', label: 'Flower Delivery Attapur', pageType: 'location', defaultTitle: 'Flower Delivery in Attapur, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-budvel', label: 'Flower Delivery Budvel', pageType: 'location', defaultTitle: 'Flower Delivery in Budvel, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-tolichowki', label: 'Flower Delivery Tolichowki', pageType: 'location', defaultTitle: 'Flower Delivery in Tolichowki, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-malakpet', label: 'Flower Delivery Malakpet', pageType: 'location', defaultTitle: 'Flower Delivery in Malakpet, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-kukatpally', label: 'Flower Delivery Kukatpally', pageType: 'location', defaultTitle: 'Flower Delivery in Kukatpally, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-kondapur', label: 'Flower Delivery Kondapur', pageType: 'location', defaultTitle: 'Flower Delivery in Kondapur, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-begumpet', label: 'Flower Delivery Begumpet', pageType: 'location', defaultTitle: 'Flower Delivery in Begumpet, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-somajiguda', label: 'Flower Delivery Somajiguda', pageType: 'location', defaultTitle: 'Flower Delivery in Somajiguda, Hyderabad | SBFlorist' },
  { path: '/flower-delivery-sainikpuri', label: 'Flower Delivery Sainikpuri', pageType: 'location', defaultTitle: 'Flower Delivery in Sainikpuri, Secunderabad | SBFlorist' },
  { path: '/local/cake-delivery-gachibowli', label: 'Cake Delivery Gachibowli', pageType: 'location', defaultTitle: 'Cake Delivery in Gachibowli, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-jubilee-hills', label: 'Cake Delivery Jubilee Hills', pageType: 'location', defaultTitle: 'Cake Delivery in Jubilee Hills, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-banjara-hills', label: 'Cake Delivery Banjara Hills', pageType: 'location', defaultTitle: 'Cake Delivery in Banjara Hills, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-madhapur', label: 'Cake Delivery Madhapur', pageType: 'location', defaultTitle: 'Cake Delivery in Madhapur, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-hitec-city', label: 'Cake Delivery HITEC City', pageType: 'location', defaultTitle: 'Cake Delivery in HITEC City, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-abids', label: 'Cake Delivery Abids', pageType: 'location', defaultTitle: 'Cake Delivery in Abids, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-narsingi', label: 'Cake Delivery Narsingi', pageType: 'location', defaultTitle: 'Cake Delivery in Narsingi, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-manikonda', label: 'Cake Delivery Manikonda', pageType: 'location', defaultTitle: 'Cake Delivery in Manikonda, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-attapur', label: 'Cake Delivery Attapur', pageType: 'location', defaultTitle: 'Cake Delivery in Attapur, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-mehdipatnam', label: 'Cake Delivery Mehdipatnam', pageType: 'location', defaultTitle: 'Cake Delivery in Mehdipatnam, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-kukatpally', label: 'Cake Delivery Kukatpally', pageType: 'location', defaultTitle: 'Cake Delivery in Kukatpally, Hyderabad | SBFlorist' },
  { path: '/local/cake-delivery-kondapur', label: 'Cake Delivery Kondapur', pageType: 'location', defaultTitle: 'Cake Delivery in Kondapur, Hyderabad | SBFlorist' },
  { path: '/valentine-special', label: 'Valentine Special', pageType: 'landing', defaultTitle: "Valentine's Day Gifts & Flowers Online | SBFlorist Hyderabad" },
  { path: '/valentine-shop', label: 'Valentine Shop', pageType: 'landing', defaultTitle: "Valentine's Day Shop | Roses & Gift Combos | SBFlorist" },
  { path: '/about', label: 'About Us', pageType: 'core', defaultTitle: 'About Spring Blossoms Florist | Hyderabad Florist Since 2006' },
  { path: '/contact', label: 'Contact Us', pageType: 'core', defaultTitle: 'Contact Spring Blossoms Florist | Mehdipatnam, Hyderabad' },
  { path: '/shipping', label: 'Shipping & Delivery Policy', pageType: 'policy', defaultTitle: 'Shipping & Delivery Policy | Spring Blossoms Florist' },
  { path: '/privacy', label: 'Privacy Policy', pageType: 'policy', defaultTitle: 'Privacy Policy | Spring Blossoms Florist' },
  { path: '/terms', label: 'Terms & Conditions', pageType: 'policy', defaultTitle: 'Terms & Conditions | Spring Blossoms Florist' },
  { path: '/refund-policy', label: 'Refund Policy', pageType: 'policy', defaultTitle: 'Refund Policy | Spring Blossoms Florist' },
  { path: '/cancellation-policy', label: 'Cancellation Policy', pageType: 'policy', defaultTitle: 'Cancellation Policy | Spring Blossoms Florist' },
  { path: '/faq', label: 'Frequently Asked Questions', pageType: 'core', defaultTitle: 'FAQs | Flower, Cake & Gift Delivery in Hyderabad | SB Florist' }
];

const BUILTIN_MAP = new Map(BUILTIN_STATIC_PAGES.map((p) => [p.path, p]));

const normalizeStaticPath = (rawPath) => {
  if (!rawPath) return '/';
  let p = String(rawPath).trim().split('?')[0].split('#')[0];
  p = p.replace(/^https?:\/\/[^/]+/i, '');
  if (!p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/{2,}/g, '/');
  if (p !== '/') p = p.replace(/\/+$/, '');
  return p.toLowerCase();
};

const validateStaticPath = (normalizedPath, isBuiltin) => {
  if (!normalizedPath || !/^\/[a-z0-9\-/]*$/.test(normalizedPath)) {
    throw new Error('Path must contain only lowercase letters, numbers, hyphens, and slashes (e.g., /flower-delivery-kokapet)');
  }
  if (normalizedPath.length > 160) {
    throw new Error('Path must be 160 characters or shorter');
  }
  if (!isBuiltin) {
    for (const prefix of DISALLOWED_CUSTOM_PREFIXES) {
      if (normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)) {
        throw new Error(`Path "${normalizedPath}" conflicts with a protected storefront route (${prefix})`);
      }
    }
  }
};

const makeStableBuiltinId = (normalizedPath) => {
  if (normalizedPath === '/') return 'builtin-home';
  return `builtin-${normalizedPath.replace(/^\//, '').replace(/[^a-z0-9]+/g, '-')}`;
};

const sanitizeSections = (sections) => {
  if (!Array.isArray(sections)) return [];
  return sections
    .map((s) => ({
      heading: cleanText(s?.heading || ''),
      body: String(s?.body || '').trim()
    }))
    .filter((s) => s.heading || s.body)
    .slice(0, 25);
};

const sanitizeFaqs = (faqs) => {
  if (!Array.isArray(faqs)) return [];
  return faqs
    .map((f) => ({
      question: cleanText(f?.question || ''),
      answer: String(f?.answer || '').trim()
    }))
    .filter((f) => f.question && f.answer)
    .slice(0, 30);
};

const readStoredRecords = async () => {
  const now = Date.now();
  if (staticPagesCache.data && staticPagesCache.expiresAt > now) {
    return staticPagesCache.data;
  }

  try {
    const setting = await prisma.setting.findUnique({
      where: { key: STATIC_PAGES_SETTING_KEY }
    });
    const list = Array.isArray(setting?.data)
      ? setting.data
      : Array.isArray(setting?.data?.pages)
        ? setting.data.pages
        : [];
    staticPagesCache = { data: list, expiresAt: now + CACHE_TTL_MS };
    return list;
  } catch (err) {
    console.warn('[SEO Static Pages] Failed reading Setting store:', err.message);
    return [];
  }
};

const writeStoredRecords = async (records) => {
  await prisma.setting.upsert({
    where: { key: STATIC_PAGES_SETTING_KEY },
    update: { data: { pages: records, updatedAt: new Date().toISOString() } },
    create: {
      id: `setting_${STATIC_PAGES_SETTING_KEY}`,
      key: STATIC_PAGES_SETTING_KEY,
      data: { pages: records, updatedAt: new Date().toISOString() }
    }
  });
  staticPagesCache = { data: records, expiresAt: Date.now() + CACHE_TTL_MS };
  return records;
};

/**
 * Returns the unified list of all built-in static pages (merged with any saved SEO overrides)
 * plus all custom-added static/location pages.
 */
const getAllStaticPages = async ({ includeUnpublished = true } = {}) => {
  const stored = await readStoredRecords();
  const storedByPath = new Map();
  for (const rec of stored) {
    if (rec && rec.path) {
      storedByPath.set(normalizeStaticPath(rec.path), rec);
    }
  }

  const merged = [];

  for (const built of BUILTIN_STATIC_PAGES) {
    const override = storedByPath.get(built.path);
    merged.push({
      id: override?.id || makeStableBuiltinId(built.path),
      path: built.path,
      label: override?.label || built.label,
      pageType: override?.pageType || built.pageType,
      isBuiltin: true,
      hasCustomOverride: Boolean(override),
      seoTitle: override?.seoTitle || built.defaultTitle,
      metaDescription: override?.metaDescription || '',
      h1: override?.h1 || built.label,
      heroSubtitle: override?.heroSubtitle || '',
      focusKeyword: override?.focusKeyword || '',
      secondaryKeywords: Array.isArray(override?.secondaryKeywords) ? override.secondaryKeywords : [],
      canonicalUrl: override?.canonicalUrl || (built.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${built.path}`),
      ogImage: override?.ogImage || '',
      robots: override?.robots || '',
      noindex: Boolean(override?.noindex),
      includeInSitemap: override?.includeInSitemap !== undefined ? Boolean(override.includeInSitemap) : true,
      isPublished: override?.isPublished !== undefined ? Boolean(override.isPublished) : true,
      bodySections: Array.isArray(override?.bodySections) ? override.bodySections : [],
      faqs: Array.isArray(override?.faqs) ? override.faqs : [],
      schemaJson: override?.schemaJson || null,
      updatedAt: override?.updatedAt || null
    });
    storedByPath.delete(built.path);
  }

  for (const custom of storedByPath.values()) {
    const item = {
      id: custom.id,
      path: normalizeStaticPath(custom.path),
      label: custom.label || custom.h1 || custom.seoTitle || custom.path,
      pageType: custom.pageType || 'custom',
      isBuiltin: false,
      hasCustomOverride: true,
      seoTitle: custom.seoTitle || '',
      metaDescription: custom.metaDescription || '',
      h1: custom.h1 || custom.label || '',
      heroSubtitle: custom.heroSubtitle || '',
      focusKeyword: custom.focusKeyword || '',
      secondaryKeywords: Array.isArray(custom.secondaryKeywords) ? custom.secondaryKeywords : [],
      canonicalUrl: custom.canonicalUrl || `${SITE_URL}${normalizeStaticPath(custom.path)}`,
      ogImage: custom.ogImage || '',
      robots: custom.robots || '',
      noindex: Boolean(custom.noindex),
      includeInSitemap: custom.includeInSitemap !== undefined ? Boolean(custom.includeInSitemap) : true,
      isPublished: custom.isPublished !== undefined ? Boolean(custom.isPublished) : true,
      bodySections: Array.isArray(custom.bodySections) ? custom.bodySections : [],
      faqs: Array.isArray(custom.faqs) ? custom.faqs : [],
      schemaJson: custom.schemaJson || null,
      createdAt: custom.createdAt || null,
      updatedAt: custom.updatedAt || null
    };
    if (includeUnpublished || item.isPublished) {
      merged.push(item);
    }
  }

  return includeUnpublished ? merged : merged.filter((p) => p.isPublished);
};

/**
 * Looks up a saved override or custom static page for a specific URL path.
 * Returns null if no stored record exists for this path.
 */
const getStoredStaticPageByPath = async (rawPath) => {
  const normalized = normalizeStaticPath(rawPath);
  const stored = await readStoredRecords();
  const match = stored.find((r) => r && normalizeStaticPath(r.path) === normalized);
  if (!match) return null;
  return {
    ...match,
    path: normalized,
    isBuiltin: BUILTIN_MAP.has(normalized)
  };
};

/**
 * Creates a brand-new custom static/location page OR creates an override for an existing built-in path.
 */
const createStaticPage = async (payload = {}) => {
  const normalizedPath = normalizeStaticPath(payload.path);
  const isBuiltin = BUILTIN_MAP.has(normalizedPath);
  validateStaticPath(normalizedPath, isBuiltin);

  const stored = await readStoredRecords();
  const existingIdx = stored.findIndex((r) => r && normalizeStaticPath(r.path) === normalizedPath);

  if (existingIdx >= 0 && !isBuiltin) {
    throw new Error(`A static page already exists at path "${normalizedPath}". Use update instead.`);
  }

  const seoTitle = cleanText(payload.seoTitle || payload.title || '');
  if (!seoTitle) {
    throw new Error('seoTitle is required');
  }

  let parsedSchema = null;
  if (payload.schemaJson) {
    if (typeof payload.schemaJson === 'string') {
      try {
        parsedSchema = JSON.parse(payload.schemaJson);
      } catch {
        throw new Error('schemaJson must be valid JSON');
      }
    } else if (typeof payload.schemaJson === 'object') {
      parsedSchema = payload.schemaJson;
    }
  }

  const nowIso = new Date().toISOString();
  const record = {
    id: isBuiltin ? makeStableBuiltinId(normalizedPath) : `sp_${crypto.randomBytes(6).toString('hex')}`,
    path: normalizedPath,
    label: cleanText(payload.label || payload.h1 || seoTitle),
    pageType: ['core', 'location', 'landing', 'policy', 'custom'].includes(payload.pageType)
      ? payload.pageType
      : isBuiltin
        ? BUILTIN_MAP.get(normalizedPath).pageType
        : 'custom',
    isBuiltin,
    seoTitle,
    metaDescription: cleanText(payload.metaDescription || ''),
    h1: cleanText(payload.h1 || payload.label || seoTitle),
    heroSubtitle: String(payload.heroSubtitle || '').trim(),
    focusKeyword: cleanText(payload.focusKeyword || ''),
    secondaryKeywords: Array.isArray(payload.secondaryKeywords)
      ? payload.secondaryKeywords.map((k) => cleanText(k)).filter(Boolean)
      : String(payload.secondaryKeywords || '')
          .split(',')
          .map((k) => cleanText(k))
          .filter(Boolean),
    canonicalUrl: payload.canonicalUrl
      ? String(payload.canonicalUrl).trim()
      : normalizedPath === '/'
        ? `${SITE_URL}/`
        : `${SITE_URL}${normalizedPath}`,
    ogImage: payload.ogImage ? String(payload.ogImage).trim() : '',
    robots: payload.robots ? String(payload.robots).trim() : '',
    noindex: Boolean(payload.noindex),
    includeInSitemap: payload.includeInSitemap !== undefined ? Boolean(payload.includeInSitemap) : true,
    isPublished: payload.isPublished !== undefined ? Boolean(payload.isPublished) : true,
    bodySections: sanitizeSections(payload.bodySections),
    faqs: sanitizeFaqs(payload.faqs),
    schemaJson: parsedSchema,
    createdAt: existingIdx >= 0 ? stored[existingIdx].createdAt || nowIso : nowIso,
    updatedAt: nowIso
  };

  const next = [...stored];
  if (existingIdx >= 0) {
    next[existingIdx] = record;
  } else {
    next.push(record);
  }

  await writeStoredRecords(next);
  return { ...record, hasCustomOverride: true };
};

/**
 * Updates an existing static page (by ID or path) — works seamlessly for both built-in pages
 * (creates/updates their override record) and custom pages.
 */
const updateStaticPage = async (idOrPath, payload = {}) => {
  const stored = await readStoredRecords();
  const decoded = decodeURIComponent(String(idOrPath || '').trim());

  let existingIdx = stored.findIndex((r) => r && r.id === decoded);
  let targetPath = existingIdx >= 0 ? normalizeStaticPath(stored[existingIdx].path) : null;

  // Match built-in page by stable builtin ID or path if not yet stored
  if (existingIdx < 0) {
    const builtMatch = BUILTIN_STATIC_PAGES.find(
      (b) => makeStableBuiltinId(b.path) === decoded || b.path === normalizeStaticPath(decoded)
    );
    if (builtMatch) {
      targetPath = builtMatch.path;
      existingIdx = stored.findIndex((r) => r && normalizeStaticPath(r.path) === builtMatch.path);
    }
  }

  if (!targetPath && payload.path) {
    targetPath = normalizeStaticPath(payload.path);
  }

  if (!targetPath) {
    throw new Error(`Static page "${decoded}" not found`);
  }

  const existing = existingIdx >= 0 ? stored[existingIdx] : null;
  const isBuiltin = BUILTIN_MAP.has(targetPath);

  // Allow custom page path rename if requested and unique
  let nextPath = targetPath;
  if (!isBuiltin && payload.path) {
    const requestedPath = normalizeStaticPath(payload.path);
    validateStaticPath(requestedPath, false);
    if (requestedPath !== targetPath) {
      const collision =
        BUILTIN_MAP.has(requestedPath) ||
        stored.some((r, i) => i !== existingIdx && r && normalizeStaticPath(r.path) === requestedPath);
      if (collision) {
        throw new Error(`Cannot rename to "${requestedPath}" because that path is already in use`);
      }
      nextPath = requestedPath;
    }
  }

  let parsedSchema = existing?.schemaJson ?? null;
  if (payload.schemaJson !== undefined) {
    if (payload.schemaJson === null || payload.schemaJson === '') {
      parsedSchema = null;
    } else if (typeof payload.schemaJson === 'string') {
      try {
        parsedSchema = JSON.parse(payload.schemaJson);
      } catch {
        throw new Error('schemaJson must be valid JSON');
      }
    } else if (typeof payload.schemaJson === 'object') {
      parsedSchema = payload.schemaJson;
    }
  }

  const builtDefault = BUILTIN_MAP.get(nextPath);
  const nowIso = new Date().toISOString();

  const updated = {
    id: existing?.id || (isBuiltin ? makeStableBuiltinId(nextPath) : `sp_${crypto.randomBytes(6).toString('hex')}`),
    path: nextPath,
    label: payload.label !== undefined ? cleanText(payload.label) : existing?.label || builtDefault?.label || nextPath,
    pageType:
      payload.pageType && ['core', 'location', 'landing', 'policy', 'custom'].includes(payload.pageType)
        ? payload.pageType
        : existing?.pageType || builtDefault?.pageType || 'custom',
    isBuiltin,
    seoTitle:
      payload.seoTitle !== undefined
        ? cleanText(payload.seoTitle)
        : existing?.seoTitle || builtDefault?.defaultTitle || '',
    metaDescription:
      payload.metaDescription !== undefined ? cleanText(payload.metaDescription) : existing?.metaDescription || '',
    h1: payload.h1 !== undefined ? cleanText(payload.h1) : existing?.h1 || builtDefault?.label || '',
    heroSubtitle:
      payload.heroSubtitle !== undefined ? String(payload.heroSubtitle).trim() : existing?.heroSubtitle || '',
    focusKeyword: payload.focusKeyword !== undefined ? cleanText(payload.focusKeyword) : existing?.focusKeyword || '',
    secondaryKeywords:
      payload.secondaryKeywords !== undefined
        ? Array.isArray(payload.secondaryKeywords)
          ? payload.secondaryKeywords.map((k) => cleanText(k)).filter(Boolean)
          : String(payload.secondaryKeywords || '')
              .split(',')
              .map((k) => cleanText(k))
              .filter(Boolean)
        : existing?.secondaryKeywords || [],
    canonicalUrl:
      payload.canonicalUrl !== undefined
        ? String(payload.canonicalUrl).trim() || (nextPath === '/' ? `${SITE_URL}/` : `${SITE_URL}${nextPath}`)
        : existing?.canonicalUrl || (nextPath === '/' ? `${SITE_URL}/` : `${SITE_URL}${nextPath}`),
    ogImage: payload.ogImage !== undefined ? String(payload.ogImage).trim() : existing?.ogImage || '',
    robots: payload.robots !== undefined ? String(payload.robots).trim() : existing?.robots || '',
    noindex: payload.noindex !== undefined ? Boolean(payload.noindex) : Boolean(existing?.noindex),
    includeInSitemap:
      payload.includeInSitemap !== undefined
        ? Boolean(payload.includeInSitemap)
        : existing?.includeInSitemap !== undefined
          ? Boolean(existing.includeInSitemap)
          : true,
    isPublished:
      payload.isPublished !== undefined
        ? Boolean(payload.isPublished)
        : existing?.isPublished !== undefined
          ? Boolean(existing.isPublished)
          : true,
    bodySections: payload.bodySections !== undefined ? sanitizeSections(payload.bodySections) : existing?.bodySections || [],
    faqs: payload.faqs !== undefined ? sanitizeFaqs(payload.faqs) : existing?.faqs || [],
    schemaJson: parsedSchema,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };

  const next = [...stored];
  if (existingIdx >= 0) {
    next[existingIdx] = updated;
  } else {
    next.push(updated);
  }

  await writeStoredRecords(next);
  return { ...updated, hasCustomOverride: true };
};

/**
 * Deletes a custom static page completely, OR resets a built-in static page's custom SEO override back to defaults.
 */
const deleteStaticPage = async (idOrPath) => {
  const stored = await readStoredRecords();
  const decoded = decodeURIComponent(String(idOrPath || '').trim());

  const idx = stored.findIndex(
    (r) => r && (r.id === decoded || normalizeStaticPath(r.path) === normalizeStaticPath(decoded))
  );

  if (idx < 0) {
    const builtMatch = BUILTIN_STATIC_PAGES.find(
      (b) => makeStableBuiltinId(b.path) === decoded || b.path === normalizeStaticPath(decoded)
    );
    if (builtMatch) {
      return {
        deleted: false,
        resetToDefault: true,
        isBuiltin: true,
        path: builtMatch.path,
        message: 'Built-in page already uses default SEO configuration'
      };
    }
    throw new Error(`Static page "${decoded}" not found`);
  }

  const target = stored[idx];
  const isBuiltin = BUILTIN_MAP.has(normalizeStaticPath(target.path));
  const next = stored.filter((_, i) => i !== idx);
  await writeStoredRecords(next);

  return {
    deleted: !isBuiltin,
    resetToDefault: isBuiltin,
    isBuiltin,
    id: target.id,
    path: target.path,
    message: isBuiltin
      ? `Reset custom SEO override for built-in page "${target.path}" back to defaults`
      : `Deleted custom static page "${target.path}"`
  };
};

module.exports = {
  BUILTIN_STATIC_PAGES,
  normalizeStaticPath,
  invalidateStaticPagesCache,
  getAllStaticPages,
  getStoredStaticPageByPath,
  createStaticPage,
  updateStaticPage,
  deleteStaticPage
};

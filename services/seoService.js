// SBF Florist Centralized SEO Service
// Handles Dynamic XML Sitemap, Robots.txt, and Server-Rendered HTML for Crawlers

const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const { generateProductSeo, detectProductIntent, getValentineWeekCalendar } = require('./productSeoGenerator');
const {
  getAllStaticPages,
  getStoredStaticPageByPath,
  invalidateStaticPagesCache
} = require('./seoStaticPagesService');
const { BUSINESS_NAP, DELIVERY_POLICY } = require('../constants/businessDeliveryPolicy');

const SITE_URL = BUSINESS_NAP.website;
const BRAND_NAME = BUSINESS_NAP.name;
const PHONE_NUMBER = BUSINESS_NAP.phoneE164;
const STUDIO_ADDRESS = {
  streetAddress: BUSINESS_NAP.streetAddress,
  addressLocality: BUSINESS_NAP.addressLocality,
  addressRegion: BUSINESS_NAP.addressRegion,
  postalCode: BUSINESS_NAP.postalCode,
  addressCountry: BUSINESS_NAP.addressCountry
};

// Escape XML special characters
const escapeXml = (unsafe) => {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
};

// Escape HTML special characters
const escapeHtml = (unsafe) => {
  if (!unsafe) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
};

// Helper: load the index.html template from frontend dist or source
const getHtmlTemplate = () => {
  const pathsToTry = [
    path.join(__dirname, '..', 'dist', 'index.html'),
    path.join(__dirname, '..', '..', 'sbf-main', 'dist', 'index.html'),
    path.join(__dirname, '..', '..', 'sbf-main', 'index.html'),
  ];

  for (const p of pathsToTry) {
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, 'utf8');
      } catch (err) {
        console.error(`Error reading index.html at ${p}:`, err.message);
      }
    }
  }

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${BRAND_NAME}</title></head><body><div id="root"></div></body></html>`;
};

// In-memory cache for XML sitemaps (TTL: 1 hour)
const SITEMAP_CACHE_TTL = 3600 * 1000;
const sitemapCache = {
  index: { xml: null, expiresAt: 0, count: 0 },
  pages: { xml: null, expiresAt: 0, count: 0 },
  categories: { xml: null, expiresAt: 0, count: 0 },
  products: { xml: null, expiresAt: 0, count: 0 },
  occasions: { xml: null, expiresAt: 0, count: 0 },
  blog: { xml: null, expiresAt: 0, count: 0 },
  full: { xml: null, expiresAt: 0, count: 0 }
};

// Invalidate in-memory sitemap & route-check caches (e.g. after catalog update)
const invalidateSitemapCache = () => {
  for (const key of Object.keys(sitemapCache)) {
    sitemapCache[key] = { xml: null, expiresAt: 0, count: 0 };
  }
  if (typeof routeCheckCache !== 'undefined' && routeCheckCache) {
    routeCheckCache.clear();
  }
  invalidateStaticPagesCache();
};

// Format date into standard W3C date (YYYY-MM-DD)
const formatW3cDate = (date) => {
  if (!date) return null;
  try {
    const d = new Date(date);
    if (isNaN(d.getTime())) return null;
    return d.toISOString().split('T')[0];
  } catch {
    return null;
  }
};

// Authoritative list of canonical public static & location pages (no trailing slash except root /)
// Excludes auth-protected (/vendors-consent) and non-indexable utility/private routes
const STATIC_PAGE_DEFS = [
  { path: '/', lastmod: '2026-12-17' },
  { path: '/shop', lastmod: '2026-12-17' },
  { path: '/blog', lastmod: '2026-12-17' },
  { path: '/flower-delivery-hyderabad', lastmod: '2026-12-17' },
  { path: '/cake-delivery-hyderabad', lastmod: '2026-12-17' },
  { path: '/flower-delivery-secunderabad', lastmod: '2026-12-17' },
  { path: '/cake-delivery-secunderabad', lastmod: '2026-12-17' },
  { path: '/flower-delivery-mehdipatnam', lastmod: '2026-12-17' },
  { path: '/flower-delivery-banjara-hills', lastmod: '2026-12-17' },
  { path: '/flower-delivery-jubilee-hills', lastmod: '2026-12-17' },
  { path: '/flower-delivery-gachibowli', lastmod: '2026-12-17' },
  { path: '/flower-delivery-hitech-city', lastmod: '2026-12-17' },
  { path: '/flower-delivery-madhapur', lastmod: '2026-12-17' },
  { path: '/flower-delivery-abids', lastmod: '2026-12-17' },
  { path: '/flower-delivery-narsingi', lastmod: '2026-12-24' },
  { path: '/flower-delivery-manikonda', lastmod: '2026-12-24' },
  { path: '/flower-delivery-attapur', lastmod: '2026-12-17' },
  { path: '/flower-delivery-budvel', lastmod: '2026-12-17' },
  { path: '/flower-delivery-tolichowki', lastmod: '2026-12-17' },
  { path: '/flower-delivery-malakpet', lastmod: '2026-12-17' },
  { path: '/flower-delivery-kukatpally', lastmod: '2026-12-17' },
  { path: '/flower-delivery-kondapur', lastmod: '2026-12-17' },
  { path: '/flower-delivery-begumpet', lastmod: '2026-12-17' },
  { path: '/flower-delivery-somajiguda', lastmod: '2026-12-17' },
  { path: '/flower-delivery-sainikpuri', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-gachibowli', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-jubilee-hills', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-banjara-hills', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-madhapur', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-hitec-city', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-abids', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-narsingi', lastmod: '2026-12-24' },
  { path: '/local/cake-delivery-manikonda', lastmod: '2026-12-24' },
  { path: '/local/cake-delivery-attapur', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-mehdipatnam', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-kukatpally', lastmod: '2026-12-17' },
  { path: '/local/cake-delivery-kondapur', lastmod: '2026-12-17' },
  { path: '/valentine-special', lastmod: '2026-11-14' },
  { path: '/valentine-shop', lastmod: '2026-11-14' },
  { path: '/about', lastmod: '2026-12-07' },
  { path: '/contact', lastmod: '2026-12-07' },
  { path: '/shipping', lastmod: '2026-12-07' },
  { path: '/privacy', lastmod: '2026-12-07' },
  { path: '/terms', lastmod: '2026-12-07' },
  { path: '/refund-policy', lastmod: '2026-12-07' },
  { path: '/cancellation-policy', lastmod: '2026-12-07' },
  { path: '/faq', lastmod: '2026-12-07' }
];

// Reserved static paths to prevent duplicate category inclusion
const RESERVED_STATIC_PATHS = new Set([...STATIC_PAGE_DEFS.map(p => p.path), '/occasions']);

// Normalize category path to its canonical non-redirecting route
const normalizeCanonicalCategoryPath = (cat) => {
  if (!cat) return null;
  if (!cat.slug && !cat.categoryUrl) return null;

  // Budget Friendly redirects from /budget-friendly to /shop/budget-friendly in App.tsx
  if (cat.slug === 'budget-friendly' || cat.categoryUrl === '/budget-friendly') {
    return '/shop/budget-friendly';
  }

  // Plants canonical URL is /plants (dedicated botanical shopping page)
  if (cat.slug === 'plants' || cat.categoryUrl === '/plants' || cat.categoryUrl === '/shop/plants') {
    return '/plants';
  }

  // Deduplicate known category aliases to their canonical URL
  // NOTE: 'baskets' is a legitimate parent category (62 products, 44 unique vs flower-baskets) — keep '/baskets' canonical.
  const aliasCanonicalMap = {
    'chocolate-bouquet': '/chocolate-bouquets',
    'cake-flower-combos': '/combos',
    'garden-plants': '/shop/outdoor-plants'
  };
  if (cat.slug && aliasCanonicalMap[cat.slug]) {
    return aliasCanonicalMap[cat.slug];
  }

  // Exclude permanently empty / retired categories from XML sitemaps
  const excludedCategorySlugs = new Set(['fruit-baskets', 'tulips']);
  if (cat.slug && excludedCategorySlugs.has(cat.slug.toLowerCase())) {
    return null;
  }

  let cleanPath = cat.categoryUrl;
  if (!cleanPath || cleanPath === '/') {
    cleanPath = `/${cat.slug}`;
  }
  if (!cleanPath.startsWith('/')) {
    cleanPath = `/${cleanPath}`;
  }
  cleanPath = cleanPath.replace(/\/+$/, '') || '/';

  // Multi-segment category paths like /cakes/birthday-cakes redirect to /:slug in CategoryResolver.tsx
  const segments = cleanPath.split('/').filter(Boolean);
  if (segments.length >= 2 && segments[0] !== 'shop' && segments[0] !== 'occasions' && cat.slug) {
    cleanPath = `/${cat.slug}`;
  }

  return cleanPath;
};

// Build deduplicated canonical category list from database records
const buildCanonicalCategoryItems = async () => {
  const prisma = require('../config/prisma');
  let categories = [];
  try {
    categories = await prisma.category.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        slug: true,
        categoryUrl: true,
        updatedAt: true,
        products: {
          select: {
            product: {
              select: { isVisible: true, approvalStatus: true }
            }
          }
        }
      },
      orderBy: { displayOrder: 'asc' }
    });
  } catch (err) {
    console.error('Error fetching categories for sitemap:', err.message);
  }

  const seenUrls = new Set();
  const items = [];
  const dynamicProductCategories = new Set(['budget-friendly', 'gift-hampers', 'plants', 'indoor-plants', 'outdoor-plants', 'live-plants']);

  for (const cat of categories) {
    const cleanPath = normalizeCanonicalCategoryPath(cat);
    if (!cleanPath || RESERVED_STATIC_PATHS.has(cleanPath)) continue;

    // Exclude empty categories (0 active visible approved products) so sitemaps never list Soft 404 URLs
    const activeProdCount = Array.isArray(cat.products)
      ? cat.products.filter(pc => pc.product && pc.product.isVisible && pc.product.approvalStatus === 'approved').length
      : 0;
    if (activeProdCount === 0 && !dynamicProductCategories.has(String(cat.slug || '').toLowerCase())) {
      continue;
    }

    const fullUrl = `${SITE_URL}${cleanPath}`;
    if (seenUrls.has(fullUrl)) continue;
    seenUrls.add(fullUrl);

    items.push({
      id: cat.id,
      name: cat.name || cat.slug,
      slug: cat.slug,
      cleanPath,
      url: fullUrl,
      lastmod: formatW3cDate(cat.updatedAt) || '2026-10-27'
    });
  }

  // Ensure canonical plant hub & core transactional flower routes are indexed without duplicates
  const canonicalPlantRoutes = [
    { slug: 'shop-flowers', name: 'Flower Bouquets Online | Shop Fresh Roses & Blooms', cleanPath: '/shop/flowers' },
    { slug: 'plants', name: 'Plants in Hyderabad | Indoor Plants Near Me', cleanPath: '/plants' },
    { slug: 'indoor-plants', name: 'Indoor Plants in Hyderabad', cleanPath: '/shop/indoor-plants' },
    { slug: 'outdoor-plants', name: 'Outdoor Plants in Hyderabad', cleanPath: '/shop/outdoor-plants' },
    { slug: 'live-plants', name: 'Buy Live Plants Online in Hyderabad', cleanPath: '/shop/live-plants' },
    { slug: 'succulents', name: 'Succulent & Jade Plants in Hyderabad', cleanPath: '/shop/succulents' },
    { slug: 'air-purifying', name: 'Air-Purifying Indoor Plants in Hyderabad', cleanPath: '/shop/air-purifying' }
  ];

  for (const plantRoute of canonicalPlantRoutes) {
    const fullUrl = `${SITE_URL}${plantRoute.cleanPath}`;
    if (seenUrls.has(fullUrl)) continue;
    seenUrls.add(fullUrl);
    items.push({
      id: `plant-${plantRoute.slug}`,
      name: plantRoute.name,
      slug: plantRoute.slug,
      cleanPath: plantRoute.cleanPath,
      url: fullUrl,
      lastmod: '2026-11-30'
    });
  }

  return items;
};

// Build deduplicated canonical occasion list from database records
const buildCanonicalOccasionItems = async () => {
  const prisma = require('../config/prisma');
  let occasions = [];
  try {
    occasions = await prisma.occasion.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        slug: true,
        updatedAt: true
      },
      orderBy: { displayOrder: 'asc' }
    });
  } catch (err) {
    console.error('Error fetching occasions for sitemap:', err.message);
  }

  const seenUrls = new Set();
  const items = [];

  // Primary Occasions Hub (no trailing slash to match canonical)
  const baseOccUrl = `${SITE_URL}/occasions`;
  seenUrls.add(baseOccUrl);
  items.push({
    id: 'hub',
    name: 'All Occasions Directory Hub',
    slug: 'occasions',
    url: baseOccUrl,
    lastmod: '2026-12-05',
    isHub: true
  });

  for (const occ of occasions) {
    if (!occ.slug) continue;
    const occUrl = `${SITE_URL}/occasions/${occ.slug}`;
    if (seenUrls.has(occUrl)) continue;
    seenUrls.add(occUrl);

    items.push({
      id: occ.id,
      name: `${occ.name} Gifts & Flowers`,
      rawName: occ.name,
      slug: occ.slug,
      url: occUrl,
      lastmod: formatW3cDate(occ.updatedAt) || '2026-07-31',
      isHub: false
    });
  }

  return items;
};

// 1. Generate Static & Location Pages Sitemap
const generatePagesSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.pages.xml && sitemapCache.pages.expiresAt > now) {
    return sitemapCache.pages.xml;
  }

  let dynamicStaticPages = [];
  try {
    dynamicStaticPages = await getAllStaticPages({ includeUnpublished: false });
  } catch (err) {
    console.warn('Error loading dynamic static pages for sitemap:', err.message);
  }

  const builtinLastmod = new Map(STATIC_PAGE_DEFS.map((p) => [p.path, p.lastmod]));
  const pagesToEmit = dynamicStaticPages.length > 0
    ? dynamicStaticPages
        .filter((p) => p.isPublished !== false && p.includeInSitemap !== false && !p.noindex)
        .map((p) => ({
          path: p.path,
          lastmod: formatW3cDate(p.updatedAt) || builtinLastmod.get(p.path) || formatW3cDate(new Date())
        }))
    : STATIC_PAGE_DEFS;

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  for (const page of pagesToEmit) {
    const loc = page.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${page.path}`;
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(loc)}</loc>\n`;
    if (page.lastmod) {
      xml += `    <lastmod>${escapeXml(page.lastmod)}</lastmod>\n`;
    }
    xml += '  </url>\n';
  }

  xml += '</urlset>\n';

  sitemapCache.pages = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: pagesToEmit.length
  };

  return xml;
};

// 2. Generate Product Categories Sitemap
const generateCategoriesSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.categories.xml && sitemapCache.categories.expiresAt > now) {
    return sitemapCache.categories.xml;
  }

  const categoryItems = await buildCanonicalCategoryItems();

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  for (const item of categoryItems) {
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(item.url)}</loc>\n`;
    if (item.lastmod) {
      xml += `    <lastmod>${escapeXml(item.lastmod)}</lastmod>\n`;
    }
    xml += '  </url>\n';
  }

  xml += '</urlset>\n';

  sitemapCache.categories = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: categoryItems.length
  };

  return xml;
};

// 3. Generate Individual Products Sitemap (with Google Image XML support)
const generateProductsSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.products.xml && sitemapCache.products.expiresAt > now) {
    return sitemapCache.products.xml;
  }

  const prisma = require('../config/prisma');
  let products = [];
  try {
    products = await prisma.product.findMany({
      where: {
        isVisible: true,
        approvalStatus: 'approved'
      },
      select: {
        id: true,
        name: true,
        slug: true,
        updatedAt: true,
        createdAt: true,
        images: {
          select: { url: true, alt: true, isPrimary: true },
          orderBy: { isPrimary: 'desc' },
          take: 1
        }
      },
      orderBy: { updatedAt: 'desc' }
    });
  } catch (err) {
    console.error('Error fetching products for sitemap:', err.message);
  }

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n';

  const seenUrls = new Set();
  let count = 0;

  for (const prod of products) {
    if (!prod.id) continue;

    const prodUrl = `${SITE_URL}/product/${prod.id}`;
    if (seenUrls.has(prodUrl)) continue;
    seenUrls.add(prodUrl);

    const lastmod = formatW3cDate(prod.updatedAt || prod.createdAt);

    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(prodUrl)}</loc>\n`;
    if (lastmod) {
      xml += `    <lastmod>${escapeXml(lastmod)}</lastmod>\n`;
    }

    // Google Image Sitemap XML Extension
    if (prod.images && prod.images.length > 0 && prod.images[0] && prod.images[0].url) {
      let imgUrl = prod.images[0].url.trim();
      if (imgUrl.startsWith('//')) {
        imgUrl = `https:${imgUrl}`;
      } else if (imgUrl.startsWith('/')) {
        imgUrl = `${SITE_URL}${imgUrl}`;
      }

      if (imgUrl.startsWith('https://') || imgUrl.startsWith('http://')) {
        const imgTitle = prod.images[0].alt || prod.name || 'Spring Blossoms Florist';
        xml += '    <image:image>\n';
        xml += `      <image:loc>${escapeXml(imgUrl)}</image:loc>\n`;
        xml += `      <image:title>${escapeXml(imgTitle)}</image:title>\n`;
        xml += '    </image:image>\n';
      }
    }

    xml += '  </url>\n';
    count++;
  }

  xml += '</urlset>\n';

  sitemapCache.products = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count
  };

  return xml;
};

// 4. Generate Occasions Sitemap
const generateOccasionsSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.occasions.xml && sitemapCache.occasions.expiresAt > now) {
    return sitemapCache.occasions.xml;
  }

  const occasionItems = await buildCanonicalOccasionItems();

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  for (const item of occasionItems) {
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(item.url)}</loc>\n`;
    if (item.lastmod) {
      xml += `    <lastmod>${escapeXml(item.lastmod)}</lastmod>\n`;
    }
    xml += '  </url>\n';
  }

  xml += '</urlset>\n';

  sitemapCache.occasions = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: occasionItems.length
  };

  return xml;
};

// 4.5. Generate Blog Articles Sitemap (/sitemap-blog.xml)
const generateBlogSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.blog && sitemapCache.blog.xml && sitemapCache.blog.expiresAt > now) {
    return sitemapCache.blog.xml;
  }

  const { getAllBlogPosts } = require('./seoBlogAndSettingsService');
  let posts = [];
  try {
    posts = await getAllBlogPosts(false);
  } catch (err) {
    console.error('Error fetching blog posts for sitemap:', err.message);
  }

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  // Include /blog hub first
  xml += '  <url>\n';
  xml += `    <loc>${escapeXml(`${SITE_URL}/blog`)}</loc>\n`;
  xml += '    <lastmod>2026-11-08</lastmod>\n';
  xml += '  </url>\n';

  for (const post of posts) {
    if (!post.slug || post.noindex) continue;
    const postUrl = `${SITE_URL}/blog/${post.slug}`;
    const lastmod = formatW3cDate(post.updatedAt || post.publishedAt) || '2026-11-08';
    xml += '  <url>\n';
    xml += `    <loc>${escapeXml(postUrl)}</loc>\n`;
    xml += `    <lastmod>${escapeXml(lastmod)}</lastmod>\n`;
    xml += '  </url>\n';
  }

  xml += '</urlset>\n';

  sitemapCache.blog = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: posts.length + 1
  };

  return xml;
};

// 5. Generate Primary Sitemap Index (/sitemap.xml)
const generateSitemapIndexXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.index.xml && sitemapCache.index.expiresAt > now) {
    return sitemapCache.index.xml;
  }

  const prisma = require('../config/prisma');

  // Discover latest modification dates for each child sitemap
  let latestPagesDate = '2026-12-17';
  let latestCatDate = '2026-12-17';
  let latestProdDate = '2026-10-27';
  let latestOccDate = '2026-10-28';
  let latestBlogDate = '2026-12-17';

  try {
    const latestProd = await prisma.product.findFirst({
      where: { isVisible: true, approvalStatus: 'approved' },
      select: { updatedAt: true },
      orderBy: { updatedAt: 'desc' }
    });
    if (latestProd && latestProd.updatedAt) {
      latestProdDate = formatW3cDate(latestProd.updatedAt) || latestProdDate;
    }

    const latestCat = await prisma.category.findFirst({
      where: { isActive: true },
      select: { updatedAt: true },
      orderBy: { updatedAt: 'desc' }
    });
    if (latestCat && latestCat.updatedAt) {
      latestCatDate = formatW3cDate(latestCat.updatedAt) || latestCatDate;
    }

    const latestOcc = await prisma.occasion.findFirst({
      where: { isActive: true },
      select: { updatedAt: true },
      orderBy: { updatedAt: 'desc' }
    });
    if (latestOcc && latestOcc.updatedAt) {
      const occMod = formatW3cDate(latestOcc.updatedAt);
      if (occMod && occMod > latestOccDate) {
        latestOccDate = occMod;
      }
    }
  } catch (err) {
    console.error('Error fetching latest timestamps for sitemap index:', err.message);
  }

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';

  // Child Sitemaps
  const childSitemaps = [
    { loc: `${SITE_URL}/sitemap-pages.xml`, lastmod: latestPagesDate },
    { loc: `${SITE_URL}/sitemap-categories.xml`, lastmod: latestCatDate },
    { loc: `${SITE_URL}/sitemap-products.xml`, lastmod: latestProdDate },
    { loc: `${SITE_URL}/sitemap-occasions.xml`, lastmod: latestOccDate },
    { loc: `${SITE_URL}/sitemap-blog.xml`, lastmod: latestBlogDate }
  ];

  for (const sitemap of childSitemaps) {
    xml += '  <sitemap>\n';
    xml += `    <loc>${escapeXml(sitemap.loc)}</loc>\n`;
    if (sitemap.lastmod) {
      xml += `    <lastmod>${escapeXml(sitemap.lastmod)}</lastmod>\n`;
    }
    xml += '  </sitemap>\n';
  }

  xml += '</sitemapindex>\n';

  sitemapCache.index = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: childSitemaps.length
  };

  return xml;
};

// 6. Generate Full Monolithic Sitemap (Single XML with all URLs)
const generateFullSitemapXml = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && sitemapCache.full.xml && sitemapCache.full.expiresAt > now) {
    return sitemapCache.full.xml;
  }

  // Pre-generate parts
  await Promise.all([
    generatePagesSitemapXml(forceRefresh),
    generateCategoriesSitemapXml(forceRefresh),
    generateProductsSitemapXml(forceRefresh),
    generateOccasionsSitemapXml(forceRefresh),
    generateBlogSitemapXml(forceRefresh)
  ]);

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n';

  const extractUrls = (subXml) => {
    const matches = subXml.match(/<url>[\s\S]*?<\/url>/g);
    return matches ? matches.map(u => `  ${u.trim()}`).join('\n') : '';
  };

  const pagesBody = extractUrls(sitemapCache.pages.xml || '');
  const catBody = extractUrls(sitemapCache.categories.xml || '');
  const occBody = extractUrls(sitemapCache.occasions.xml || '');
  const blogBody = extractUrls(sitemapCache.blog?.xml || '');
  const prodBody = extractUrls(sitemapCache.products.xml || '');

  if (pagesBody) xml += `${pagesBody}\n`;
  if (catBody) xml += `${catBody}\n`;
  if (occBody) xml += `${occBody}\n`;
  if (blogBody) xml += `${blogBody}\n`;
  if (prodBody) xml += `${prodBody}\n`;

  xml += '</urlset>\n';

  const totalCount = (sitemapCache.pages.count || 0) +
    (sitemapCache.categories.count || 0) +
    (sitemapCache.occasions.count || 0) +
    (sitemapCache.blog?.count || 0) +
    (sitemapCache.products.count || 0);

  sitemapCache.full = {
    xml,
    expiresAt: now + SITEMAP_CACHE_TTL,
    count: totalCount
  };

  return xml;
};

// Master router function: defaults to Sitemap Index XML (or child by type)
const generateSitemapXml = async (type = 'index', forceRefresh = false) => {
  switch (type) {
    case 'pages':
    case 'static':
      return generatePagesSitemapXml(forceRefresh);
    case 'categories':
      return generateCategoriesSitemapXml(forceRefresh);
    case 'products':
      return generateProductsSitemapXml(forceRefresh);
    case 'occasions':
      return generateOccasionsSitemapXml(forceRefresh);
    case 'blog':
    case 'blogs':
      return generateBlogSitemapXml(forceRefresh);
    case 'full':
    case 'single':
      return generateFullSitemapXml(forceRefresh);
    case 'index':
    default:
      return generateSitemapIndexXml(forceRefresh);
  }
};

// Structured data provider for interactive Sitemap UI & JSON API
const getSitemapData = async (type = 'index') => {
  const prisma = require('../config/prisma');
  const { getAllBlogPosts } = require('./seoBlogAndSettingsService');

  const PAGE_LABELS = {
    '/': 'Home — Spring Blossoms Florist',
    '/shop': 'Shop All Flowers & Gifts',
    '/blog': 'Flower & Gifting Guides Blog — Spring Blossoms Florist',
    '/flower-delivery-hyderabad': 'Flower Delivery in Hyderabad (Local Hub)',
    '/cake-delivery-hyderabad': 'Cake Delivery in Hyderabad (Local Hub)',
    '/flower-delivery-secunderabad': 'Flower Delivery in Secunderabad (Local Hub)',
    '/cake-delivery-secunderabad': 'Cake Delivery in Secunderabad (Local Hub)',
    '/flower-delivery-mehdipatnam': 'Flower Delivery in Mehdipatnam, Hyderabad (Studio HQ)',
    '/flower-delivery-banjara-hills': 'Flower Delivery in Banjara Hills, Hyderabad',
    '/flower-delivery-jubilee-hills': 'Flower Delivery in Jubilee Hills, Hyderabad',
    '/flower-delivery-gachibowli': 'Flower Delivery in Gachibowli, Hyderabad',
    '/flower-delivery-hitech-city': 'Flower Delivery in HITEC City, Hyderabad',
    '/flower-delivery-madhapur': 'Flower Delivery in Madhapur, Hyderabad',
    '/flower-delivery-abids': 'Flower Delivery in Abids, Hyderabad',
    '/flower-delivery-narsingi': 'Flower Delivery in Narsingi, Hyderabad',
    '/flower-delivery-manikonda': 'Flower Delivery in Manikonda, Hyderabad',
    '/flower-delivery-attapur': 'Flower Delivery in Attapur, Hyderabad',
    '/flower-delivery-budvel': 'Flower & Cake Delivery in Budvel, Hyderabad',
    '/flower-delivery-tolichowki': 'Flower Delivery in Tolichowki, Hyderabad',
    '/flower-delivery-malakpet': 'Flower Delivery in Malakpet, Hyderabad',
    '/flower-delivery-kukatpally': 'Flower Delivery in Kukatpally, Hyderabad',
    '/flower-delivery-kondapur': 'Flower Delivery in Kondapur, Hyderabad',
    '/flower-delivery-begumpet': 'Flower Delivery in Begumpet, Hyderabad',
    '/flower-delivery-somajiguda': 'Flower Delivery in Somajiguda, Hyderabad',
    '/flower-delivery-sainikpuri': 'Flower Delivery in Sainikpuri, Secunderabad',
    '/local/cake-delivery-gachibowli': 'Cake Delivery in Gachibowli, Hyderabad',
    '/local/cake-delivery-jubilee-hills': 'Cake Delivery in Jubilee Hills, Hyderabad',
    '/local/cake-delivery-banjara-hills': 'Cake Delivery in Banjara Hills, Hyderabad',
    '/local/cake-delivery-madhapur': 'Cake Delivery in Madhapur, Hyderabad',
    '/local/cake-delivery-hitec-city': 'Cake Delivery in HITEC City, Hyderabad',
    '/local/cake-delivery-abids': 'Cake Delivery in Abids, Hyderabad',
    '/local/cake-delivery-narsingi': 'Cake Delivery in Narsingi, Hyderabad',
    '/local/cake-delivery-manikonda': 'Cake Delivery in Manikonda, Hyderabad',
    '/local/cake-delivery-attapur': 'Cake Delivery in Attapur, Hyderabad',
    '/local/cake-delivery-mehdipatnam': 'Cake Delivery in Mehdipatnam, Hyderabad',
    '/local/cake-delivery-kukatpally': 'Cake Delivery in Kukatpally, Hyderabad',
    '/local/cake-delivery-kondapur': 'Cake Delivery in Kondapur, Hyderabad',
    '/valentine-special': 'Valentine\'s Special Gifts Experience',
    '/valentine-shop': 'Valentine\'s Day Shop',
    '/about': 'About Spring Blossoms Florist',
    '/contact': 'Contact Us & Store Location',
    '/shipping': 'Shipping & Delivery Policy',
    '/privacy': 'Privacy Policy',
    '/terms': 'Terms of Service',
    '/refund-policy': 'Refund & Return Policy',
    '/cancellation-policy': 'Order Cancellation Policy',
    '/faq': 'Frequently Asked Questions (FAQ) — Spring Blossoms Florist'
  };

  const [categoryItems, occasionItems, blogItems, pCount] = await Promise.all([
    buildCanonicalCategoryItems(),
    buildCanonicalOccasionItems(),
    getAllBlogPosts(false).catch(() => []),
    prisma.product.count({ where: { isVisible: true, approvalStatus: 'approved' } }).catch(() => 180)
  ]);

  const pagesCount = STATIC_PAGE_DEFS.length;
  const catCount = categoryItems.length;
  const prodCount = pCount || 180;
  const occCount = occasionItems.length;
  const blogCount = blogItems.length;

  const sitemapsMeta = [
    { id: 'index', name: 'sitemap.xml', url: `${SITE_URL}/sitemap.xml`, uiPath: '/sitemap', label: 'All Sitemaps (Index)', count: 5 },
    { id: 'pages', name: 'sitemap-pages.xml', url: `${SITE_URL}/sitemap-pages.xml`, uiPath: '/sitemap/pages', label: 'Pages', count: pagesCount },
    { id: 'categories', name: 'sitemap-categories.xml', url: `${SITE_URL}/sitemap-categories.xml`, uiPath: '/sitemap/categories', label: 'Categories', count: catCount },
    { id: 'products', name: 'sitemap-products.xml', url: `${SITE_URL}/sitemap-products.xml`, uiPath: '/sitemap/products', label: 'Products', count: prodCount },
    { id: 'occasions', name: 'sitemap-occasions.xml', url: `${SITE_URL}/sitemap-occasions.xml`, uiPath: '/sitemap/occasions', label: 'Occasions', count: occCount },
    { id: 'blog', name: 'sitemap-blog.xml', url: `${SITE_URL}/sitemap-blog.xml`, uiPath: '/sitemap/blog', label: 'Blog Guides', count: blogCount }
  ];

  let currentTitle = 'XML Sitemap Index';
  let currentSubtitle = `Master sitemap index containing 5 sub-sitemaps with ${pagesCount + catCount + prodCount + occCount + blogCount} discoverable URLs for sbflorist.in`;
  let currentFile = 'sitemap.xml';
  let isIndex = false;
  let rows = [];

  if (type === 'index') {
    isIndex = true;
    currentTitle = 'XML Sitemap Index';
    currentFile = 'sitemap.xml';
  } else if (type === 'pages' || type === 'static') {
    currentTitle = 'Static & Location Pages Sitemap';
    currentSubtitle = 'Canonical public pages, local delivery hubs, policy pages, and customer FAQs.';
    currentFile = 'sitemap-pages.xml';

    rows = STATIC_PAGE_DEFS.map((p, idx) => {
      const fullUrl = p.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${p.path}`;
      const isHub = p.path.includes('delivery');
      const isPolicy = p.path.includes('policy') || p.path.includes('terms') || p.path.includes('privacy');
      return {
        idx: idx + 1,
        title: PAGE_LABELS[p.path] || p.path,
        url: fullUrl,
        lastmod: p.lastmod || '2026-10-28',
        badge: isHub ? 'Location Hub' : (isPolicy ? 'Legal / Policy' : 'Main Page'),
        badgeColor: isHub ? '#0284c7' : (isPolicy ? '#64748b' : '#be123c'),
        badgeBg: isHub ? '#e0f2fe' : (isPolicy ? '#f1f5f9' : '#ffe4e6')
      };
    });
  } else if (type === 'categories') {
    currentTitle = 'Product Categories Sitemap';
    currentSubtitle = 'Active category collections covering bouquets, roses, lilies, cakes, and gift combos.';
    currentFile = 'sitemap-categories.xml';

    rows = categoryItems.map((cat, index) => ({
      idx: index + 1,
      title: cat.name,
      url: cat.url,
      lastmod: cat.lastmod,
      badge: cat.cleanPath.includes('cake') ? 'Cakes' : (cat.cleanPath.includes('combo') ? 'Combos' : 'Flowers'),
      badgeColor: '#059669',
      badgeBg: '#ecfdf5'
    }));
  } else if (type === 'products') {
    currentTitle = 'Products Catalog Sitemap';
    currentSubtitle = 'Approved and visible handcrafted flower bouquets, cakes, and celebration gifts.';
    currentFile = 'sitemap-products.xml';

    let products = [];
    try {
      products = await prisma.product.findMany({
        where: { isVisible: true, approvalStatus: 'approved' },
        select: {
          id: true,
          name: true,
          slug: true,
          updatedAt: true,
          createdAt: true,
          images: { select: { url: true, alt: true }, orderBy: { isPrimary: 'desc' }, take: 1 }
        },
        orderBy: { updatedAt: 'desc' }
      });
    } catch (e) {
      console.error('Error fetching products for UI:', e.message);
    }

    const seenUrls = new Set();
    let idx = 1;
    for (const prod of products) {
      if (!prod.id) continue;
      const fullUrl = `${SITE_URL}/product/${prod.id}`;
      if (seenUrls.has(fullUrl)) continue;
      seenUrls.add(fullUrl);

      rows.push({
        idx: idx++,
        title: prod.name,
        url: fullUrl,
        image: prod.images?.[0]?.url || '',
        lastmod: formatW3cDate(prod.updatedAt || prod.createdAt) || '2026-10-25',
        badge: 'In Stock',
        badgeColor: '#b45309',
        badgeBg: '#fef3c7'
      });
    }
  } else if (type === 'occasions') {
    currentTitle = 'Occasions & Celebrations Sitemap';
    currentSubtitle = 'Curated celebration gift collections for Birthday, Anniversary, Festivals, and Holidays.';
    currentFile = 'sitemap-occasions.xml';

    rows = occasionItems.map((occ, index) => ({
      idx: index + 1,
      title: occ.name,
      url: occ.url,
      lastmod: occ.lastmod,
      badge: occ.isHub ? 'Hub' : 'Celebration',
      badgeColor: occ.isHub ? '#7c3aed' : '#db2777',
      badgeBg: occ.isHub ? '#f5f3ff' : '#fdf2f8'
    }));
  } else if (type === 'blog' || type === 'blogs') {
    currentTitle = 'Flower & Gifting Guides Blog Sitemap';
    currentSubtitle = 'Educational flower care guides, rose color symbolism, gifting inspiration, and local Hyderabad delivery tips.';
    currentFile = 'sitemap-blog.xml';

    rows = blogItems.map((post, index) => ({
      idx: index + 1,
      title: post.title,
      url: `${SITE_URL}/blog/${post.slug}`,
      lastmod: formatW3cDate(post.updatedAt || post.publishedAt) || '2026-11-08',
      badge: post.category || 'Guide',
      badgeColor: '#0284c7',
      badgeBg: '#e0f2fe'
    }));
  }

  const childCards = [
    {
      id: 'pages',
      name: 'sitemap-pages.xml',
      url: `${SITE_URL}/sitemap-pages.xml`,
      uiPath: '/sitemap/pages',
      title: 'Static & Location Pages',
      desc: 'Core shop pages, Hyderabad & Secunderabad local delivery hubs, policy pages, and customer FAQs.',
      count: pagesCount,
      badge: `${pagesCount} Pages`,
      color: '#be123c',
      bg: '#fff1f2'
    },
    {
      id: 'categories',
      name: 'sitemap-categories.xml',
      url: `${SITE_URL}/sitemap-categories.xml`,
      uiPath: '/sitemap/categories',
      title: 'Product Categories',
      desc: 'All active catalog categories covering fresh bouquets, roses, lilies, celebration cakes, and hampers.',
      count: catCount,
      badge: `${catCount} Categories`,
      color: '#059669',
      bg: '#ecfdf5'
    },
    {
      id: 'products',
      name: 'sitemap-products.xml',
      url: `${SITE_URL}/sitemap-products.xml`,
      uiPath: '/sitemap/products',
      title: 'Products Catalog',
      desc: 'All active and approved handcrafted flower arrangements, cakes, and gifts with Google Images.',
      count: prodCount,
      badge: `${prodCount} Products`,
      color: '#b45309',
      bg: '#fef3c7'
    },
    {
      id: 'occasions',
      name: 'sitemap-occasions.xml',
      url: `${SITE_URL}/sitemap-occasions.xml`,
      uiPath: '/sitemap/occasions',
      title: 'Occasions & Celebrations',
      desc: 'Curated celebration hubs for Birthday, Anniversary, Romance, Congratulations, and festive holidays.',
      count: occCount,
      badge: `${occCount} Occasions`,
      color: '#7c3aed',
      bg: '#f5f3ff'
    },
    {
      id: 'blog',
      name: 'sitemap-blog.xml',
      url: `${SITE_URL}/sitemap-blog.xml`,
      uiPath: '/sitemap/blog',
      title: 'Blog & Flower Guides',
      desc: 'People-first guides on rose color meanings, tulip & orchid care, Indian fragrant blooms, and gifting ideas.',
      count: blogCount,
      badge: `${blogCount} Guides`,
      color: '#0284c7',
      bg: '#e0f2fe'
    }
  ];

  return {
    type,
    currentTitle,
    currentSubtitle,
    currentFile,
    isIndex,
    pagesCount,
    catCount,
    prodCount,
    occCount,
    blogCount,
    sitemapsMeta,
    rows,
    childCards
  };
};

// Render Human-Friendly Interactive UI for Browser Visitors browsing .xml sitemaps
const renderSitemapUiHtml = async (type = 'index') => {
  const data = await getSitemapData(type);
  const {
    currentTitle,
    currentSubtitle,
    currentFile,
    isIndex,
    pagesCount,
    catCount,
    prodCount,
    occCount,
    sitemapsMeta,
    rows,
    childCards
  } = data;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(currentTitle)} | ${BRAND_NAME}</title>
  <link rel="icon" type="image/x-icon" href="/favicons/favicon.ico?v=3">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicons/favicon-32x32.png?v=3">
  <style>
    :root {
      --primary: #be123c;
      --primary-hover: #9f1239;
      --primary-light: #fff1f2;
      --accent: #d97706;
      --bg: #fcfaf7;
      --card-bg: #ffffff;
      --text: #0f172a;
      --text-muted: #64748b;
      --border: #e2e8f0;
      --radius: 12px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", "Helvetica Neue", Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 24px 16px 64px;
    }
    .container { max-width: 1200px; margin: 0 auto; }
    .top-header {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 24px 28px;
      margin-bottom: 20px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.03);
    }
    .brand-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
      margin-bottom: 16px;
    }
    .brand-col h1 {
      font-size: 22px;
      font-weight: 800;
      color: var(--primary);
      letter-spacing: -0.02em;
    }
    .brand-col p {
      font-size: 13px;
      color: var(--text-muted);
      margin-top: 2px;
    }
    .header-actions {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      border-radius: 8px;
      text-decoration: none;
      transition: all 0.2s ease;
      cursor: pointer;
    }
    .btn-outline {
      background: #f8fafc;
      color: #334155;
      border: 1px solid var(--border);
    }
    .btn-outline:hover {
      background: #e2e8f0;
      color: #0f172a;
    }
    .btn-xml {
      background: #f1f5f9;
      color: #0f172a;
      border: 1px solid #cbd5e1;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
      font-size: 12px;
    }
    .btn-xml:hover {
      background: #e2e8f0;
      border-color: #94a3b8;
    }
    .btn-primary {
      background: var(--primary);
      color: #ffffff;
      border: 1px solid var(--primary);
    }
    .btn-primary:hover {
      background: var(--primary-hover);
    }
    .tabs-nav {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      border-top: 1px solid var(--border);
      padding-top: 16px;
    }
    .tab-link {
      padding: 7px 14px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-muted);
      text-decoration: none;
      border-radius: 6px;
      transition: all 0.15s;
    }
    .tab-link:hover {
      background: #f1f5f9;
      color: var(--text);
    }
    .tab-link.active {
      background: var(--primary-light);
      color: var(--primary);
    }
    .info-banner {
      background: #fffbeb;
      border: 1px solid #fef3c7;
      border-left: 4px solid var(--accent);
      padding: 12px 16px;
      border-radius: 8px;
      margin-bottom: 20px;
      font-size: 13px;
      color: #92400e;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .filter-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 12px 18px;
      margin-bottom: 20px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }
    .search-input {
      flex: 1;
      min-width: 220px;
      padding: 8px 12px;
      font-size: 14px;
      border: 1px solid var(--border);
      border-radius: 6px;
      outline: none;
      background: #f8fafc;
    }
    .search-input:focus {
      border-color: var(--primary);
      background: #ffffff;
      box-shadow: 0 0 0 3px rgba(190, 18, 60, 0.1);
    }
    .stats-badge {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-muted);
    }
    .table-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
      box-shadow: 0 1px 3px rgba(0,0,0,0.02);
    }
    .table-responsive {
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
      font-size: 14px;
    }
    thead {
      background: #f8fafc;
      border-bottom: 1px solid var(--border);
    }
    th {
      padding: 12px 16px;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
    }
    td {
      padding: 12px 16px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: middle;
    }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background-color: #fafbfd; }
    .link-title {
      font-weight: 600;
      color: var(--text);
      display: block;
      margin-bottom: 2px;
      font-size: 14px;
    }
    .link-url {
      color: var(--primary);
      text-decoration: none;
      word-break: break-all;
      font-size: 13px;
      transition: color 0.15s;
    }
    .link-url:hover {
      text-decoration: underline;
      color: var(--primary-hover);
    }
    .badge-chip {
      display: inline-block;
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 4px;
    }
    .date-badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 4px;
      background: #f1f5f9;
      color: #475569;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    }
    .thumb-img {
      width: 44px;
      height: 44px;
      border-radius: 6px;
      object-fit: cover;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .action-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      color: var(--primary);
      background: var(--primary-light);
      border-radius: 6px;
      text-decoration: none;
      transition: all 0.15s;
    }
    .action-btn:hover {
      background: var(--primary);
      color: #ffffff;
    }
    .index-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 16px;
      padding: 20px;
    }
    .sitemap-card {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px;
      background: #ffffff;
      transition: transform 0.2s, box-shadow 0.2s, border-color 0.2s;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .sitemap-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 16px rgba(0,0,0,0.04);
      border-color: #cbd5e1;
    }
    .card-tag {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
    }
    .badge-count {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--primary-light);
      color: var(--primary);
    }
    .sitemap-card p {
      font-size: 13px;
      color: var(--text-muted);
      line-height: 1.45;
      margin-top: 6px;
      margin-bottom: 16px;
      flex-grow: 1;
    }
    .card-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 12px;
      border-top: 1px solid #f1f5f9;
      gap: 8px;
    }
    .page-footer {
      margin-top: 32px;
      text-align: center;
      font-size: 13px;
      color: var(--text-muted);
    }
    .page-footer a {
      color: var(--primary);
      text-decoration: none;
    }
    @media (max-width: 640px) {
      body { padding: 16px 10px 48px; }
      .brand-row { flex-direction: column; align-items: flex-start; }
      .header-actions { width: 100%; justify-content: flex-start; }
      .tabs-nav { overflow-x: auto; flex-wrap: nowrap; padding-bottom: 6px; }
      .tab-link { white-space: nowrap; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="top-header">
      <div class="brand-row">
        <div class="brand-col">
          <h1>${BRAND_NAME}</h1>
          <p>${escapeHtml(currentSubtitle)}</p>
        </div>
        <div class="header-actions">
          <a href="/${escapeHtml(currentFile)}" class="btn btn-xml" target="_blank" title="View underlying raw XML format">
            &lt;/&gt; Raw XML
          </a>
          <a href="/" class="btn btn-outline" target="_blank">
            Visit Store &nearr;
          </a>
        </div>
      </div>
      <div class="tabs-nav">
        ${sitemapsMeta.map(tab => {
          const isActive = (type === tab.id) || (type === 'static' && tab.id === 'pages');
          return `<a href="${tab.uiPath || `/sitemap/${tab.id}`}" class="tab-link ${isActive ? 'active' : ''}">${escapeHtml(tab.label)} (${tab.count})</a>`;
        }).join('')}
      </div>
    </div>

    <div class="info-banner">
      <span>
        <strong>Interactive Sitemap Directory:</strong> Click any section or URL below to explore. Search engines access valid XML directly at <code>/${escapeHtml(currentFile)}</code>.
      </span>
      <span style="font-size: 12px; color: #b45309;">
        Format: W3C Valid
      </span>
    </div>

    ${isIndex ? `
      <div class="table-card">
        <div class="index-grid">
          ${childCards.map(card => `
            <div class="sitemap-card">
              <div>
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                  <span class="card-tag">${escapeHtml(card.title)}</span>
                  <span class="badge-count" style="color:${card.color}; background:${card.bg};">${escapeHtml(card.badge)}</span>
                </div>
                <h3 style="font-size:18px; margin-bottom:6px;">
                  <a href="${card.uiPath || `/sitemap/${card.id}`}" style="color:inherit; text-decoration:none;">${escapeHtml(card.name)}</a>
                </h3>
                <p>${escapeHtml(card.desc)}</p>
              </div>
              <div class="card-footer">
                <a href="${card.uiPath || `/sitemap/${card.id}`}" class="btn btn-primary" style="font-size:12px; padding:6px 14px;">Browse &rarr;</a>
                <a href="${card.url}" class="btn btn-xml" style="font-size:11px; padding:5px 10px;" target="_blank">&lt;/&gt; XML</a>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    ` : `
      <div class="filter-card">
        <input 
          type="text" 
          id="sitemapSearch" 
          class="search-input" 
          placeholder="Filter ${rows.length} URLs in real-time (type name, route, or category)..." 
          autofocus
        />
        <span class="stats-badge" id="visibleCount">Showing ${rows.length} of ${rows.length} URLs</span>
      </div>

      <div class="table-card">
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th style="width: 50px;">#</th>
                ${type === 'products' ? '<th style="width: 60px;">Image</th>' : ''}
                <th>Title &amp; Page</th>
                <th>Canonical URL</th>
                <th style="width: 120px;">Last Modified</th>
                <th style="width: 90px; text-align: center;">Action</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => `
                <tr class="sitemap-row" data-search="${escapeHtml((r.title + ' ' + r.url).toLowerCase())}">
                  <td style="color: var(--text-muted); font-size: 12px; font-weight: 600;">${r.idx}</td>
                  ${type === 'products' ? `
                    <td>
                      ${r.image ? `<img src="${escapeHtml(r.image)}" alt="${escapeHtml(r.title)}" class="thumb-img" onerror="this.style.display='none'" />` : '<div class="thumb-img" style="display:flex;align-items:center;justify-content:center;font-size:18px;">🌸</div>'}
                    </td>
                  ` : ''}
                  <td>
                    <div class="link-title">${escapeHtml(r.title)}</div>
                    <span class="badge-chip" style="color: ${r.badgeColor || '#be123c'}; background: ${r.badgeBg || '#fff1f2'};">${escapeHtml(r.badge || 'Link')}</span>
                  </td>
                  <td>
                    <a href="${escapeHtml(r.url)}" target="_blank" class="link-url">${escapeHtml(r.url)}</a>
                  </td>
                  <td>
                    <span class="date-badge">${escapeHtml(r.lastmod)}</span>
                  </td>
                  <td style="text-align: center;">
                    <a href="${escapeHtml(r.url)}" target="_blank" class="action-btn" title="Open this page in a new tab">Open &nearr;</a>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `}

    <div class="page-footer">
      <p>&copy; ${new Date().getFullYear()} ${BRAND_NAME}. Handcrafted in Hyderabad &amp; Secunderabad. <a href="/">sbflorist.in</a></p>
    </div>
  </div>

  <script>
    const searchInput = document.getElementById('sitemapSearch');
    const countDisplay = document.getElementById('visibleCount');
    const rows = document.querySelectorAll('.sitemap-row');
    
    if (searchInput && rows.length > 0) {
      searchInput.addEventListener('input', function() {
        const q = this.value.toLowerCase().trim();
        let matchCount = 0;
        
        rows.forEach(row => {
          const text = row.getAttribute('data-search') || row.innerText.toLowerCase();
          if (!q || text.includes(q)) {
            row.style.display = '';
            matchCount++;
          } else {
            row.style.display = 'none';
          }
        });
        
        if (countDisplay) {
          countDisplay.textContent = 'Showing ' + matchCount + ' of ' + rows.length + ' URLs';
        }
      });
    }
  </script>
</body>
</html>`;
};

// Generate clean, SEO-friendly robots.txt for the main storefront (https://sbflorist.in)
const generateRobotsTxt = () => {
  return `# Robots.txt for Spring Blossoms Florist (https://sbflorist.in)
# Clean, RFC 9309 compliant rules tailored for SBFlorist

User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /dashboard/
Disallow: /vendor/
Disallow: /marketing/
Disallow: /checkout/
Disallow: /cart
Disallow: /orders/
Disallow: /profile
Disallow: /account/
Disallow: /login
Disallow: /signup
Disallow: /register
Disallow: /forgot-password
Disallow: /track
Disallow: /shop?q=
Disallow: /*?utm_source=
Disallow: /*?utm_medium=
Disallow: /*?utm_campaign=
Disallow: /*?fbclid=
Disallow: /*?gclid=
Disallow: /*?sort=
Disallow: /*?minPrice=
Disallow: /*?maxPrice=

User-agent: Googlebot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /dashboard/
Disallow: /vendor/
Disallow: /marketing/
Disallow: /checkout/
Disallow: /cart
Disallow: /orders/
Disallow: /profile
Disallow: /account/
Disallow: /login
Disallow: /signup
Disallow: /register
Disallow: /forgot-password
Disallow: /track
Disallow: /shop?q=

User-agent: Googlebot-Image
Allow: /
Disallow: /api/
Disallow: /admin/

User-agent: Storebot-Google
Allow: /
Disallow: /api/
Disallow: /admin/

User-agent: Bingbot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

# AI Search & GEO Discovery Crawlers
User-agent: GPTBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: OAI-SearchBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: ChatGPT-User
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: PerplexityBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: ClaudeBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: anthropic-ai
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: Google-Extended
Allow: /
Disallow: /api/
Disallow: /admin/

User-agent: Applebot-Extended
Allow: /
Disallow: /api/
Disallow: /admin/

# SEO Audit Crawlers
User-agent: SemrushBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: SiteAuditBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

User-agent: AhrefsBot
Allow: /
Disallow: /api/
Disallow: /admin/
Disallow: /checkout/
Disallow: /cart

# Block low-value scraper bots
User-agent: SeekportBot
Disallow: /

# Official XML Sitemaps
Sitemap: ${SITE_URL}/sitemap.xml
Sitemap: ${SITE_URL}/sitemap-pages.xml
Sitemap: ${SITE_URL}/sitemap-categories.xml
Sitemap: ${SITE_URL}/sitemap-products.xml
Sitemap: ${SITE_URL}/sitemap-occasions.xml
Sitemap: ${SITE_URL}/sitemap-blog.xml
`;
};

// Generate robots.txt for the API subdomain (https://api.sbflorist.in)
// Allows Googlebot WRS to fetch public read-only storefront catalog JSON while
// X-Robots-Tag: noindex, nofollow prevents api.sbflorist.in URLs from indexing.
const generateApiRobotsTxt = () => {
  return `# Robots.txt for Spring Blossoms Florist API (https://api.sbflorist.in)
User-agent: *
Allow: /api/products
Allow: /api/categories
Allow: /api/occasions
Allow: /api/collections
Allow: /api/faqs
Allow: /api/offers
Allow: /api/reviews
Allow: /api/settings
Allow: /api/seo/global-settings
Allow: /api/seo/blogs
Allow: /api/seo/sitemap-data
Allow: /api/seo/valentine-calendar
Allow: /api/social-feed
Allow: /api/homepage-videos
Allow: /api/addons
Allow: /api/valentine
Allow: /api/seasonal-campaigns
Allow: /api/delivery
Allow: /uploads/

Disallow: /api/admin/
Disallow: /api/auth/
Disallow: /api/cart/
Disallow: /api/orders/
Disallow: /api/users/
Disallow: /api/staff/
Disallow: /api/dashboard/
Disallow: /api/marketing/
Disallow: /api/analytics/
Disallow: /api/notifications/
Disallow: /api/wishlist/
Disallow: /api/vendors/
Disallow: /api/uploads/
`;
};

// Render full pre-rendered HTML for search engine crawlers and audit tools
const renderCrawlerHtml = async (reqPath) => {
  const Product = require('../models/Product');
  const Category = require('../models/Category');
  const Occasion = require('../models/Occasion');
  const { getAllBlogPosts, getBlogPostBySlug } = require('./seoBlogAndSettingsService');
  const template = getHtmlTemplate();

  const cleanPath = (reqPath || '/').split('?')[0].replace(/\/+$/, '') || '/';

  // Default Homepage Metadata
  let pageTitle = 'Florist in Hyderabad | Fresh Flowers & Delivery | SBFlorist';
  let metaDescription = 'Trusted florist in Hyderabad since 2006. Shop fresh flower bouquets, roses, cakes & gift hampers from Spring Blossoms Florist with same-day delivery.';
  let canonicalUrl = `${SITE_URL}${cleanPath === '/' ? '' : cleanPath}`;
  let ogImage = `${SITE_URL}/images/og-preview.jpg?v=3`;
  let ogType = 'website';
  let structuredData = [];
  let bodyContent = '';
  let isNotFound = false;

  // ── 0.5. BLOG HUB & BLOG POST PAGES ──────────────────────────────
  if (cleanPath === '/blog') {
    pageTitle = 'Florist Blog Hyderabad | Flower Care & Gifting Guides | SBFlorist';
    metaDescription = 'Explore the Spring Blossoms Florist blog in Hyderabad for flower care tips, rose meanings, bouquet gifting ideas & Hyderabad delivery guides. Read now.';
    canonicalUrl = `${SITE_URL}/blog`;
    const posts = await getAllBlogPosts(false).catch(() => []);
    structuredData.push({
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: 'Florist Blog Hyderabad — Spring Blossoms Florist Journal',
      url: canonicalUrl,
      description: metaDescription,
      publisher: { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: BRAND_NAME, url: SITE_URL }
    });
    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>Florist Blog Hyderabad</span>
        </nav>
        <header class="mb-8">
          <h1 class="text-3xl font-extrabold text-slate-900 mb-3">Florist Blog Hyderabad &mdash; Flower Care, Meanings &amp; Gifting Guides</h1>
          <p class="text-lg text-slate-700 leading-relaxed">${escapeHtml(metaDescription)}</p>
        </header>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          ${posts.map(p => `
            <article class="p-5 border border-slate-200 rounded-2xl bg-white">
              ${(p.coverImage || p.featuredImage) ? `<a href="/blog/${escapeHtml(p.slug)}" class="block mb-3"><img src="${escapeHtml(p.coverImage || p.featuredImage)}" alt="${escapeHtml(p.imageAlt || p.title)}" class="w-full h-48 object-cover rounded-xl" width="640" height="360" loading="lazy" /></a>` : ''}
              <span class="text-xs font-bold text-rose-600 uppercase">${escapeHtml(p.category)}</span>
              <h2 class="text-xl font-bold text-slate-900 mt-1 mb-2">
                <a href="/blog/${escapeHtml(p.slug)}">${escapeHtml(p.title)}</a>
              </h2>
              <p class="text-sm text-slate-600 mb-3">${escapeHtml(p.excerpt)}</p>
              <a href="/blog/${escapeHtml(p.slug)}" class="text-rose-600 font-semibold text-sm">Read Full Guide &rarr;</a>
            </article>
          `).join('')}
        </div>
      </div>
    `;
  } else if (cleanPath.startsWith('/blog/')) {
    const blogSlug = cleanPath.replace('/blog/', '').trim();
    const post = await getBlogPostBySlug(blogSlug, false).catch(() => null);
    if (post) {
      pageTitle = post.seoTitle || `${post.title} | Spring Blossoms Florist`;
      metaDescription = post.metaDescription || post.excerpt || metaDescription;
      canonicalUrl = post.canonicalUrl || `${SITE_URL}/blog/${post.slug}`;
      ogType = 'article';
      if (post.coverImage) {
        ogImage = post.coverImage.startsWith('/') ? `${SITE_URL}${post.coverImage}` : post.coverImage;
      }

      structuredData.push(
        {
          '@context': 'https://schema.org',
          '@type': ['BlogPosting', 'Article'],
          headline: post.title,
          description: metaDescription,
          image: [ogImage],
          datePublished: post.publishedAt,
          dateModified: post.updatedAt || post.publishedAt,
          author: { '@type': 'Organization', name: post.author || BRAND_NAME },
          publisher: {
            '@type': 'Organization',
            '@id': `${SITE_URL}/#organization`,
            name: BRAND_NAME,
            logo: { '@type': 'ImageObject', url: `${SITE_URL}/images/logo_final.png` }
          },
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl }
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
            { '@type': 'ListItem', position: 2, name: 'Blog', item: `${SITE_URL}/blog` },
            { '@type': 'ListItem', position: 3, name: post.title, item: canonicalUrl }
          ]
        }
      );

      bodyContent = `
        <div class="sbf-crawler-shell p-6 max-w-4xl mx-auto">
          <nav aria-label="Breadcrumb" class="text-sm mb-4">
            <a href="/">Home</a> &gt; <a href="/blog">Blog</a> &gt; <span>${escapeHtml(post.title)}</span>
          </nav>
          <article>
            <header class="mb-8">
              <span class="text-xs font-bold text-rose-600 uppercase">${escapeHtml(post.category)}</span>
              <h1 class="text-3xl font-extrabold text-slate-900 mt-1 mb-3">${escapeHtml(post.title)}</h1>
              <p class="text-slate-600 text-base leading-relaxed mb-4">${escapeHtml(post.excerpt)}</p>
              ${(post.coverImage || post.featuredImage) ? `<img src="${escapeHtml(post.coverImage || post.featuredImage)}" alt="${escapeHtml(post.imageAlt || post.title)}" class="w-full rounded-2xl object-cover" width="1280" height="720" />` : ''}
            </header>
            <div class="space-y-6">
              ${(post.sections || []).map(sec => `
                <section>
                  <h2 class="text-2xl font-bold text-slate-900 mb-2">${escapeHtml(sec.heading)}</h2>
                  <p class="text-slate-700 leading-relaxed">${escapeHtml(sec.body)}</p>
                </section>
              `).join('')}
            </div>
            ${Array.isArray(post.relatedCategories) && post.relatedCategories.length > 0 ? `
              <section class="mt-8 pt-6 border-t border-slate-200">
                <h2 class="text-xl font-bold text-slate-900 mb-3">Explore Related Floral Collections</h2>
                <div class="flex flex-wrap gap-3">
                  ${post.relatedCategories.map(rc => `<a href="${escapeHtml(rc.url)}" class="px-3 py-1.5 bg-rose-50 text-rose-700 rounded-lg font-semibold text-sm">${escapeHtml(rc.name)}</a>`).join('')}
                </div>
              </section>
            ` : ''}
          </article>
        </div>
      `;
    }
  }

  // ── 1. PRODUCT PAGE ──────────────────────────────────────────────
  const productMatch = cleanPath.match(/^\/(product|products|valentine-product)\/([^/]+)$/);
  if (productMatch) {
    const idOrSlug = decodeURIComponent(productMatch[2]);
    const resolution = await resolveProductIdentifier(idOrSlug);
    const product = resolution.status === 'ok' ? resolution.product : null;

    if (product) {
      const finalPrice = product.discount > 0
        ? Math.round(product.price * (1 - product.discount / 100))
        : product.price;

      const categoryName = typeof product.category === 'string'
        ? product.category
        : (product.category && product.category.name) || 'Flowers';

      const existingSeo = product.seoSettings || {};
      const productIntent = detectProductIntent({
        ...product,
        name: product.title,
        category: categoryName
      });
      const generatedSeo = generateProductSeo({
        ...product,
        name: product.title,
        category: categoryName
      }, existingSeo);

      const isSympathyProduct = /sympathy|condolence|funeral|tribute|remembrance/i.test(
        `${categoryName} ${product.title || ''}`
      );
      const isCorruptedPlantSeo = Boolean(
        productIntent.isPlant &&
          !/bouquet/i.test(String(product.title || '')) &&
          /\bbouquet\b|flower\s+bouquet/i.test(
            `${existingSeo.seoTitle || ''} ${existingSeo.metaTitle || ''} ${existingSeo.h1 || ''} ${existingSeo.focusKeyword || ''} ${existingSeo.seoDescription || ''} ${existingSeo.metaDescription || ''}`
          )
      );
      const safeExistingSeo = isCorruptedPlantSeo ? {} : existingSeo;
      const rawExistingSeoTitle = String(safeExistingSeo.seoTitle || safeExistingSeo.metaTitle || '').trim();
      const prodTitleWords = String(product.title || '').toLowerCase().split(/\s+/).filter((w) => w.length > 3);
      const existingTitleMatchesProd = Boolean(
        rawExistingSeoTitle &&
          rawExistingSeoTitle.length <= 60 &&
          (prodTitleWords.length === 0 ||
            prodTitleWords.some((w) => rawExistingSeoTitle.toLowerCase().includes(w)))
      );
      pageTitle = existingTitleMatchesProd ? rawExistingSeoTitle : generatedSeo.seoTitle;
      metaDescription = safeExistingSeo.metaDescription || safeExistingSeo.seoDescription || generatedSeo.metaDescription;
      canonicalUrl = (safeExistingSeo.isManual && safeExistingSeo.canonicalUrl)
        ? safeExistingSeo.canonicalUrl
        : `${SITE_URL}/product/${product._id}`;
      ogType = 'product';

      const primaryImg = (product.images && product.images[0]) || ogImage;
      ogImage = primaryImg.startsWith('/') ? `${SITE_URL}${primaryImg}` : primaryImg;
      const productH1 = safeExistingSeo.h1 || generatedSeo.h1 || product.title;
      const imageAlt =
        (safeExistingSeo.imageAlt && String(safeExistingSeo.imageAlt).trim().length >= 8
          ? safeExistingSeo.imageAlt
          : generatedSeo.imageAlt) || (
        productIntent.isPlant
          ? `${product.title} – Live ${productIntent.type} in Ceramic Planter | Plants in Hyderabad by Spring Blossoms Florist`
          : `${product.title} - Handcrafted flower delivery Hyderabad`
      );

      const hasReviews = Number(product.numReviews || product.reviewCount) > 0 && Number(product.rating) > 0;

      const productSchema = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.title,
        description: metaDescription,
        category: productIntent.isPlant ? 'Live Plants' : categoryName,
        brand: {
          '@type': 'Brand',
          name: BRAND_NAME
        },
        image: product.images && product.images.length > 0
          ? product.images.map(img => img.startsWith('/') ? `${SITE_URL}${img}` : img)
          : [ogImage],
        sku: String(product._id),
        mpn: String(product._id),
        ...(hasReviews ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(Number(product.rating).toFixed(1)),
            reviewCount: Number(product.numReviews || product.reviewCount),
            bestRating: 5,
            worstRating: 1
          }
        } : {}),
        offers: {
          '@type': 'Offer',
          url: canonicalUrl,
          priceCurrency: 'INR',
          price: finalPrice,
          validFrom: '2026-01-01',
          priceValidUntil: '2027-12-31',
          itemCondition: 'https://schema.org/NewCondition',
          availability: (product.stock !== undefined && product.stock <= 0)
            ? 'https://schema.org/OutOfStock'
            : 'https://schema.org/InStock',
          seller: {
            '@type': 'Organization',
            '@id': `${SITE_URL}/#organization`,
            name: BRAND_NAME,
            url: `${SITE_URL}/`
          },
          hasMerchantReturnPolicy: {
            '@type': 'MerchantReturnPolicy',
            applicableCountry: 'IN',
            returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
            merchantReturnLink: `${SITE_URL}/refund-policy`
          },
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: {
              '@type': 'MonetaryAmount',
              value: 150,
              currency: 'INR'
            },
            shippingDestination: {
              '@type': 'DefinedRegion',
              addressCountry: 'IN'
            },
            deliveryTime: {
              '@type': 'ShippingDeliveryTime',
              handlingTime: {
                '@type': 'QuantitativeValue',
                minValue: 0,
                maxValue: 1,
                unitCode: 'DAY'
              },
              transitTime: {
                '@type': 'QuantitativeValue',
                minValue: 0,
                maxValue: 1,
                unitCode: 'DAY'
              }
            }
          }
        }
      };

      const breadcrumbItems = [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: `${SITE_URL}/shop` }
      ];
      if (productIntent.isPlant) {
        breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: 'Plants', item: `${SITE_URL}/plants` });
        breadcrumbItems.push({ '@type': 'ListItem', position: 4, name: product.title, item: canonicalUrl });
      } else {
        breadcrumbItems.push({ '@type': 'ListItem', position: 3, name: product.title, item: canonicalUrl });
      }

      const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems
      };

      structuredData.push(productSchema, breadcrumbSchema);

      // Fetch real sibling/neighbor products for strong internal linking in crawler SSR
      let relatedSsrProducts = [];
      try {
        const prisma = require('../config/prisma');
        if (productIntent.isPlant) {
          const plantSiblings = await prisma.product.findMany({
            where: {
              isVisible: true,
              approvalStatus: 'approved',
              id: { not: String(product._id) },
              categories: {
                some: {
                  category: {
                    slug: { in: ['plants', 'indoor-plants', 'outdoor-plants', 'live-plants', 'succulents', 'air-purifying'] }
                  }
                }
              }
            },
            select: { id: true, name: true, price: true },
            orderBy: { createdAt: 'desc' },
            take: 9
          });
          relatedSsrProducts = plantSiblings.slice(0, 6);
        }
        if (relatedSsrProducts.length < 6) {
          const catalogRows = await prisma.product.findMany({
            where: { isVisible: true, approvalStatus: 'approved' },
            select: { id: true, name: true, price: true },
            orderBy: { createdAt: 'desc' },
            take: 250
          });
          const currIdx = catalogRows.findIndex((r) => String(r.id) === String(product._id));
          const seenRel = new Set([String(product._id), ...relatedSsrProducts.map((r) => String(r.id))]);
          const baseIdx = currIdx >= 0 ? currIdx : 0;
          for (const offset of [1, 2, -1, 3, -2, 5]) {
            if (relatedSsrProducts.length >= 6 || catalogRows.length <= 1) break;
            const candidate = catalogRows[(baseIdx + offset + catalogRows.length) % catalogRows.length];
            if (candidate && !seenRel.has(String(candidate.id))) {
              seenRel.add(String(candidate.id));
              relatedSsrProducts.push(candidate);
            }
          }
        }
      } catch (e) {}

      bodyContent = `
        <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
          <nav aria-label="Breadcrumb" class="text-sm mb-4">
            <a href="/">Home</a> &gt; <a href="/shop">Shop</a>${productIntent.isPlant ? ' &gt; <a href="/plants">Plants</a>' : ''} &gt; <span>${escapeHtml(product.title)}</span>
          </nav>
          <article class="product-summary grid grid-cols-1 md:grid-cols-2 gap-8">
            <div class="product-media">
              <img src="${escapeHtml(ogImage)}" alt="${escapeHtml(imageAlt)}" class="rounded-xl max-w-full h-auto" width="600" height="600" />
            </div>
            <div class="product-details">
              <h1 class="text-3xl font-extrabold text-slate-900 mb-2">${escapeHtml(productH1)}</h1>
              <p class="text-2xl font-bold text-rose-600 mb-4">₹${finalPrice} <span class="text-sm font-normal text-slate-500">Inclusive of all taxes</span></p>
              <div class="description text-slate-700 leading-relaxed mb-6">
                <p>${escapeHtml((() => {
                  const rawDesc = product.description ? String(product.description).replace(/<[^>]+>/g, ' ').replace(/\*([^*\n]+)\*/g, '$1').replace(/\s+/g, ' ').trim() : '';
                  const studioNote = productIntent.isPlant
                    ? `${product.title} is hand-selected and potted fresh at Spring Blossoms Florist (Mehdipatnam studio, Hyderabad 500006) with hand-delivery across Hyderabad & Secunderabad for orders placed before 8:00 PM IST.`
                    : `${product.title} is handcrafted fresh at Spring Blossoms Florist (Mehdipatnam studio, Hyderabad 500006) with a complimentary printed message card and same-day (order before ${DELIVERY_POLICY.sameDayCutoffTime}) or Midnight Express (${DELIVERY_POLICY.midnightWindow}, order before ${DELIVERY_POLICY.midnightCutoffTime}) delivery across ${DELIVERY_POLICY.serviceAreaLabel}.`;
                  if (rawDesc.length >= 100) return rawDesc;
                  return rawDesc ? `${rawDesc.replace(/\.+$/, '')}. ${studioNote}` : (metaDescription || studioNote);
                })())}</p>
                ${Array.isArray(product.details) && product.details.length > 0 ? `<ul class="list-disc pl-5 mt-3 space-y-1">${product.details.slice(0, 8).map(d => `<li>${escapeHtml(String(d))}</li>`).join('')}</ul>` : ''}
                ${Array.isArray(product.careInstructions) && product.careInstructions.length > 0 ? `<h2 class="text-lg font-bold text-slate-900 mt-4 mb-2">Care Instructions</h2><ul class="list-disc pl-5 space-y-1">${product.careInstructions.slice(0, 6).map(c => `<li>${escapeHtml(String(c))}</li>`).join('')}</ul>` : ''}
              </div>
              <div class="delivery-perks p-4 bg-rose-50 rounded-lg text-sm text-slate-800 mb-6">
                ${productIntent.isPlant
                  ? `<p><strong>✓ Same-Day Plant Delivery in Hyderabad &amp; Near You:</strong> Hand-selected at our Mehdipatnam studio (<a href="/plants">plants in Hyderabad</a>) — order before ${DELIVERY_POLICY.sameDayCutoffTime} for doorstep hand-delivery across <a href="/shop/indoor-plants">Hyderabad</a>, <a href="/flower-delivery-gachibowli">Gachibowli</a>, Jubilee Hills, Banjara Hills, Madhapur, HITEC City, Kondapur &amp; <a href="/flower-delivery-secunderabad">Secunderabad</a>.</p>
                     <p><strong>✓ Explore Plant Collections:</strong> <a href="/plants">All Plants in Hyderabad</a> · <a href="/shop/indoor-plants">Indoor Plants Near Me</a> · <a href="/shop/succulents">Succulents &amp; Jade Plants</a> · <a href="/shop/air-purifying">Air-Purifying Plants</a> · <a href="/shop/live-plants">Buy Live Plants Online</a>.</p>`
                  : `<p><strong>✓ Same-Day Flower Delivery Available:</strong> Handcrafted by your trusted <a href="/">florist in Hyderabad</a> — order before ${DELIVERY_POLICY.sameDayCutoffTime} for doorstep delivery across <a href="/flower-delivery-hyderabad">Hyderabad</a>, <a href="/flower-delivery-gachibowli">Gachibowli (florist in Gachibowli)</a>, Jubilee Hills, Banjara Hills, Madhapur, HITEC City &amp; <a href="/flower-delivery-secunderabad">Secunderabad</a>.</p>
                     <p><strong>✓ Midnight Express Delivery:</strong> ${DELIVERY_POLICY.midnightWindow} (order before ${DELIVERY_POLICY.midnightCutoffTime}) — ₹${DELIVERY_POLICY.midnightFeeInr}.</p>`}
                ${isSympathyProduct || productIntent.isPlant ? '' : '<p><strong>✓ New Year 2027 &amp; Occasion Gifting:</strong> Ideal for <a href="/occasions/new-year">New Year flowers &amp; gifts in Hyderabad</a>, birthdays, anniversaries, and celebrations.</p>'}
                <p><strong>✓ Free First-Order Delivery:</strong> Free delivery on your 1st order; standard &amp; fixed-time slots are ₹${DELIVERY_POLICY.standardAndFixedFeeInr}.</p>
              </div>
              <div class="store-contact text-sm text-slate-600">
                <p>Curated with love by <strong>Spring Blossoms Florist</strong>, Mehdipatnam Studio, Hyderabad.</p>
                <p>${productIntent.isPlant ? 'Need custom planters, plant duos, or gift hampers? Explore <a href="/plants">Plants Online</a> or call our studio:' : 'Need custom flowers? Call our florist studio directly:'} <a href="tel:${PHONE_NUMBER}">${PHONE_NUMBER}</a></p>
              </div>
            </div>
          </article>
          ${relatedSsrProducts.length > 0 ? `
          <section class="mt-10 pt-6 border-t border-slate-200">
            <h2 class="text-xl font-bold text-slate-900 mb-4">You May Also Like</h2>
            <ul class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              ${relatedSsrProducts.map(r => `<li class="p-3 border border-slate-200 rounded-xl"><a href="/product/${escapeHtml(r.id)}" class="font-semibold text-slate-900 hover:text-rose-600">${escapeHtml(r.name)}</a> <span class="text-rose-600 font-bold">₹${Number(r.price || 0)}</span></li>`).join('')}
            </ul>
          </section>` : ''}
        </div>
      `;
    } else {
      pageTitle = '404 - Product Not Found | Spring Blossoms Florist';
      metaDescription = 'The requested flower arrangement or product is currently unavailable or has been removed from our catalog.';
      canonicalUrl = `${SITE_URL}${cleanPath}`;
      isNotFound = true;
      bodyContent = `
        <div class="sbf-crawler-shell p-8 max-w-3xl mx-auto text-center" style="padding: 4rem 1rem; text-align: center; font-family: sans-serif;">
          <h1 style="font-size: 2.5rem; font-weight: 800; color: #0f172a; margin-bottom: 1rem;">Product Not Found (404)</h1>
          <p style="font-size: 1.125rem; color: #475569; margin-bottom: 2rem;">The floral arrangement or product you requested is no longer available in our Hyderabad catalog.</p>
          <p><a href="/shop" style="display: inline-block; background: #e11d48; color: #ffffff; padding: 0.75rem 1.5rem; border-radius: 0.5rem; text-decoration: none; font-weight: 600;">Browse All Available Flowers</a></p>
        </div>
      `;
    }
  }

  // ── 2. HYDERABAD DELIVERY LANDING PAGE ────────────────────────────
  else if (cleanPath === '/flower-delivery-hyderabad') {
    pageTitle = 'Flower Delivery in Hyderabad | Send Flowers, Cakes & Gifts Online | Spring Blossoms Florist';
    metaDescription = 'Best flower delivery in Hyderabad by Spring Blossoms Florist. Send fresh roses, bouquets, birthday flowers, anniversary cakes & combos with same-day and midnight delivery.';
    canonicalUrl = `${SITE_URL}/flower-delivery-hyderabad`;

    const localBusinessSchema = {
      '@context': 'https://schema.org',
      '@type': 'Florist',
      name: BRAND_NAME,
      url: SITE_URL,
      telephone: PHONE_NUMBER,
      address: {
        '@type': 'PostalAddress',
        ...STUDIO_ADDRESS
      },
      geo: {
        '@type': 'GeoCoordinates',
        latitude: 17.395077,
        longitude: 78.433996
      },
      areaServed: {
        '@type': 'City',
        name: 'Hyderabad'
      },
      priceRange: '₹₹'
    };
    structuredData.push(localBusinessSchema);

    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>Flower Delivery in Hyderabad</span>
        </nav>
        <header class="mb-8">
          <h1 class="text-3xl font-extrabold text-slate-900 mb-4">Online Flower Delivery in Hyderabad</h1>
          <p class="text-lg text-slate-700 leading-relaxed">
            Welcome to Spring Blossoms Florist, Hyderabad’s premier local floral studio offering same-day and midnight flower delivery across Banjara Hills, Jubilee Hills, Gachibowli, Madhapur, Hitec City, Kondapur, Mehdipatnam, Kukatpally, Begumpet, and 50+ localities.
          </p>
        </header>
        <section class="mb-8">
          <h2 class="text-2xl font-bold text-slate-800 mb-3">Fresh Flowers for Every Occasion in Hyderabad</h2>
          <p class="text-slate-600 leading-relaxed mb-4">
            Our expert florists assemble handcrafted bouquets daily using Dutch roses, oriental lilies, carnations, orchids, and sunflowers. Pair your floral bouquets with fresh bakery cakes (Dutch Truffle, Red Velvet, Black Forest) and imported chocolates for birthdays, anniversaries, weddings, and congratulations.
          </p>
          <ul class="list-disc pl-5 space-y-2 text-slate-700">
            <li><strong>Free Delivery:</strong> First order free for new customers, plus free delivery on all orders ₹999+.</li>
            <li><strong>Midnight Surprise Delivery:</strong> Scheduled delivery between 11:00 PM and 11:59 PM.</li>
            <li><strong>Same-Day Dispatch:</strong> Order by daytime for fresh delivery in 2-4 hours.</li>
          </ul>
        </section>
        <section class="store-details p-6 bg-slate-50 rounded-2xl border border-slate-200">
          <h3 class="text-xl font-bold text-slate-900 mb-2">Visit Our Hyderabad Studio</h3>
          <p class="text-slate-700 mb-2">${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode}</p>
          <p class="text-slate-700">Phone: <a href="tel:${PHONE_NUMBER}">${PHONE_NUMBER}</a> | Open Mon–Sun 8:00 AM – 11:00 PM</p>
        </section>
      </div>
    `;
  }

  // ── 3. SECUNDERABAD DELIVERY LANDING PAGE ─────────────────────────
  else if (cleanPath === '/flower-delivery-secunderabad') {
    pageTitle = 'Flower Delivery in Secunderabad | Online Flowers & Cakes | Spring Blossoms Florist';
    metaDescription = 'Send fresh flowers, roses, celebration cakes & gift hampers to Secunderabad with Spring Blossoms Florist. Same-day & midnight delivery across all Secunderabad areas.';
    canonicalUrl = `${SITE_URL}/flower-delivery-secunderabad`;

    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>Flower Delivery in Secunderabad</span>
        </nav>
        <header class="mb-8">
          <h1 class="text-3xl font-extrabold text-slate-900 mb-4">Send Fresh Flowers to Secunderabad</h1>
          <p class="text-lg text-slate-700 leading-relaxed">
            Delivering farm-fresh bouquets, birthday cakes, and luxury gift hampers across Begumpet, Secunderabad Station, Bowenpally, Sainikpuri, Marredpally, ECIL, AS Rao Nagar, Neredmet, and surrounding pin codes.
          </p>
        </header>
        <section class="mb-8">
          <h2 class="text-2xl font-bold text-slate-800 mb-3">Fresh Floral Bouquets &amp; Cakes</h2>
          <p class="text-slate-600 leading-relaxed">
            Every arrangement is prepared by our master florists and transported with temperature-conscious handling to preserve peak freshness and vibrant colors.
          </p>
        </section>
      </div>
    `;
  }

  // ── 3.1. LOCALITY FLOWER & CAKE DELIVERY PAGES (18 Flower + 14 Cake) ──
  else if (
    /^\/flower-delivery-[a-z0-9-]+$/.test(cleanPath) ||
    cleanPath === '/cake-delivery-hyderabad' ||
    cleanPath === '/cake-delivery-secunderabad' ||
    /^\/local\/cake-delivery-[a-z0-9-]+$/.test(cleanPath)
  ) {
    const LOCALITY_SSR_META = {
      'mehdipatnam': { name: 'Mehdipatnam', city: 'Hyderabad', pins: ['500006', '500028', '500057'], note: 'Direct dispatch from our physical studio on Rethi Bowli Road, Pillar Number 32, Mehdipatnam.' },
      'banjara-hills': { name: 'Banjara Hills', city: 'Hyderabad', pins: ['500034'], note: 'Luxury rose bouquets, orchids, glass vases, and cakes across Roads 1–14 and hospital corridors.' },
      'jubilee-hills': { name: 'Jubilee Hills', city: 'Hyderabad', pins: ['500033'], note: 'Couture floral arrangements, grand baskets, and midnight celebration cakes across Jubilee Hills.' },
      'gachibowli': { name: 'Gachibowli', city: 'Hyderabad', pins: ['500046'], note: 'Same-day & midnight delivery to Gachibowli gated communities, Telecom Nagar, and HCU campus.' },
      'hitech-city': { name: 'HITEC City', city: 'Hyderabad', pins: ['500081'], note: 'Corporate bouquets, desk plants, and birthday combos across Cyber Towers, Mindspace, and IT parks.' },
      'hitec-city': { name: 'HITEC City', city: 'Hyderabad', pins: ['500081'], note: 'Fresh celebration cakes and flower combos across Cyber Towers, Mindspace, and HITEC City offices.' },
      'madhapur': { name: 'Madhapur', city: 'Hyderabad', pins: ['500081'], note: 'Fresh bouquets, roses, and celebration cakes across Ayyappa Society, Kavuri Hills, and Inorbit corridor.' },
      'kondapur': { name: 'Kondapur', city: 'Hyderabad', pins: ['500084'], note: 'Gated-society bouquets, indoor plants, and birthday cakes across Kondapur, Whitefields, and Kothaguda.' },
      'manikonda': { name: 'Manikonda', city: 'Hyderabad', pins: ['500089', '500104'], note: 'Handcrafted bouquets, housewarming plants, and cakes across Lanco Hills, Chitrapuri Colony, and Alkapoor.' },
      'narsingi': { name: 'Narsingi', city: 'Hyderabad', pins: ['500089'], note: 'Direct western corridor delivery to Narsingi, Puppalaguda, and Manchirevula residential communities.' },
      'attapur': { name: 'Attapur', city: 'Hyderabad', pins: ['500048'], note: 'Fast studio-nearby hand-delivery along PVNR Expressway, Hyderguda, and Upperpally.' },
      'budvel': { name: 'Budvel', city: 'Hyderabad', pins: ['500030'], note: 'Reliable same-day flower and cake delivery across Budvel and Rajendranagar.' },
      'abids': { name: 'Abids', city: 'Hyderabad', pins: ['500001'], note: 'Heritage central Hyderabad delivery across Abids, Nampally, GPO, and Koti.' },
      'tolichowki': { name: 'Tolichowki', city: 'Hyderabad', pins: ['500008'], note: 'Quick nearby dispatch across Tolichowki, Seven Tombs Road, and Golconda.' },
      'malakpet': { name: 'Malakpet', city: 'Hyderabad', pins: ['500036', '500047'], note: 'Same-day flowers, cakes, and gift hampers across Malakpet Colony and Moosarambagh.' },
      'kukatpally': { name: 'Kukatpally', city: 'Hyderabad', pins: ['500072', '500085'], note: 'Birthday bouquets, rose wraps, and celebration cakes across KPHB, JNTU, and Vivekananda Nagar.' },
      'begumpet': { name: 'Begumpet', city: 'Secunderabad', pins: ['500016'], note: 'Executive floral arrangements and cakes across Begumpet, Prakash Nagar, and Greenlands.' },
      'somajiguda': { name: 'Somajiguda', city: 'Hyderabad', pins: ['500082'], note: 'Corporate bouquets, hospital get-well flowers, and glass vases across Somajiguda and Raj Bhavan Road.' },
      'sainikpuri': { name: 'Sainikpuri', city: 'Secunderabad', pins: ['500094', '500103'], note: 'Handcrafted bouquets, orchids, and indoor plants across Sainikpuri, Vayupuri, Defence Colony, and Saket.' },
      'hyderabad': { name: 'Hyderabad', city: 'Telangana', pins: ['500006', '500033', '500034', '500046', '500081', '500084', '500089'], note: 'Fresh celebration cakes and flower-and-cake combos delivered across 94 Hyderabad & Secunderabad PIN codes.' },
      'secunderabad': { name: 'Secunderabad', city: 'Telangana', pins: ['500003', '500011', '500016', '500062', '500094', '500103'], note: 'Fresh celebration cakes and combos delivered across Secunderabad HO, Begumpet, Bowenpally, Sainikpuri, and ECIL.' }
    };

    const isCakeLocality = cleanPath.startsWith('/cake-delivery-') || cleanPath.startsWith('/local/cake-delivery-');
    const rawLocSlug = cleanPath
      .replace(/^\/local\/cake-delivery-/, '')
      .replace(/^\/cake-delivery-/, '')
      .replace(/^\/flower-delivery-/, '');
    const locInfo = LOCALITY_SSR_META[rawLocSlug];

    if (locInfo) {
      canonicalUrl = `${SITE_URL}${cleanPath}`;
      const isGachibowliFlower = !isCakeLocality && rawLocSlug === 'gachibowli';
      pageTitle = isGachibowliFlower
        ? 'Florist in Gachibowli | Same-Day Flower Delivery | SBFlorist'
        : isCakeLocality
          ? `Cake Delivery in ${locInfo.name}, ${locInfo.city} | Same-Day & Midnight | SBFlorist`
          : `Flower Delivery in ${locInfo.name}, ${locInfo.city} | Same-Day & Midnight | SBFlorist`;
      metaDescription = isGachibowliFlower
        ? 'Order from a trusted florist in Gachibowli, Hyderabad. Fresh rose bouquets, cakes & gift combos with same-day & midnight flower delivery across 500046.'
        : isCakeLocality
          ? `Order fresh birthday, anniversary & midnight cakes in ${locInfo.name}, ${locInfo.city} (${locInfo.pins.join(', ')}). Same-day before ${DELIVERY_POLICY.sameDayCutoffTime} & Midnight Express (${DELIVERY_POLICY.midnightWindow}).`
          : `Order fresh flower bouquets, Dutch roses, cakes & indoor plants in ${locInfo.name}, ${locInfo.city} (${locInfo.pins.join(', ')}). Same-day before ${DELIVERY_POLICY.sameDayCutoffTime} & Midnight Express by SBFlorist.`;

      const locH1 = isGachibowliFlower
        ? 'Florist in Gachibowli — Online Flower Delivery'
        : isCakeLocality
          ? `Cake Delivery in ${locInfo.name}, ${locInfo.city}`
          : `Flower Delivery in ${locInfo.name}, ${locInfo.city}`;

      structuredData.push(
        {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: pageTitle,
          description: metaDescription,
          url: canonicalUrl,
          inLanguage: 'en-IN',
          publisher: { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: BRAND_NAME, url: `${SITE_URL}/` }
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
            { '@type': 'ListItem', position: 2, name: isCakeLocality ? 'Cakes' : 'Hyderabad Flower Delivery', item: isCakeLocality ? `${SITE_URL}/cakes` : `${SITE_URL}/flower-delivery-hyderabad` },
            { '@type': 'ListItem', position: 3, name: locH1, item: canonicalUrl }
          ]
        }
      );

      bodyContent = `
        <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
          <nav aria-label="Breadcrumb" class="text-sm mb-4">
            <a href="/">Home</a> &gt; <a href="${isCakeLocality ? '/cakes' : '/flower-delivery-hyderabad'}">${isCakeLocality ? 'Cakes' : 'Hyderabad Delivery'}</a> &gt; <span>${escapeHtml(locH1)}</span>
          </nav>
          <header class="mb-8">
            <h1 class="text-3xl font-extrabold text-slate-900 mb-3">${escapeHtml(locH1)}</h1>
            <p class="text-lg text-slate-700 leading-relaxed">${escapeHtml(locInfo.note)}</p>
            <p class="text-sm text-slate-600 mt-2">Verified Serviceable PIN Codes: <strong>${escapeHtml(locInfo.pins.join(', '))}</strong></p>
          </header>
          <section class="mb-8">
            <h2 class="text-2xl font-bold text-slate-800 mb-3">Delivery Slots &amp; Pricing for ${escapeHtml(locInfo.name)}</h2>
            <ul class="list-disc pl-6 space-y-2 text-slate-700">
              <li><strong>Same-Day Standard (${DELIVERY_POLICY.standardWindow}):</strong> Order before ${DELIVERY_POLICY.sameDayCutoffTime} — ₹${DELIVERY_POLICY.standardAndFixedFeeInr} (free on your 1st order).</li>
              <li><strong>Fixed-Time Slots:</strong> Morning (9 AM–12 PM), Afternoon (1 PM–4 PM), and Evening (5 PM–8 PM) — ₹${DELIVERY_POLICY.standardAndFixedFeeInr}.</li>
              <li><strong>Midnight Express (${DELIVERY_POLICY.midnightWindow}):</strong> Order before ${DELIVERY_POLICY.midnightCutoffTime} — ₹${DELIVERY_POLICY.midnightFeeInr}.</li>
            </ul>
          </section>
          <section class="mb-8">
            <h2 class="text-2xl font-bold text-slate-800 mb-3">Shop Popular Collections</h2>
            <div class="flex flex-wrap gap-3 text-sm font-semibold">
              <a href="/flowers">Buy Flowers Online Hyderabad</a>
              <a href="/shop/flowers">Shop Flower Bouquets Online</a>
              <a href="/roses">Rose Bouquets</a>
              <a href="/cakes">Celebration Cakes</a>
              <a href="/combos">Flower &amp; Cake Combos</a>
              <a href="/plants">Indoor Plants</a>
            </div>
          </section>
          <footer class="pt-4 border-t border-slate-200 text-sm text-slate-600">
            <p><strong>${BRAND_NAME}</strong> — ${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode} | Phone: <a href="tel:${PHONE_NUMBER}">${BUSINESS_NAP.phoneDisplay}</a></p>
          </footer>
        </div>
      `;
    }
  }

  // ── 3.5. DEDICATED FAQ PAGE ────────────────────────────────────────
  else if (cleanPath === '/faq') {
    pageTitle = 'FAQs | Flower, Cake & Gift Delivery in Hyderabad | SB Florist';
    metaDescription = 'Find answers about flower delivery in Hyderabad and Secunderabad, bouquets, cakes, gift combos, order tracking, payments, cancellations and refunds at Spring Blossoms Florist.';
    canonicalUrl = `${SITE_URL}/faq`;

    const prisma = require('../config/prisma');
    let faqsList = [];
    try {
      faqsList = await prisma.faq.findMany({
        where: { isPublished: true },
        include: { category: true },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
        take: 50
      });
    } catch (e) {
      console.warn('FAQ crawler fetch fallback:', e.message);
    }

    const faqSchema = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqsList.slice(0, 30).map(f => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: f.answer.replace(/<[^>]+>/g, ' ')
        }
      }))
    };

    const breadcrumbSchema = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Frequently Asked Questions', item: canonicalUrl }
      ]
    };

    structuredData.push(faqSchema, breadcrumbSchema);

    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>Frequently Asked Questions</span>
        </nav>
        <header class="mb-8">
          <h1 class="text-3xl font-extrabold text-slate-900 mb-3">Frequently Asked Questions — Spring Blossoms Florist</h1>
          <p class="text-lg text-slate-700 leading-relaxed">
            Everything you need to know about ordering flowers, cakes, and gifts with Spring Blossoms Florist in Hyderabad &amp; Secunderabad.
          </p>
        </header>
        <section class="faqs-list space-y-6">
          ${faqsList.map(f => `
            <article class="faq-item border-b border-slate-200 pb-4">
              <h2 class="text-xl font-bold text-slate-900 mb-2">${escapeHtml(f.question)}</h2>
              <div class="text-slate-700 leading-relaxed">${f.answer}</div>
            </article>
          `).join('')}
        </section>
        <section class="support-contact mt-10 p-6 bg-slate-50 rounded-2xl border border-slate-200">
          <h2 class="text-xl font-bold text-slate-900 mb-2">Need Immediate Support?</h2>
          <p class="text-slate-700 mb-1">WhatsApp &amp; Phone: <a href="tel:${PHONE_NUMBER}">${PHONE_NUMBER}</a></p>
          <p class="text-slate-700 mb-1">Email: <a href="mailto:contact@sbflorist.in">contact@sbflorist.in</a></p>
          <p class="text-slate-700">Studio: ${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode}</p>
        </section>
      </div>
    `;
  }

  // ── 3.7. DEDICATED VALENTINE'S DAY & VALENTINE'S WEEK LANDING PAGE ──
  else if (cleanPath === '/valentine-special' || cleanPath === '/valentine-shop') {
    pageTitle = 'Valentine\'s Day Gifts & Flowers Online | SBFlorist Hyderabad';
    metaDescription = 'Celebrate love with romantic rose bouquets, beautiful flowers, cakes and Valentine\'s Day gift combos from Spring Blossoms Florist. Explore Valentine\'s gifts online.';
    canonicalUrl = `${SITE_URL}${cleanPath}`;
    ogType = 'website';
    ogImage = `${SITE_URL}/images/hero-flower-shop.jpg`;

    const valDays = getValentineWeekCalendar();

    const breadcrumbSchema = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Valentine\'s Day Gifts', item: canonicalUrl }
      ]
    };

    const eventSchema = {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: 'Valentine\'s Week Celebrations Hyderabad',
      startDate: `${valDays[0]?.year}-02-07T00:00:00+05:30`,
      endDate: `${valDays[0]?.year}-02-14T23:59:59+05:30`,
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
      location: {
        '@type': 'VirtualLocation',
        url: canonicalUrl
      },
      organizer: {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: BRAND_NAME,
        url: SITE_URL
      },
      description: metaDescription
    };

    structuredData.push(breadcrumbSchema, eventSchema);

    // Fetch sample Valentine's products for crawlable links
    let valProducts = [];
    try {
      valProducts = await Product.find({
        hidden: { $ne: true },
        $or: [
          { isValentineProduct: true },
          { category: 'Roses' },
          { category: 'Combos' }
        ]
      }).limit(8);
    } catch (e) {}

    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-6xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>Valentine's Day Gifts</span>
        </nav>

        <header class="mb-10 text-center max-w-4xl mx-auto">
          <h1 class="text-3xl sm:text-4xl md:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-4">
            Valentine's Day Gifts
          </h1>
          <p class="text-lg text-slate-700 leading-relaxed mb-6">
            ${escapeHtml(metaDescription)} Handcrafted by expert florists in Hyderabad with midnight delivery and same-day doorstep dispatch.
          </p>
          <div class="flex flex-wrap justify-center gap-3">
            <a href="/valentine-shop" class="px-5 py-2.5 bg-rose-600 text-white rounded-xl font-bold shadow-md hover:bg-rose-700 text-sm">Shop Valentine's Gifts</a>
            <a href="/roses" class="px-5 py-2.5 bg-white text-slate-800 border border-slate-300 rounded-xl font-semibold hover:bg-slate-50 text-sm">Red Roses</a>
            <a href="/combos" class="px-5 py-2.5 bg-white text-slate-800 border border-slate-300 rounded-xl font-semibold hover:bg-slate-50 text-sm">Flower &amp; Cake Combos</a>
          </div>
        </header>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-3">Explore Valentine's Day Gifts to Make Every Moment Special</h2>
          <p class="text-slate-700 leading-relaxed">
            From the opening whispers of Rose Day to the grand romantic crescendo on Valentine's Day, Spring Blossoms Florist brings you an exquisite selection of fresh-cut Dutch red roses, heart-shaped chocolate truffle cakes, cuddly teddy bears, and personalized keepsake greeting cards delivered across Hyderabad.
          </p>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-6">Find the Perfect Valentine's Gift for Your Loved One</h2>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div class="p-5 bg-rose-50/60 rounded-2xl border border-rose-100">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Valentine's Day Gifts for Girlfriend</h3>
              <p class="text-sm text-slate-600 leading-relaxed">Express your devotion with elegant blush pink roses, heart-shaped Red Velvet cakes, and sweet Ferrero Rocher gift boxes handcrafted with romantic flair.</p>
            </div>
            <div class="p-5 bg-rose-50/60 rounded-2xl border border-rose-100">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Valentine's Day Gifts for Boyfriend</h3>
              <p class="text-sm text-slate-600 leading-relaxed">Surprise him with sleek chocolate bouquets, premium flower arrangements, and custom personalized message cards delivered directly to his office or doorstep.</p>
            </div>
            <div class="p-5 bg-rose-50/60 rounded-2xl border border-rose-100">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Valentine's Day Gifts for Wife</h3>
              <p class="text-sm text-slate-600 leading-relaxed">Honor years of cherished love with magnificent 50 or 100 long-stem red roses, artisanal cakes, and luxury celebration hampers designed to sweep her off her feet.</p>
            </div>
            <div class="p-5 bg-rose-50/60 rounded-2xl border border-rose-100">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Valentine's Day Gifts for Husband</h3>
              <p class="text-sm text-slate-600 leading-relaxed">Thoughtful combos featuring gourmet treats, fresh seasonal blooms, and meaningful greeting notes for midnight surprise moments.</p>
            </div>
            <div class="p-5 bg-rose-50/60 rounded-2xl border border-rose-100 col-span-1 md:col-span-2">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Romantic Gifts for Couples</h3>
              <p class="text-sm text-slate-600 leading-relaxed">Celebrate shared memories with paired rose and cake hampers, luxury flower baskets, and anniversary-valentine fusion arrangements crafted for couples in Hyderabad.</p>
            </div>
          </div>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-6">Beautiful Valentine's Day Flowers and Rose Bouquets</h2>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Red Rose Bouquets</h3>
              <p class="text-sm text-slate-600 leading-relaxed mb-3">Classic Dutch red roses wrapped in signature luxury paper with fresh gypsophila (baby's breath).</p>
              <a href="/roses?color=red" class="text-rose-600 font-semibold text-xs hover:underline">Explore Red Roses &rarr;</a>
            </div>
            <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Premium Valentine's Flower Arrangements</h3>
              <p class="text-sm text-slate-600 leading-relaxed mb-3">Heart-shaped floral boxes, cascading oriental lilies, and exotic orchid centerpieces.</p>
              <a href="/bouquets" class="text-rose-600 font-semibold text-xs hover:underline">Explore Premium Arrangements &rarr;</a>
            </div>
            <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
              <h3 class="text-lg font-bold text-slate-900 mb-2">Romantic Flower and Cake Combos</h3>
              <p class="text-sm text-slate-600 leading-relaxed mb-3">Pair fresh velvety roses with rich Dutch Truffle, Black Forest, or Red Velvet heart cakes.</p>
              <a href="/combos" class="text-rose-600 font-semibold text-xs hover:underline">Explore Combos &rarr;</a>
            </div>
          </div>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-6">More Ways to Celebrate Valentine's Day</h2>
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <h3 class="text-sm font-bold text-slate-900 mb-1">Valentine's Day Cakes</h3>
              <p class="text-xs text-slate-600">Fresh artisanal bakery cakes.</p>
            </div>
            <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <h3 class="text-sm font-bold text-slate-900 mb-1">Chocolates &amp; Sweet Surprises</h3>
              <p class="text-xs text-slate-600">Gourmet chocolate boxes.</p>
            </div>
            <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <h3 class="text-sm font-bold text-slate-900 mb-1">Valentine's Gift Hampers</h3>
              <p class="text-xs text-slate-600">Luxury bundled hampers.</p>
            </div>
            <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <h3 class="text-sm font-bold text-slate-900 mb-1">Teddy Bears &amp; Romance</h3>
              <p class="text-xs text-slate-600">Cuddly plush keepsakes.</p>
            </div>
            <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center">
              <h3 class="text-sm font-bold text-slate-900 mb-1">Personalised Gifts</h3>
              <p class="text-xs text-slate-600">Custom embossed cards.</p>
            </div>
          </div>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-6">Valentine's Week Gift Ideas (${valDays[0]?.year})</h2>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${valDays.map(day => `
              <article class="p-4 bg-white rounded-xl border border-slate-200 shadow-xs">
                <div class="flex items-center gap-2 mb-1">
                  <span class="text-xl">${day.icon}</span>
                  <h3 class="font-bold text-slate-900 text-base">${escapeHtml(day.heading)}</h3>
                </div>
                <p class="text-xs font-semibold text-rose-600 mb-2">${day.formattedDate} — Target Keyword: ${escapeHtml(day.keyword)}</p>
                <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(day.description)}</p>
              </article>
            `).join('')}
          </div>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-4">Send Valentine's Day Flowers and Gifts in Hyderabad</h2>
          <p class="text-slate-700 leading-relaxed mb-4">
            Spring Blossoms Florist offers express doorstep delivery across all Hyderabad and Secunderabad pin codes, including Banjara Hills, Jubilee Hills, Gachibowli, Madhapur, Hitec City, Kondapur, Mehdipatnam, Begumpet, and Kukatpally. Choose our famous Midnight Surprise slot (11:00 PM – 11:59 PM) for romantic surprises that arrive right as Valentine's Day begins.
          </p>
        </section>

        <section class="mb-12 p-6 bg-rose-50/50 rounded-2xl border border-rose-100">
          <h2 class="text-2xl font-bold text-slate-900 mb-4">Why Choose Spring Blossoms Florist for Valentine's Day?</h2>
          <ul class="list-disc pl-5 space-y-2 text-slate-700 text-sm">
            <li><strong>Farm-Fresh Guarantee:</strong> Hand-inspected Dutch and Indian roses cut daily for maximum vase life.</li>
            <li><strong>Punctual Midnight &amp; Same-Day Slots:</strong> Strict delivery scheduling to make your romantic gesture flawless.</li>
            <li><strong>Local Hyderabad Florist Studio:</strong> Genuine physical studio at Mehdipatnam with master florists who assemble every bouquet by hand.</li>
            <li><strong>Complimentary Keepsake Card:</strong> Add a personalized message printed on luxury embossed keepsake card stock.</li>
          </ul>
        </section>

        <section class="mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-4">Frequently Asked Questions About Valentine's Day Gifts</h2>
          <div class="space-y-4">
            <div class="p-4 bg-white border border-slate-200 rounded-xl">
              <h3 class="font-bold text-slate-900 text-sm mb-1">Can I book midnight delivery for Valentine's Day in Hyderabad?</h3>
              <p class="text-xs text-slate-600">Yes! We offer a dedicated 11:00 PM to 11:59 PM midnight delivery slot across Hyderabad and Secunderabad. We recommend booking in advance as slots are limited during Valentine's Week.</p>
            </div>
            <div class="p-4 bg-white border border-slate-200 rounded-xl">
              <h3 class="font-bold text-slate-900 text-sm mb-1">Can I send gifts for all 7 days of Valentine's Week?</h3>
              <p class="text-xs text-slate-600">Absolutely. You can schedule daily surprises starting from Rose Day (Feb 7) all the way through Valentine's Day (Feb 14) with custom flowers, chocolates, and cakes for each day.</p>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  // ── 3.8. CORE STATIC & POLICY PAGES (so SSR never falls back to homepage) ──
  else if (['/shop', '/about', '/contact', '/shipping', '/refund-policy', '/cancellation-policy', '/privacy', '/terms'].includes(cleanPath)) {
    const STATIC_SSR_CONTENT = {
      '/shop': {
        title: 'Shop Flowers, Bouquets, Cakes & Gifts Online | Spring Blossoms Florist',
        description: 'Shop fresh flowers, handcrafted bouquets, celebration cakes, indoor plants, chocolates, and gift combos online at Spring Blossoms Florist in Hyderabad.',
        h1: 'Shop Flowers, Bouquets, Cakes & Gifts Online',
        body: 'Browse our complete Hyderabad catalog of Dutch rose bouquets, fragrant oriental lilies, orchids, tulips, freshly baked celebration cakes, indoor & outdoor live plants, chocolates, and curated gift combos with same-day and midnight delivery.'
      },
      '/about': {
        title: 'About Spring Blossoms Florist | Trusted Hyderabad Florist Since 2006',
        description: 'Learn about Spring Blossoms Florist in Mehdipatnam, Hyderabad—our floral craftsmanship since 2006, values, and same-day flower, cake, and plant delivery.',
        h1: 'About Spring Blossoms Florist',
        body: 'Founded in Hyderabad in 2006, Spring Blossoms Florist operates our floral design studio at Rethi Bowli Road, Mehdipatnam (500006). Our florists handcraft every rose bouquet, orchid arrangement, floral basket, and plant hamper fresh to order.'
      },
      '/contact': {
        title: 'Contact Spring Blossoms Florist | Mehdipatnam, Hyderabad',
        description: 'Contact Spring Blossoms Florist in Hyderabad for custom bouquets, event florals, cake combos, plant gifts, and order support. Call +91 99496 83222.',
        h1: 'Contact Spring Blossoms Florist',
        body: `Reach our Mehdipatnam, Hyderabad studio directly at ${PHONE_NUMBER} or email contact@sbflorist.in. Studio address: ${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode}. Open daily 8:00 AM – 11:00 PM.`
      },
      '/shipping': {
        title: 'Flower & Gift Delivery Information | Spring Blossoms Florist',
        description: 'Read our Hyderabad & Secunderabad flower, cake, and plant delivery policy, including same-day slots, midnight delivery, free delivery on ₹999+, and handling guidelines.',
        h1: 'Flower & Gift Delivery Information',
        body: 'Spring Blossoms Florist provides hand-delivered same-day standard delivery (order before 8:00 PM IST), fixed-time slots, and midnight surprise delivery (11:00 PM – 11:59 PM) across Hyderabad and Secunderabad. First order and orders ₹999+ enjoy free standard delivery.'
      },
      '/refund-policy': {
        title: 'Refund Policy | Spring Blossoms Florist',
        description: 'Review the Refund Policy of Spring Blossoms Florist, including eligibility, timelines, and resolution steps for flower, cake, plant, and gift orders.',
        h1: 'Refund Policy',
        body: 'Because fresh flowers, cakes, and live plants are perishable handcrafted goods, please report any quality or transit issue within 24 hours of delivery with photos to +91 99496 83222 or contact@sbflorist.in for prompt replacement or approved refund processing.'
      },
      '/cancellation-policy': {
        title: 'Cancellation Policy | Spring Blossoms Florist',
        description: 'Read the Cancellation Policy for flower bouquets, cakes, plants, and gift orders placed with Spring Blossoms Florist in Hyderabad.',
        h1: 'Cancellation Policy',
        body: 'Orders may be cancelled prior to floral preparation or dispatch by contacting our Hyderabad studio at +91 99496 83222. Customised orders or orders already dispatched for delivery cannot be cancelled.'
      },
      '/privacy': {
        title: 'Privacy Policy | Spring Blossoms Florist',
        description: 'Read the Privacy Policy of Spring Blossoms Florist detailing how customer order, delivery address, and Razorpay payment information is protected.',
        h1: 'Privacy Policy',
        body: 'Spring Blossoms Florist collects only the contact, recipient address, and order details necessary to fulfil your flower, cake, and gift deliveries securely. Payments are processed over SSL via Razorpay; we never store raw card credentials.'
      },
      '/terms': {
        title: 'Terms & Conditions | Spring Blossoms Florist',
        description: 'Review the Terms and Conditions for ordering flowers, celebration cakes, live plants, and gifts online at sbflorist.in.',
        h1: 'Terms & Conditions',
        body: 'By placing an order on sbflorist.in, you agree to our delivery attempt terms, seasonal bloom substitution guidelines, and Hyderabad & Secunderabad serviceability terms.'
      }
    };
    const info = STATIC_SSR_CONTENT[cleanPath];
    pageTitle = info.title;
    metaDescription = info.description;
    canonicalUrl = `${SITE_URL}${cleanPath}`;
    structuredData.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: info.h1, item: canonicalUrl }
      ]
    });
    let shopCatalogProducts = [];
    if (cleanPath === '/shop') {
      try {
        const prisma = require('../config/prisma');
        shopCatalogProducts = await prisma.product.findMany({
          where: { isVisible: true, approvalStatus: 'approved' },
          select: { id: true, name: true, price: true },
          orderBy: { createdAt: 'desc' }
        });
      } catch (e) {}
    }

    bodyContent = `
      <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>${escapeHtml(info.h1)}</span>
        </nav>
        <h1 class="text-3xl font-extrabold text-slate-900 mb-4">${escapeHtml(info.h1)}</h1>
        <p class="text-base text-slate-700 leading-relaxed mb-6">${escapeHtml(info.body)}</p>
        <nav aria-label="Quick Links" class="flex flex-wrap gap-3 text-sm font-semibold mb-8">
          <a href="/shop">Shop All Flowers</a>
          <a href="/flowers">Fresh Flowers</a>
          <a href="/roses">Rose Bouquets</a>
          <a href="/baskets">Gift Baskets</a>
          <a href="/chocolate-baskets">Chocolate Baskets</a>
          <a href="/shop/chocolates">Chocolates</a>
          <a href="/premium-chocolates">Premium Chocolates</a>
          <a href="/cakes">Cakes</a>
          <a href="/combos">Combos</a>
          <a href="/combo-packs">Combo Packs</a>
          <a href="/anniversary-gifts">Anniversary Gifts</a>
          <a href="/love-arrangements">Love Arrangements</a>
          <a href="/kids-birthday">Kids Birthday</a>
          <a href="/party-arrangements">Party Arrangements</a>
          <a href="/valentine-shop">Valentine&apos;s Shop</a>
          <a href="/plants">Buy Plants Online</a>
          <a href="/flower-delivery-hyderabad">Hyderabad Delivery</a>
          <a href="/flower-delivery-secunderabad">Secunderabad Delivery</a>
          <a href="/sitemap">Sitemap</a>
        </nav>
        ${shopCatalogProducts.length > 0 ? `
        <section class="catalog-products mt-6">
          <h2 class="text-2xl font-bold text-slate-900 mb-4">Complete Hyderabad Floral &amp; Gift Catalog (${shopCatalogProducts.length})</h2>
          <ul class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            ${shopCatalogProducts.map(p => `<li class="p-3 border border-slate-200 rounded-xl"><a href="/product/${escapeHtml(p.id)}" class="font-semibold text-slate-900 hover:text-rose-600">${escapeHtml(p.name)}</a> <span class="text-rose-600 font-bold">₹${Number(p.price || 0)}</span></li>`).join('')}
          </ul>
        </section>` : ''}
      </div>
    `;
  }

  // ── 4. CATEGORY / COLLECTION PAGE ────────────────────────────────
  else if (cleanPath.startsWith('/shop') || cleanPath.startsWith('/occasions') || cleanPath === '/cakes' || cleanPath === '/combos' || cleanPath === '/plants' || cleanPath.length > 1) {
    const segments = cleanPath.split('/').filter(Boolean);
    const candidateSlug = segments[segments.length - 1];

    const PLANT_SSR_CONFIGS = {
      'plants': {
        title: 'Plants in Hyderabad | Indoor Plants Near Me | SBFlorist',
        description: 'Buy indoor plants in Hyderabad with same-day delivery near you. Shop ZZ plants, snake plants, bonsai, succulents & ceramic planters at Spring Blossoms Florist.',
        h1: 'Indoor Plants & Planters in Hyderabad',
        canonicalPath: '/plants',
        name: 'Plants in Hyderabad',
        h2s: [
          { h2: 'Buy Indoor Plants in Hyderabad Near You', body: 'Discover fresh ZZ plants, variegated snake plants, glossy peperomia, bonsai ficus, and jade succulents styled in decorative ceramic planters at Spring Blossoms Florist.' },
          { h2: 'Same-Day Plant Delivery Across Hyderabad & Secunderabad', body: 'Hand-selected at our Mehdipatnam studio (PIN 500006) and delivered upright across Gachibowli, Jubilee Hills, Banjara Hills, Madhapur, HITEC City, Kondapur, and Secunderabad for orders placed before 8:00 PM IST.' },
          { h2: 'ZZ Plants, Snake Plants, Bonsai Ficus & Succulents', body: 'Explore easy-care indoor plants for homes, office desks, birthdays, and housewarmings—from low-maintenance ZZ plants and air-purifying snake plants to illustrated ceramic bonsai planters.' },
          { h2: 'Why Choose Spring Blossoms Florist for Plants Near Me', body: 'Local studio conditioning ensures healthy foliage and roots without multi-day courier transit stress, with free first-order delivery and ₹150 standard Hyderabad delivery.' }
        ]
      },
      'indoor-plants': {
        title: 'Indoor Plants in Hyderabad | Plants Near Me | SBFlorist',
        description: 'Buy indoor plants in Hyderabad with same-day delivery near you. Explore ZZ plants, snake plants, peperomia, bonsai & ceramic planters at Spring Blossoms Florist.',
        h1: 'Indoor Plants in Hyderabad',
        canonicalPath: '/shop/indoor-plants',
        name: 'Indoor Plants',
        h2s: [
          { h2: 'Low-Maintenance Indoor Plants for Homes & Offices in Hyderabad', body: 'Choose hardy ZZ plants, snake plants, glossy peperomia, bonsai ficus, and jade succulents curated for Hyderabad homes and office desks.' },
          { h2: 'Same-Day Indoor Plant Delivery Near You', body: 'Hand-delivered fresh from our Mehdipatnam studio across Gachibowli, Jubilee Hills, Banjara Hills, Madhapur, HITEC City, and Secunderabad.' }
        ]
      },
      'outdoor-plants': {
        title: 'Outdoor Plants in Hyderabad | Balcony Plants | SBFlorist',
        description: 'Buy outdoor & balcony plants in Hyderabad with same-day delivery near you. Nursery-fresh green foliage & planters delivered across Hyderabad & Secunderabad.',
        h1: 'Outdoor Plants in Hyderabad',
        canonicalPath: '/shop/outdoor-plants',
        name: 'Outdoor Plants',
        h2s: [
          { h2: 'Sun-Friendly Outdoor Plants for Hyderabad Balconies & Gardens', body: 'Nursery-acclimated outdoor green plants suited for sunlit Hyderabad balconies, verandahs, and patios.' },
          { h2: 'Caring for Outdoor Plants in Hyderabad Climate', body: 'Use well-draining planters and regular morning watering to keep balcony and garden foliage thriving.' }
        ]
      },
      'garden-plants': {
        title: 'Garden Plants in Hyderabad | Plants Near Me | SBFlorist',
        description: 'Shop outdoor and garden plants online in Hyderabad at Spring Blossoms Florist. Fresh green plants for balconies, terraces, and home gardens near you.',
        h1: 'Outdoor & Garden Plants in Hyderabad',
        canonicalPath: '/shop/outdoor-plants',
        name: 'Garden Plants',
        h2s: [
          { h2: 'Garden & Balcony Plants Delivered Fresh in Hyderabad', body: 'Fresh outdoor and garden green plants delivered across Hyderabad and Secunderabad.' }
        ]
      },
      'live-plants': {
        title: 'Buy Live Plants Online in Hyderabad | Plant Shop Near Me',
        description: 'Buy live plants online in Hyderabad with same-day delivery near you. Shop fresh ZZ plants, snake plants, bonsai ficus & potted succulents at SBFlorist.',
        h1: 'Buy Live Plants Online in Hyderabad',
        canonicalPath: '/shop/live-plants',
        name: 'Live Plants',
        h2s: [
          { h2: 'Fresh Live Plants Delivered Across Hyderabad & Near You', body: 'Every potted live plant is hydrated, groomed, and hand-delivered across Hyderabad, Gachibowli, and Secunderabad.' },
          { h2: 'Why Order Online Plants from Spring Blossoms Florist?', body: 'Local Mehdipatnam studio preparation avoids courier stress so fresh plants arrive upright and gift-ready.' }
        ]
      },
      'succulents': {
        title: 'Succulent & Jade Plants in Hyderabad | SBFlorist',
        description: 'Buy jade & succulent plants in Hyderabad with same-day delivery near you. Compact ceramic desk planters ideal for birthdays, offices & housewarming gifts.',
        h1: 'Succulent & Jade Plants in Hyderabad',
        canonicalPath: '/shop/succulents',
        name: 'Succulents & Jade Plants',
        h2s: [
          { h2: 'Jade Plants & Tabletop Succulents for Gifting in Hyderabad', body: 'Compact jade plants and easy-care succulents in ceramic planters for desks, birthdays, and housewarmings across Hyderabad.' }
        ]
      },
      'air-purifying': {
        title: 'Air-Purifying Plants in Hyderabad | Indoor Plants | SBFlorist',
        description: 'Buy air-purifying indoor plants in Hyderabad with same-day delivery near you. Shop snake plants, ZZ plants, bonsai ficus & peperomia at Spring Blossoms Florist.',
        h1: 'Air-Purifying Indoor Plants in Hyderabad',
        canonicalPath: '/shop/air-purifying',
        name: 'Air-Purifying Plants',
        h2s: [
          { h2: 'Popular Air-Purifying Plants for Hyderabad Bedrooms & Offices', body: 'Discover variegated snake plants, glossy ZZ plants, bonsai ficus, and peperomia styled in contemporary ceramic planters.' }
        ]
      }
    };

    const plantSsr = PLANT_SSR_CONFIGS[candidateSlug];

    let category = null;
    let occasion = null;
    try {
      category = await Category.findOne({
        $or: [
          { slug: candidateSlug },
          { categoryUrl: cleanPath },
          { categoryUrl: `/${candidateSlug}` }
        ]
      });
      if (!category) {
        occasion = await Occasion.findOne({ slug: candidateSlug });
      }
    } catch (e) {}

    if (plantSsr || category || occasion) {
      const entityName = plantSsr ? plantSsr.name : (category ? category.name : occasion.name);
      const entityDesc = plantSsr
        ? plantSsr.description
        : ((category ? (category.metaDescription || category.description) : occasion.description) ||
          `Explore handcrafted ${entityName} floral arrangements, bouquets, and gift sets from Spring Blossoms Florist in Hyderabad.`);

      const categoryH1Map = {
        'bouquets': 'Flower Bouquets in Hyderabad',
        'roses': 'Rose Bouquets in Hyderabad',
        'cakes': 'Cakes in Hyderabad for Every Celebration',
        'combos': 'Flower and Cake Combos in Hyderabad',
        'cake-flower-combos': 'Flower and Cake Combos in Hyderabad',
        'sunflowers': 'Sunflower Bouquets',
        'lilies': 'Lily Flowers and Bouquets',
        'flower-baskets': 'Flower Baskets for Special Occasions',
        'baskets': 'Flower Baskets for Special Occasions',
        'hydrangea': 'Hydrangea Flower Bouquets in Hyderabad',
        'plants': 'Buy Plants Online in Hyderabad',
        'indoor-plants': 'Indoor Plants Online in Hyderabad',
        'outdoor-plants': 'Outdoor Plants Online in Hyderabad',
        'live-plants': 'Buy Live Plants Online in Hyderabad'
      };
      const isShopFlowersPath = cleanPath === '/shop/flowers';
      const isFlowersHubPath = cleanPath === '/flowers';
      const pageH1 = plantSsr
        ? plantSsr.h1
        : isShopFlowersPath
          ? 'Shop Flower Bouquets Online'
          : isFlowersHubPath
            ? 'Buy Flowers Online in Hyderabad'
            : (categoryH1Map[candidateSlug] || `${entityName} in Hyderabad`);

      pageTitle = plantSsr
        ? plantSsr.title
        : isShopFlowersPath
          ? 'Flower Bouquets Online | Shop Fresh Roses & Blooms | SBFlorist'
          : isFlowersHubPath
            ? 'Buy Flowers Online Hyderabad | Fresh Bouquets | SBFlorist'
            : ((category && (category.metaTitle || category.seoTitle))
              ? (category.metaTitle || category.seoTitle)
              : `${entityName} Delivery in Hyderabad | Spring Blossoms Florist`);
      metaDescription = plantSsr
        ? plantSsr.description
        : isShopFlowersPath
          ? 'Filter and shop fresh flower bouquets online from Spring Blossoms Florist with live INR pricing and same-day delivery across Hyderabad & Secunderabad.'
          : isFlowersHubPath
            ? 'Buy flowers online in Hyderabad from Spring Blossoms Florist. Fresh Dutch roses, lilies, orchids & bouquets with same-day & midnight delivery.'
            : ((category && (category.metaDescription || category.seoDescription))
              ? (category.metaDescription || category.seoDescription)
              : entityDesc);
      canonicalUrl = plantSsr ? `${SITE_URL}${plantSsr.canonicalPath}` : `${SITE_URL}${cleanPath}`;

      const breadcrumbList = [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: `${SITE_URL}/shop` }
      ];
      if (plantSsr && candidateSlug !== 'plants') {
        breadcrumbList.push({ '@type': 'ListItem', position: 3, name: 'Plants', item: `${SITE_URL}/plants` });
        breadcrumbList.push({ '@type': 'ListItem', position: 4, name: entityName, item: canonicalUrl });
      } else {
        breadcrumbList.push({ '@type': 'ListItem', position: 3, name: entityName, item: canonicalUrl });
      }

      const breadcrumbSchema = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbList
      };
      structuredData.push(breadcrumbSchema);

      // Fetch sample products for this category to render crawlable links & ItemList JSON-LD
      let products = [];
      try {
        const prisma = require('../config/prisma');
        if (plantSsr) {
          const allPlantRows = await prisma.product.findMany({
            where: {
              isVisible: true,
              approvalStatus: 'approved',
              categories: {
                some: {
                  category: {
                    slug: {
                      in: ['plants', 'indoor-plants', 'outdoor-plants', 'garden-plants', 'live-plants', 'succulents', 'air-purifying']
                    }
                  }
                }
              }
            },
            select: {
              id: true,
              name: true,
              slug: true,
              description: true,
              price: true,
              images: {
                select: { url: true },
                orderBy: { isPrimary: 'desc' },
                take: 1
              }
            },
            orderBy: { createdAt: 'desc' },
            take: 120
          });

          const matchesPlantSubcat = (row) => {
            const hay = `${row.name || ''} ${row.description || ''}`.toLowerCase();
            if (candidateSlug === 'succulents') return /succulent|jade|cactus|aloe/i.test(hay);
            if (candidateSlug === 'air-purifying') return /snake|zz\s*plant|ficus|bonsai|peace\s*lily|money\s*plant|peperomia|aglaonema/i.test(hay);
            if (candidateSlug === 'outdoor-plants' || candidateSlug === 'garden-plants') return /outdoor|garden|geranium|bonsai|ficus|foliage/i.test(hay);
            return true;
          };

          const matchedRows = allPlantRows.filter(matchesPlantSubcat);
          const finalRows = matchedRows.length > 0 ? matchedRows : allPlantRows;
          products = finalRows.map(r => ({
            _id: r.id,
            slug: r.slug,
            title: r.name,
            price: Number(r.price || 0),
            images: r.images.map(img => img.url)
          }));
        } else if (occasion || cleanPath.startsWith('/occasions/')) {
          const { scoreCuratedOccasionMatch } = require('../utils/occasionMatcher');
          const allCatalogRows = await prisma.product.findMany({
            where: { isVisible: true, approvalStatus: 'approved' },
            select: {
              id: true,
              name: true,
              slug: true,
              price: true,
              isFeatured: true,
              images: {
                select: { url: true },
                orderBy: { isPrimary: 'desc' },
                take: 1
              },
              categories: {
                select: { category: { select: { name: true, slug: true } } }
              },
              occasions: {
                select: { occasion: { select: { name: true, slug: true } } }
              }
            },
            orderBy: { createdAt: 'desc' },
            take: 300
          });

          const scored = [];
          for (const r of allCatalogRows) {
            const catSlugs = (r.categories || []).map((c) => c.category?.slug || '').filter(Boolean);
            const occSlugs = (r.occasions || []).map((o) => o.occasion?.slug || '').filter(Boolean);
            const directMatch = occSlugs.some((s) => s.toLowerCase() === candidateSlug.toLowerCase());
            const score = directMatch
              ? 120
              : scoreCuratedOccasionMatch(
                  {
                    title: r.name,
                    name: r.name,
                    category: catSlugs[0] || '',
                    categories: catSlugs,
                    occasions: occSlugs,
                    price: Number(r.price || 0)
                  },
                  candidateSlug
                );
            if (score > 0) {
              scored.push({ row: r, score });
            }
          }
          scored.sort((a, b) => b.score - a.score || (b.row.isFeatured ? 1 : 0) - (a.row.isFeatured ? 1 : 0));
          products = scored.slice(0, 36).map(({ row: r }) => ({
            _id: r.id,
            slug: r.slug,
            title: r.name,
            price: Number(r.price || 0),
            images: r.images.map(img => img.url)
          }));
        } else {
          const rows = await prisma.product.findMany({
            where: {
              isVisible: true,
              approvalStatus: 'approved',
              categories: {
                some: {
                  category: {
                    OR: [
                      ...(category && (category._id || category.id) ? [{ id: category._id || category.id }] : []),
                      { slug: { equals: candidateSlug, mode: 'insensitive' } },
                      { name: { equals: entityName, mode: 'insensitive' } }
                    ]
                  }
                }
              }
            },
            select: {
              id: true,
              name: true,
              slug: true,
              price: true,
              images: {
                select: { url: true },
                orderBy: { isPrimary: 'desc' },
                take: 1
              }
            },
            orderBy: { createdAt: 'desc' },
            take: 120
          });
          products = rows.map(r => ({
            _id: r.id,
            slug: r.slug,
            title: r.name,
            price: Number(r.price || 0),
            images: r.images.map(img => img.url)
          }));
        }
      } catch (e) {}

      if (products.length > 0) {
        structuredData.push({
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: pageH1,
          url: canonicalUrl,
          numberOfItems: products.length,
          itemListElement: products.map((p, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            url: `${SITE_URL}/product/${p._id}`,
            name: p.title
          }))
        });
      }

      bodyContent = `
        <div class="sbf-crawler-shell p-6 max-w-5xl mx-auto">
          <nav aria-label="Breadcrumb" class="text-sm mb-4">
            <a href="/">Home</a> &gt; <a href="/shop">Shop</a>${plantSsr && candidateSlug !== 'plants' ? ' &gt; <a href="/plants">Plants</a>' : ''} &gt; <span>${escapeHtml(entityName)}</span>
          </nav>
          <header class="mb-8">
            <h1 class="text-3xl font-extrabold text-slate-900 mb-3">${escapeHtml(pageH1)}</h1>
            <p class="text-slate-700 leading-relaxed">${escapeHtml(metaDescription)}</p>
          </header>
          ${plantSsr ? `
            <nav aria-label="Plant collections" class="flex flex-wrap gap-3 mb-8 text-sm font-semibold">
              <a href="/plants">All Plants Online</a>
              <a href="/shop/indoor-plants">Indoor Plants</a>
              <a href="/shop/outdoor-plants">Outdoor Plants</a>
              <a href="/shop/live-plants">Buy Live Plants Online</a>
              <a href="/shop/succulents">Succulents &amp; Jade Plants</a>
              <a href="/shop/air-purifying">Air-Purifying Plants</a>
              <a href="/combos">Gift Combos &amp; Hampers</a>
              <a href="/flower-delivery-hyderabad">Hyderabad Delivery</a>
              <a href="/flower-delivery-secunderabad">Secunderabad Delivery</a>
            </nav>
            <div class="space-y-6 mb-10">
              ${plantSsr.h2s.map(sec => `
                <section>
                  <h2 class="text-2xl font-bold text-slate-900 mb-2">${escapeHtml(sec.h2)}</h2>
                  <p class="text-slate-700 leading-relaxed">${escapeHtml(sec.body)}</p>
                </section>
              `).join('')}
            </div>
          ` : ''}
          ${products.length > 0 ? `
            <section class="products-grid">
              <h2 class="text-2xl font-bold text-slate-800 mb-4">Available ${escapeHtml(entityName)}</h2>
              <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
                ${products.map(p => `
                  <article class="product-card border border-slate-200 rounded-xl p-4">
                    <a href="/product/${p._id}" class="block">
                      <img src="${p.images && p.images[0] ? escapeHtml(p.images[0]) : ogImage}" alt="${escapeHtml(p.title)}" class="w-full h-48 object-cover rounded-lg mb-3" width="400" height="400" loading="lazy" />
                      <h3 class="font-bold text-slate-900 text-base hover:text-rose-600">${escapeHtml(p.title)}</h3>
                      <p class="text-rose-600 font-bold mt-1">₹${p.price}</p>
                    </a>
                  </article>
                `).join('')}
              </div>
            </section>
          ` : ''}
        </div>
      `;
    }
  }

  // ── 4.9. CUSTOM STATIC / LOCATION PAGES MANAGED VIA SEO API ──────
  let storedStaticOverride = null;
  try {
    storedStaticOverride = await getStoredStaticPageByPath(cleanPath);
  } catch (e) {}

  if (!bodyContent && storedStaticOverride && !storedStaticOverride.isBuiltin && storedStaticOverride.isPublished !== false) {
    isNotFound = false;
    pageTitle = storedStaticOverride.seoTitle || `${storedStaticOverride.h1 || storedStaticOverride.label} | ${BRAND_NAME}`;
    metaDescription =
      storedStaticOverride.metaDescription ||
      `Explore ${storedStaticOverride.h1 || storedStaticOverride.label} at ${BRAND_NAME}, Hyderabad.`;
    canonicalUrl = storedStaticOverride.canonicalUrl || `${SITE_URL}${cleanPath}`;
    if (storedStaticOverride.ogImage) {
      ogImage = storedStaticOverride.ogImage;
    }

    const breadcrumbSchema = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: storedStaticOverride.h1 || storedStaticOverride.label, item: canonicalUrl }
      ]
    };
    const webPageSchema = {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: pageTitle,
      description: metaDescription,
      url: canonicalUrl,
      inLanguage: 'en-IN',
      publisher: { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: BRAND_NAME, url: SITE_URL }
    };
    structuredData.push(webPageSchema, breadcrumbSchema);

    if (Array.isArray(storedStaticOverride.faqs) && storedStaticOverride.faqs.length > 0) {
      structuredData.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: storedStaticOverride.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: { '@type': 'Answer', text: faq.answer }
        }))
      });
    }

    const sectionsHtml = (storedStaticOverride.bodySections || [])
      .map(
        (sec) => `
          <section class="mb-8">
            ${sec.heading ? `<h2 class="text-2xl font-bold text-slate-900 mb-3">${escapeHtml(sec.heading)}</h2>` : ''}
            <p class="text-slate-700 leading-relaxed whitespace-pre-line">${escapeHtml(sec.body)}</p>
          </section>`
      )
      .join('');

    const faqsHtml =
      Array.isArray(storedStaticOverride.faqs) && storedStaticOverride.faqs.length > 0
        ? `
          <section class="faq-section mb-10">
            <h2 class="text-2xl font-bold text-slate-900 mb-4">Frequently Asked Questions</h2>
            <div class="space-y-4">
              ${storedStaticOverride.faqs
                .map(
                  (faq) => `
                <article class="p-4 border border-slate-200 rounded-xl bg-white">
                  <h3 class="font-bold text-slate-900 mb-1">${escapeHtml(faq.question)}</h3>
                  <p class="text-sm text-slate-600">${escapeHtml(faq.answer)}</p>
                </article>`
                )
                .join('')}
            </div>
          </section>`
        : '';

    bodyContent = `
      <div class="sbf-crawler-shell max-w-5xl mx-auto px-4 py-8">
        <nav aria-label="Breadcrumb" class="text-sm mb-4">
          <a href="/">Home</a> &gt; <span>${escapeHtml(storedStaticOverride.h1 || storedStaticOverride.label)}</span>
        </nav>
        <header class="mb-8">
          <h1 class="text-3xl font-extrabold text-slate-900 mb-3">${escapeHtml(storedStaticOverride.h1 || storedStaticOverride.label)}</h1>
          ${storedStaticOverride.heroSubtitle ? `<p class="text-lg text-slate-700 leading-relaxed">${escapeHtml(storedStaticOverride.heroSubtitle)}</p>` : ''}
        </header>
        ${sectionsHtml}
        ${faqsHtml}
        <footer class="studio-info pt-6 border-t border-slate-200 text-xs text-slate-500">
          <p class="font-bold text-slate-700">${BRAND_NAME} Studio (Est. July 2006)</p>
          <p>${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode} | Phone: <a href="tel:${PHONE_NUMBER}">${PHONE_NUMBER}</a></p>
        </footer>
      </div>
    `;
  }

  // ── 5. DEFAULT HOMEPAGE ──────────────────────────────────────────
  if (!bodyContent) {
    pageTitle = 'Florist in Hyderabad | Fresh Flowers & Delivery | SBFlorist';
    metaDescription = 'Trusted florist in Hyderabad since 2006. Shop fresh flower bouquets, Valentine flowers in Hyderabad, red roses, cakes & gifts with same-day delivery.';
    canonicalUrl = `${SITE_URL}/`;

    // Fetch sample featured products for crawlable homepage links
    let featuredList = [];
    try {
      featuredList = await Product.find({ hidden: { $ne: true }, isFeatured: true }).limit(8);
      if (featuredList.length === 0) {
        featuredList = await Product.find({ hidden: { $ne: true } }).limit(8);
      }
    } catch (e) {}

    const verifiedSameAs = [
      'https://www.instagram.com/sbf_india/',
      'https://www.facebook.com/share/1FLus6zoDB/',
      'https://pin.it/1fXdA2YN4',
      'https://www.google.com/maps?cid=8660521669298042697'
    ];

    const homeFaqs = [
      {
        question: 'Where is Spring Blossoms Florist located?',
        answer: 'Spring Blossoms Florist operates our floral design studio at Pillar Number 32, Najam Centre, A/B, Door No. 12-2, 786, Rethi Bowli Road, Mehdipatnam, Hyderabad, Telangana 500006. Established in July 2006, our studio is open daily from 8:00 AM to 11:00 PM and can be reached at +91 99496 83222.'
      },
      {
        question: 'Does Spring Blossoms Florist offer same-day flower delivery in Hyderabad?',
        answer: 'Yes. We provide same-day hand delivery for fresh flower bouquets, cakes, gift hampers, and plants across eligible Hyderabad and Secunderabad pin codes, subject to availability. Standard daytime delivery operates between 9:00 AM and 9:00 PM, alongside fixed-time and midnight (11:00 PM – 11:59 PM) slots.'
      },
      {
        question: 'What is the cutoff time for same-day flower delivery?',
        answer: 'For same-day standard delivery across Hyderabad and Secunderabad, place your order before 8:00 PM IST, subject to availability and serviceable delivery locations. First-time orders and orders of ₹999 or above qualify for complimentary standard delivery; orders under ₹999 carry a ₹150 delivery fee, and midnight delivery is ₹300.'
      },
      {
        question: 'Can I send flowers with a personalized message?',
        answer: 'Yes. During checkout, you can include a personalized gift message card and specify recipient details when sending an order as a gift. Our studio prints your message neatly and attaches it with your floral bouquet, cake, or gift hamper.'
      },
      {
        question: 'Does Spring Blossoms Florist offer cakes and gift hampers?',
        answer: 'Yes. Alongside fresh flower bouquets, we offer freshly crafted celebration cakes including Chocolate Truffle, Red Velvet, Black Forest, Butterscotch, and Pineapple flavors, as well as paired flower-and-cake combos, chocolate bouquets, fruit baskets, and curated gift hampers.'
      },
      {
        question: 'Can I order indoor and outdoor plants online?',
        answer: 'Yes. You can browse our online plants collection featuring indoor plants, outdoor plants, jade plants, money plants, aglaonema varieties, peace lilies, snake plants, and decorative planters for homes, offices, and gifting across Hyderabad, or call +91 99496 83222 for custom planter requests.'
      },
      {
        question: 'How can I track my order?',
        answer: 'Once your order is confirmed, you receive an order confirmation email with your order number and tracking details. Signed-in customers can view live order status updates anytime under My Orders in their account profile, or check status directly via the tracking link sent by email.'
      },
      {
        question: 'What payment methods are accepted?',
        answer: 'All online payments on sbflorist.in are processed securely via Razorpay with SSL encryption. Accepted payment methods include UPI (Google Pay, PhonePe, Paytm), Visa, Mastercard, and RuPay credit and debit cards, Net Banking, and supported digital wallets.'
      },
      {
        question: 'Do you offer same-day Valentine flower delivery in Hyderabad and Gachibowli?',
        answer: 'Yes. Spring Blossoms Florist provides same day Valentine flower delivery Hyderabad and Secunderabad customers rely on, including fast dispatch for Valentine flowers in Gachibowli, Jubilee Hills, Banjara Hills, Madhapur, HITEC City, and Kondapur. Place orders before 8:00 PM IST for same-day Valentine flower delivery Hyderabad wide (9:00 AM – 9:00 PM) or before 9:00 PM IST for Midnight Express (11:00 PM – 11:59 PM).'
      },
      {
        question: 'Where can I buy Valentine flowers online and red roses bouquets in Hyderabad?',
        answer: 'You can buy Valentine flowers online directly from Spring Blossoms Florist (sbflorist.in), handcrafted fresh at our Mehdipatnam studio since July 2006. Choose from Valentine flowers in Hyderabad, classic red roses bouquet Hyderabad arrangements, Valentine bouquets in Hyderabad, and Valentines Day gifts Hyderabad shoppers pair with cakes and chocolates.'
      }
    ];

    const homeKnowledgeGraph = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'ImageObject',
          '@id': `${SITE_URL}/#logo`,
          url: `${SITE_URL}/images/logo_final.png`,
          contentUrl: `${SITE_URL}/images/logo_final.png`,
          caption: 'Spring Blossoms Florist Official Logo',
          inLanguage: 'en-IN'
        },
        {
          '@type': 'ImageObject',
          '@id': `${SITE_URL}/#primaryimage`,
          url: `${SITE_URL}/images/og-preview.jpg`,
          contentUrl: `${SITE_URL}/images/og-preview.jpg`,
          width: 1200,
          height: 630,
          caption: 'Spring Blossoms Florist — Fresh Flowers, Cakes, Plants & Gifts in Hyderabad',
          inLanguage: 'en-IN'
        },
        {
          '@type': ['Florist', 'Organization'],
          '@id': `${SITE_URL}/#organization`,
          name: BRAND_NAME,
          alternateName: 'SBFlorist',
          url: `${SITE_URL}/`,
          foundingDate: '2006-07',
          telephone: PHONE_NUMBER,
          email: 'contact@sbflorist.in',
          priceRange: '₹₹',
          logo: { '@id': `${SITE_URL}/#logo` },
          image: { '@id': `${SITE_URL}/#logo` },
          description: 'Spring Blossoms Florist is a Hyderabad-based florist established in July 2006 offering fresh flower bouquets, floral arrangements, celebration cakes, gift hampers, and indoor & outdoor plants with local delivery across Hyderabad and Secunderabad.',
          address: {
            '@type': 'PostalAddress',
            ...STUDIO_ADDRESS
          },
          geo: {
            '@type': 'GeoCoordinates',
            latitude: 17.395077,
            longitude: 78.433996
          },
          areaServed: [
            { '@type': 'City', name: 'Hyderabad' },
            { '@type': 'City', name: 'Secunderabad' }
          ],
          hasMap: 'https://www.google.com/maps?cid=8660521669298042697',
          sameAs: verifiedSameAs,
          contactPoint: [
            {
              '@type': 'ContactPoint',
              telephone: PHONE_NUMBER,
              email: 'contact@sbflorist.in',
              contactType: 'customer service',
              areaServed: 'IN',
              availableLanguage: ['English', 'Hindi', 'Telugu']
            }
          ],
          openingHoursSpecification: [
            {
              '@type': 'OpeningHoursSpecification',
              dayOfWeek: [
                'https://schema.org/Monday',
                'https://schema.org/Tuesday',
                'https://schema.org/Wednesday',
                'https://schema.org/Thursday',
                'https://schema.org/Friday',
                'https://schema.org/Saturday',
                'https://schema.org/Sunday'
              ],
              opens: '08:00',
              closes: '23:00'
            }
          ]
        },
        {
          '@type': 'WebSite',
          '@id': `${SITE_URL}/#website`,
          url: `${SITE_URL}/`,
          name: BRAND_NAME,
          alternateName: 'SBFlorist',
          description: 'Online flower, bouquet, cake, gift hamper, and plant delivery storefront for Hyderabad and Secunderabad by Spring Blossoms Florist.',
          inLanguage: 'en-IN',
          publisher: { '@id': `${SITE_URL}/#organization` },
          sameAs: verifiedSameAs,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${SITE_URL}/shop?q={search_term_string}`,
            'query-input': 'required name=search_term_string'
          }
        },
        {
          '@type': 'WebPage',
          '@id': `${SITE_URL}/#webpage`,
          url: `${SITE_URL}/`,
          name: pageTitle,
          description: metaDescription,
          inLanguage: 'en-IN',
          isPartOf: { '@id': `${SITE_URL}/#website` },
          about: { '@id': `${SITE_URL}/#organization` },
          publisher: { '@id': `${SITE_URL}/#organization` },
          primaryImageOfPage: { '@id': `${SITE_URL}/#primaryimage` },
          breadcrumb: { '@id': `${SITE_URL}/#breadcrumb` }
        },
        {
          '@type': 'BreadcrumbList',
          '@id': `${SITE_URL}/#breadcrumb`,
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: 'Home',
              item: `${SITE_URL}/`
            }
          ]
        },
        {
          '@type': 'FAQPage',
          '@id': `${SITE_URL}/#faq`,
          isPartOf: { '@id': `${SITE_URL}/#webpage` },
          mainEntity: homeFaqs.map((faq) => ({
            '@type': 'Question',
            name: faq.question,
            acceptedAnswer: {
              '@type': 'Answer',
              text: faq.answer
            }
          }))
        }
      ]
    };
    structuredData.push(homeKnowledgeGraph);

    bodyContent = `
      <div class="sbf-crawler-shell max-w-7xl mx-auto px-4 py-8">
        <!-- Site Navigation -->
        <nav aria-label="Main Navigation" class="mb-8 pb-4 border-b border-slate-200">
          <ul class="flex flex-wrap gap-4 text-sm font-semibold text-slate-700">
            <li><a href="/shop" class="hover:text-rose-600">All Flowers</a></li>
            <li><a href="/flowers" class="hover:text-rose-600">Fresh Flowers</a></li>
            <li><a href="/bouquets" class="hover:text-rose-600">Flower Bouquets</a></li>
            <li><a href="/roses" class="hover:text-rose-600">Roses</a></li>
            <li><a href="/baskets" class="hover:text-rose-600">Gift Baskets</a></li>
            <li><a href="/chocolate-baskets" class="hover:text-rose-600">Chocolate Baskets</a></li>
            <li><a href="/shop/chocolates" class="hover:text-rose-600">Chocolates</a></li>
            <li><a href="/premium-chocolates" class="hover:text-rose-600">Premium Chocolates</a></li>
            <li><a href="/sunflowers" class="hover:text-rose-600">Sunflowers</a></li>
            <li><a href="/orchids" class="hover:text-rose-600">Orchids</a></li>
            <li><a href="/lavender-lisianthus" class="hover:text-rose-600">Lisianthus</a></li>
            <li><a href="/carnation" class="hover:text-rose-600">Carnations</a></li>
            <li><a href="/cakes" class="hover:text-rose-600">Cakes</a></li>
            <li><a href="/combos" class="hover:text-rose-600">Combos</a></li>
            <li><a href="/combo-packs" class="hover:text-rose-600">Combo Packs</a></li>
            <li><a href="/anniversary-gifts" class="hover:text-rose-600">Anniversary Gifts</a></li>
            <li><a href="/love-arrangements" class="hover:text-rose-600">Love Arrangements</a></li>
            <li><a href="/kids-birthday" class="hover:text-rose-600">Kids Birthday</a></li>
            <li><a href="/party-arrangements" class="hover:text-rose-600">Party Arrangements</a></li>
            <li><a href="/valentine-special" class="hover:text-rose-600">Valentine&apos;s Special</a></li>
            <li><a href="/valentine-shop" class="hover:text-rose-600">Valentine&apos;s Shop</a></li>
            <li><a href="/occasions" class="hover:text-rose-600">Occasions</a></li>
            <li><a href="/plants" class="hover:text-rose-600">Plants Online</a></li>
            <li><a href="/shop/indoor-plants" class="hover:text-rose-600">Indoor Plants</a></li>
            <li><a href="/shop/outdoor-plants" class="hover:text-rose-600">Outdoor Plants</a></li>
            <li><a href="/shop/succulents" class="hover:text-rose-600">Succulents</a></li>
            <li><a href="/blog" class="hover:text-rose-600">Floral Blog</a></li>
            <li><a href="/flower-delivery-hyderabad" class="hover:text-rose-600">Hyderabad Delivery</a></li>
            <li><a href="/cake-delivery-hyderabad" class="hover:text-rose-600">Hyderabad Cakes</a></li>
            <li><a href="/flower-delivery-secunderabad" class="hover:text-rose-600">Secunderabad Delivery</a></li>
            <li><a href="/cake-delivery-secunderabad" class="hover:text-rose-600">Secunderabad Cakes</a></li>
            <li><a href="/sitemap" class="hover:text-rose-600">Sitemap</a></li>
            <li><a href="/contact" class="hover:text-rose-600">Contact Us</a></li>
          </ul>
        </nav>

        <!-- Primary Hero Header -->
        <header class="hero-section mb-12 text-center max-w-4xl mx-auto">
          <h1 class="text-3xl sm:text-4xl md:text-5xl font-black text-slate-900 tracking-tight leading-tight mb-4">
            Florist in Hyderabad &mdash; Fresh Flowers, Bouquets &amp; Gifts
          </h1>
          <p class="text-lg text-slate-700 leading-relaxed mb-6">
            <strong>Spring Blossoms Florist (SBFlorist)</strong> is a Hyderabad-based florist established in July 2006 at Mehdipatnam, Hyderabad offering fresh flower bouquets, roses, tulips, orchids, celebration cakes, gift hampers, and live indoor and outdoor plants with same-day (order before 8:00 PM IST) and midnight delivery across Hyderabad and Secunderabad.
          </p>
        </header>

        <!-- Section 1: Brand Summary -->
        <section class="mb-12 p-6 bg-slate-50 rounded-2xl border border-slate-200">
          <h2 class="text-2xl font-bold text-slate-900 mb-2">What Is Spring Blossoms Florist?</h2>
          <p class="text-slate-600 text-sm leading-relaxed">
            Spring Blossoms Florist (SBFlorist) is a Hyderabad-based florist offering fresh flower bouquets, floral arrangements, celebration cakes, gift hampers, and live indoor and outdoor plants. Established in July 2006 at Mehdipatnam, Hyderabad, we help customers celebrate birthdays, anniversaries, weddings, and everyday moments with thoughtfully crafted flowers and gifts. Customers can order online with same-day delivery across eligible Hyderabad and Secunderabad neighborhoods, fixed-time slots, and midnight surprise delivery.
          </p>
        </section>

        <!-- Section 2: Shop by Category -->
        <section class="category-highlights mb-12 space-y-6">
          <h2 class="text-2xl font-bold text-slate-900">Shop Flowers, Cakes, Hampers &amp; Plants by Category</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Flower Bouquets</h3><p class="text-sm text-slate-600">Hand-tied fresh seasonal bouquets arranged daily at our Mehdipatnam studio.</p><a href="/bouquets">Explore Bouquets</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Rose Bouquets</h3><p class="text-sm text-slate-600">Red, pink, yellow, and white Dutch roses in classic to grand presentations.</p><a href="/roses">Explore Roses</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Tulips &amp; Exotic Orchids</h3><p class="text-sm text-slate-600">Long-lasting Dendrobium orchids and seasonal tulips for luxury gifting.</p><a href="/orchids">Explore Orchids</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Lilies &amp; Hydrangeas</h3><p class="text-sm text-slate-600">Fragrant Oriental lilies, pastel hydrangeas, and ruffled lisianthus arrangements.</p><a href="/lilies">Explore Lilies</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Flower Baskets &amp; Vases</h3><p class="text-sm text-slate-600">Ready-to-display woven baskets and glass vase arrangements.</p><a href="/flower-baskets">Explore Baskets</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Cakes &amp; Flower Combos</h3><p class="text-sm text-slate-600">Fresh Chocolate Truffle, Red Velvet, Black Forest, and Pineapple cake combos.</p><a href="/combos">Explore Combos</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Chocolates &amp; Gift Hampers</h3><p class="text-sm text-slate-600">Curated gift hampers and Ferrero Rocher chocolate bouquets.</p><a href="/gift-hampers">Explore Hampers</a></article>
            <article class="p-4 border border-slate-200 rounded-xl bg-white"><h3 class="font-bold">Indoor &amp; Outdoor Plants</h3><p class="text-sm text-slate-600">Live indoor plants, outdoor greens, jade plants, money plants, and aglaonema planters.</p><a href="/plants">Explore Plants</a></article>
          </div>
        </section>

        ${featuredList.length > 0 ? `
        <section class="featured-products mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-6 text-center">Bestselling Bouquets &amp; Arrangements</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-6">
            ${featuredList.map(p => `
              <article class="product-item border border-slate-200 rounded-2xl p-4 shadow-sm hover:shadow-md transition">
                <a href="/product/${p._id}" class="block">
                  <img src="${p.images && p.images[0] ? escapeHtml(p.images[0]) : ogImage}" alt="${escapeHtml(p.title)} — Spring Blossoms Florist Hyderabad" class="w-full h-52 object-cover rounded-xl mb-3" loading="lazy" />
                  <h3 class="font-bold text-slate-900 text-base mb-1">${escapeHtml(p.title)}</h3>
                  <p class="text-rose-600 font-bold">₹${p.price}</p>
                </a>
              </article>
            `).join('')}
          </div>
        </section>` : ''}

        <!-- Section 2.5: Valentine's Day Flowers, Roses & Gifts in Hyderabad -->
        <section class="valentine-local-seo mb-12 p-6 bg-rose-50 rounded-2xl border border-rose-200">
          <h2 class="text-2xl font-bold text-slate-900 mb-3">Valentine Flowers in Hyderabad &mdash; Fresh Roses, Bouquets &amp; Gifts</h2>
          <p class="text-slate-700 text-sm leading-relaxed mb-4">
            Celebrate love with handcrafted <strong>Valentine bouquets in Hyderabad</strong> arranged fresh at our Mehdipatnam studio. Whether you want to <a href="/valentine-special" class="text-rose-700 font-semibold">buy Valentine flowers online</a> for a signature <strong>red roses bouquet Hyderabad</strong> loves, premium long-stem <strong>Valentine roses in Hyderabad</strong>, or thoughtful <strong>Valentines Day gifts Hyderabad</strong> shoppers pair with chocolates and freshly baked cakes, every arrangement is crafted to order.
          </p>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <article class="p-4 border border-rose-100 rounded-xl bg-white">
              <h3 class="font-bold text-slate-900 mb-1">Valentine Roses &amp; Red Roses Bouquet</h3>
              <p class="text-sm text-slate-600 mb-2">Explore long-stem Dutch <strong>Valentine day flowers Hyderabad</strong> couples choose most—from 12-stem classics to grand 50-stem red rose bouquets and heart-shaped boxes.</p>
              <a href="/roses" class="text-rose-700 font-semibold text-sm">Shop Red Roses Bouquet Hyderabad</a>
            </article>
            <article class="p-4 border border-rose-100 rounded-xl bg-white">
              <h3 class="font-bold text-slate-900 mb-1">Same-Day &amp; Midnight Valentine Delivery</h3>
              <p class="text-sm text-slate-600 mb-2">Dependable <strong>Valentine flower delivery Hyderabad</strong> and Secunderabad wide. Order before 8:00 PM IST for <strong>same day Valentine flower delivery Hyderabad</strong> (9 AM &ndash; 9 PM) or Midnight Express.</p>
              <a href="/valentine-shop" class="text-rose-700 font-semibold text-sm">Explore Valentine&apos;s Gift Shop</a>
            </article>
            <article class="p-4 border border-rose-100 rounded-xl bg-white">
              <h3 class="font-bold text-slate-900 mb-1">Valentine Flowers in Gachibowli &amp; West Hyderabad</h3>
              <p class="text-sm text-slate-600 mb-2">Dedicated doorstep dispatch for <strong>Valentine flowers in Gachibowli</strong>, HITEC City, Madhapur, Jubilee Hills, Banjara Hills, Kondapur, and Mehdipatnam.</p>
              <a href="/flower-delivery-gachibowli" class="text-rose-700 font-semibold text-sm">Order Valentine Flowers in Gachibowli</a>
            </article>
          </div>
          <nav aria-label="Valentine Flowers &amp; Gifts Links" class="flex flex-wrap gap-3 text-xs font-semibold">
            <a href="/valentine-special" class="text-rose-700">Buy Valentine Flowers Online</a>
            <a href="/occasions/valentines-day" class="text-rose-700">Valentine&apos;s Day Flowers</a>
            <a href="/valentine-shop" class="text-rose-700">Valentines Day Gifts Hyderabad</a>
            <a href="/roses" class="text-rose-700">Valentine Roses in Hyderabad</a>
            <a href="/flower-delivery-gachibowli" class="text-rose-700">Valentine Flowers in Gachibowli</a>
          </nav>
        </section>

        <!-- Section 3 & 4: Occasions & Delivery Coverage -->
        <section class="delivery-coverage mb-12">
          <h2 class="text-2xl font-bold text-slate-900 mb-3">How Does Flower Delivery in Hyderabad &amp; Secunderabad Work?</h2>
          <p class="text-slate-600 text-sm leading-relaxed mb-4">
            Operating from our studio in Mehdipatnam, Hyderabad since July 2006, Spring Blossoms Florist delivers orders directly across serviceable Hyderabad and Secunderabad pin codes including Banjara Hills, Jubilee Hills, Gachibowli, Madhapur, HITEC City, Kondapur, Kukatpally, Miyapur, Manikonda, Begumpet, Secunderabad, Sainikpuri, Marredpally, Bowenpally, and ECIL. Orders placed before 8:00 PM IST qualify for same-day standard delivery (9:00 AM – 9:00 PM), alongside fixed-time and midnight (11:00 PM – 11:59 PM) slots.
          </p>
        </section>

        <!-- Section 7: Always-Visible FAQs (100% Parity With FAQPage JSON-LD) -->
        <section id="homepage-faq" class="faq-section mb-12 max-w-4xl mx-auto">
          <h2 class="text-2xl font-bold text-slate-900 mb-6 text-center">Frequently Asked Questions About Spring Blossoms Florist</h2>
          <div class="space-y-4">
            ${homeFaqs.map((faq) => `
              <article class="faq-item p-4 border border-slate-200 rounded-xl bg-white">
                <h3 class="font-bold text-slate-900 mb-1">${escapeHtml(faq.question)}</h3>
                <p class="text-sm text-slate-600">${escapeHtml(faq.answer)}</p>
              </article>
            `).join('')}
          </div>
        </section>

        <!-- Physical Studio Footer Details -->
        <footer class="studio-info pt-8 border-t border-slate-200 text-center text-xs text-slate-500">
          <p class="font-bold text-slate-700 text-sm mb-1">${BRAND_NAME} Studio (Est. July 2006)</p>
          <p>${STUDIO_ADDRESS.streetAddress}, ${STUDIO_ADDRESS.addressLocality}, ${STUDIO_ADDRESS.addressRegion} ${STUDIO_ADDRESS.postalCode}</p>
          <p class="mt-1">Open Daily: 8:00 AM – 11:00 PM | Telephone: <a href="tel:${PHONE_NUMBER}">${PHONE_NUMBER}</a> | Email: contact@sbflorist.in</p>
        </footer>
      </div>
    `;
  }

  // Apply saved SEO override (from /api/seo/admin/static-pages) for any built-in or custom static page
  // Guard /shop/flowers against legacy DB overrides that collide with /flowers's "Buy Flowers Online Hyderabad" primary keyword
  let customRobotsDirective = '';
  if (storedStaticOverride && storedStaticOverride.isPublished !== false) {
    const isConflictingShopFlowersOverride =
      cleanPath === '/shop/flowers' &&
      /buy flowers online hyderabad/i.test(String(storedStaticOverride.seoTitle || ''));
    if (storedStaticOverride.seoTitle && !isConflictingShopFlowersOverride) {
      pageTitle = storedStaticOverride.seoTitle;
    }
    if (storedStaticOverride.metaDescription && !isConflictingShopFlowersOverride) {
      metaDescription = storedStaticOverride.metaDescription;
    }
    if (storedStaticOverride.canonicalUrl) canonicalUrl = storedStaticOverride.canonicalUrl;
    if (storedStaticOverride.ogImage) ogImage = storedStaticOverride.ogImage;
    if (storedStaticOverride.noindex) {
      customRobotsDirective = 'noindex, nofollow';
    } else if (storedStaticOverride.robots) {
      customRobotsDirective = storedStaticOverride.robots;
    }
    if (storedStaticOverride.schemaJson && typeof storedStaticOverride.schemaJson === 'object') {
      structuredData.push(storedStaticOverride.schemaJson);
    }
  }

  // Assemble full HTML document
  let finalHtml = template;

  // Replace Title & Canonical
  finalHtml = finalHtml.replace(/<title>[^]*?<\/title>/gi, '');
  finalHtml = finalHtml.replace(/<meta\s+name=["']description["'][^>]*>/gi, '');
  finalHtml = finalHtml.replace(/<link\s+rel=["']canonical["'][^>]*>/gi, '');
  finalHtml = finalHtml.replace(/<meta\s+(property|name)=["']og:[^>]*>/gi, '');
  finalHtml = finalHtml.replace(/<meta\s+(property|name)=["']twitter:[^>]*>/gi, '');
  finalHtml = finalHtml.replace(/<script\s+type=["']application\/ld\+json["']\s+data-prerendered-seo=["']home["']>[\s\S]*?<\/script>/gi, '');

  const robotsMetaTag = isNotFound
    ? '<meta name="robots" content="noindex, nofollow" />'
    : customRobotsDirective
      ? `<meta name="robots" content="${escapeHtml(customRobotsDirective)}" />`
      : '';

  const newHeadTags = `
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(metaDescription)}" />
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    ${robotsMetaTag}
    <meta property="og:title" content="${escapeHtml(pageTitle)}" />
    <meta property="og:description" content="${escapeHtml(metaDescription)}" />
    <meta property="og:type" content="${escapeHtml(ogType)}" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:image" content="${escapeHtml(ogImage)}" />
    <meta property="og:site_name" content="${BRAND_NAME}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(metaDescription)}" />
    <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
    ${structuredData.map(schema => `<script type="application/ld+json">${JSON.stringify(schema)}</script>`).join('\n')}
  `;

  finalHtml = finalHtml.replace(/<head>/i, `<head>${newHeadTags}`);

  // Inject body content inside <div id="root"> (handling either empty or populated root element)
  if (/<div id=["']root["']>[\s\S]*?<\/div>(?=\s*<\/body>|\s*<script\b)/i.test(finalHtml)) {
    finalHtml = finalHtml.replace(
      /<div id=["']root["']>[\s\S]*?<\/div>(?=\s*<\/body>|\s*<script\b)/i,
      `<div id="root">${bodyContent}</div>`
    );
  } else {
    finalHtml = finalHtml.replace(
      /<div id=["']root["']><\/div>/i,
      `<div id="root">${bodyContent}</div>`
    );
  }

  return {
    html: finalHtml,
    status: isNotFound ? 404 : 200,
    toString() {
      return this.html;
    }
  };
};

// ── Permanent Product Identifier Resolution & Public Route Status Check ─────
// Supports both preserved 24-hex MongoDB ObjectIds and PostgreSQL prod_... IDs,
// exact slugs, preserved legacy IDs in seoSettings, and Redirect table mappings.
const routeCheckCache = new Map();
const ROUTE_CHECK_TTL_MS = 60 * 1000;

const STATIC_PUBLIC_PATHS = new Set([
  '/',
  '/shop',
  '/about',
  '/contact',
  '/shipping',
  '/privacy',
  '/terms',
  '/refund-policy',
  '/cancellation-policy',
  '/faq',
  '/blog',
  '/flower-delivery-hyderabad',
  '/cake-delivery-hyderabad',
  '/flower-delivery-secunderabad',
  '/cake-delivery-secunderabad',
  '/flower-delivery-mehdipatnam',
  '/flower-delivery-banjara-hills',
  '/flower-delivery-jubilee-hills',
  '/flower-delivery-gachibowli',
  '/flower-delivery-hitech-city',
  '/flower-delivery-madhapur',
  '/flower-delivery-abids',
  '/flower-delivery-narsingi',
  '/flower-delivery-manikonda',
  '/flower-delivery-attapur',
  '/flower-delivery-budvel',
  '/flower-delivery-tolichowki',
  '/flower-delivery-malakpet',
  '/flower-delivery-kukatpally',
  '/flower-delivery-kondapur',
  '/flower-delivery-begumpet',
  '/flower-delivery-somajiguda',
  '/flower-delivery-sainikpuri',
  '/local/cake-delivery-gachibowli',
  '/local/cake-delivery-jubilee-hills',
  '/local/cake-delivery-banjara-hills',
  '/local/cake-delivery-madhapur',
  '/local/cake-delivery-hitec-city',
  '/local/cake-delivery-abids',
  '/local/cake-delivery-narsingi',
  '/local/cake-delivery-manikonda',
  '/local/cake-delivery-attapur',
  '/local/cake-delivery-mehdipatnam',
  '/local/cake-delivery-kukatpally',
  '/local/cake-delivery-kondapur',
  '/valentine-special',
  '/valentine-shop',
  '/occasions',
  '/sitemap',
  '/site-map',
  '/sitemap/pages',
  '/sitemap/categories',
  '/sitemap/products',
  '/sitemap/occasions',
  '/sitemap/blog',
  '/cakes',
  '/combos',
  '/plants',
  '/shop/flowers',
  '/shop/indoor-plants',
  '/shop/outdoor-plants',
  '/shop/live-plants',
  '/shop/succulents',
  '/shop/air-purifying',
  '/shop/chocolates',
  '/shop/budget-friendly',
  '/occasions/romance',
  '/occasions/love-romance',
  '/occasions/birthday',
  '/occasions/sympathy',
  '/occasions/anniversary',
  '/occasions/get-well-soon',
  '/occasions/congratulations',
  '/occasions/wedding',
  '/occasions/housewarming',
  '/occasions/thank-you',
  '/occasions/baby-shower',
  '/occasions/mothers-day',
  '/occasions/fathers-day',
  '/occasions/womens-day',
  '/occasions/valentines-day',
  '/occasions/friendship-day',
  '/occasions/teachers-day',
  '/occasions/diwali',
  '/occasions/christmas',
  '/occasions/new-year',
]);

const EXPLICIT_PERMANENT_REDIRECTS = {
  '/shop/cakes': '/cakes',
  '/shop/combos': '/combos',
  '/flower-delivery-hitec-city': '/flower-delivery-hitech-city',
  '/local/flower-delivery-hitec-city': '/flower-delivery-hitech-city',
  '/local/cake-delivery-hitech-city': '/local/cake-delivery-hitec-city',
  '/cake-flower-combos': '/combos',
  '/cakes/cake-flower-combos': '/combos',
  '/cakes/celebration-cakes': '/celebration-cakes',
  '/cakes/fruit-cakes': '/fruit-cakes',
  '/cakes/red-velvet-cakes': '/red-velvet-cakes',
  '/cakes/chocolate-cakes': '/chocolate-cakes',
  '/cakes/black-forest-cakes': '/black-forest-cakes',
  '/cakes/birthday-cakes': '/birthday-cakes',
  '/shop/plants': '/plants',
  '/budget-friendly': '/shop/budget-friendly',
  '/returns': '/refund-policy',
  '/faqs': '/faq',
  '/vases': '/vase',
  '/chocolate-bouquet': '/chocolate-bouquets',
  '/shop/garden-plants': '/shop/outdoor-plants',
  '/shop/bouquets': '/bouquets',
  '/tulips': '/bouquets',
  '/shop/tulips': '/bouquets',
  '/romance': '/occasions/romance',
  '/occasions/love': '/occasions/romance',
  '/occasions/romantic': '/occasions/romance',
  '/flower-delivery-hyderabad/secunderabad': '/flower-delivery-secunderabad',
  '/category/bouquets': '/bouquets',
  '/flower-delivery': '/flower-delivery-hyderabad',
  '/same-day-flower-delivery': '/flower-delivery-hyderabad',
  '/flower-bouquets': '/bouquets',
  '/lily-bouquets': '/lilies',
  '/orchid-flowers': '/orchids',
  '/red-roses': '/roses',
};

const PERMANENTLY_GONE_PATHS = new Set([
  '/fruit-baskets',
  '/shop/fruit-baskets',
]);

const resolveProductIdentifier = async (rawIdOrSlug) => {
  const idOrSlug = String(rawIdOrSlug || '').trim();
  if (!idOrSlug) return { status: 'not_found' };

  const Product = require('../models/Product');
  const prisma = require('../config/prisma');

  // 1. Direct exact Product.id lookup (supports preserved Mongo ObjectIds AND PostgreSQL prod_... IDs)
  let product = null;
  try {
    product = await Product.findById(idOrSlug);
  } catch (e) {}

  let matchedByCanonicalId = Boolean(product);

  // 2. Exact Product.slug lookup
  if (!product) {
    try {
      product = await Product.findOne({ slug: idOrSlug });
    } catch (e) {}
  }

  // 3. Preserved legacy ID lookup in seoSettings (legacyId / legacyMongoId / oldProductId)
  if (!product) {
    try {
      const legacyMatch = await prisma.product.findFirst({
        where: {
          OR: [
            { seoSettings: { path: ['legacyId'], equals: idOrSlug } },
            { seoSettings: { path: ['legacyMongoId'], equals: idOrSlug } },
            { seoSettings: { path: ['oldProductId'], equals: idOrSlug } },
          ]
        },
        select: { id: true }
      });
      if (legacyMatch?.id) {
        product = await Product.findById(legacyMatch.id);
      }
    } catch (e) {}
  }

  // 4. Redirect table lookup for migrated/replaced product URLs
  if (!product) {
    try {
      const redir = await prisma.redirect.findFirst({
        where: {
          isActive: true,
          sourceUrl: { in: [`/product/${idOrSlug}`, `/products/${idOrSlug}`] }
        }
      });
      if (redir && redir.targetUrl && redir.targetUrl !== `/product/${idOrSlug}`) {
        return { status: 'redirect', redirectTo: redir.targetUrl };
      }
    } catch (e) {}
    return { status: 'not_found' };
  }

  // Reject hidden or unapproved products for public access
  if (product.hidden || product.isVisible === false) {
    return { status: 'not_found' };
  }
  if (product.approvalStatus && product.approvalStatus !== 'approved') {
    return { status: 'not_found' };
  }

  const canonicalId = String(product._id || product.id);
  const canonicalPath = `/product/${canonicalId}`;
  return {
    status: 'ok',
    product,
    canonicalId,
    canonicalPath,
    needsRedirect: !matchedByCanonicalId && canonicalId !== idOrSlug,
  };
};

const resolvePublicRouteStatus = async (rawPath) => {
  const pathOnly = String(rawPath || '/').split('?')[0].trim() || '/';
  const cleanPath = pathOnly === '/' ? '/' : pathOnly.replace(/\/+$/, '');
  const lowerPath = cleanPath.toLowerCase();

  const cached = routeCheckCache.get(lowerPath);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const cacheAndReturn = (value) => {
    if (routeCheckCache.size > 2000) routeCheckCache.clear();
    routeCheckCache.set(lowerPath, { value, expiresAt: Date.now() + ROUTE_CHECK_TTL_MS });
    return value;
  };

  if (PERMANENTLY_GONE_PATHS.has(lowerPath)) {
    return cacheAndReturn({ status: 410 });
  }

  if (EXPLICIT_PERMANENT_REDIRECTS[lowerPath]) {
    return cacheAndReturn({ status: 301, redirectTo: EXPLICIT_PERMANENT_REDIRECTS[lowerPath] });
  }

  // Redirect /local/flower-delivery-<slug> to canonical /flower-delivery-<slug>
  const localFlowerMatch = lowerPath.match(/^\/local\/flower-delivery-([a-z0-9-]+)$/);
  if (localFlowerMatch) {
    const slug = localFlowerMatch[1];
    const target = slug === 'hitec-city' ? '/flower-delivery-hitech-city' : `/flower-delivery-${slug}`;
    if (STATIC_PUBLIC_PATHS.has(target)) {
      return cacheAndReturn({ status: 301, redirectTo: target });
    }
  }

  // Legacy /category/:slug URLs permanently redirect to canonical /:slug
  const legacyCategoryMatch = lowerPath.match(/^\/category\/([a-z0-9-]+)$/);
  if (legacyCategoryMatch) {
    const slug = legacyCategoryMatch[1];
    const target = EXPLICIT_PERMANENT_REDIRECTS[`/${slug}`] || `/${slug}`;
    return cacheAndReturn({ status: 301, redirectTo: target });
  }

  if (STATIC_PUBLIC_PATHS.has(lowerPath)) {
    return cacheAndReturn({ status: 200, canonical: cleanPath });
  }

  // Dynamic custom static/location pages created via /api/seo/admin/static-pages
  try {
    const customPage = await getStoredStaticPageByPath(lowerPath);
    if (customPage && customPage.isPublished !== false) {
      return cacheAndReturn({ status: 200, canonical: customPage.path });
    }
  } catch (e) {}

  // Product reviews routes: /products/:id/reviews and /products/:id/reviews/:slug
  const prodReviewMatch = cleanPath.match(/^\/products\/([^/]+)\/reviews(?:\/[^/]+)?$/i);
  if (prodReviewMatch) {
    const resolved = await resolveProductIdentifier(decodeURIComponent(prodReviewMatch[1]));
    return cacheAndReturn(resolved.status === 'ok' ? { status: 200, canonical: cleanPath } : { status: 404 });
  }

  // Product routes: /product/:id, /products/:id, /valentine-product/:id
  const prodMatch = cleanPath.match(/^\/(product|products|valentine-product)\/([^/]+)(?:\/[^/]+)?$/i);
  if (prodMatch) {
    const prefix = prodMatch[1].toLowerCase();
    const idOrSlug = decodeURIComponent(prodMatch[2]);
    const resolved = await resolveProductIdentifier(idOrSlug);
    if (resolved.status === 'redirect') {
      return cacheAndReturn({ status: 301, redirectTo: resolved.redirectTo });
    }
    if (resolved.status === 'gone') {
      return cacheAndReturn({ status: 410 });
    }
    if (resolved.status !== 'ok') {
      return cacheAndReturn({ status: 404 });
    }
    if (prefix === 'products' || resolved.needsRedirect) {
      return cacheAndReturn({ status: 301, redirectTo: resolved.canonicalPath });
    }
    return cacheAndReturn({ status: 200, canonical: resolved.canonicalPath });
  }

  // Blog article routes: /blog/:slug
  const blogMatch = lowerPath.match(/^\/blog\/([^/]+)$/);
  if (blogMatch) {
    try {
      const { getBlogPostBySlug } = require('./seoBlogAndSettingsService');
      const post = await getBlogPostBySlug(blogMatch[1]);
      return cacheAndReturn(post ? { status: 200, canonical: lowerPath } : { status: 404 });
    } catch (e) {
      return cacheAndReturn({ status: 404 });
    }
  }

  const prisma = require('../config/prisma');

  // Occasion routes: /occasions/:slug
  const occMatch = lowerPath.match(/^\/occasions\/([^/]+)$/);
  if (occMatch) {
    const slug = occMatch[1];
    try {
      const [occ, camp] = await Promise.all([
        prisma.occasion.findFirst({ where: { slug, isActive: true }, select: { id: true } }),
        prisma.seasonalCampaign.findFirst({ where: { slug, isActive: true }, select: { slug: true } }).catch(() => null),
      ]);
      if (camp) return cacheAndReturn({ status: 301, redirectTo: `/${camp.slug}` });
      if (occ) return cacheAndReturn({ status: 200, canonical: lowerPath });
    } catch (e) {}
    return cacheAndReturn({ status: 404 });
  }

  // Category / Shop / Seasonal routes: /shop/:slug, /:slug, /:parent/:slug
  const shopCatMatch = lowerPath.match(/^\/shop\/([^/]+)$/);
  const candidateSlug = shopCatMatch
    ? shopCatMatch[1]
    : (lowerPath.split('/').filter(Boolean).length === 1 ? lowerPath.slice(1) : null);

  if (candidateSlug) {
    try {
      const [cat, occ, camp] = await Promise.all([
        prisma.category.findFirst({ where: { slug: candidateSlug, isActive: true }, select: { id: true, slug: true } }),
        prisma.occasion.findFirst({ where: { slug: candidateSlug, isActive: true }, select: { id: true } }),
        prisma.seasonalCampaign.findFirst({ where: { slug: candidateSlug, isActive: true }, select: { id: true } }).catch(() => null),
      ]);
      if (cat || occ || camp) {
        return cacheAndReturn({ status: 200, canonical: lowerPath });
      }
    } catch (e) {}
  }

  // Fallback: check active Redirect table (excluding self-loops or known cake sub-loops)
  try {
    const redir = await prisma.redirect.findFirst({
      where: { isActive: true, sourceUrl: lowerPath }
    });
    if (redir && redir.targetUrl && redir.targetUrl.toLowerCase() !== lowerPath) {
      const target = redir.targetUrl.replace(/\/+$/, '') || '/';
      if (!EXPLICIT_PERMANENT_REDIRECTS[target.toLowerCase()]) {
        return cacheAndReturn({ status: 301, redirectTo: target });
      }
    }
  } catch (e) {}

  return cacheAndReturn({ status: 404 });
};

// Idempotent startup repair: ensures every plant product in DB has clean, species-accurate
// "plants in hyderabad" / "plants near me" SEO metadata (fixes corrupted bouquet overrides,
// >60-char titles, empty imageAlt, and missing local plant keywords without modifying product data).
const PLANT_SEO_SCHEMA_VERSION = 2;

const repairPlantProductSeoInDb = async () => {
  try {
    const prisma = require('../config/prisma');
    const plantProducts = await prisma.product.findMany({
      where: {
        isVisible: true,
        categories: {
          some: {
            category: {
              slug: {
                in: ['plants', 'indoor-plants', 'outdoor-plants', 'garden-plants', 'live-plants', 'succulents', 'air-purifying']
              }
            }
          }
        }
      },
      include: {
        images: { orderBy: { isPrimary: 'desc' }, take: 3 },
        categories: { include: { category: { select: { name: true, slug: true } } } }
      }
    });

    if (!plantProducts.length) return { checked: 0, updated: 0 };

    let updatedCount = 0;
    for (const prod of plantProducts) {
      const existing = prod.seoSettings && typeof prod.seoSettings === 'object' ? prod.seoSettings : {};
      const existingTitle = String(existing.seoTitle || existing.metaTitle || '').trim();
      const existingAlt = String(existing.imageAlt || '').trim();
      const existingKeywords = Array.isArray(existing.secondaryKeywords) ? existing.secondaryKeywords : [];
      const hasCorruptedBouquet =
        !/bouquet/i.test(prod.name || '') &&
        /\bbouquet\b|flower\s+bouquet/i.test(
          `${existingTitle} ${existing.h1 || ''} ${existing.focusKeyword || ''} ${existing.seoDescription || ''} ${existing.metaDescription || ''}`
        );
      const needsUpgrade =
        existing.plantSeoVersion !== PLANT_SEO_SCHEMA_VERSION ||
        hasCorruptedBouquet ||
        !existingTitle ||
        existingTitle.length > 60 ||
        existingAlt.length < 10 ||
        !existingKeywords.some((k) => /plants\s+near\s+me/i.test(String(k))) ||
        !existingKeywords.some((k) => /plants\s+in\s+hyderabad/i.test(String(k)));

      if (!needsUpgrade) continue;

      const primaryCategoryName = prod.categories?.[0]?.category?.name || 'Plants';
      const generated = generateProductSeo(
        {
          id: prod.id,
          _id: prod.id,
          name: prod.name,
          title: prod.name,
          description: prod.description || '',
          category: primaryCategoryName,
          price: Number(prod.price || 0),
          slug: prod.slug,
          images: (prod.images || []).map((img) => img.url)
        },
        null // Force clean species-accurate plant SEO generation
      );

      // Keep genuine custom alt text if it is non-empty and not corrupted bouquet text
      const keepCustomAlt = !hasCorruptedBouquet && existingAlt.length >= 15 && !/bouquet/i.test(existingAlt);
      const mergedSeo = {
        ...existing,
        focusKeyword: generated.focusKeyword,
        secondaryKeywords: generated.secondaryKeywords,
        seoTitle: generated.seoTitle,
        metaTitle: generated.seoTitle,
        seoDescription: generated.metaDescription,
        metaDescription: generated.metaDescription,
        h1: `${prod.name} in Hyderabad`.length <= 65 ? `${prod.name} in Hyderabad` : prod.name,
        slug: existing.slug || generated.slug,
        imageAlt: keepCustomAlt ? existingAlt : generated.imageAlt,
        canonicalUrl: `${SITE_URL}/product/${prod.id}`,
        ogImage: existing.ogImage || generated.ogImage || (prod.images?.[0]?.url || ''),
        noindex: false,
        isManual: true,
        score: generated.score,
        passed: generated.passed,
        warnings: generated.warnings,
        plantSeoVersion: PLANT_SEO_SCHEMA_VERSION,
        updatedAt: new Date().toISOString()
      };

      await prisma.product.update({
        where: { id: prod.id },
        data: { seoSettings: mergedSeo }
      });
      updatedCount += 1;
    }

    if (updatedCount > 0) {
      invalidateSitemapCache();
      console.log(`🌿 Repaired & optimized plant SEO metadata for ${updatedCount}/${plantProducts.length} live plant products`);
    }
    return { checked: plantProducts.length, updated: updatedCount };
  } catch (err) {
    console.warn('⚠️ Plant product SEO startup repair skipped:', err.message);
    return { checked: 0, updated: 0, error: err.message };
  }
};

module.exports = {
  generateSitemapXml,
  generateSitemapIndexXml,
  generatePagesSitemapXml,
  generateCategoriesSitemapXml,
  generateProductsSitemapXml,
  generateOccasionsSitemapXml,
  generateBlogSitemapXml,
  generateFullSitemapXml,
  invalidateSitemapCache,
  sitemapCache,
  generateRobotsTxt,
  generateApiRobotsTxt,
  renderCrawlerHtml,
  renderSitemapUiHtml,
  getSitemapData,
  resolveProductIdentifier,
  resolvePublicRouteStatus,
  repairPlantProductSeoInDb,
  BRAND_NAME,
  SITE_URL,
  PHONE_NUMBER,
  STUDIO_ADDRESS
};

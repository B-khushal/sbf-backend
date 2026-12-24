const express = require('express');
const router = express.Router();
const {
  generateSitemapXml,
  generateSitemapIndexXml,
  generatePagesSitemapXml,
  generateCategoriesSitemapXml,
  generateProductsSitemapXml,
  generateOccasionsSitemapXml,
  generateBlogSitemapXml,
  generateFullSitemapXml,
  invalidateSitemapCache,
  generateRobotsTxt,
  generateApiRobotsTxt,
  renderCrawlerHtml,
  renderSitemapUiHtml,
  getSitemapData,
  resolvePublicRouteStatus
} = require('../services/seoService');
const { protectSeoAdminOrService } = require('../middleware/seoServiceAuth');
const {
  getSeoOverviewStats,
  getProductsSeoList,
  updateProductSeo,
  generateProductSeoSingle,
  bulkGenerateSeo,
  getCategoriesSeoList,
  updateCategorySeo,
  bulkGenerateCategoriesSeo,
  exportSeoCsv,
  importSeoCsv,
  getValentineCalendarData,
  getPublicGlobalSeoSettings,
  updateAdminGlobalSeoSettings,
  getPublicBlogs,
  getPublicBlogBySlug,
  getAdminBlogs,
  createAdminBlog,
  updateAdminBlog,
  deleteAdminBlog,
  getAdminSeoHealthAudit,
  getAdminKeywordMappings,
  syncAdminKeywordMappings,
  saveAdminKeywordMapping,
  removeAdminKeywordMapping,
  exportAdminKeywordMappingsCsv,
  importAdminKeywordMappingsCsv,
  getAdminBacklinks,
  saveAdminBacklink,
  removeAdminBacklink,
  getAdminSeoPerformance,
  getAdminGscAnalytics,
  captureAdminGscSnapshot,
  getPublicStaticPages,
  getPublicStaticPageByPath,
  getAdminStaticPages,
  createAdminStaticPage,
  updateAdminStaticPage,
  deleteAdminStaticPage,
  getSeoSiteStatus
} = require('../controllers/seoController');

// Helper to send XML responses
const sendXmlResponse = (res, xml) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
  return res.status(200).send(xml);
};

// Helper to send HTML UI responses
const sendHtmlResponse = (res, html) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
  return res.status(200).send(html);
};

// Check if an explicit HTML UI view was requested via query param (?format=html)
// XML endpoints must ALWAYS return XML regardless of User-Agent or Accept header (no cloaking)
const isExplicitHtmlRequest = (req) => {
  return req.query.format === 'html';
};

// @desc    Human-readable Interactive Sitemap UI Routes
// @route   GET /sitemap, /site-map, /sitemap/:section
// @access  Public
router.get(['/sitemap', '/site-map', '/sitemap/:section'], async (req, res) => {
  try {
    const section = (req.params.section || '').toLowerCase();
    let type = 'index';
    if (section === 'pages' || section === 'static') type = 'pages';
    else if (section === 'categories') type = 'categories';
    else if (section === 'products') type = 'products';
    else if (section === 'occasions') type = 'occasions';
    else if (section === 'blog' || section === 'blogs') type = 'blog';

    if (req.query.format === 'xml') {
      const xml = await generateSitemapXml(type);
      return sendXmlResponse(res, xml);
    }

    const html = await renderSitemapUiHtml(type);
    return sendHtmlResponse(res, html);
  } catch (error) {
    console.error('Error rendering human sitemap UI:', error);
    return res.status(500).send('Internal Server Error rendering sitemap UI');
  }
});

// @desc    Sitemap Data JSON API for Frontend UI & Mobile Clients
// @route   GET /api/seo/sitemap-data or /sitemap-data
// @access  Public
router.get(['/sitemap-data', '/api/seo/sitemap-data'], async (req, res) => {
  try {
    const type = req.query.type || 'index';
    const data = await getSitemapData(type);
    res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=3600');
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Error fetching sitemap JSON data:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @desc    Primary Sitemap Index (or full sitemap if ?format=full)
// @route   GET /api/seo/sitemap.xml or /sitemap.xml
// @access  Public
router.get(['/sitemap.xml', '/sitemap-index.xml'], async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('index');
      return sendHtmlResponse(res, html);
    }

    const format = req.query.format;
    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = format === 'full' || format === 'single'
      ? await generateFullSitemapXml(force)
      : await generateSitemapIndexXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating sitemap index:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating sitemap</error>');
  }
});

// @desc    Static & Location Pages Sitemap
// @route   GET /api/seo/sitemap-pages.xml or /sitemap-static.xml
// @access  Public
router.get(['/sitemap-pages.xml', '/sitemap-static.xml'], async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('pages');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generatePagesSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating pages sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating pages sitemap</error>');
  }
});

// @desc    Product Categories Sitemap
// @route   GET /api/seo/sitemap-categories.xml
// @access  Public
router.get('/sitemap-categories.xml', async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('categories');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generateCategoriesSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating categories sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating categories sitemap</error>');
  }
});

// @desc    Individual Products Sitemap (with Google Image XML tags)
// @route   GET /api/seo/sitemap-products.xml
// @access  Public
router.get('/sitemap-products.xml', async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('products');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generateProductsSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating products sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating products sitemap</error>');
  }
});

// @desc    Occasions Sitemap
// @route   GET /api/seo/sitemap-occasions.xml
// @access  Public
router.get('/sitemap-occasions.xml', async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('occasions');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generateOccasionsSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating occasions sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating occasions sitemap</error>');
  }
});

// @desc    Blog & Guides Sitemap
// @route   GET /api/seo/sitemap-blog.xml
// @access  Public
router.get(['/sitemap-blog.xml', '/sitemap-blogs.xml'], async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('blog');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generateBlogSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating blog sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating blog sitemap</error>');
  }
});

// @desc    Full Combined Sitemap
// @route   GET /api/seo/sitemap-full.xml
// @access  Public
router.get('/sitemap-full.xml', async (req, res) => {
  try {
    if (isExplicitHtmlRequest(req)) {
      const html = await renderSitemapUiHtml('index');
      return sendHtmlResponse(res, html);
    }

    const force = req.query.force === 'true' || req.query.refresh === '1';
    const xml = await generateFullSitemapXml(force);
    return sendXmlResponse(res, xml);
  } catch (error) {
    console.error('Error generating full sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Error generating full sitemap</error>');
  }
});

// @desc    Invalidate Sitemap Cache
// @route   POST /api/seo/invalidate-cache
// @access  Public
router.post('/invalidate-cache', (req, res) => {
  invalidateSitemapCache();
  return res.status(200).json({ success: true, message: 'Sitemap cache invalidated successfully' });
});

// @desc    Dynamic Robots.txt (host-aware: storefront vs api.sbflorist.in)
// @route   GET /api/seo/robots.txt or /robots.txt
// @access  Public
router.get('/robots.txt', (req, res) => {
  try {
    const host = String(req.hostname || req.headers.host || '').toLowerCase();
    const isApiHost = host.startsWith('api.') || req.baseUrl === '/api/seo';
    const robots = isApiHost ? generateApiRobotsTxt() : generateRobotsTxt();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(robots);
  } catch (error) {
    console.error('Error generating robots.txt:', error);
    return res.status(500).send('User-agent: *\nAllow: /\n');
  }
});

// @desc    Lightweight route validation endpoint for Nginx auth_request (real HTTP 200/301/404/410)
// @route   GET /api/seo/route-check?path=/...
// @access  Public
// Note: Nginx auth_request only accepts 2xx (allow), 401 (redirect), and 403 (not found/gone).
router.get('/route-check', async (req, res) => {
  try {
    const rawPath = req.query.path || req.headers['x-original-uri'] || '/';
    const result = await resolvePublicRouteStatus(rawPath);

    res.setHeader('Cache-Control', 'no-store');
    if (result.status === 200) {
      res.setHeader('X-Route-Status', '200');
      return res.status(200).end();
    }
    if (result.status === 301 && result.redirectTo) {
      res.setHeader('X-Route-Status', '301');
      res.setHeader('X-Redirect-Target', result.redirectTo);
      return res.status(401).end();
    }
    res.setHeader('X-Route-Status', String(result.status || 404));
    return res.status(403).end();
  } catch (error) {
    console.error('Error in /api/seo/route-check:', error);
    // Fail open on transient DB errors rather than falsely 404-ing live products
    return res.status(200).end();
  }
});

// @desc    Universal SEO HTML Prerender for search crawlers
// @route   GET /api/seo/render
// @access  Public
router.get('/render', async (req, res) => {
  try {
    const targetPath = req.query.path || '/';
    const result = await renderCrawlerHtml(targetPath);
    const html = typeof result === 'object' && result.html ? result.html : String(result);
    const statusCode = typeof result === 'object' && result.status ? result.status : 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', statusCode === 404 ? 'no-cache, no-store' : 'public, max-age=1800, s-maxage=3600');
    return res.status(statusCode).send(html);
  } catch (error) {
    console.error('Error rendering crawler HTML:', error);
    return res.status(500).send('Internal Server Error rendering page');
  }
});

// @desc    Dynamic Valentine's Calendar and Seasonal Content API
// @route   GET /api/seo/valentine-calendar
// @access  Public
router.get('/valentine-calendar', getValentineCalendarData);

// @desc    Public Global SEO Settings, Static Page Overrides & Blog Endpoints
// @route   GET /api/seo/global-settings, /api/seo/static-pages, /api/seo/blogs, /api/seo/blogs/:slug
// @access  Public
router.get('/global-settings', getPublicGlobalSeoSettings);
router.get('/static-pages', getPublicStaticPages);
router.get('/static-pages/by-path', getPublicStaticPageByPath);
router.get('/blogs', getPublicBlogs);
router.get('/blogs/:slug', getPublicBlogBySlug);

// ── Admin & Autonomous SEO Engine Management Endpoints ─────────────
router.get('/site-status', protectSeoAdminOrService, getSeoSiteStatus);
router.get('/admin/stats', protectSeoAdminOrService, getSeoOverviewStats);
router.get('/admin/health', protectSeoAdminOrService, getAdminSeoHealthAudit);
router.get('/admin/global-settings', protectSeoAdminOrService, getPublicGlobalSeoSettings);
router.put('/admin/global-settings', protectSeoAdminOrService, updateAdminGlobalSeoSettings);
router.get('/admin/products', protectSeoAdminOrService, getProductsSeoList);
router.put('/admin/products/:id', protectSeoAdminOrService, updateProductSeo);
router.post('/admin/products/generate/:id', protectSeoAdminOrService, generateProductSeoSingle);
router.post('/admin/products/bulk-generate', protectSeoAdminOrService, bulkGenerateSeo);
router.get('/admin/categories', protectSeoAdminOrService, getCategoriesSeoList);
router.put('/admin/categories/:id', protectSeoAdminOrService, updateCategorySeo);
router.post('/admin/categories/bulk-generate', protectSeoAdminOrService, bulkGenerateCategoriesSeo);
router.get('/admin/static-pages', protectSeoAdminOrService, getAdminStaticPages);
router.post('/admin/static-pages', protectSeoAdminOrService, createAdminStaticPage);
router.put('/admin/static-pages/:id', protectSeoAdminOrService, updateAdminStaticPage);
router.delete('/admin/static-pages/:id', protectSeoAdminOrService, deleteAdminStaticPage);
router.get('/admin/blogs', protectSeoAdminOrService, getAdminBlogs);
router.post('/admin/blogs', protectSeoAdminOrService, createAdminBlog);
router.put('/admin/blogs/:id', protectSeoAdminOrService, updateAdminBlog);
router.delete('/admin/blogs/:id', protectSeoAdminOrService, deleteAdminBlog);
router.get('/admin/export-csv', protectSeoAdminOrService, exportSeoCsv);
router.post('/admin/import-csv', protectSeoAdminOrService, importSeoCsv);

// Keyword Mapping CRM Routes
router.get('/admin/keyword-mappings', protectSeoAdminOrService, getAdminKeywordMappings);
router.post('/admin/keyword-mappings/sync', protectSeoAdminOrService, syncAdminKeywordMappings);
router.get('/admin/keyword-mappings/export', protectSeoAdminOrService, exportAdminKeywordMappingsCsv);
router.post('/admin/keyword-mappings/import', protectSeoAdminOrService, importAdminKeywordMappingsCsv);
router.post('/admin/keyword-mappings', protectSeoAdminOrService, saveAdminKeywordMapping);
router.put('/admin/keyword-mappings/:id', protectSeoAdminOrService, saveAdminKeywordMapping);
router.delete('/admin/keyword-mappings/:id', protectSeoAdminOrService, removeAdminKeywordMapping);

// Backlink & Authority Tracker Routes
router.get('/admin/backlinks', protectSeoAdminOrService, getAdminBacklinks);
router.post('/admin/backlinks', protectSeoAdminOrService, saveAdminBacklink);
router.put('/admin/backlinks/:id', protectSeoAdminOrService, saveAdminBacklink);
router.delete('/admin/backlinks/:id', protectSeoAdminOrService, removeAdminBacklink);

// SEO & Conversion Performance Dashboard & Google Search Console API Routes
router.get('/admin/performance', protectSeoAdminOrService, getAdminSeoPerformance);
router.get('/admin/gsc-analytics', protectSeoAdminOrService, getAdminGscAnalytics);
router.post('/admin/gsc-snapshot', protectSeoAdminOrService, captureAdminGscSnapshot);

module.exports = router;

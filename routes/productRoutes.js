const express = require('express');
const router = express.Router();
const {
  getProducts,
  getBudgetFriendlyProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  getTopProducts,
  getFeaturedProducts,
  getNewProducts,
  getAdminProducts,
  toggleProductVisibility,
  toggleProductNewStatus,
  getLowStockProducts,
  getProductCategories,
  getCategoriesWithCounts,
  getProductsByCategory,
  addToWishlist,
  removeFromWishlist,
  getPendingProducts,
  approveProduct,
  rejectProduct,
  bulkUpdateValentineSettings,
  getSectionProductsForSorting,
  updateSectionProductsOrder,
  bulkUpdateSectionProducts,
  resetSectionProductsOrder,
  bulkReorderProducts,
  getOrderAuditLogs,
  rollbackOrderChanges,
  getSharePreview,
  getVideoSitemap,
  getProductsByOccasionSlug,
  getHomepageOccasionsBundle,
  getOverviewStats,
  getProductsByCatalogType,
  executeBulkAction,
  restoreProductVersion,
  exportProductCatalog,
  getMerchandisingSettings,
  updateMerchandisingSettings,
  getMerchandisingPreview,
  bumpRotationVersion,
  getMerchandisingAnalytics,
  recordMerchandisingEvent,
} = require('../controllers/productController');


const {
  createProductReview,
  getProductReviews,
  getReviewEligibility,
} = require('../controllers/reviewController');
const { protect, admin, adminOrVendor, optionalProtect } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const Product = require('../models/Product');
const mongoose = require('mongoose');
const path = require('path');
const { fixProductDetails } = require(path.join(__dirname, '../scripts/fixProductDetails'));
const fixVendorProducts = require('../scripts/fixVendorProducts');
const fixApprovalStatuses = require('../scripts/fixApprovalStatuses');

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Debug route to check database connection and collection
router.get('/debug/connection', async (req, res) => {
  try {
    const state = mongoose.connection.readyState;
    const states = {
      0: 'disconnected',
      1: 'connected',
      2: 'connecting',
      3: 'disconnecting',
      4: 'uninitialized'
    };
    
    const collection = mongoose.connection.collection('products');
    const count = await collection.countDocuments();
    
    res.json({
      connectionState: states[state],
      databaseName: mongoose.connection.name,
      collectionName: 'products',
      documentCount: count,
      connectionString: mongoose.connection.client.s.url
    });
  } catch (error) {
    console.error("Database connection debug error:", error);
    res.status(500).json({ error: error.message });
  }
});

// Debug route to list all products
router.get('/debug/list', async (req, res) => {
  try {
    const products = await Product.find({});
    console.log("Total products in database:", products.length);
    console.log("Products:", products);
    res.json({ products });
  } catch (error) {
    console.error("Error listing products:", error);
    res.status(500).json({ message: "Error listing products" });
  }
});

router.route('/')
  .get(getProducts)
  .post(protect, adminOrVendor, createProduct);

router.get('/top', getTopProducts);
router.get('/featured', getFeaturedProducts);
router.get('/new', getNewProducts);
router.get('/categories', getProductCategories);
router.get('/categories-with-counts', getCategoriesWithCounts);
router.get('/seo/video-sitemap', getVideoSitemap);

router.get('/share-preview/:type/:idOrSlug', getSharePreview);

router.get('/category/:category', getProductsByCategory);
router.get('/budget-friendly', getBudgetFriendlyProducts);

router.route('/:id')
  .get(optionalProtect, getProductById)
  .put(protect, adminOrVendor, updateProduct)
  .delete(protect, adminOrVendor, deleteProduct);

router.get(
  '/:id/reviews/eligibility',
  protect,
  createRateLimiter({
    windowMs: 60 * 1000,
    max: 30,
    message: 'Too many eligibility checks. Please try again shortly.',
  }),
  getReviewEligibility
);

router.route('/:id/reviews')
  .get(optionalProtect, getProductReviews)
  .post(
    protect,
    createRateLimiter({
      windowMs: 60 * 60 * 1000,
      max: 8,
      message: 'Too many review submissions. Please wait before trying again.',
    }),
    createProductReview
  );

// Admin routes for product management
router.get('/admin/export', protect, adminOrVendor, exportProductCatalog);
router.get('/export', protect, adminOrVendor, exportProductCatalog);
router.get('/admin/overview-stats', protect, adminOrVendor, getOverviewStats);
router.post('/admin/bulk-action', protect, adminOrVendor, executeBulkAction);
router.get('/type/:type', getProductsByCatalogType);
router.post('/:id/restore-version', protect, adminOrVendor, restoreProductVersion);
router.get('/admin/list', protect, adminOrVendor, getAdminProducts);
router.get('/admin/all', protect, adminOrVendor, getAdminProducts);
router.get('/admin/products', protect, adminOrVendor, getAdminProducts);

router.put('/admin/:id/toggle-visibility', protect, adminOrVendor, toggleProductVisibility);
router.put('/:id/visibility', protect, adminOrVendor, toggleProductVisibility);
router.put('/:id/toggle-visibility', protect, adminOrVendor, toggleProductVisibility);
router.put('/admin/:id/toggle-new', protect, adminOrVendor, toggleProductNewStatus);
router.get('/admin/low-stock', protect, adminOrVendor, getLowStockProducts);
router.get('/admin/pending-approval', protect, admin, getPendingProducts);
router.put('/admin/:id/approve', protect, admin, approveProduct);
router.put('/admin/:id/reject', protect, admin, rejectProduct);
router.post('/admin/bulk-valentine', protect, admin, bulkUpdateValentineSettings);

// Display order management routes (admin only)
router.get('/order/:section', protect, admin, getSectionProductsForSorting);
router.put('/order/update', protect, admin, updateSectionProductsOrder);
router.put('/order/bulk-reorder', protect, admin, bulkReorderProducts);
router.get('/order/audit-logs', protect, admin, getOrderAuditLogs);
router.post('/order/rollback', protect, admin, rollbackOrderChanges);
router.put('/order/bulk-update', protect, admin, bulkUpdateSectionProducts);
router.post('/order/reset', protect, admin, resetSectionProductsOrder);

// Merchandising engine & smart rotation routes
router.get('/merchandising/settings', protect, admin, getMerchandisingSettings);
router.put('/merchandising/settings', protect, admin, updateMerchandisingSettings);
router.get('/merchandising/preview/:section', protect, admin, getMerchandisingPreview);
router.post('/merchandising/rotate-now/:section', protect, admin, bumpRotationVersion);
router.get('/merchandising/analytics', protect, admin, getMerchandisingAnalytics);
router.post('/merchandising/track', recordMerchandisingEvent);

// @route   GET /api/products/category/:category
// @desc    Get products by category
// @access  Public
router.get('/category/:category', getProductsByCategory);

// @route   GET /api/products/occasions-homepage-bundle
// @desc    Single cached bundle of homepage occasions + top compact products
// @access  Public
router.get('/occasions-homepage-bundle', getHomepageOccasionsBundle);

// @route   GET /api/products/by-occasion/:slug
// @desc    Get products by occasion slug
// @access  Public
router.get('/by-occasion/:slug', getProductsByOccasionSlug);

// @route   POST /api/products/fix-details
// @desc    Fix malformed product details (migration endpoint)
// @access  Private/Admin
router.post('/fix-details', protect, admin, async (req, res) => {
  try {
    console.log('🔧 Starting product details migration via API...');
    
    // Import the fix function
    await fixProductDetails();
    
    res.json({
      success: true,
      message: 'Product details migration completed successfully'
    });
  } catch (error) {
    console.error('❌ Migration failed:', error);
    res.status(500).json({
      success: false,
      message: 'Migration failed',
      error: error.message
    });
  }
});

// @route   POST /api/products/fix-vendor-products
// @desc    Fix products missing vendor field (migration endpoint)
// @access  Private/Admin
router.post('/fix-vendor-products', protect, admin, async (req, res) => {
  try {
    console.log('🔧 Starting vendor products migration via API...');
    
    await fixVendorProducts();
    
    res.json({
      success: true,
      message: 'Vendor products migration completed successfully'
    });
  } catch (error) {
    console.error('❌ Migration failed:', error);
    res.status(500).json({
      success: false,
      message: 'Migration failed',
      error: error.message
    });
  }
});

// @route   POST /api/products/fix-approval-statuses
// @desc    Fix products missing approval status (migration endpoint)
// @access  Private/Admin
router.post('/fix-approval-statuses', protect, admin, async (req, res) => {
  try {
    console.log('🔧 Starting approval statuses migration via API...');
    
    await fixApprovalStatuses();
    
    res.json({
      success: true,
      message: 'Approval statuses migration completed successfully'
    });
  } catch (error) {
    console.error('❌ Migration failed:', error);
    res.status(500).json({
      success: false,
      message: 'Migration failed',
      error: error.message
    });
  }
});

// @route   POST /api/products/:id/wishlist
// @desc    Add to wishlist
// @access  Private
router.route('/:id/wishlist').post(protect, addToWishlist);

// @route   DELETE /api/products/:id/wishlist
// @desc    Remove from wishlist
// @access  Private
router.route('/:id/wishlist').delete(protect, removeFromWishlist);

module.exports = router;

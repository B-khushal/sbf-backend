const Product = require("../models/Product");
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Order = require('../models/Order');
const Review = require('../models/Review');
const SectionSortingPreference = require('../models/SectionSortingPreference');
const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const ActivityLog = require('../models/ActivityLog');
const prisma = require('../config/prisma');
const merchandisingService = require('../services/merchandisingService');
const {
  normalizeOccasionSlug,
  scoreCuratedOccasionMatch,
  toCompactProductCard,
} = require('../utils/occasionMatcher');

// Shared in-memory caches for blazing-fast Shop by Occasion & occasion landing pages
const OCCASION_CACHE_TTL_MS = 60 * 1000;
let occasionCatalogSnapshot = null;
let occasionCatalogSnapshotAt = 0;
let occasionCatalogSnapshotInFlight = null;
const occasionResponseCache = new Map();
const homepageOccasionsBundleCache = new Map();

const invalidateOccasionCaches = () => {
  occasionCatalogSnapshot = null;
  occasionCatalogSnapshotAt = 0;
  occasionResponseCache.clear();
  homepageOccasionsBundleCache.clear();
  try {
    const occasionCtrl = require('./occasionController');
    if (occasionCtrl && typeof occasionCtrl.clearOccasionsCache === 'function') {
      // Avoid recursive loop: occasionController calls invalidateOccasionCaches only when invoked directly
    }
  } catch {}
};

const loadOccasionCatalogSnapshot = async () => {
  const now = Date.now();
  if (occasionCatalogSnapshot && now - occasionCatalogSnapshotAt < OCCASION_CACHE_TTL_MS) {
    return occasionCatalogSnapshot;
  }
  if (occasionCatalogSnapshotInFlight) {
    return occasionCatalogSnapshotInFlight;
  }

  occasionCatalogSnapshotInFlight = (async () => {
    const Occasion = require('../models/Occasion');
    const Category = require('../models/Category');

    const [rawProducts, allCategories, allOccasions, links] = await Promise.all([
      Product.find({}),
      Category.find({}),
      Occasion.find({ status: 'active' }).sort({ displayOrder: 1, name: 1 }),
      loadCategoryAndOccasionLinks(),
    ]);

    const visibleProducts = (rawProducts || []).filter((p) => !p.hidden && p.isVisible !== false);
    // Pre-attach review stats in a single batched DB query for the entire catalog
    const allProducts = await addReviewStats(visibleProducts);

    const cakesParent = (allCategories || []).find(
      (c) => c.slug === 'cakes' || (c.name && c.name.toLowerCase() === 'cakes')
    );
    const cakesParentId = cakesParent
      ? String(cakesParent.id || cakesParent._id)
      : '6a61de1b59b09c0ea42c416c';
    const cakeSubcatIds = new Set(
      (allCategories || [])
        .filter((c) => String(c.parentId) === cakesParentId)
        .map((c) => String(c.id || c._id))
    );

    const occasionBySlug = new Map();
    const categoryBySlug = new Map();
    for (const occ of allOccasions || []) {
      const obj = typeof occ.toObject === 'function' ? occ.toObject() : occ;
      if (obj && obj.slug) occasionBySlug.set(String(obj.slug).toLowerCase(), obj);
    }
    for (const cat of allCategories || []) {
      const obj = typeof cat.toObject === 'function' ? cat.toObject() : cat;
      if (obj && obj.slug) categoryBySlug.set(String(obj.slug).toLowerCase(), obj);
    }

    const snapshot = {
      allProducts,
      allCategories: allCategories || [],
      allOccasions: (allOccasions || []).map((o) => (typeof o.toObject === 'function' ? o.toObject() : o)),
      occasionBySlug,
      categoryBySlug,
      pcMap: links.pcMap,
      poMap: links.poMap,
      cakesParentId,
      cakeSubcatIds,
    };

    occasionCatalogSnapshot = snapshot;
    occasionCatalogSnapshotAt = Date.now();
    return snapshot;
  })().finally(() => {
    occasionCatalogSnapshotInFlight = null;
  });

  return occasionCatalogSnapshotInFlight;
};

// Helper function to clean product data before saving
const cleanProductData = (product) => {
  // Fix details field if it's malformed
  if (product.details && Array.isArray(product.details)) {
    const cleanedDetails = [];
    for (let detail of product.details) {
      if (typeof detail === 'string') {
        // Check if it's a malformed nested array string
        if (detail.startsWith('[') && detail.endsWith(']')) {
          try {
            const parsed = JSON.parse(detail);
            if (Array.isArray(parsed)) {
              // Flatten the nested array
              for (let item of parsed) {
                if (Array.isArray(item)) {
                  cleanedDetails.push(...item.filter(i => typeof i === 'string'));
                } else if (typeof item === 'string') {
                  cleanedDetails.push(item);
                }
              }
            } else {
              cleanedDetails.push(detail);
            }
          } catch (parseError) {
            cleanedDetails.push(detail);
          }
        } else {
          cleanedDetails.push(detail);
        }
      }
    }
    product.details = cleanedDetails;
  }

  // Fix careInstructions field if it's malformed
  if (product.careInstructions && Array.isArray(product.careInstructions)) {
    const cleanedCareInstructions = [];
    for (let instruction of product.careInstructions) {
      if (typeof instruction === 'string') {
        // Check if it's a malformed nested array string
        if (instruction.startsWith('[') && instruction.endsWith(']')) {
          try {
            const parsed = JSON.parse(instruction);
            if (Array.isArray(parsed)) {
              // Flatten the nested array
              for (let item of parsed) {
                if (Array.isArray(item)) {
                  cleanedCareInstructions.push(...item.filter(i => typeof i === 'string'));
                } else if (typeof item === 'string') {
                  cleanedCareInstructions.push(item);
                }
              }
            } else {
              cleanedCareInstructions.push(instruction);
            }
          } catch (parseError) {
            cleanedCareInstructions.push(instruction);
          }
        } else {
          cleanedCareInstructions.push(instruction);
        }
      }
    }
    product.careInstructions = cleanedCareInstructions;
  }

  return product;
};

// Helper function to add real review statistics to products (ultra-fast batched query)
const addReviewStats = async (products) => {
  const isArray = Array.isArray(products);
  const productArray = isArray ? products : [products];
  if (productArray.length === 0) return products;

  const productIds = productArray.map(p => String(p._id || p.id)).filter(Boolean);
  if (productIds.length === 0) return products;

  try {
    const reviews = await prisma.review.findMany({
      where: {
        productId: { in: productIds },
        status: 'approved'
      },
      select: {
        productId: true,
        rating: true
      }
    });

    const statsMap = new Map();
    for (let i = 0; i < reviews.length; i++) {
      const r = reviews[i];
      const pid = r.productId;
      if (!statsMap.has(pid)) {
        statsMap.set(pid, { total: 0, count: 0 });
      }
      const item = statsMap.get(pid);
      item.total += Number(r.rating || 0);
      item.count += 1;
    }

    for (let i = 0; i < productArray.length; i++) {
      const product = productArray[i];
      const pid = String(product._id || product.id);
      const stats = statsMap.get(pid);
      if (stats && stats.count > 0) {
        product.rating = Math.round((stats.total / stats.count) * 10) / 10;
        product.numReviews = stats.count;
      } else {
        product.rating = typeof product.rating === 'number' ? product.rating : 0;
        product.numReviews = typeof product.numReviews === 'number' ? product.numReviews : (typeof product.reviewCount === 'number' ? product.reviewCount : 0);
      }
    }
  } catch (err) {
    console.error("Error batching review stats:", err.message);
    for (let i = 0; i < productArray.length; i++) {
      const product = productArray[i];
      if (product.rating === undefined) product.rating = 0;
      if (product.numReviews === undefined) product.numReviews = 0;
    }
  }

  return isArray ? productArray : productArray[0];
};

// Helper function to calculate final selling price (considering discounts)
const calculateFinalSellingPrice = (p) => {
  const basePrice = parseFloat(p.price || 0);
  const discount = parseFloat(p.discount || 0);
  if (discount > 0) {
    return Math.round(basePrice * (1 - discount / 100));
  }
  return basePrice;
};

// @desc Fetch all products (with pagination and filtering)
// @route GET /api/products
// @access Public
const getProducts = async (req, res) => {
  try {
    const query = { hidden: false };

    const isBudgetCategory = req.query.category && (
      req.query.category.trim().toLowerCase() === 'budget-friendly' ||
      req.query.category.trim().toLowerCase() === 'budget friendly' ||
      req.query.category.trim().toLowerCase() === 'under-1000'
    );

    if (req.query.category && !isBudgetCategory) {
      const cat = req.query.category.trim();
      const catRegex = new RegExp(`^${cat}$`, 'i');
      query.$or = [
        { category: catRegex },
        { subcategory: catRegex },
        { categories: { $elemMatch: catRegex } }
      ];
    }

    let products = await Product.find(query);

    if (isBudgetCategory) {
      products = products.filter(p => {
        const finalPrice = calculateFinalSellingPrice(p);
        return finalPrice > 0 && finalPrice <= 1000 && p.isAvailable !== false;
      });
    }

    if (req.query.search) {
      const term = req.query.search.toLowerCase().trim();
      products = products.filter(p => 
        (p.title && p.title.toLowerCase().includes(term)) ||
        (p.description && p.description.toLowerCase().includes(term)) ||
        (p.category && p.category.toLowerCase().includes(term))
      );
    }

    let section = 'shop';
    if (req.query.isValentineProduct === 'true' || req.query.productType === 'valentine') {
      section = 'valentine';
      products = products.filter(p => p.isValentineProduct || p.productType === 'valentine');
    } else if (isBudgetCategory) {
      section = 'budget_friendly';
    } else if (req.query.category) {
      section = `category:${req.query.category}`;
    }

    products = await applySavedSortingToProducts(products, section);
    const productsWithReviews = await addReviewStats(products);

    return res.json({ products: productsWithReviews, total: productsWithReviews.length });
  } catch (error) {
    console.error("❌ Error fetching products:", error);
    return res.status(500).json({ message: "Server Error: Failed to fetch products" });
  }
};

// @desc Fetch budget-friendly products (price <= ₹1,000)
// @route GET /api/products/budget-friendly
// @access Public
const getBudgetFriendlyProducts = async (req, res) => {
  try {
    let products = await Product.find({ hidden: false });
    products = products.filter(p => {
      const finalPrice = calculateFinalSellingPrice(p);
      return finalPrice > 0 && finalPrice <= 1000 && p.isAvailable !== false;
    });

    products = await applySavedSortingToProducts(products, 'budget_friendly');
    const productsWithReviews = await addReviewStats(products);

    return res.json({ products: productsWithReviews, total: productsWithReviews.length });
  } catch (error) {
    console.error("❌ Error fetching budget friendly products:", error);
    return res.status(500).json({ message: "Server Error: Failed to fetch budget friendly products" });
  }
};

const getProductById = async (req, res) => {
  try {
    const idOrSlug = req.params.id;
    let product;

    // 1. Try finding directly by ID (handles both preserved MongoDB ObjectIds and PostgreSQL prod_... string IDs)
    if (idOrSlug) {
      product = await Product.findById(idOrSlug);
    }

    // 2. If not found by direct ID, try exact slug match
    if (!product && idOrSlug) {
      product = await Product.findOne({ slug: idOrSlug });
    }

    // 3. If still not found, check preserved legacy IDs in seoSettings (legacyId / legacyMongoId / oldProductId)
    if (!product && idOrSlug) {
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

    // 4. Fallback exact normalized slug match (never fuzzy prefix match to unrelated products)
    if (!product && idOrSlug && !/^[0-9a-f]{24}$/i.test(idOrSlug) && !idOrSlug.startsWith('prod_')) {
      const terms = idOrSlug.split('-');
      const firstTerm = terms[0];
      
      if (firstTerm) {
        const candidates = await Product.find({
          $or: [
            { title: { $regex: new RegExp(firstTerm, 'i') } },
            { valentineSlug: idOrSlug }
          ]
        });

        const slugify = (text) => {
          return text
            .toString()
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^\w\-]+/g, '')
            .replace(/\-\-+/g, '-')
            .replace(/^-+/, '')
            .replace(/-+$/, '');
        };

        product = candidates.find(c => 
          slugify(c.title || c.name || '') === idOrSlug || c.valentineSlug === idOrSlug
        );
      }
    }

    if (!product) return res.status(404).json({ message: "Product not found" });
    
    // Check authorization: admin, platform_admin, or vendor owner
    const userId = (req.user?._id || req.user?.id)?.toString();
    const productOwnerId = (product.user || product.vendorId || product.vendor)?._id?.toString() ||
                           (product.user || product.vendorId || product.vendor)?.toString();
    const isAdmin = Boolean(req.user && (req.user.role === 'admin' || req.user.role === 'platform_admin'));
    const isVendorOwner = Boolean(req.user && req.user.role === 'vendor' && userId && productOwnerId && productOwnerId === userId);
    const isAuthorized = isAdmin || isVendorOwner;

    // Check if product is hidden and user is not admin/vendor owner
    if (product.hidden && !isAuthorized) {
      return res.status(404).json({ message: "Product not found" });
    }

    // Check if product is not approved and user is not admin/vendor owner
    // Products without approval status are treated as approved (backward compatibility)
    if (product.approvalStatus && product.approvalStatus !== 'approved') {
      if (!isAuthorized) {
        return res.status(404).json({ message: "Product not found" });
      }
    }

    console.log('📋 Product from database:', {
      id: product._id,
      title: product.title,
      hasPriceVariants: product.hasPriceVariants,
      priceVariants: product.priceVariants,
      priceVariantsCount: product.priceVariants ? product.priceVariants.length : 'undefined'
    });

    // Add real review statistics
    const productWithReviews = await addReviewStats(product);

    console.log('📋 Product with reviews:', {
      id: productWithReviews._id,
      title: productWithReviews.title,
      hasPriceVariants: productWithReviews.hasPriceVariants,
      priceVariants: productWithReviews.priceVariants,
      priceVariantsCount: productWithReviews.priceVariants ? productWithReviews.priceVariants.length : 'undefined'
    });

    return res.json(productWithReviews);
  } catch (error) {
    console.error("❌ Error fetching product:", error);
    return res.status(500).json({ message: "Error fetching product details" });
  }
};

// @desc Create a new product
// @route POST /api/products
// @access Private/Admin or Vendor
const createProduct = asyncHandler(async (req, res) => {
  console.log('🆕 Creating new product');
  
  const {
    title,
    catalogType,
    description,
    price,
    discount,
    discountType,
    discountPrice,
    comparePrice,
    category,
    subcategory,
    categories,
    countInStock,
    images,
    videos,
    details,
    careInstructions,
    isNewArrival,
    isNew,
    isFeatured,
    hidden,
    isCustomizable,
    customizationOptions,
    hasPriceVariants,
    priceVariants,
    comboItems,
    comboName,
    comboDescription,
    comboSubcategory,
    sameDay,
    productType,
    isValentineProduct,
    showInValentineShop,
    valentineCategories,
    valentineSections,
    availableDates,
    valentineBadge,
    featureInValentineHero,
    enableValentinePricing,
    dateWiseStock,
    dateWisePricing,
    dateWiseOffers,
    dateWiseDeliveryCharges,
    valentineDate,
    isValentineExclusive,
    valentineCategory,
    valentineSeoTitle,
    valentineSeoDescription,
    valentineSlug,
    seasonalCampaigns,
    campaignSettings,
    occasionIds,
    personalizationEnabled,
    personalizationType,
    fieldLabel,
    placeholder,
    minCharacters,
    maxCharacters,
    allowedCharacters,
    personalizationRequired,
    textTransform,
    helperText,
    pricePerCharacter,
    baseIncludedCharacters,
    maxExtraPrice,
    cakeAttributes,
    plantAttributes,
    chocolateAttributes,
    hamperAttributes,
    comboAttributes,
  } = req.body;

  // Auto-map category strings to occasion IDs if they match
  let resolvedOccasionIds = Array.isArray(occasionIds) ? occasionIds : [];
  try {
    const Occasion = require('../models/Occasion');
    const dbOccasions = await Occasion.find({ status: 'active' });
    const finalOccasionIds = new Set(resolvedOccasionIds.map(id => id.toString()));

    const categoryTokens = new Set([
      (category || '').toLowerCase(),
      (subcategory || '').toLowerCase(),
      ...(Array.isArray(categories) ? categories : []).map(c => c.toLowerCase())
    ]);

    dbOccasions.forEach(occ => {
      const occSlug = occ.slug.toLowerCase();
      for (const token of categoryTokens) {
        if (token === occSlug || token.startsWith(occSlug + '-') || token.endsWith('-' + occSlug) || token.includes('-' + occSlug + '-')) {
          finalOccasionIds.add(occ._id.toString());
          break;
        }
      }
    });

    resolvedOccasionIds = Array.from(finalOccasionIds);
  } catch (occMatchErr) {
    console.error('Error auto-mapping occasions inside createProduct:', occMatchErr);
  }

  // If user is a vendor, find their vendor profile and set it
  let vendorId = null;
  let approvalStatus = 'approved'; // Admin products are auto-approved
  
  if (req.user.role === 'vendor') {
    const vendor = await Vendor.findOne({ user: req.user._id });
    if (vendor) {
      vendorId = vendor._id;
      approvalStatus = 'pending'; // Vendor products need approval
    }
  }

  const product = new Product({
    user: req.user._id,
    vendor: vendorId,
    approvalStatus,
    title,
    catalogType: catalogType || undefined,
    description,
    price,
    discount: discount || 0,
    discountType: discountType || 'percentage',
    discountPrice: discountPrice !== undefined && discountPrice !== null && discountPrice !== '' ? Number(discountPrice) : null,
    comparePrice: (Number(discount || 0) > 0 || (discountPrice && Number(discountPrice) > 0 && Number(discountPrice) < Number(price)))
      ? (comparePrice !== undefined && comparePrice !== null && comparePrice !== '' && Number(comparePrice) > Number(price) ? Number(comparePrice) : Number(price))
      : null,
    category,
    categories: categories || [],
    countInStock,
    images,
    videos: videos || [],
    personalizationEnabled: personalizationEnabled || false,
    personalizationType: personalizationType || 'name',
    fieldLabel: fieldLabel || '',
    placeholder: placeholder || '',
    minCharacters: minCharacters !== undefined ? Number(minCharacters) : 1,
    maxCharacters: maxCharacters !== undefined ? Number(maxCharacters) : 10,
    allowedCharacters: allowedCharacters || {
      alphabets: true,
      numbers: false,
      spaces: true,
      hyphen: false,
      ampersand: false,
      period: false,
      emoji: false
    },
    personalizationRequired: personalizationRequired || false,
    textTransform: textTransform || 'original',
    helperText: helperText || '',
    pricePerCharacter: pricePerCharacter !== undefined ? Number(pricePerCharacter) : 0,
    baseIncludedCharacters: baseIncludedCharacters !== undefined ? Number(baseIncludedCharacters) : 0,
    maxExtraPrice: maxExtraPrice !== undefined ? Number(maxExtraPrice) : 0,
    details: details || [],
    careInstructions: careInstructions || [],
    isNew: typeof isNew === 'boolean' ? isNew : Boolean(isNewArrival),
    isFeatured: isFeatured || false,
    hidden: hidden || false,
    sameDay: sameDay !== undefined ? Boolean(sameDay) : true,
    isCustomizable: isCustomizable || false,
    customizationOptions: customizationOptions || {},
    hasPriceVariants: hasPriceVariants ?? false,
    priceVariants: priceVariants ?? [],
    comboItems: comboItems || [],
    comboName: comboName || '',
    comboDescription: comboDescription || '',
    comboSubcategory: comboSubcategory || '',
    subcategory: subcategory || '',
    productType: productType || 'regular',
    isValentineProduct: isValentineProduct || false,
    showInValentineShop: showInValentineShop || false,
    valentineCategories: valentineCategories || [],
    valentineSections: valentineSections || [],
    availableDates: availableDates || [],
    valentineBadge: valentineBadge || '',
    featureInValentineHero: featureInValentineHero || false,
    enableValentinePricing: enableValentinePricing || false,
    dateWiseStock: dateWiseStock || {},
    dateWisePricing: dateWisePricing || {},
    dateWiseOffers: dateWiseOffers || {},
    dateWiseDeliveryCharges: dateWiseDeliveryCharges || {},
    valentineDate: valentineDate || null,
    isValentineExclusive: isValentineExclusive || false,
    valentineCategory: valentineCategory || '',
    valentineSeoTitle: valentineSeoTitle || '',
    valentineSeoDescription: valentineSeoDescription || '',
    valentineSlug: valentineSlug || '',
    seasonalCampaigns: seasonalCampaigns || [],
    campaignSettings: campaignSettings || {},
    occasionIds: resolvedOccasionIds,
    cakeAttributes: cakeAttributes || {},
    plantAttributes: plantAttributes || {},
    chocolateAttributes: chocolateAttributes || {},
    hamperAttributes: hamperAttributes || {},
    comboAttributes: comboAttributes || {},
  });

  console.log('📋 Product object before save:', {
    hasPriceVariants: product.hasPriceVariants,
    priceVariants: product.priceVariants,
    priceVariantsCount: product.priceVariants.length
  });

  const createdProduct = await product.save();
  try {
    const { clearOccasionsCache } = require('./occasionController');
    clearOccasionsCache();
  } catch {
    invalidateOccasionCaches();
  }
  
  console.log('✅ Product created successfully:', {
    hasPriceVariants: createdProduct.hasPriceVariants,
    priceVariants: createdProduct.priceVariants,
    priceVariantsCount: createdProduct.priceVariants.length
  });
  
  res.status(201).json(createdProduct);
});

// @desc Update a product
// @route PUT /api/products/:id
// @access Private/Admin or Vendor (own products only)
const updateProduct = asyncHandler(async (req, res) => {
  
  const {
    title,
    description,
    price,
    catalogType,
    discount,
    discountType,
    discountPrice,
    comparePrice,
    category,
    subcategory,
    categories,
    countInStock,
    images,
    videos,
    details,
    careInstructions,
    isNewArrival,
    isNew,
    isFeatured,
    hidden,
    isCustomizable,
    customizationOptions,
    hasPriceVariants,
    priceVariants,
    comboItems,
    comboName,
    comboDescription,
    comboSubcategory,
    sameDay,
    productType,
    isValentineProduct,
    showInValentineShop,
    valentineCategories,
    valentineSections,
    availableDates,
    valentineBadge,
    featureInValentineHero,
    enableValentinePricing,
    dateWiseStock,
    dateWisePricing,
    dateWiseOffers,
    dateWiseDeliveryCharges,
    valentineDate,
    isValentineExclusive,
    valentineCategory,
    valentineSeoTitle,
    valentineSeoDescription,
    valentineSlug,
    seasonalCampaigns,
    campaignSettings,
    occasionIds,
    personalizationEnabled,
    personalizationType,
    fieldLabel,
    placeholder,
    minCharacters,
    maxCharacters,
    allowedCharacters,
    personalizationRequired,
    textTransform,
    helperText,
    pricePerCharacter,
    baseIncludedCharacters,
    maxExtraPrice,
    cakeAttributes,
    plantAttributes,
    chocolateAttributes,
    hamperAttributes,
    comboAttributes,
  } = req.body;

  const product = await Product.findById(req.params.id);

  if (product) {
    // Check authorization: vendors can only update their own products
    const updateUserId = (req.user?._id || req.user?.id)?.toString();
    const updateProductOwnerId = (product.user || product.vendorId || product.vendor)?._id?.toString() ||
                                 (product.user || product.vendorId || product.vendor)?.toString();
    if (req.user && req.user.role === 'vendor' && (!updateProductOwnerId || updateProductOwnerId !== updateUserId)) {
      res.status(403);
      throw new Error('Not authorized to update this product');
    }

    const resolvedIsNew = typeof isNew === 'boolean'
      ? isNew
      : (typeof isNewArrival === 'boolean' ? isNewArrival : product.isNew);

    // Respect explicit admin occasionIds when provided in Product Edit Page so unchecking an occasion persists cleanly
    let resolvedOccasionIds = Array.isArray(occasionIds) ? occasionIds.map((id) => String(id)) : (product.occasionIds || []);
    if (!Array.isArray(occasionIds)) {
      try {
        const Occasion = require('../models/Occasion');
        const dbOccasions = await Occasion.find({ status: 'active' });
        const finalOccasionIds = new Set(resolvedOccasionIds.map(id => id.toString()));

        const categoryTokens = new Set([
          (category || '').toLowerCase(),
          (subcategory || '').toLowerCase(),
          ...(Array.isArray(categories) ? categories : []).map(c => c.toLowerCase())
        ]);

        dbOccasions.forEach(occ => {
          const occSlug = occ.slug.toLowerCase();
          for (const token of categoryTokens) {
            if (token === occSlug || token.startsWith(occSlug + '-') || token.endsWith('-' + occSlug) || token.includes('-' + occSlug + '-')) {
              finalOccasionIds.add(occ._id.toString());
              break;
            }
          }
        });

        resolvedOccasionIds = Array.from(finalOccasionIds);
      } catch (occMatchErr) {
        console.error('Error auto-mapping occasions inside updateProduct:', occMatchErr);
      }
    }

    const updateData = {
      title,
      catalogType: catalogType || product.catalogType,
      description,
      price,
      discount: discount || 0,
      discountType: discountType || 'percentage',
      discountPrice: discountPrice !== undefined && discountPrice !== null && discountPrice !== '' ? Number(discountPrice) : null,
      comparePrice: (Number(discount || 0) > 0 || (discountPrice && Number(discountPrice) > 0 && Number(discountPrice) < Number(price)))
        ? (comparePrice !== undefined && comparePrice !== null && comparePrice !== '' && Number(comparePrice) > Number(price) ? Number(comparePrice) : Number(price))
        : null,
      category,
      categories: categories || [],
      countInStock,
      images,
      videos: Array.isArray(videos) ? videos : [],
      personalizationEnabled: personalizationEnabled || false,
      personalizationType: personalizationType || 'name',
      fieldLabel: fieldLabel || '',
      placeholder: placeholder || '',
      minCharacters: minCharacters !== undefined ? Number(minCharacters) : 1,
      maxCharacters: maxCharacters !== undefined ? Number(maxCharacters) : 10,
      allowedCharacters: allowedCharacters || {
        alphabets: true,
        numbers: false,
        spaces: true,
        hyphen: false,
        ampersand: false,
        period: false,
        emoji: false
      },
      personalizationRequired: personalizationRequired || false,
      textTransform: textTransform || 'original',
      helperText: helperText || '',
      pricePerCharacter: pricePerCharacter !== undefined ? Number(pricePerCharacter) : 0,
      baseIncludedCharacters: baseIncludedCharacters !== undefined ? Number(baseIncludedCharacters) : 0,
      maxExtraPrice: maxExtraPrice !== undefined ? Number(maxExtraPrice) : 0,
      details: details || [],
      careInstructions: careInstructions || [],
      isNew: resolvedIsNew,
      isFeatured: Boolean(isFeatured),
      hidden: Boolean(hidden),
      sameDay: sameDay !== undefined ? Boolean(sameDay) : true,
      isCustomizable: Boolean(isCustomizable),
      customizationOptions: customizationOptions || {},
      hasPriceVariants: hasPriceVariants ?? false,
      priceVariants: Array.isArray(priceVariants) ? priceVariants : [],
      comboItems: comboItems || [],
      comboName: comboName || '',
      comboDescription: comboDescription || '',
      comboSubcategory: comboSubcategory || '',
      subcategory: subcategory || '',
      productType: productType || 'regular',
      isValentineProduct: isValentineProduct || false,
      showInValentineShop: showInValentineShop || false,
      valentineCategories: valentineCategories || [],
      valentineSections: valentineSections || [],
      availableDates: availableDates || [],
      valentineBadge: valentineBadge || '',
      featureInValentineHero: featureInValentineHero || false,
      enableValentinePricing: enableValentinePricing || false,
      dateWiseStock: dateWiseStock || {},
      dateWisePricing: dateWisePricing || {},
      dateWiseOffers: dateWiseOffers || {},
      dateWiseDeliveryCharges: dateWiseDeliveryCharges || {},
      valentineDate: valentineDate || null,
      isValentineExclusive: isValentineExclusive || false,
      valentineCategory: valentineCategory || '',
      valentineSeoTitle: valentineSeoTitle || '',
      valentineSeoDescription: valentineSeoDescription || '',
      valentineSlug: valentineSlug || '',
      seasonalCampaigns: seasonalCampaigns || [],
      campaignSettings: campaignSettings || {},
      occasionIds: resolvedOccasionIds,
      cakeAttributes: cakeAttributes !== undefined ? cakeAttributes : product.cakeAttributes,
      plantAttributes: plantAttributes !== undefined ? plantAttributes : product.plantAttributes,
      chocolateAttributes: chocolateAttributes !== undefined ? chocolateAttributes : product.chocolateAttributes,
      hamperAttributes: hamperAttributes !== undefined ? hamperAttributes : product.hamperAttributes,
      comboAttributes: comboAttributes !== undefined ? comboAttributes : product.comboAttributes,
    };

    // If vendor updates product, set to pending approval
    if (req.user.role === 'vendor') {
      updateData.approvalStatus = 'pending';
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    try {
      const { clearOccasionsCache } = require('./occasionController');
      clearOccasionsCache();
    } catch {
      invalidateOccasionCaches();
    }

    res.json(updatedProduct);
  } else {
    res.status(404);
    throw new Error('Product not found');
  }
});

// @desc    Delete a product
// @route   DELETE /api/products/:id
// @access  Private/Admin or Vendor (own products only)
const deleteProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    const delUserId = (req.user?._id || req.user?.id)?.toString();
    const delProductOwnerId = (product.user || product.vendorId || product.vendor)?._id?.toString() ||
                              (product.user || product.vendorId || product.vendor)?.toString();
    if (req.user && req.user.role === 'vendor' && (!delProductOwnerId || delProductOwnerId !== delUserId)) {
      return res.status(403).json({ message: 'Not authorized to delete this product' });
    }

    await Product.findByIdAndDelete(req.params.id);
    try {
      const { clearOccasionsCache } = require('./occasionController');
      clearOccasionsCache();
    } catch {
      invalidateOccasionCaches();
    }
    res.json({ message: 'Product removed successfully', success: true });
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({ message: 'Error deleting product', error: error.message });
  }
};

// @desc    Create new review
// @route   POST /api/products/:id/reviews
// @access  Private
const createProductReview = async (req, res) => {
  try {
    console.log("🔍 Creating product review:", {
      productId: req.params.id,
      userId: req.user._id,
      rating: req.body.rating,
      comment: req.body.comment
    });

    const { rating, comment } = req.body;
    
    // Validate input
    if (!rating || !comment) {
      console.log("❌ Missing rating or comment");
      return res.status(400).json({ message: "Rating and comment are required" });
    }

    if (rating < 1 || rating > 5) {
      console.log("❌ Invalid rating:", rating);
      return res.status(400).json({ message: "Rating must be between 1 and 5" });
    }

    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }
    
    // Check if product is hidden
    if (product.hidden) {
      console.log("❌ Cannot review hidden product:", req.params.id);
      return res.status(404).json({ message: "Product not found" });
    }

    const alreadyReviewed = product.reviews.find(
      (r) => r.user.toString() === req.user._id.toString()
    );

    if (alreadyReviewed) {
      console.log("❌ User already reviewed this product");
      return res.status(400).json({ message: "You have already reviewed this product" });
    }

    // For demo purposes, allow reviews without purchase requirement
    // In production, you might want to check for purchase
    // const orders = await Order.find({
    //   user: req.user._id,
    //   "items.product": product._id,
    //   status: "delivered",
    // });
    // if (orders.length === 0) {
    //   return res.status(401).json({
    //     message: "You can only review products you have purchased.",
    //   });
    // }

    const review = {
      name: req.user.name,
      rating: Number(rating),
      comment: comment.trim(),
      user: req.user._id,
      createdAt: new Date()
    };

    console.log("✅ Adding review:", review);

    product.reviews.push(review);
    product.numReviews = product.reviews.length;
    
    // Recalculate average rating
    const totalRating = product.reviews.reduce((acc, item) => item.rating + acc, 0);
    product.rating = totalRating / product.reviews.length;

    console.log("📊 Updated product stats:", {
      numReviews: product.numReviews,
      rating: product.rating
    });

    await product.save();
    
    console.log("✅ Review saved successfully");
    res.status(201).json({ 
      message: "Review added successfully",
      review: review,
      product: {
        numReviews: product.numReviews,
        rating: product.rating
      }
    });
  } catch (error) {
    console.error("❌ Error adding review:", error);
    res.status(500).json({ message: "Error adding review: " + error.message });
  }
};

// @desc    Get top rated products
// @route   GET /api/products/top
// @access  Public
const getTopProducts = async (req, res) => {
  try {
    const products = await Product.find({ hidden: false });
    const topProds = products.filter(p => p.isBestseller || (p.rating && p.rating >= 4));
    const sorted = await applySavedSortingToProducts(topProds.length > 0 ? topProds : products, 'bestsellers');
    const productsWithReviews = await addReviewStats(sorted);
    res.json(productsWithReviews);
  } catch (error) {
    console.error("Error fetching top products:", error);
    res.status(500).json({ message: 'Error fetching top products' });
  }
};

// In-memory cache for homepage featured & new products (TTL: 60s)
let featuredProductsCache = null;
let featuredProductsCacheTime = 0;
let newProductsCache = null;
let newProductsCacheTime = 0;
const SECTION_CACHE_TTL = 60 * 1000;

const invalidateProductSectionCaches = () => {
  featuredProductsCache = null;
  featuredProductsCacheTime = 0;
  newProductsCache = null;
  newProductsCacheTime = 0;
};

// @desc    Get featured products
// @route   GET /api/products/featured
// @access  Public
const getFeaturedProducts = async (req, res) => {
  try {
    const now = Date.now();
    const limit = parseInt(req.query.limit) || 0;

    if (!limit && featuredProductsCache && (now - featuredProductsCacheTime < SECTION_CACHE_TTL)) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json(featuredProductsCache);
    }

    let products = await Product.find({ hidden: false, isFeatured: true });
    if (!products || products.length === 0) {
      const allProds = await Product.find({ hidden: false });
      const featProds = allProds.filter(p => p.isFeatured);
      products = featProds.length > 0 ? featProds : allProds;
    }
    
    // Apply saved sorting
    const sortedProducts = await applySavedSortingToProducts(products, 'featured');
    
    // Add real review statistics
    const productsWithReviews = await addReviewStats(sortedProducts);
    
    if (!limit) {
      featuredProductsCache = productsWithReviews;
      featuredProductsCacheTime = now;
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json(productsWithReviews);
    }

    return res.json(productsWithReviews.slice(0, limit));
  } catch (error) {
    console.error("Error fetching featured products:", error);
    res.status(500).json({ message: "Error fetching featured products" });
  }
};

// @desc    Get new products
// @route   GET /api/products/new
// @access  Public
const getNewProducts = async (req, res) => {
  try {
    const now = Date.now();
    const limit = parseInt(req.query.limit) || 0;

    if (!limit && newProductsCache && (now - newProductsCacheTime < SECTION_CACHE_TTL)) {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json(newProductsCache);
    }

    let products = await Product.find({ hidden: false, isNewArrival: true });
    if (!products || products.length === 0) {
      const allProds = await Product.find({ hidden: false });
      const newProds = allProds.filter(p => p.isNew || p.isNewArrival);
      products = newProds.length > 0 ? newProds : allProds;
    }

    // Apply saved sorting
    const sortedProducts = await applySavedSortingToProducts(products, 'newArrivals');
    
    // Add real review statistics
    const productsWithReviews = await addReviewStats(sortedProducts);
    
    if (!limit) {
      newProductsCache = productsWithReviews;
      newProductsCacheTime = now;
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      return res.json(productsWithReviews);
    }

    return res.json(productsWithReviews.slice(0, limit));
  } catch (error) {
    console.error("Error fetching new products:", error);
    res.status(500).json({ message: 'Error fetching new products' });
  }
};

// @desc Get all products for admin (includes hidden)
// @route GET /api/products/admin/list
// @access Private/Admin or Vendor (vendors see only their products)
const getAdminProducts = async (req, res) => {
  try {
    // const pageSize = 15;
    // const page = Number(req.query.page) || 1;

    const keyword = req.query.search
      ? {
          $or: [
            { title: { $regex: req.query.search, $options: "i" } },
            { category: { $regex: req.query.search, $options: "i" } },
          ],
        }
      : {};

    // Vendors can only see their own products
    const userFilter = req.user.role === 'vendor' 
      ? { user: req.user._id } 
      : {};

    const query = { ...keyword, ...userFilter };

    // No hidden filter for admin
    const count = await Product.countDocuments(query);
    // Remove pagination: fetch all products
    const products = await Product.find(query)
      .sort({ createdAt: -1 });

    // Add real review statistics
    const productsWithReviews = await addReviewStats(products);

    res.json({ products: productsWithReviews, total: count });
  } catch (error) {
    console.error("Error fetching admin products:", error);
    res.status(500).json({ message: "Server Error: Failed to fetch admin products" });
  }
};

// @desc Toggle product visibility
// @route PUT /api/products/admin/:id/toggle-visibility
// @access Private/Admin or Vendor (vendors can only toggle their own products)
const toggleProductVisibility = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: 'Product not found' });

    // Check authorization: vendors can only toggle visibility of their own products
    if (req.user.role === 'vendor' && product.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to toggle visibility of this product' });
    }

    product.hidden = !product.hidden;
    await product.save();
    res.json({
      message: `Product visibility toggled to ${product.hidden ? 'hidden' : 'visible'}`,
      product
    });
  } catch (error) {
    console.error('Error toggling product visibility:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc Toggle product new status
// @route PUT /api/products/admin/:id/toggle-new
// @access Private/Admin or Vendor (vendors can only toggle their own products)
const toggleProductNewStatus = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ message: 'Product not found' });

    // Check authorization: vendors can only toggle "new" status of their own products
    if (req.user.role === 'vendor' && product.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to update this product' });
    }

    product.isNew = !product.isNew;
    await product.save();

    res.json({
      message: `Product marked as ${product.isNew ? 'new' : 'regular'}`,
      product,
    });
  } catch (error) {
    console.error('Error toggling product new status:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc Get low stock products
// @route GET /api/products/admin/low-stock
// @access Private/Admin or Vendor (vendors see only their products)
const getLowStockProducts = async (req, res) => {
  try {
    const lowStockThreshold = 10;
    
    // Vendors can only see their own products
    const userFilter = req.user.role === 'vendor' 
      ? { user: req.user._id } 
      : {};

    const products = await Product.find({
      ...userFilter,
      countInStock: { $lte: lowStockThreshold },
    }).sort({ countInStock: 1 }); // Sort by lowest stock first
    res.json(products);
  } catch (error) {
    console.error('Error fetching low stock products:', error);
    res.status(500).json({ message: 'Error fetching low stock products' });
  }
};

// @desc    Get all unique product categories
// @route   GET /api/products/categories
// @access  Public
const getProductCategories = async (req, res) => {
  try {
    // Use aggregation to get a clean list of unique, non-empty categories from visible products only
    const categories = await Product.aggregate([
      // Only include visible and approved products (or products without status)
      { $match: { 
        hidden: { $ne: true },
        $or: [
          { approvalStatus: 'approved' },
          { approvalStatus: { $exists: false } }
        ]
      } },
      // Unwind the categories array to de-normalize it
      { $unwind: "$categories" },
      // Group by the category name to get unique values
      { $group: { _id: "$categories" } },
      // Project to rename _id to name
      { $project: { name: "$_id", _id: 0 } },
      // Sort by name alphabetically
      { $sort: { name: 1 } }
    ]);
    
    // Extract just the name from the result objects
    const categoryNames = categories.map(cat => cat.name).filter(Boolean); // Filter out null/empty names
    
    res.json(categoryNames);
  } catch (error) {
    console.error("Error fetching categories:", error);
    res.status(500).json({ message: "Server Error" });
  }
};

// Helper to build fast lookup maps for category & occasion product links
const loadCategoryAndOccasionLinks = async () => {
  const pcMap = new Map();
  const poMap = new Map();
  try {
    const pcLinks = await prisma.productCategory.findMany({
      select: { productId: true, categoryId: true }
    });
    pcLinks.forEach(l => {
      const cid = String(l.categoryId);
      if (!pcMap.has(cid)) pcMap.set(cid, new Set());
      pcMap.get(cid).add(String(l.productId));
    });
  } catch (e) {
    console.warn('Could not load ProductCategory links:', e.message);
  }

  try {
    const poLinks = await prisma.productOccasion.findMany({
      select: { productId: true, occasionId: true }
    });
    poLinks.forEach(l => {
      const oid = String(l.occasionId);
      if (!poMap.has(oid)) poMap.set(oid, new Set());
      poMap.get(oid).add(String(l.productId));
    });
  } catch (e) {
    console.warn('Could not load ProductOccasion links:', e.message);
  }

  return { pcMap, poMap };
};

// Check if a product belongs to the cake domain
const isProductCake = (p, cakesParentId, cakeSubcatIds, pcMap) => {
  const pid = String(p._id || p.id);
  if (pcMap && cakesParentId && pcMap.get(cakesParentId) && pcMap.get(cakesParentId).has(pid)) return true;
  if (pcMap && cakeSubcatIds) {
    for (const sid of cakeSubcatIds) {
      if (pcMap.get(sid) && pcMap.get(sid).has(pid)) return true;
    }
  }
  const cat = (p.category || '').toLowerCase();
  const sub = (p.subcategory || '').toLowerCase();
  const cats = (p.categories || []).map(c => String(c).toLowerCase());
  if (cat === 'cakes' || cat === 'cake') return true;
  if (cats.some(c => c === 'cakes' || c === 'cake')) return true;
  if (sub.includes('cake') && !sub.includes('combo')) return true;
  if (cats.some(c => c.includes('cake') && !c.includes('combo'))) return true;
  if (p.cakeAttributes && Object.keys(p.cakeAttributes).length > 0 && p.cakeAttributes.flavor) return true;
  const title = (p.title || p.name || '').toLowerCase();
  if (title.includes('cake') && !title.includes('cupcake')) return true;
  return false;
};

// Core accurate matcher for categories, subcategories, and occasions
const matchProductToCategoryOrOccasion = (p, catOrOcc, { pcMap, poMap, cakesParentId, cakeSubcatIds, isOccasion = false }) => {
  const id = String(catOrOcc._id || catOrOcc.id || '');
  const pid = String(p._id || p.id);
  const slug = (catOrOcc.slug || '').toLowerCase().trim();
  const name = (catOrOcc.name || '').toLowerCase().trim();

  // 1. Explicit DB relation
  if (pcMap && pcMap.has(id) && pcMap.get(id).has(pid)) return true;
  if (poMap && poMap.has(id) && poMap.get(id).has(pid)) return true;

  const isUnderCakes = (cakesParentId && String(catOrOcc.parentId) === String(cakesParentId)) || slug.includes('cake') || name.includes('cake');
  const pIsCake = isProductCake(p, cakesParentId, cakeSubcatIds, pcMap);

  // If category is a cake category, non-cakes must never match!
  if (isUnderCakes && !pIsCake) return false;

  const norm = (s) => (s || '').toLowerCase().replace(/['"]/g, '').replace(/-/g, ' ').replace(/s$/, '').trim();
  const targetSlug = norm(slug);
  const targetName = norm(name);

  const pCat = norm(p.category);
  const pSub = norm(p.subcategory);
  const pCats = (p.categories || []).map(c => norm(typeof c === 'string' ? c : (c.slug || c.name || String(c))));
  const pTags = (p.tags || []).map(t => norm(typeof t === 'string' ? t : (t.tag || String(t))));
  const pOccasions = (p.occasions || []).map(o => norm(typeof o === 'string' ? o : (o.name || o.slug || String(o))));
  const pTitle = (p.title || p.name || '').toLowerCase();
  const pFlavor = norm(p.cakeAttributes && p.cakeAttributes.flavor);

  // If it's root Cakes category:
  if (slug === 'cakes' || name === 'cakes') {
    return pIsCake;
  }

  // Specific Cake subcategories:
  if (isUnderCakes) {
    if (targetSlug.includes('chocolate') || targetName.includes('chocolate')) {
      return Boolean(pFlavor.includes('chocolate') || pSub.includes('chocolate') || pTitle.includes('chocolate') || pCats.some(c => c.includes('chocolate')));
    }
    if (targetSlug.includes('red velvet') || targetName.includes('red velvet')) {
      return Boolean(pFlavor.includes('red velvet') || pSub.includes('red velvet') || pTitle.includes('red velvet') || pCats.some(c => c.includes('red velvet')));
    }
    if (targetSlug.includes('black forest') || targetName.includes('black forest')) {
      return Boolean(pFlavor.includes('black forest') || pSub.includes('black forest') || pTitle.includes('black forest') || pCats.some(c => c.includes('black forest')));
    }
    if (targetSlug.includes('fruit') || targetName.includes('fruit')) {
      return Boolean(pFlavor.includes('pineapple') || pFlavor.includes('fruit') || pFlavor.includes('strawberry') || pSub.includes('fruit') || pTitle.includes('fruit') || pTitle.includes('pineapple') || pTitle.includes('strawberry'));
    }
    if (targetSlug.includes('birthday') || targetName.includes('birthday')) {
      return Boolean(pOccasions.includes('birthday') || pCats.some(c => c.includes('birthday')) || (p.cakeAttributes && p.cakeAttributes.occasion === 'birthday') || pTitle.includes('birthday'));
    }
    if (targetSlug.includes('celebration') || targetName.includes('celebration')) {
      return Boolean(pCats.some(c => c.includes('celebration')) || pSub.includes('celebration') || pTitle.includes('celebration'));
    }
    if (targetSlug.includes('combo') || targetName.includes('combo')) {
      return Boolean(pCats.some(c => c.includes('combo')) || pCat.includes('combo') || pTitle.includes('bouquet') || pTitle.includes('flower'));
    }
  }

  // Occasion matching:
  if (isOccasion || catOrOcc.visibleOnHomepage !== undefined) {
    if (pOccasions.some(o => o === targetSlug || o === targetName || (targetSlug.length > 3 && o.includes(targetSlug)) || (targetName.length > 3 && o.includes(targetName)))) return true;
  }

  // Standard category / subcategory matching:
  const allPCats = [pCat, pSub, ...pCats, ...pTags].filter(Boolean);
  if (allPCats.some(c => c === targetSlug || c === targetName)) return true;
  if (allPCats.some(c => (c.length > 3 && targetSlug.length > 3 && c === targetSlug) || (c.length > 3 && targetName.length > 3 && c === targetName))) return true;

  // Title matching for specific phrases (minimum 4 characters):
  if (targetSlug.length > 3 && (pTitle.includes(targetSlug) || pTitle.includes(targetName))) {
    return true;
  }

  if (pCat && (pCat === targetSlug || pCat === targetName)) return true;
  if (pSub && (pSub === targetSlug || pSub === targetName)) return true;

  return false;
};

// @desc    Get categories with product counts
// @route   GET /api/products/categories-with-counts
// @access  Public
const getCategoriesWithCounts = async (req, res) => {
  try {
    const Category = require('../models/Category');
    const Occasion = require('../models/Occasion');
    const dbCategories = await Category.find({});
    const products = (await Product.find({})).filter(p => !p.hidden && p.isVisible !== false);

    const { pcMap, poMap } = await loadCategoryAndOccasionLinks();

    const cakesParent = dbCategories.find(c => c.slug === 'cakes' || (c.name && c.name.toLowerCase() === 'cakes'));
    const cakesParentId = cakesParent ? String(cakesParent.id || cakesParent._id) : '6a61de1b59b09c0ea42c416c';
    const cakeSubcatIds = new Set(dbCategories.filter(c => String(c.parentId) === cakesParentId).map(c => String(c.id || c._id)));

    const result = [];
    const addedNames = new Set();

    // Include DB categories first with exact computed counts
    dbCategories.forEach(cat => {
      const nameKey = (cat.name || '').trim().toLowerCase();
      const slugKey = (cat.slug || '').trim().toLowerCase();

      const count = products.filter(p => matchProductToCategoryOrOccasion(p, cat, {
        pcMap,
        poMap,
        cakesParentId,
        cakeSubcatIds,
        isOccasion: false
      })).length;

      result.push({
        _id: cat._id || cat.id,
        id: cat._id || cat.id,
        name: cat.name,
        slug: cat.slug,
        count: count,
        productCount: count
      });

      addedNames.add(nameKey);
      addedNames.add(slugKey);
    });

    // Also include active db occasions
    try {
      const dbOccasions = await Occasion.find({ isActive: true });
      dbOccasions.forEach(occ => {
        const nameKey = (occ.name || '').trim().toLowerCase();
        const slugKey = (occ.slug || '').trim().toLowerCase();
        if (!addedNames.has(nameKey) && !addedNames.has(slugKey)) {
          const count = products.filter(p => matchProductToCategoryOrOccasion(p, occ, {
            pcMap,
            poMap,
            cakesParentId,
            cakeSubcatIds,
            isOccasion: true
          })).length;
          result.push({
            _id: occ._id || occ.id,
            id: occ._id || occ.id,
            name: occ.name,
            slug: occ.slug,
            count: count,
            productCount: count
          });
          addedNames.add(nameKey);
          addedNames.add(slugKey);
        }
      });
    } catch (e) {
      console.warn('Could not load Occasions for counts:', e.message);
    }

    // Also include remaining dynamic category counts from products
    const countsMap = new Map();
    products.forEach(p => {
      const lowerNames = new Set();
      if (p.category) lowerNames.add(String(p.category).trim().toLowerCase());
      if (p.subcategory) lowerNames.add(String(p.subcategory).trim().toLowerCase());
      if (Array.isArray(p.categories)) {
        p.categories.forEach(c => {
          if (typeof c === 'string') lowerNames.add(c.trim().toLowerCase());
          else if (c && typeof c === 'object') {
            if (c.name) lowerNames.add(String(c.name).trim().toLowerCase());
            if (c.slug) lowerNames.add(String(c.slug).trim().toLowerCase());
          }
        });
      }
      lowerNames.forEach(name => {
        if (name) countsMap.set(name, (countsMap.get(name) || 0) + 1);
      });
    });

    countsMap.forEach((count, key) => {
      if (!addedNames.has(key)) {
        const formattedName = key.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        result.push({
          _id: key,
          id: key,
          name: formattedName,
          slug: key.replace(/\s+/g, '-'),
          count: count,
          productCount: count
        });
        addedNames.add(key);
      }
    });

    res.json(result);
  } catch (error) {
    console.error("Error fetching categories with counts:", error);
    res.status(500).json({ message: "Server Error", error: error.message });
  }
};

// @route   GET /api/products/category/:category
// @desc    Get products by category
// @access  Public
const getProductsByCategory = async (req, res) => {
  try {
    const rawCategory = req.params.category ? req.params.category.trim() : '';
    console.log(`🔍 Fetching products for category: "${rawCategory}"`);

    const Category = require('../models/Category');
    const allCategories = await Category.find({});
    const allProducts = (await Product.find({})).filter(p => !p.hidden && p.isVisible !== false);

    const { pcMap, poMap } = await loadCategoryAndOccasionLinks();

    const cakesParent = allCategories.find(c => c.slug === 'cakes' || (c.name && c.name.toLowerCase() === 'cakes'));
    const cakesParentId = cakesParent ? String(cakesParent.id || cakesParent._id) : '6a61de1b59b09c0ea42c416c';
    const cakeSubcatIds = new Set(allCategories.filter(c => String(c.parentId) === cakesParentId).map(c => String(c.id || c._id)));

    const catDoc = allCategories.find(c => (c.slug || '').toLowerCase() === rawCategory.toLowerCase() || (c.name || '').toLowerCase() === rawCategory.toLowerCase());
    const catOrOcc = catDoc || { slug: rawCategory, name: rawCategory.replace(/-/g, ' ') };

    const matchingProducts = allProducts.filter(p => matchProductToCategoryOrOccasion(p, catOrOcc, {
      pcMap,
      poMap,
      cakesParentId,
      cakeSubcatIds,
      isOccasion: false
    }));

    res.json(matchingProducts);
  } catch (error) {
    console.error(`Error fetching products for category ${req.params.category}:`, error);
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// Add to wishlist
const addToWishlist = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const productId = req.params.id;
    
    // Check if product exists and is not hidden
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }
    
    if (product.hidden) {
      return res.status(404).json({ message: "Product not found" });
    }
    
    if (user.wishlist.includes(productId)) {
      return res.status(400).json({ message: "Product already in wishlist" });
    }

    user.wishlist.push(productId);
    await user.save();
    res.status(200).json({ message: "Product added to wishlist" });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

// Remove from wishlist
const removeFromWishlist = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    const productId = req.params.id;
    user.wishlist = user.wishlist.filter(id => id.toString() !== productId);
    
    await user.save();
    res.status(200).json({ message: "Product removed from wishlist" });
  } catch (error) {
    res.status(500).json({ message: "Server error" });
  }
};

// @desc Get pending products for approval
// @desc Get all pending approval products (vendor products requiring admin approval)
// @route GET /api/products/admin/pending-approval
// @access Private/Admin
const getPendingProducts = async (req, res) => {
  try {
    const products = await Product.find({
      approvalStatus: 'pending',
      vendor: { $ne: null }
    })
      .populate('user', 'name email')
      .populate('vendor', 'storeName')
      .sort({ createdAt: -1 });

    res.json({ products, total: products.length });
  } catch (error) {
    console.error('Error fetching pending products:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc Approve a product
// @route PUT /api/products/admin/:id/approve
// @access Private/Admin
const approveProduct = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    product.approvalStatus = 'approved';
    product.rejectionReason = '';
    await product.save();

    res.json({ 
      message: 'Product approved successfully',
      product 
    });
  } catch (error) {
    console.error('Error approving product:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc Reject a product
// @route PUT /api/products/admin/:id/reject
// @access Private/Admin
const rejectProduct = async (req, res) => {
  try {
    const { reason } = req.body;
    const product = await Product.findById(req.params.id);
    
    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }

    product.approvalStatus = 'rejected';
    product.rejectionReason = reason || 'No reason provided';
    await product.save();

    res.json({ 
      message: 'Product rejected',
      product 
    });
  } catch (error) {
    console.error('Error rejecting product:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Bulk update Valentine settings for products
// @route   POST /api/products/admin/bulk-valentine
// @access  Private/Admin
const bulkUpdateValentineSettings = asyncHandler(async (req, res) => {
  const { productIds, action, value } = req.body;

  if (!Array.isArray(productIds) || productIds.length === 0) {
    return res.status(400).json({ message: 'No product IDs provided' });
  }

  let updateQuery = {};
  switch (action) {
    case 'addToShop':
      updateQuery = { 
        showInValentineShop: true, 
        isValentineProduct: true, 
        productType: 'valentine' 
      };
      break;
    case 'removeFromShop':
      updateQuery = { showInValentineShop: false };
      break;
    case 'assignCategories':
      if (!Array.isArray(value)) {
        return res.status(400).json({ message: 'Categories list must be an array' });
      }
      updateQuery = { valentineCategories: value };
      break;
    case 'assignDates':
      if (!Array.isArray(value)) {
        return res.status(400).json({ message: 'Dates list must be an array' });
      }
      updateQuery = { availableDates: value };
      break;
    case 'enableOffers':
      updateQuery = { enableValentinePricing: true };
      break;
    case 'disableProducts':
      updateQuery = { 
        isValentineProduct: false, 
        productType: 'regular',
        showInValentineShop: false 
      };
      break;
    default:
      return res.status(400).json({ message: 'Invalid bulk action' });
  }

  await Product.updateMany(
    { _id: { $in: productIds } },
    { $set: updateQuery }
  );

  res.json({ success: true, message: 'Products updated successfully' });
});

// --- DISPLAY ORDER MANAGEMENT FUNCTIONS ---

// Helper to query products for a given section
const getProductsForSectionQuery = (section) => {
  let query = {};
  
  if (section === 'featured') {
    query.isFeatured = true;
  } else if (section === 'shop') {
    query.$or = [
      { approvalStatus: 'approved' },
      { approvalStatus: { $exists: false } }
    ];
  } else if (section === 'newArrivals' || section === 'new') {
    query.$or = [
      { isNew: true },
      { isNewArrival: true }
    ];
  } else if (section === 'recommended') {
    query.isRecommended = true;
  } else if (section === 'valentine') {
    query.$or = [
      { isValentineProduct: true },
      { productType: 'valentine' }
    ];
  } else if (section === 'mothersDay' || section === 'mothers-day') {
    query.$or = [
      { category: { $regex: /^mothers-day$/i } },
      { category: { $regex: /^mother's day$/i } },
      { categories: { $elemMatch: { $regex: /^mothers-day$/i } } },
      { categories: { $elemMatch: { $regex: /^mother's day$/i } } }
    ];
  } else if (section === 'fathersDay' || section === 'fathers-day') {
    query.$or = [
      { category: { $regex: /^fathers-day$/i } },
      { category: { $regex: /^father's day$/i } },
      { categories: { $elemMatch: { $regex: /^fathers-day$/i } } },
      { categories: { $elemMatch: { $regex: /^father's day$/i } } }
    ];
  } else if (section === 'friendshipDay' || section === 'friendship-day') {
    query.$or = [
      { category: { $regex: /^friendship-day$/i } },
      { category: { $regex: /^friendship day$/i } },
      { categories: { $elemMatch: { $regex: /^friendship-day$/i } } },
      { categories: { $elemMatch: { $regex: /^friendship day$/i } } }
    ];
  } else if (section === 'rakhi' || section === 'raksha-bandhan') {
    query.$or = [
      { category: { $regex: /^rakhi$/i } },
      { category: { $regex: /^raksha-bandhan$/i } },
      { category: { $regex: /^raksha bandhan$/i } },
      { categories: { $elemMatch: { $regex: /^rakhi$/i } } },
      { categories: { $elemMatch: { $regex: /^raksha-bandhan$/i } } },
      { categories: { $elemMatch: { $regex: /^raksha bandhan$/i } } }
    ];
  } else if (section === 'diwali') {
    query.$or = [
      { category: { $regex: /^diwali$/i } },
      { categories: { $elemMatch: { $regex: /^diwali$/i } } }
    ];
  } else if (section === 'newYear' || section === 'new-year') {
    query.$or = [
      { category: { $regex: /^new-year$/i } },
      { category: { $regex: /^new year$/i } },
      { categories: { $elemMatch: { $regex: /^new-year$/i } } },
      { categories: { $elemMatch: { $regex: /^new year$/i } } }
    ];
  } else if (section === 'bestsellers') {
    query.$or = [
      { isBestseller: true },
      { rating: { $gte: 4.5 } },
      { numReviews: { $gte: 1 } }
    ];
  } else if (section === 'budget_friendly' || section === 'budget-friendly' || section === 'category:budget-friendly' || section === 'category:budget_friendly') {
    query.price = { $lte: 1000 };
  } else if (section === 'cakes' || section === 'category:cakes') {
    query.$or = [
      { category: { $regex: /^cakes?$/i } },
      { catalogType: 'cake' },
      { subcategory: { $regex: /cake/i } },
      { categories: { $elemMatch: { $regex: /^cakes?$/i } } }
    ];
  } else if (section === 'combos' || section === 'category:combos') {
    query.$and = [
      {
        $or: [
          { catalogType: 'combo' },
          { catalogType: 'hamper' },
          { category: { $regex: /combo/i } },
          { categories: { $elemMatch: { $regex: /combo/i } } },
          { 'comboAttributes.comboProducts.0': { $exists: true } },
          { 'hamperAttributes.hamperItems.0': { $exists: true } }
        ]
      },
      { category: { $not: /^baskets?$/i } },
      { catalogType: { $ne: 'basket' } }
    ];
  } else if (section === 'birthday' || section === 'occasion:birthday') {
    query.$or = [
      { category: { $regex: /birthday/i } },
      { subcategory: { $regex: /birthday/i } },
      { categories: { $elemMatch: { $regex: /birthday/i } } },
      { 'occasions.slug': { $regex: /birthday/i } },
      { 'occasions.name': { $regex: /birthday/i } }
    ];
  } else if (section === 'anniversary' || section === 'occasion:anniversary') {
    query.$or = [
      { category: { $regex: /anniversary/i } },
      { subcategory: { $regex: /anniversary/i } },
      { categories: { $elemMatch: { $regex: /anniversary/i } } },
      { 'occasions.slug': { $regex: /anniversary/i } },
      { 'occasions.name': { $regex: /anniversary/i } }
    ];
  } else if (section.startsWith('occasion:')) {
    const occSlug = section.substring(9).trim().toLowerCase();
    query.$or = [
      { category: { $regex: new RegExp(occSlug, 'i') } },
      { subcategory: { $regex: new RegExp(occSlug, 'i') } },
      { categories: { $elemMatch: { $regex: new RegExp(occSlug, 'i') } } },
      { 'occasions.slug': { $regex: new RegExp(occSlug, 'i') } },
      { 'occasions.name': { $regex: new RegExp(occSlug, 'i') } }
    ];
  } else if (section.startsWith('category:')) {
    const categoryName = section.substring(9).trim();
    query.$or = [
      { category: { $regex: new RegExp(`^${categoryName}$`, 'i') } },
      { subcategory: { $regex: new RegExp(`^${categoryName}$`, 'i') } },
      { categories: { $elemMatch: { $regex: new RegExp(`^${categoryName}$`, 'i') } } }
    ];
  }
  
  return query;
};

// Helper to fetch products for a specific occasion by slug or name (cached + curated relevance)
const getProductsForOccasion = async (slug, existingSnapshot = null) => {
  const snapshot = existingSnapshot || (await loadOccasionCatalogSnapshot());
  const rawSlug = String(slug || '').toLowerCase().trim();
  const cleanSlug = normalizeOccasionSlug(rawSlug);

  let occasionData =
    snapshot.occasionBySlug.get(rawSlug) ||
    snapshot.occasionBySlug.get(cleanSlug) ||
    null;
  let isOccasion = true;

  if (!occasionData) {
    const cat =
      snapshot.categoryBySlug.get(rawSlug) ||
      snapshot.categoryBySlug.get(cleanSlug) ||
      null;
    if (cat) {
      occasionData = cat;
      isOccasion = false;
    }
  }

  const catOrOcc = occasionData || { slug: cleanSlug, name: cleanSlug.replace(/-/g, ' ') };
  const matcherCtx = {
    pcMap: snapshot.pcMap,
    poMap: snapshot.poMap,
    cakesParentId: snapshot.cakesParentId,
    cakeSubcatIds: snapshot.cakeSubcatIds,
    isOccasion,
  };

  // 1. Check authoritative PostgreSQL ProductOccasion links for this occasion first.
  // Once an occasion has explicit ProductOccasion rows synced in DB, those rows are the single
  // source of truth shared between Admin Product Edit Page, Admin Occasions counts, and Storefront!
  const occIdStr = isOccasion && occasionData ? String(occasionData.id || occasionData._id || '') : '';
  const linkedProductIds = occIdStr && snapshot.poMap ? snapshot.poMap.get(occIdStr) : null;
  if (isOccasion && linkedProductIds && linkedProductIds.size > 0) {
    const authoritativeProducts = snapshot.allProducts.filter((p) => {
      const pid = String(p._id || p.id);
      return linkedProductIds.has(pid);
    });
    if (authoritativeProducts.length > 0) {
      return authoritativeProducts;
    }
  }

  // 2. Fallback for occasions with 0 ProductOccasion rows yet (e.g. brand-new admin occasion or pre-sync)
  const explicitMatches = [];
  const seenIds = new Set();
  const scoredCurated = [];

  for (const p of snapshot.allProducts) {
    const pid = String(p._id || p.id);
    const curatedScore = isOccasion ? scoreCuratedOccasionMatch(p, cleanSlug) : 0;
    const isExplicit = matchProductToCategoryOrOccasion(p, catOrOcc, matcherCtx);

    // Prevent sympathy/condolence wreaths from leaking into celebratory occasions
    if (isOccasion && cleanSlug !== 'sympathy' && curatedScore === 0 && String(p.category || '').toLowerCase() === 'sympathy') {
      continue;
    }

    if (isExplicit) {
      explicitMatches.push(p);
      seenIds.add(pid);
    } else if (isOccasion && curatedScore > 0) {
      scoredCurated.push({ product: p, score: curatedScore });
    }
  }

  // 2. For occasions with few or zero explicitly tagged products (e.g. Housewarming,
  // Wedding, Get Well Soon, Congratulations, Thank You, Mother's/Father's Day, Diwali, etc.),
  // enrich with genuinely relevant curated live catalog products sorted by relevance score.
  if (isOccasion && scoredCurated.length > 0) {
    scoredCurated.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const featDiff = (b.product.isFeatured ? 1 : 0) - (a.product.isFeatured ? 1 : 0);
      if (featDiff !== 0) return featDiff;
      return new Date(b.product.createdAt || 0).getTime() - new Date(a.product.createdAt || 0).getTime();
    });

    // Keep explicit matches first, then add curated relevant products up to a rich curated cap
    const targetCap = Math.max(explicitMatches.length, cleanSlug === 'new-year' ? 48 : 36);
    for (const item of scoredCurated) {
      if (explicitMatches.length >= targetCap) break;
      const pid = String(item.product._id || item.product.id);
      if (seenIds.has(pid)) continue;
      seenIds.add(pid);
      explicitMatches.push(item.product);
    }
  }

  // 3. For newly created custom occasions in Admin without explicit product links yet,
  // surface relevant non-sympathy featured bouquets/gifts so no active occasion page is ever empty.
  if (isOccasion && explicitMatches.length === 0) {
    const customTokens = cleanSlug.split('-').filter((w) => w.length >= 3);
    const fallbackPool = snapshot.allProducts.filter((p) => {
      if (cleanSlug !== 'sympathy' && String(p.category || '').toLowerCase() === 'sympathy') {
        return false;
      }
      return true;
    });
    const tokenHits = customTokens.length > 0
      ? fallbackPool.filter((p) => {
          const hay = `${p.title || p.name || ''} ${p.category || ''} ${(Array.isArray(p.tags) ? p.tags.join(' ') : '')}`.toLowerCase();
          return customTokens.some((tok) => hay.includes(tok));
        })
      : [];
    const chosen = (tokenHits.length >= 6 ? tokenHits : fallbackPool)
      .slice()
      .sort((a, b) => ((b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0)) || (Number(b.rating || 0) - Number(a.rating || 0)))
      .slice(0, 24);
    for (const p of chosen) {
      const pid = String(p._id || p.id);
      if (!seenIds.has(pid)) {
        seenIds.add(pid);
        explicitMatches.push(p);
      }
    }
  }

  return explicitMatches;
};

// Helper to get display order sequence number of a product for a given section
const getDisplayOrderValue = (product, section) => {
  if (!product || !product.displayOrders) return 0;
  const dobj = product.displayOrders;
  const secKey = (section || '').replace(/^(category:|occasion:)/, '').trim().toLowerCase();

  if (section === 'featured') return dobj.featured || 0;
  if (section === 'shop') return dobj.shop || 0;
  if (section === 'newArrivals' || section === 'new') return dobj.newArrivals || 0;
  if (section === 'recommended') return dobj.recommended || 0;
  if (section === 'bestsellers') return dobj.bestsellers || 0;
  if (section === 'combos' || section === 'category:combos') return dobj.combos || dobj.categories?.combos || 0;
  if (section === 'cakes' || section === 'category:cakes') return dobj.cakes || dobj.categories?.cakes || 0;
  if (secKey === 'budget_friendly' || secKey === 'budget-friendly' || secKey === 'under-1000') {
    return dobj.budgetFriendly || dobj['budget-friendly'] || dobj.budget_friendly || dobj.categories?.['budget-friendly'] || dobj.categories?.budget_friendly || 0;
  }
  
  if (dobj.occasions && typeof dobj.occasions === 'object') {
    if (dobj.occasions[secKey] !== undefined) return Number(dobj.occasions[secKey]) || 0;
    const camel = secKey.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (dobj.occasions[camel] !== undefined) return Number(dobj.occasions[camel]) || 0;
    const kebab = secKey.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    if (dobj.occasions[kebab] !== undefined) return Number(dobj.occasions[kebab]) || 0;
  }

  if (dobj.categories) {
    if (dobj.categories instanceof Map) {
      if (dobj.categories.has(secKey)) return Number(dobj.categories.get(secKey)) || 0;
    } else if (typeof dobj.categories === 'object') {
      if (dobj.categories[secKey] !== undefined) return Number(dobj.categories[secKey]) || 0;
    }
  }
  
  return Number(dobj[secKey]) || 0;
};

// Main sorting function combining Custom order, Selected Sort preference and Created Date
const sortProductsWithPreference = (products, section, sortBy, sortDirection) => {
  const isAsc = sortDirection === 'asc';
  
  return products.sort((a, b) => {
    // 1. Custom Display Order (if defined/greater than 0)
    const orderA = getDisplayOrderValue(a, section);
    const orderB = getDisplayOrderValue(b, section);
    
    const hasOrderA = orderA > 0;
    const hasOrderB = orderB > 0;
    
    if (hasOrderA && hasOrderB) {
      if (orderA !== orderB) {
        return orderA - orderB;
      }
    } else if (hasOrderA) {
      return -1;
    } else if (hasOrderB) {
      return 1;
    }
    
    // 2. Selected Sort Rule
    let valA, valB;
    switch (sortBy) {
      case 'name':
        valA = (a.title || '').toLowerCase();
        valB = (b.title || '').toLowerCase();
        break;
      case 'price':
        valA = a.price || 0;
        valB = b.price || 0;
        break;
      case 'createdAt':
      case 'date':
        valA = new Date(a.createdAt || 0).getTime();
        valB = new Date(b.createdAt || 0).getTime();
        break;
      case 'updatedAt':
        valA = new Date(a.updatedAt || 0).getTime();
        valB = new Date(b.updatedAt || 0).getTime();
        break;
      case 'stock':
        valA = a.countInStock || 0;
        valB = b.countInStock || 0;
        break;
      case 'bestSelling':
        valA = a.numReviews || 0;
        valB = b.numReviews || 0;
        break;
      case 'mostViewed':
        valA = a.rating || 0;
        valB = b.rating || 0;
        break;
      default:
        valA = new Date(a.createdAt || 0).getTime();
        valB = new Date(b.createdAt || 0).getTime();
        return valB - valA; // Default to newest first
    }
    
    if (valA < valB) return isAsc ? -1 : 1;
    if (valA > valB) return isAsc ? 1 : -1;
    
    // 3. Fallback to Default Created Date (newest first)
    const timeA = new Date(a.createdAt || 0).getTime();
    const timeB = new Date(b.createdAt || 0).getTime();
    return timeB - timeA;
  });
};

// Helper wrapper to fetch preference and sort a product list using smart merchandising
const applySavedSortingToProducts = async (products, section, options = {}) => {
  try {
    return await merchandisingService.merchandiseProducts(products, section, options);
  } catch (err) {
    console.error(`Error applying smart merchandising to section ${section}:`, err);
    const preference = await SectionSortingPreference.findOne({ section }) || {
      sortBy: 'custom',
      sortDirection: 'asc'
    };
    return sortProductsWithPreference(products, section, preference.sortBy, preference.sortDirection);
  }
};

// @desc Fetch products for a specific section, ordered by display order + preferences
// @route GET /api/products/order/:section
// @access Private/Admin
const getSectionProductsForSorting = asyncHandler(async (req, res) => {
  const { section } = req.params;
  
  if (!section) {
    return res.status(400).json({ message: 'Section is required' });
  }
  
  let products = [];
  if (section.startsWith('occasion:') || section === 'birthday' || section === 'anniversary') {
    const slug = section.replace('occasion:', '').trim().toLowerCase();
    products = await getProductsForOccasion(slug);
    if (!products || products.length === 0) {
      const query = getProductsForSectionQuery(section);
      products = await Product.find(query);
    }
  } else if (section === 'combos' || section === 'category:combos') {
    const allCandidates = await Product.find({ hidden: false });
    products = allCandidates.filter(p => {
      const cat = String(p.category || '').toLowerCase();
      const subcat = String(p.subcategory || '').toLowerCase();
      const comboSubcat = String(p.comboSubcategory || '').toLowerCase();
      const catalogType = String(p.catalogType || '').toLowerCase();
      const title = String(p.title || p.name || '').toLowerCase();
      const cats = Array.isArray(p.categories) ? p.categories.map(c => String(c).toLowerCase()) : [];

      const hasComboAttrs =
        (Array.isArray(p.comboAttributes?.comboProducts) && p.comboAttributes.comboProducts.length > 0) ||
        (Array.isArray(p.hamperAttributes?.hamperItems) && p.hamperAttributes.hamperItems.length > 0) ||
        (Array.isArray(p.comboItems) && p.comboItems.length > 0);

      const isComboSlug =
        cat.includes('combo') ||
        cat.includes('hamper') ||
        subcat.includes('combo') ||
        subcat === 'gift-hampers' ||
        subcat === 'hampers' ||
        comboSubcat.includes('combo') ||
        cats.some(c => c.includes('combo') || c === 'gift-hampers' || c === 'hampers');

      if ((cat === 'baskets' || cat === 'basket' || catalogType === 'basket') && !isComboSlug && !hasComboAttrs && catalogType !== 'combo') {
        return false;
      }
      if (title.includes('basket') && !title.includes('combo') && !title.includes('hamper') && catalogType !== 'combo' && !isComboSlug && !hasComboAttrs) {
        return false;
      }

      return catalogType === 'combo' || catalogType === 'hamper' || isComboSlug || hasComboAttrs;
    });
  } else if (section === 'budget_friendly' || section === 'budget-friendly' || section === 'category:budget-friendly' || section === 'category:budget_friendly') {
    const allCandidates = await Product.find({ hidden: false });
    products = allCandidates.filter(p => {
      const finalPrice = calculateFinalSellingPrice(p);
      return finalPrice > 0 && finalPrice <= 1000 && p.isAvailable !== false;
    });
  } else {
    const query = getProductsForSectionQuery(section);
    products = await Product.find(query);
  }
  
  const preference = await merchandisingService.getSectionMerchandisingConfig(section);
  
  const sortedProducts = await merchandisingService.merchandiseProducts(products, section, {
    skipCache: true
  });
  
  const isOccasionSection = (section || '').startsWith('occasion:') || section === 'occasions';
  res.json({
    section,
    mode: isOccasionSection ? 'smart_rotation' : (preference.mode || 'smart_rotation'),
    pinnedProductIds: isOccasionSection ? [] : (preference.pinnedProductIds || []),
    protectedTopCount: preference.protectedTopCount !== undefined ? preference.protectedTopCount : 0,
    rotationFrequency: preference.rotationFrequency || (isOccasionSection ? 'hourly' : 'daily'),
    rotationVersion: preference.rotationVersion || 1,
    isRotationEnabled: preference.isRotationEnabled !== false,
    isPersonalizationEnabled: preference.isPersonalizationEnabled !== false,
    minDataThreshold: preference.minDataThreshold || 2,
    scoringWeights: preference.scoringWeights,
    sortBy: preference.sortBy,
    sortDirection: preference.sortDirection,
    products: sortedProducts
  });
});

// @desc Update product sequence numbers and sorting preferences
// @route PUT /api/products/order/update
// @access Private/Admin
// Helper to cleanly apply section display order to a product's displayOrders object
const setProductSectionOrder = (displayOrders, section, numOrder) => {
  const dobj =
    displayOrders && typeof displayOrders === 'object' && !Array.isArray(displayOrders)
      ? { ...displayOrders }
      : {};
  const parsedOrder = Number(numOrder);
  const orderVal = Number.isFinite(parsedOrder) ? parsedOrder : 0;
  const sec = String(section || '').trim();
  const secKey = sec.replace(/^(category:|occasion:)/, '').trim().toLowerCase();

  const ensurePlainSubObj = (val) =>
    val && typeof val === 'object' && !Array.isArray(val) ? { ...val } : {};

  if (sec === 'featured') {
    dobj.featured = orderVal;
  } else if (sec === 'shop' || sec === 'none') {
    dobj.shop = orderVal;
  } else if (sec === 'newArrivals' || sec === 'new') {
    dobj.newArrivals = orderVal;
  } else if (sec === 'recommended') {
    dobj.recommended = orderVal;
  } else if (sec === 'bestsellers') {
    dobj.bestsellers = orderVal;
  } else if (sec === 'combos' || sec === 'category:combos') {
    dobj.combos = orderVal;
    dobj.categories = ensurePlainSubObj(dobj.categories);
    dobj.categories.combos = orderVal;
  } else if (sec === 'cakes' || sec === 'category:cakes') {
    dobj.cakes = orderVal;
    dobj.categories = ensurePlainSubObj(dobj.categories);
    dobj.categories.cakes = orderVal;
  } else if (secKey === 'budget_friendly' || secKey === 'budget-friendly' || secKey === 'under-1000') {
    dobj.budgetFriendly = orderVal;
    dobj['budget-friendly'] = orderVal;
    dobj.budget_friendly = orderVal;
    dobj.categories = ensurePlainSubObj(dobj.categories);
    dobj.categories['budget-friendly'] = orderVal;
    dobj.categories.budget_friendly = orderVal;
  } else if (sec.startsWith('category:')) {
    const categoryName = sec.substring(9).trim().toLowerCase();
    dobj.categories = ensurePlainSubObj(dobj.categories);
    dobj.categories[categoryName] = orderVal;
  } else {
    // Occasion or custom section
    const occSlug = sec.startsWith('occasion:')
      ? sec.substring(9).trim().toLowerCase()
      : sec.toLowerCase();
    dobj.occasions = ensurePlainSubObj(dobj.occasions);
    dobj.occasions[occSlug] = orderVal;

    const camel = occSlug.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    dobj.occasions[camel] = orderVal;
  }

  return dobj;
};

// Helper to persist batched displayOrders updates inside Prisma transactions while skipping missing product IDs
const applyBatchSectionOrderUpdates = async (entries, section, chunkSize = 25) => {
  const normalizedEntries = (Array.isArray(entries) ? entries : [])
    .filter(([id]) => typeof id === 'string' && id.trim().length > 0)
    .map(([id, orderNum]) => [id.trim(), orderNum]);

  if (normalizedEntries.length === 0) {
    return [];
  }

  const productIds = normalizedEntries.map(([id]) => id);
  const existingProducts = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, displayOrders: true }
  });
  const productMap = new Map(existingProducts.map((p) => [p.id, p]));
  const validEntries = normalizedEntries.filter(([productId]) => productMap.has(productId));

  for (let i = 0; i < validEntries.length; i += chunkSize) {
    const batch = validEntries.slice(i, i + chunkSize);
    const operations = batch.map(([productId, orderNum]) => {
      const existing = productMap.get(productId);
      const currentOrders = existing ? existing.displayOrders : {};
      const newDisplayOrders = setProductSectionOrder(currentOrders, section, orderNum);
      return prisma.product.update({
        where: { id: productId },
        data: { displayOrders: newDisplayOrders }
      });
    });
    await prisma.$transaction(operations);
  }

  return validEntries.map(([productId]) => productId);
};

// @desc Update single or multiple section product orders and merchandising settings
// @route PUT /api/products/order/update
// @access Private/Admin
const updateSectionProductsOrder = asyncHandler(async (req, res) => {
  const {
    section,
    displayOrders,
    sortBy,
    sortDirection,
    auditMetadata,
    mode,
    pinnedProductIds,
    protectedTopCount,
    rotationFrequency,
    rotationVersion,
    isRotationEnabled,
    isPersonalizationEnabled,
    scoringWeights,
    minDataThreshold
  } = req.body;
  
  if (!section) {
    return res.status(400).json({ message: 'Section is required' });
  }
  
  const secKey = (section || '').replace(/^(category:|occasion:)/, '').trim().toLowerCase();
  const isBudget = secKey === 'budget_friendly' || secKey === 'budget-friendly' || secKey === 'under-1000';
  const isOccasionSection = (section || '').startsWith('occasion:') || section === 'occasions';
  const prefUpdates = {};
  if (sortBy) prefUpdates.sortBy = sortBy;
  if (sortDirection) prefUpdates.sortDirection = sortDirection;
  if (mode !== undefined) {
    prefUpdates.mode = isOccasionSection ? 'smart_rotation' : mode;
  } else if (sortBy === 'custom' && !isOccasionSection) {
    prefUpdates.mode = 'manual';
  } else if (displayOrders && Object.keys(displayOrders).length > 0 && !isOccasionSection) {
    prefUpdates.mode = 'manual';
  }
  if (pinnedProductIds !== undefined) prefUpdates.pinnedProductIds = isOccasionSection ? [] : pinnedProductIds;
  if (protectedTopCount !== undefined) prefUpdates.protectedTopCount = isOccasionSection ? 0 : Number(protectedTopCount);
  if (rotationFrequency !== undefined) prefUpdates.rotationFrequency = rotationFrequency;
  if (rotationVersion !== undefined) prefUpdates.rotationVersion = Number(rotationVersion);
  if (isRotationEnabled !== undefined) prefUpdates.isRotationEnabled = Boolean(isRotationEnabled);
  if (isPersonalizationEnabled !== undefined) prefUpdates.isPersonalizationEnabled = Boolean(isPersonalizationEnabled);
  if (scoringWeights !== undefined) prefUpdates.scoringWeights = scoringWeights;
  if (minDataThreshold !== undefined) prefUpdates.minDataThreshold = Number(minDataThreshold);

  if (Object.keys(prefUpdates).length > 0) {
    const sectionsToUpdate = isBudget
      ? ['budget_friendly', 'budget-friendly', 'category:budget-friendly']
      : [section];

    for (const sec of sectionsToUpdate) {
      await SectionSortingPreference.findOneAndUpdate(
        { section: sec },
        prefUpdates,
        { upsert: true, new: true }
      );
      merchandisingService.invalidateMerchandisingCache(sec);
    }
  }
  
  if (displayOrders && typeof displayOrders === 'object' && !Array.isArray(displayOrders)) {
    const entries = Object.entries(displayOrders);
    if (entries.length > 0) {
      const updatedProductIds = await applyBatchSectionOrderUpdates(entries, section);

      try {
        const { clearSearchCache } = require('./searchController');
        clearSearchCache();
      } catch (e) {}

      // Record reorder audit log
      try {
        await ActivityLog.create({
          userId: req.user?.id || req.user?._id || 'admin',
          userName: req.user?.name || auditMetadata?.adminName || 'Admin',
          email: req.user?.email || null,
          action: 'bulk_reorder',
          actionType: 'bulk_reorder',
          module: 'product_order_arrangement',
          details: {
            section,
            previousPositions: auditMetadata?.previousPositions || {},
            newPositions: displayOrders,
            affectedCount: auditMetadata?.affectedCount || updatedProductIds.length,
            description: auditMetadata?.actionDescription || `Updated order for ${updatedProductIds.length} products in section: ${section}`,
            productIds: updatedProductIds,
            timestamp: new Date()
          }
        });
      } catch (logErr) {
        console.error('⚠️ Failed to save ordering audit log:', logErr.message);
      }
    }
  }
  
  res.json({ success: true, message: 'Display order updated successfully' });
});

// @desc Enterprise Bulk Reorder with atomic transactions, sequence validation and audit logging
// @route PUT /api/products/order/bulk-reorder
// @access Private/Admin
const bulkReorderProducts = asyncHandler(async (req, res) => {
  const {
    section,
    displayOrders,
    sortBy,
    sortDirection,
    auditMetadata,
    mode,
    pinnedProductIds,
    protectedTopCount,
    rotationFrequency,
    rotationVersion,
    isRotationEnabled,
    isPersonalizationEnabled,
    scoringWeights,
    minDataThreshold
  } = req.body;

  if (!section || typeof section !== 'string' || !section.trim()) {
    return res.status(400).json({ message: 'Section is required' });
  }

  if (!displayOrders || typeof displayOrders !== 'object' || Array.isArray(displayOrders)) {
    return res.status(400).json({ message: 'displayOrders mapping is required' });
  }

  const secKey = section.replace(/^(category:|occasion:)/, '').trim().toLowerCase();
  const isBudget = secKey === 'budget_friendly' || secKey === 'budget-friendly' || secKey === 'under-1000';
  const isOccasionSection = section.startsWith('occasion:') || section === 'occasions';

  const prefUpdates = {};
  if (sortBy) prefUpdates.sortBy = sortBy;
  if (sortDirection) prefUpdates.sortDirection = sortDirection;
  if (mode !== undefined) {
    prefUpdates.mode = isOccasionSection ? 'smart_rotation' : mode;
  } else if (sortBy === 'custom' && !isOccasionSection) {
    prefUpdates.mode = 'manual';
  } else if (displayOrders && Object.keys(displayOrders).length > 0 && !isOccasionSection) {
    prefUpdates.mode = 'manual';
  }
  if (pinnedProductIds !== undefined) prefUpdates.pinnedProductIds = isOccasionSection ? [] : pinnedProductIds;
  if (protectedTopCount !== undefined && Number.isFinite(Number(protectedTopCount))) {
    prefUpdates.protectedTopCount = isOccasionSection ? 0 : Number(protectedTopCount);
  }
  if (rotationFrequency !== undefined) prefUpdates.rotationFrequency = rotationFrequency;
  if (rotationVersion !== undefined && Number.isFinite(Number(rotationVersion))) {
    prefUpdates.rotationVersion = Number(rotationVersion);
  }
  if (isRotationEnabled !== undefined) prefUpdates.isRotationEnabled = Boolean(isRotationEnabled);
  if (isPersonalizationEnabled !== undefined) prefUpdates.isPersonalizationEnabled = Boolean(isPersonalizationEnabled);
  if (scoringWeights !== undefined) prefUpdates.scoringWeights = scoringWeights;
  if (minDataThreshold !== undefined && Number.isFinite(Number(minDataThreshold))) {
    prefUpdates.minDataThreshold = Number(minDataThreshold);
  }

  if (Object.keys(prefUpdates).length > 0) {
    const sectionsToUpdate = isBudget
      ? ['budget_friendly', 'budget-friendly', 'category:budget-friendly']
      : [section];

    for (const sec of sectionsToUpdate) {
      await SectionSortingPreference.findOneAndUpdate(
        { section: sec },
        prefUpdates,
        { upsert: true, new: true }
      );
      merchandisingService.invalidateMerchandisingCache(sec);
    }
  }

  const entries = Object.entries(displayOrders);
  if (entries.length === 0) {
    return res.json({ success: true, message: 'No order updates provided' });
  }

  const updatedProductIds = await applyBatchSectionOrderUpdates(entries, section);

  try {
    const { clearSearchCache } = require('./searchController');
    clearSearchCache();
  } catch (e) {}

  let auditLog = null;
  try {
    auditLog = await ActivityLog.create({
      userId: req.user?.id || req.user?._id || 'admin',
      userName: req.user?.name || auditMetadata?.adminName || 'Admin',
      email: req.user?.email || null,
      action: 'bulk_reorder',
      actionType: 'bulk_reorder',
      module: 'product_order_arrangement',
      details: {
        section,
        previousPositions: auditMetadata?.previousPositions || {},
        newPositions: displayOrders,
        affectedCount: auditMetadata?.affectedCount || updatedProductIds.length,
        description: auditMetadata?.actionDescription || `Bulk reordered ${updatedProductIds.length} products in section: ${section}`,
        productIds: updatedProductIds,
        timestamp: new Date()
      }
    });
  } catch (logErr) {
    console.error('⚠️ Failed to save ordering audit log:', logErr.message);
  }

  return res.json({
    success: true,
    message: `Display order successfully updated for ${updatedProductIds.length} products in section: ${section}`,
    auditLogId: auditLog?.id || null,
    updatedCount: updatedProductIds.length
  });
});

// @desc Get audit logs for product reordering history
// @route GET /api/products/order/audit-logs
// @access Private/Admin
const getOrderAuditLogs = asyncHandler(async (req, res) => {
  const { section, limit = 25 } = req.query;

  const logs = await ActivityLog.find({
    module: 'product_order_arrangement',
    action: { $in: ['bulk_reorder', 'rollback_reorder'] }
  });

  let formatted = logs.map(l => {
    const details = l.details || {};
    return {
      id: l.id || l._id,
      _id: l.id || l._id,
      adminName: l.userName || 'Admin',
      email: l.email || null,
      action: l.action,
      timestamp: l.createdAt || l.timestamp,
      section: details.section || 'global',
      description: details.description || 'Reorder operation',
      affectedCount: details.affectedCount || 0,
      previousPositions: details.previousPositions || {},
      newPositions: details.newPositions || {},
      productIds: details.productIds || []
    };
  });

  if (section && section !== 'all') {
    formatted = formatted.filter(l => l.section === section);
  }

  formatted.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  return res.json({
    success: true,
    logs: formatted.slice(0, parseInt(limit, 10))
  });
});

// @desc Rollback product order changes to a previous audit checkpoint
// @route POST /api/products/order/rollback
// @access Private/Admin
const rollbackOrderChanges = asyncHandler(async (req, res) => {
  const { auditLogId } = req.body;

  if (!auditLogId) {
    return res.status(400).json({ message: 'auditLogId is required for rollback' });
  }

  const log = await prisma.activityLog.findFirst({
    where: { id: String(auditLogId) }
  });

  if (!log || !log.details) {
    return res.status(404).json({ message: 'Audit log record not found' });
  }

  const details = typeof log.details === 'object' ? log.details : JSON.parse(log.details);
  const { section, previousPositions } = details;

  if (!section || !previousPositions || Object.keys(previousPositions).length === 0) {
    return res.status(400).json({ message: 'Audit log does not contain restorable previous positions' });
  }

  const entries = Object.entries(previousPositions);
  const restoredProductIds = await applyBatchSectionOrderUpdates(entries, section);
  merchandisingService.invalidateMerchandisingCache(section);

  try {
    const { clearSearchCache } = require('./searchController');
    clearSearchCache();
  } catch (e) {}

  await ActivityLog.create({
    userId: req.user?.id || req.user?._id || 'admin',
    userName: req.user?.name || 'Admin',
    email: req.user?.email || null,
    action: 'rollback_reorder',
    actionType: 'rollback_reorder',
    module: 'product_order_arrangement',
    details: {
      section,
      rolledBackAuditLogId: auditLogId,
      restoredCount: restoredProductIds.length,
      description: `Rolled back order changes for ${restoredProductIds.length} products to checkpoint from ${log.createdAt || log.timestamp}`,
      timestamp: new Date()
    }
  });

  return res.json({
    success: true,
    message: `Successfully rolled back ${restoredProductIds.length} products in section: ${section}`,
    restoredCount: restoredProductIds.length
  });
});

// @desc Perform bulk operations (Move/Remove Featured, Change Category/Visibility, Update Display Order)
// @route PUT /api/products/order/bulk-update
// @access Private/Admin
const bulkUpdateSectionProducts = asyncHandler(async (req, res) => {
  const { productIds, action, value, section } = req.body;
  
  if (!Array.isArray(productIds) || productIds.length === 0) {
    return res.status(400).json({ message: 'No product IDs provided' });
  }
  
  if (action === 'moveToFeatured') {
    const featuredProducts = await Product.find({ isFeatured: true });
    let maxOrder = 0;
    featuredProducts.forEach(p => {
      const order = p.displayOrders?.featured || 0;
      if (order > maxOrder) maxOrder = order;
    });
    
    for (let i = 0; i < productIds.length; i++) {
      const product = await Product.findById(productIds[i]);
      if (product) {
        product.isFeatured = true;
        if (!product.displayOrders) product.displayOrders = {};
        product.displayOrders.featured = maxOrder + i + 1;
        await product.save();
      }
    }
  } else if (action === 'removeFromFeatured') {
    for (const id of productIds) {
      const product = await Product.findById(id);
      if (product) {
        product.isFeatured = false;
        if (product.displayOrders) product.displayOrders.featured = 0;
        await product.save();
      }
    }
  } else if (action === 'changeCategory') {
    if (!value) {
      return res.status(400).json({ message: 'New category is required' });
    }
    await Product.updateMany(
      { _id: { $in: productIds } },
      { $set: { category: value } }
    );
  } else if (action === 'assignOccasions') {
    if (!Array.isArray(value)) {
      return res.status(400).json({ message: 'Occasions list must be an array' });
    }
    await Product.updateMany(
      { _id: { $in: productIds } },
      { $set: { occasionIds: value } }
    );
  } else if (action === 'changeVisibility') {
    const hidden = value === false;
    await Product.updateMany(
      { _id: { $in: productIds } },
      { $set: { hidden: hidden } }
    );
  } else if (action === 'updateDisplayOrder') {
    if (value && typeof value === 'object') {
      const activeSection = section || 'shop';
      for (const [productId, orderNumber] of Object.entries(value)) {
        const product = await Product.findById(productId);
        if (product) {
          const currentOrders = product.displayOrders || {};
          product.displayOrders = setProductSectionOrder(currentOrders, activeSection, Number(orderNumber));
          await product.save();
        }
      }
    }
  } else {
    return res.status(400).json({ message: 'Invalid bulk action' });
  }
  
  res.json({ success: true, message: 'Bulk update completed successfully' });
});

// @desc Reset display order sequence numbers back to 0
// @route POST /api/products/order/reset
// @access Private/Admin
const resetSectionProductsOrder = asyncHandler(async (req, res) => {
  const { section } = req.body;
  
  if (!section) {
    return res.status(400).json({ message: 'Section is required' });
  }
  
  let products = [];
  if (section.startsWith('occasion:') || section === 'birthday' || section === 'anniversary') {
    const slug = section.replace('occasion:', '').trim().toLowerCase();
    products = await getProductsForOccasion(slug);
    if (!products || products.length === 0) {
      const query = getProductsForSectionQuery(section);
      products = await Product.find(query);
    }
  } else if (section === 'combos' || section === 'category:combos') {
    const allCandidates = await Product.find({ hidden: false });
    products = allCandidates.filter(p => {
      const cat = String(p.category || '').toLowerCase();
      const subcat = String(p.subcategory || '').toLowerCase();
      const comboSubcat = String(p.comboSubcategory || '').toLowerCase();
      const catalogType = String(p.catalogType || '').toLowerCase();
      const title = String(p.title || p.name || '').toLowerCase();
      const cats = Array.isArray(p.categories) ? p.categories.map(c => String(c).toLowerCase()) : [];

      const hasComboAttrs =
        (Array.isArray(p.comboAttributes?.comboProducts) && p.comboAttributes.comboProducts.length > 0) ||
        (Array.isArray(p.hamperAttributes?.hamperItems) && p.hamperAttributes.hamperItems.length > 0) ||
        (Array.isArray(p.comboItems) && p.comboItems.length > 0);

      const isComboSlug =
        cat.includes('combo') ||
        cat.includes('hamper') ||
        subcat.includes('combo') ||
        subcat === 'gift-hampers' ||
        subcat === 'hampers' ||
        comboSubcat.includes('combo') ||
        cats.some(c => c.includes('combo') || c === 'gift-hampers' || c === 'hampers');

      if ((cat === 'baskets' || cat === 'basket' || catalogType === 'basket') && !isComboSlug && !hasComboAttrs && catalogType !== 'combo') {
        return false;
      }
      if (title.includes('basket') && !title.includes('combo') && !title.includes('hamper') && catalogType !== 'combo' && !isComboSlug && !hasComboAttrs) {
        return false;
      }

      return catalogType === 'combo' || catalogType === 'hamper' || isComboSlug || hasComboAttrs;
    });
  } else if (section === 'budget_friendly' || section === 'budget-friendly' || section === 'category:budget-friendly' || section === 'category:budget_friendly') {
    const allCandidates = await Product.find({ hidden: false });
    products = allCandidates.filter(p => {
      const finalPrice = calculateFinalSellingPrice(p);
      return finalPrice > 0 && finalPrice <= 1000 && p.isAvailable !== false;
    });
  } else {
    const query = getProductsForSectionQuery(section);
    products = await Product.find(query);
  }
  
  for (const product of products) {
    if (product.displayOrders) {
      product.displayOrders = setProductSectionOrder(product.displayOrders, section, 0);
      await product.save();
    }
  }

  merchandisingService.invalidateMerchandisingCache(section);
  
  res.json({ success: true, message: 'Display order reset successfully' });
});

// @desc Get share preview HTML with dynamic meta tags for social crawlers
// @route GET /api/products/share-preview/:type/:idOrSlug
// @access Public
const getSharePreview = async (req, res) => {
  try {
    const { type, idOrSlug } = req.params;
    const path = require('path');
    const fs = require('fs');

    let product = null;

    if (mongoose.Types.ObjectId.isValid(idOrSlug)) {
      product = await Product.findById(idOrSlug);
    } else {
      const terms = idOrSlug.split('-');
      const firstTerm = terms[0];
      
      if (firstTerm) {
        // Find products matching the first term in their title to narrow down
        const candidates = await Product.find({
          $or: [
            { title: { $regex: new RegExp(firstTerm, 'i') } },
            { valentineSlug: idOrSlug }
          ]
        });

        // Helper function to slugify title
        const slugify = (text) => {
          return text
            .toString()
            .toLowerCase()
            .replace(/\s+/g, '-')           // Replace spaces with -
            .replace(/[^\w\-]+/g, '')       // Remove all non-word chars (except -)
            .replace(/\-\-+/g, '-')         // Replace multiple - with single -
            .replace(/^-+/, '')             // Trim - from start
            .replace(/-+$/, '');            // Trim - from end
        };

        product = candidates.find(c => 
          slugify(c.title) === idOrSlug || c.valentineSlug === idOrSlug
        );
      }
    }

    let frontendUrl = (process.env.FRONTEND_URL || 'https://sbflorist.in').replace(/\/+$/, '');
    if (frontendUrl.includes('onrender.com') || frontendUrl.includes('render.com') || frontendUrl.includes('localhost')) {
      frontendUrl = 'https://sbflorist.in';
    }
    const protocol = req.protocol;
    const host = req.get('host');
    const backendUrl = `${protocol}://${host}`;

    // Read the index.html template
    const pathsToTry = [
      path.join(__dirname, '..', 'dist', 'index.html'),
      path.join(__dirname, '..', '..', 'sbf-main', 'dist', 'index.html'),
      path.join(__dirname, '..', '..', 'sbf-main', 'index.html'),
    ];

    let htmlTemplate = '';
    for (const p of pathsToTry) {
      if (fs.existsSync(p)) {
        try {
          htmlTemplate = fs.readFileSync(p, 'utf8');
          break;
        } catch (err) {
          console.error(`Error reading index.html at ${p}:`, err);
        }
      }
    }

    if (!htmlTemplate) {
      // Try fetching from frontend URL
      try {
        const axios = require('axios');
        const response = await axios.get(`${frontendUrl}/index.html`, { timeout: 3000 });
        htmlTemplate = response.data;
      } catch (err) {
        console.error(`Error fetching index.html from frontend URL:`, err.message);
        // Minimal fallback template
        htmlTemplate = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Spring Blossoms Florist</title></head><body><div id="root"></div></body></html>`;
      }
    }

    let metaData = {
      title: 'Spring Blossoms Florist - Fresh Flower Delivery',
      description: 'Premium flower delivery in Hyderabad. Online bouquet shop offering roses, lilies, and custom arrangements with same day and midnight delivery options.',
      image: 'https://sbflorist.in/images/og-preview.jpg?v=3',
      url: `${frontendUrl}`,
      price: '0'
    };

    if (product) {
      // Determine actual price including discount
      let finalPrice = product.price;
      if (product.discount > 0) {
        finalPrice = Math.round(product.price * (1 - product.discount / 100));
      }

      // Title includes product name and price
      metaData.title = `${product.title} - ₹${finalPrice} | Spring Blossoms Florist`;

      // Clean and format description (strip HTML, truncate to 155 chars)
      let rawDescription = product.description || '';
      let cleanedDesc = rawDescription.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (cleanedDesc.length > 155) {
        cleanedDesc = cleanedDesc.substring(0, 152) + '...';
      }
      metaData.description = cleanedDesc || `Buy ${product.title} from Spring Blossoms Florist.`;

      // Price
      metaData.price = finalPrice.toString();

      // Canonical URL
      metaData.url = `${frontendUrl}/${type || 'product'}/${idOrSlug}`;

      // Featured image URL (HTTPS, absolute)
      let mainImage = '';
      if (product.images && product.images.length > 0) {
        mainImage = product.images[0];
      }

      if (mainImage) {
        if (mainImage.startsWith('http://') || mainImage.startsWith('https://')) {
          metaData.image = mainImage;
        } else if (mainImage.startsWith('/uploads/')) {
          metaData.image = `${backendUrl}${mainImage}`;
        } else if (mainImage.startsWith('/images/')) {
          metaData.image = `${frontendUrl}${mainImage}`;
        } else {
          metaData.image = `${backendUrl}/uploads/${mainImage}`;
        }
      }

      // Optimize image URL for Cloudinary/Unsplash dimensions
      if (metaData.image.includes('res.cloudinary.com') && metaData.image.includes('/upload/')) {
        metaData.image = metaData.image.replace('/upload/', '/upload/w_1200,h_630,c_fill/');
      } else if (metaData.image.includes('images.unsplash.com')) {
        try {
          const parsed = new URL(metaData.image);
          parsed.searchParams.set('w', '1200');
          parsed.searchParams.set('h', '630');
          parsed.searchParams.set('fit', 'crop');
          parsed.searchParams.set('q', '80');
          metaData.image = parsed.toString();
        } catch (e) {
          // ignore
        }
      }
    }

    // Perform meta tag replacement in HTML template
    let cleanedHtml = htmlTemplate;
    
    // Remove existing meta/title/canonical tags
    cleanedHtml = cleanedHtml.replace(/<title>[^]*?<\/title>/gi, '');
    cleanedHtml = cleanedHtml.replace(/<meta\s+name=["']description["']\s+content=["'][^]*?["']\s*\/?>/gi, '');
    cleanedHtml = cleanedHtml.replace(/<link\s+rel=["']canonical["']\s+href=["'][^]*?["']\s*\/?>/gi, '');
    cleanedHtml = cleanedHtml.replace(/<meta\s+(property|name)=["']og:[^]*?["']\s+content=["'][^]*?["']\s*\/?>/gi, '');
    cleanedHtml = cleanedHtml.replace(/<meta\s+(property|name)=["']twitter:[^]*?["']\s+content=["'][^]*?["']\s*\/?>/gi, '');

    const productJsonLd = {
      "@context": "https://schema.org/",
      "@type": "Product",
      "name": product ? product.title : metaData.title,
      "image": [metaData.image],
      "description": metaData.description,
      "brand": {
        "@type": "Brand",
        "name": "Spring Blossoms Florist"
      },
      "sku": product ? String(product.sku || product._id || idOrSlug) : String(idOrSlug),
      "mpn": product ? String(product._id || idOrSlug) : String(idOrSlug),
      "offers": {
        "@type": "Offer",
        "url": metaData.url,
        "priceCurrency": "INR",
        "price": metaData.price,
        "validFrom": "2026-01-01",
        "priceValidUntil": "2027-12-31",
        "itemCondition": "https://schema.org/NewCondition",
        "availability": "https://schema.org/InStock",
        "seller": {
          "@type": "Organization",
          "@id": "https://sbflorist.in/#organization",
          "name": "Spring Blossoms Florist",
          "url": "https://sbflorist.in/"
        },
        "hasMerchantReturnPolicy": {
          "@type": "MerchantReturnPolicy",
          "applicableCountry": "IN",
          "returnPolicyCategory": "https://schema.org/MerchantReturnNotPermitted",
          "merchantReturnLink": "https://sbflorist.in/refund-policy"
        },
        "shippingDetails": {
          "@type": "OfferShippingDetails",
          "shippingRate": {
            "@type": "MonetaryAmount",
            "value": Number(metaData.price) >= 999 ? "0" : "150",
            "currency": "INR"
          },
          "shippingDestination": {
            "@type": "DefinedRegion",
            "addressCountry": "IN"
          },
          "deliveryTime": {
            "@type": "ShippingDeliveryTime",
            "handlingTime": {
              "@type": "QuantitativeValue",
              "minValue": 0,
              "maxValue": 0,
              "unitCode": "DAY"
            },
            "transitTime": {
              "@type": "QuantitativeValue",
              "minValue": 0,
              "maxValue": 1,
              "unitCode": "DAY"
            }
          }
        }
      }
    };

    const newTags = `
  <title>${metaData.title}</title>
  <meta name="description" content="${metaData.description}" />
  <link rel="canonical" href="${metaData.url}" />
  
  <meta property="og:type" content="product" />
  <meta property="og:title" content="${metaData.title}" />
  <meta property="og:description" content="${metaData.description}" />
  <meta property="og:image" content="${metaData.image}" />
  <meta property="og:image:secure_url" content="${metaData.image}" />
  <meta property="og:url" content="${metaData.url}" />
  <meta property="og:site_name" content="Spring Blossoms Florist" />
  <meta property="product:price:amount" content="${metaData.price}" />
  <meta property="product:price:currency" content="INR" />
  
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${metaData.title}" />
  <meta name="twitter:description" content="${metaData.description}" />
  <meta name="twitter:image" content="${metaData.image}" />
  <script type="application/ld+json">
  ${JSON.stringify(productJsonLd, null, 2)}
  </script>`;

    cleanedHtml = cleanedHtml.replace(/<head>/i, `<head>${newTags}`);

    const bodyPreviewContent = `
      <div class="sbf-crawler-shell p-6 max-w-4xl mx-auto" style="max-width: 900px; margin: 0 auto; padding: 2rem 1rem; font-family: sans-serif;">
        <nav aria-label="Breadcrumb" style="font-size: 0.875rem; margin-bottom: 1.5rem;">
          <a href="/" style="color: #64748b; text-decoration: none;">Home</a> &gt; 
          <a href="/shop" style="color: #64748b; text-decoration: none;">Shop</a> &gt; 
          <span style="color: #0f172a; font-weight: 600;">${product ? product.title : metaData.title}</span>
        </nav>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 2rem; align-items: start;">
          <div>
            <img src="${metaData.image}" alt="${product ? product.title : metaData.title} - Spring Blossoms Florist Hyderabad" style="width: 100%; border-radius: 1rem; object-fit: cover;" width="500" height="500" />
          </div>
          <div>
            <h1 style="font-size: 2rem; font-weight: 800; color: #0f172a; margin-bottom: 0.75rem; line-height: 1.2;">${product ? product.title : metaData.title}</h1>
            <p style="font-size: 1.5rem; font-weight: 700; color: #e11d48; margin-bottom: 1rem;">₹${metaData.price}</p>
            <div style="font-size: 1rem; color: #475569; line-height: 1.6; margin-bottom: 1.5rem;">
              <p>${metaData.description}</p>
            </div>
            <div style="background: #fff1f2; border: 1px solid #fecdd3; border-radius: 0.75rem; padding: 1rem; font-size: 0.875rem; color: #881337; margin-bottom: 1.5rem;">
              <p style="margin: 0 0 0.5rem 0;"><strong>⚡ Same-Day Delivery in Hyderabad &amp; Secunderabad:</strong> Order before 6:00 PM IST for doorstep hand-delivery today.</p>
              <p style="margin: 0 0 0.5rem 0;"><strong>🌙 Midnight Surprise:</strong> 11:00 PM - 11:59 PM slot available.</p>
              <p style="margin: 0;"><strong>🚚 Free Delivery:</strong> On your 1st order and orders ₹999+.</p>
            </div>
            <p style="font-size: 0.875rem; color: #64748b;">Studio: Pillar Number 32, Najam Centre, A/B, Door No. 12-2, 786, Rethi Bowli Road, Mehdipatnam, Hyderabad, Telangana 500006 | Phone: <a href="tel:+919949683222">+91 9949683222</a></p>
          </div>
        </div>
      </div>
    `;

    cleanedHtml = cleanedHtml.replace(/<div id=["']root["']><\/div>/i, `<div id="root">${bodyPreviewContent}</div>`);

    res.setHeader('Content-Type', 'text/html');
    return res.status(200).send(cleanedHtml);
  } catch (error) {
    console.error('Error generating share preview HTML:', error);
    return res.status(500).send('Internal Server Error');
  }
};

const getVideoSitemap = async (req, res) => {
  try {
    const products = await Product.find({
      hidden: { $ne: true },
      $or: [
        { approvalStatus: 'approved' },
        { approvalStatus: { $exists: false } }
      ],
      videos: { $exists: true, $not: { $size: 0 } }
    });

    const rawFrontend = (process.env.FRONTEND_URL || 'https://sbflorist.in').replace(/\/+$/, '');
    const publicDomain = (rawFrontend.includes('onrender.com') || rawFrontend.includes('render.com') || rawFrontend.includes('localhost'))
      ? 'https://sbflorist.in'
      : rawFrontend;

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">`;

    for (const product of products) {
      const loc = `${publicDomain}/product/${product.slug || product._id}`;
      for (const video of product.videos) {
        const thumbnail = video.thumbnailUrl || (product.images && product.images[0]) || `${baseUrl}/images/placeholder.svg`;
        const title = video.title || product.title;
        const description = video.description || product.description || 'Watch our premium product arrangement in motion.';
        const contentLoc = video.url;

        const escapeXml = (unsafe) => {
          if (!unsafe) return '';
          return unsafe.replace(/[<>&'"]/g, (c) => {
            switch (c) {
              case '<': return '&lt;';
              case '>': return '&gt;';
              case '&': return '&amp;';
              case '\'': return '&apos;';
              case '"': return '&quot;';
              default: return c;
            }
          });
        };

        xml += `
  <url>
    <loc>${escapeXml(loc)}</loc>
    <video:video>
      <video:thumbnail_loc>${escapeXml(thumbnail)}</video:thumbnail_loc>
      <video:title>${escapeXml(title)}</video:title>
      <video:description>${escapeXml(description.substring(0, 2048))}</video:description>
      <video:content_loc>${escapeXml(contentLoc)}</video:content_loc>
      <video:player_loc>${escapeXml(loc)}</video:player_loc>
      <video:duration>${video.duration || 30}</video:duration>
    </video:video>
  </url>`;
      }
    }

    xml += '\n</urlset>';

    res.header('Content-Type', 'application/xml');
    return res.status(200).send(xml);
  } catch (error) {
    console.error('Error generating video sitemap:', error);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><error>Internal Server Error</error>');
  }
};

// Extract unique visual photography & live pricing metadata for an occasion
const { getDefaultOccasionCloudinaryImage } = require('../utils/occasionCloudinaryMedia');

const enrichOccasionWithVisuals = (occ, sortedProducts = [], usedCoverUrls = new Set()) => {
  const base = typeof occ?.toObject === 'function' ? occ.toObject() : { ...(occ || {}) };
  const slugKey = String(base.slug || '').toLowerCase().trim();
  const cloudinaryEditorial = getDefaultOccasionCloudinaryImage(slugKey);
  const adminThumb = String(base.thumbnail || '').trim();
  const adminImage = String(base.image || '').trim();
  const adminBanner = String(base.banner || '').trim();

  const productImages = [];
  const seenProdImg = new Set();
  let minPrice = Infinity;

  for (const p of sortedProducts) {
    const rawPrice = Number(p.discount > 0 ? Math.round(Number(p.price || 0) * (1 - Number(p.discount) / 100)) : p.price || 0);
    if (rawPrice > 0 && rawPrice < minPrice) minPrice = rawPrice;

    const imgCandidate =
      (Array.isArray(p.images) && p.images.find((u) => typeof u === 'string' && u.trim().length > 0)) ||
      (typeof p.image === 'string' && p.image.trim()) ||
      '';
    if (imgCandidate && !seenProdImg.has(imgCandidate)) {
      seenProdImg.add(imgCandidate);
      productImages.push(imgCandidate);
    }
    if (productImages.length >= 8) break;
  }

  let autoCover = productImages.find((u) => !usedCoverUrls.has(u)) || productImages[0] || '';
  if (autoCover) usedCoverUrls.add(autoCover);

  const coverImage = adminThumb || adminImage || adminBanner || cloudinaryEditorial || autoCover;
  const heroBanner = adminBanner || adminImage || adminThumb || cloudinaryEditorial || autoCover;
  const galleryImages = Array.from(
    new Set([adminBanner, adminThumb, adminImage, cloudinaryEditorial, ...productImages].filter((u) => typeof u === 'string' && u.trim().length > 0))
  ).slice(0, 4);

  return {
    ...base,
    thumbnail: adminThumb || cloudinaryEditorial || '',
    banner: adminBanner || cloudinaryEditorial || '',
    image: adminImage || cloudinaryEditorial || null,
    coverImage,
    heroBanner,
    galleryImages,
    productCount: sortedProducts.length,
    startingPrice: Number.isFinite(minPrice) && minPrice > 0 ? minPrice : null,
  };
};

// @desc    Get products by occasion slug
// @route   GET /api/products/occasions-homepage-bundle
// @desc    Single ultra-fast cached bundle of all active occasions + top compact products & curated visuals per occasion
// @access  Public
const getHomepageOccasionsBundle = async (req, res) => {
  try {
    const limitNum = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const includeAll = req.query.homepageOnly !== 'true';
    const cacheKey = `home_bundle_${limitNum}_${includeAll ? 'all' : 'hp'}`;
    const now = Date.now();
    const cached = homepageOccasionsBundleCache.get(cacheKey);

    if (cached && now - cached.at < OCCASION_CACHE_TTL_MS) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
      return res.json(cached.payload);
    }

    const snapshot = await loadOccasionCatalogSnapshot();
    const activeOccasions = snapshot.allOccasions
      .filter((occ) => occ && occ.isActive !== false && occ.slug && (includeAll || occ.visibleOnHomepage === true))
      .sort((a, b) => (Number(a.displayOrder ?? 999) - Number(b.displayOrder ?? 999)) || String(a.name || '').localeCompare(String(b.name || '')));

    const productsBySlug = {};
    const totalsBySlug = {};
    const matchedBySlug = {};

    await Promise.all(
      activeOccasions.map(async (occ) => {
        const slug = String(occ.slug).toLowerCase();
        const matched = await getProductsForOccasion(slug, snapshot);
        const sorted = await applySavedSortingToProducts(matched, `occasion:${slug}`);
        matchedBySlug[slug] = sorted;
        totalsBySlug[slug] = sorted.length;
        productsBySlug[slug] = sorted.slice(0, limitNum).map(toCompactProductCard);
      })
    );

    const usedCoverUrls = new Set();
    const enrichedOccasions = activeOccasions.map((occ) => {
      const slug = String(occ.slug).toLowerCase();
      return enrichOccasionWithVisuals(occ, matchedBySlug[slug] || [], usedCoverUrls);
    });

    const payload = {
      occasions: enrichedOccasions,
      productsBySlug,
      totalsBySlug,
    };

    homepageOccasionsBundleCache.set(cacheKey, { payload, at: Date.now() });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
    res.json(payload);
  } catch (error) {
    console.error('Error building homepage occasions bundle:', error);
    res.status(500).json({ message: 'Error loading homepage occasions bundle', error: error.message });
  }
};

// @route   GET /api/products/by-occasion/:slug
// @access  Public
const getProductsByOccasionSlug = async (req, res) => {
  try {
    const rawSlug = String(req.params.slug || '').toLowerCase().trim();
    const canonicalSlug = normalizeOccasionSlug(rawSlug);
    const limitNum = req.query.limit ? Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 0)) : 0;
    const isCompact = req.query.compact === 'true' || req.query.compact === '1';

    const cacheKey = `${canonicalSlug}|l:${limitNum}|c:${isCompact ? 1 : 0}`;
    const cached = occasionResponseCache.get(cacheKey);
    if (cached && Date.now() - cached.at < OCCASION_CACHE_TTL_MS) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
      return res.json(cached.payload);
    }

    const snapshot = await loadOccasionCatalogSnapshot();

    let occasionData =
      snapshot.occasionBySlug.get(rawSlug) ||
      snapshot.occasionBySlug.get(canonicalSlug) ||
      null;

    if (!occasionData) {
      const cat =
        snapshot.categoryBySlug.get(rawSlug) ||
        snapshot.categoryBySlug.get(canonicalSlug) ||
        null;
      if (cat) {
        occasionData = {
          _id: cat._id || cat.id,
          id: cat._id || cat.id,
          name: cat.name,
          slug: cat.slug,
          description: cat.description || `Explore our beautiful ${cat.name} collection`,
          image: cat.image || null,
          icon: cat.icon || 'Gift',
          banner: cat.banner || null
        };
      } else {
        const formattedTitle = canonicalSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        occasionData = {
          _id: canonicalSlug,
          id: canonicalSlug,
          name: formattedTitle,
          slug: canonicalSlug,
          description: `Explore our beautiful ${formattedTitle} collection`,
          image: null,
          icon: 'Gift',
          banner: null
        };
      }
    }

    const matchingProducts = await getProductsForOccasion(canonicalSlug, snapshot);
    const sortedProducts = await applySavedSortingToProducts(matchingProducts, `occasion:${canonicalSlug}`);

    const total = sortedProducts.length;
    const sliced = limitNum > 0 ? sortedProducts.slice(0, limitNum) : sortedProducts;
    const finalProducts = isCompact ? sliced.map(toCompactProductCard) : sliced.map(toCompactProductCard);
    const enrichedOccasion = enrichOccasionWithVisuals(occasionData, sortedProducts);

    const payload = {
      occasion: enrichedOccasion,
      products: finalProducts,
      total
    };

    occasionResponseCache.set(cacheKey, { payload, at: Date.now() });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
    res.json(payload);
  } catch (error) {
    console.error('Error fetching products by occasion:', error);
    res.status(500).json({ message: 'Error fetching products by occasion', error: error.message });
  }
};

// @desc    Get enterprise overview analytics stats
// @route   GET /api/products/admin/overview-stats
// @access  Private/Admin
const getOverviewStats = asyncHandler(async (req, res) => {
  const allProducts = await Product.find({});
  const totalProducts = allProducts.length;
  const activeProducts = allProducts.filter(p => !p.hidden && p.status !== 'draft' && p.status !== 'archived').length;
  const outOfStock = allProducts.filter(p => (p.countInStock || 0) <= 0).length;
  const hiddenProducts = allProducts.filter(p => p.hidden || p.status === 'hidden').length;
  const draftProducts = allProducts.filter(p => p.status === 'draft').length;
  const lowInventoryCount = allProducts.filter(p => (p.countInStock || 0) > 0 && (p.countInStock || 0) <= 5).length;
  const pendingReviewCount = allProducts.filter(p => p.approvalStatus === 'pending').length;

  // Rating average
  const totalRating = allProducts.reduce((acc, p) => acc + (p.rating || 0), 0);
  const averageRating = totalProducts > 0 ? (totalRating / totalProducts).toFixed(1) : '0.0';

  // Product Type Distribution
  const typeMap = {};
  allProducts.forEach(p => {
    const type = p.catalogType || 'bouquet';
    typeMap[type] = (typeMap[type] || 0) + 1;
  });

  // Category Breakdown
  const categoryMap = {};
  allProducts.forEach(p => {
    const cat = p.category || 'Uncategorized';
    categoryMap[cat] = (categoryMap[cat] || 0) + 1;
  });

  let bestSellingCategory = 'Bouquets';
  let maxCatCount = 0;
  Object.entries(categoryMap).forEach(([cat, count]) => {
    if (count > maxCatCount) {
      maxCatCount = count;
      bestSellingCategory = cat;
    }
  });

  // Recently updated (last 10)
  const recentlyUpdated = [...allProducts]
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .slice(0, 8);

  // Recently added (last 8)
  const recentlyAdded = [...allProducts]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 8);

  res.json({
    totalProducts,
    activeProducts,
    outOfStock,
    hiddenProducts,
    draftProducts,
    bestSellingCategory,
    recentlyAdded,
    lowInventoryCount,
    averageRating: parseFloat(averageRating),
    pendingReviewCount,
    typeDistribution: typeMap,
    categoryDistribution: categoryMap,
    recentlyUpdated,
  });
});

const getProductsByCatalogType = asyncHandler(async (req, res) => {
  const { type } = req.params;
  const allProducts = await Product.find({}).sort({ createdAt: -1 });

  const isComboDoc = (p) => {
    const cat = String(p.category || '').toLowerCase();
    const subcat = String(p.subcategory || '').toLowerCase();
    const comboSubcat = String(p.comboSubcategory || '').toLowerCase();
    const cType = String(p.catalogType || '').toLowerCase();
    const title = String(p.title || p.name || '').toLowerCase();
    const cats = Array.isArray(p.categories) ? p.categories.map(c => String(c).toLowerCase()) : [];

    const hasComboAttrs =
      (Array.isArray(p.comboAttributes?.comboProducts) && p.comboAttributes.comboProducts.length > 0) ||
      (Array.isArray(p.hamperAttributes?.hamperItems) && p.hamperAttributes.hamperItems.length > 0) ||
      (Array.isArray(p.comboItems) && p.comboItems.length > 0);

    const isComboSlug =
      cat.includes('combo') ||
      cat.includes('hamper') ||
      subcat.includes('combo') ||
      subcat === 'gift-hampers' ||
      subcat === 'hampers' ||
      comboSubcat.includes('combo') ||
      cats.some(c => c.includes('combo') || c === 'gift-hampers' || c === 'hampers');

    if ((cat === 'baskets' || cat === 'basket' || cType === 'basket') && !isComboSlug && !hasComboAttrs && cType !== 'combo') {
      return false;
    }
    if (title.includes('basket') && !title.includes('combo') && !title.includes('hamper') && cType !== 'combo' && !isComboSlug && !hasComboAttrs) {
      return false;
    }

    return cType === 'combo' || cType === 'hamper' || isComboSlug || hasComboAttrs;
  };

  const products = allProducts.filter((p) => {
    const cat = String(p.category || '').toLowerCase();
    const subcat = String(p.subcategory || '').toLowerCase();
    const cType = String(p.catalogType || '').toLowerCase();
    const title = String(p.title || p.name || '').toLowerCase();
    const cats = Array.isArray(p.categories) ? p.categories.map(c => String(c).toLowerCase()) : [];

    if (type === 'combo') {
      return isComboDoc(p);
    }
    if (type === 'cake') {
      if (isComboDoc(p)) return false;
      return cType === 'cake' || cat.includes('cake') || subcat.includes('cake') || cats.some(c => c.includes('cake'));
    }
    if (type === 'plant') {
      return cType === 'plant' || cat.includes('plant') || subcat.includes('plant') || cats.some(c => c.includes('plant'));
    }
    if (type === 'chocolate') {
      if (isComboDoc(p)) return false;
      if (cType === 'bouquet' || cat.includes('bouquet') || subcat.includes('bouquet') || title.includes('bouquet')) return false;
      return cType === 'chocolate' || cat.includes('chocolate') || cat.includes('confectionery') || cat.includes('sweets');
    }
    if (type === 'hamper') {
      return cType === 'hamper' || cat.includes('hamper') || subcat.includes('hamper') || cats.some(c => c.includes('hamper'));
    }
    if (type === 'addon') {
      return cType === 'addon' || cat.includes('addon') || cat.includes('add-on') || subcat.includes('addon');
    }
    if (type === 'bouquet') {
      if (isComboDoc(p)) return false;
      if (cType === 'cake' || cat.includes('cake')) return false;
      if (cType === 'plant' || cat.includes('plant')) return false;
      if (cType === 'addon' || cat.includes('addon') || cat.includes('add-on')) return false;
      return true;
    }
    return cType === type;
  });

  const productsWithReviews = await addReviewStats(products);
  res.json({ products: productsWithReviews, total: products.length });
});

// @desc    Perform enterprise bulk operations on products
// @route   POST /api/products/admin/bulk-action
// @access  Private/Admin
const executeBulkAction = asyncHandler(async (req, res) => {
  const { action, productIds, payload } = req.body;

  if (!productIds || !Array.isArray(productIds) || productIds.length === 0) {
    res.status(400);
    throw new Error('No product IDs provided');
  }

  let modifiedCount = 0;

  switch (action) {
    case 'publish':
      const publishRes = await Product.updateMany({ _id: { $in: productIds } }, { hidden: false, status: 'published' });
      modifiedCount = publishRes.modifiedCount;
      break;
    case 'hide':
      const hideRes = await Product.updateMany({ _id: { $in: productIds } }, { hidden: true, status: 'hidden' });
      modifiedCount = hideRes.modifiedCount;
      break;
    case 'delete':
      const delRes = await Product.deleteMany({ _id: { $in: productIds } });
      modifiedCount = delRes.deletedCount;
      break;
    case 'category':
    case 'bulk_category_taxonomy': {
      const {
        primaryCategory,
        changePrimaryCategory,
        subcategory,
        changeSubcategory,
        clearSubcategory,
        isNewSubcategory,
        additionalCategories,
        changeAdditionalCategories,
        additionalCategoriesMode = 'append',
        catalogType,
      } = payload || {};

      // Support simple legacy payload { category: "..." } or new structured payload
      const effectivePrimaryCategory = primaryCategory || payload?.category;
      const willChangePrimary = changePrimaryCategory !== undefined ? Boolean(changePrimaryCategory) : Boolean(payload?.category);
      const willChangeSubcategory = Boolean(changeSubcategory);
      const willChangeAdditional = Boolean(changeAdditionalCategories);

      if (!willChangePrimary && !willChangeSubcategory && !willChangeAdditional) {
        res.status(400);
        throw new Error('No taxonomy updates specified (select primary category, subcategory, or additional categories to update).');
      }

      // 1. Fetch DB Categories from Prisma for relation matching & auto-creation
      const prismaClient = require('../config/prisma');
      const allDbCategories = await prismaClient.category.findMany({
        select: { id: true, name: true, slug: true, parentId: true }
      });

      const catMap = new Map();
      allDbCategories.forEach(c => {
        catMap.set(c.id.toLowerCase(), c.id);
        catMap.set(c.name.toLowerCase().trim(), c.id);
        catMap.set(c.slug.toLowerCase().trim(), c.id);
      });

      // 2. If isNewSubcategory is true and subcategory is provided, ensure it's registered in Category table
      if (isNewSubcategory && subcategory && subcategory.trim()) {
        const subName = subcategory.trim();
        const subSlug = subName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');

        let existingSub = allDbCategories.find(c =>
          c.slug.toLowerCase() === subSlug || c.name.toLowerCase() === subName.toLowerCase()
        );

        if (!existingSub) {
          let parentCatId = null;
          if (effectivePrimaryCategory) {
            const matchedParent = allDbCategories.find(c =>
              c.name.toLowerCase() === effectivePrimaryCategory.toLowerCase().trim() ||
              c.slug.toLowerCase() === effectivePrimaryCategory.toLowerCase().trim()
            );
            if (matchedParent) parentCatId = matchedParent.id;
          }

          try {
            const newCat = await prismaClient.category.create({
              data: {
                id: `cat_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
                name: subName,
                slug: subSlug,
                parentId: parentCatId,
                isActive: true,
                displayOrder: 0
              }
            });
            catMap.set(newCat.name.toLowerCase().trim(), newCat.id);
            catMap.set(newCat.slug.toLowerCase().trim(), newCat.id);
          } catch (createCatErr) {
            console.warn('Could not auto-create subcategory in Category model:', createCatErr.message);
          }
        }
      }

      // 3. Fetch all products to update
      const productsToUpdate = await Product.find({ _id: { $in: productIds } });

      for (const prod of productsToUpdate) {
        let detailsObj = (prod.details && typeof prod.details === 'object') ? { ...prod.details } : {};
        let updatedCategories = Array.isArray(prod.categories) ? [...prod.categories] : (prod.category ? [prod.category] : []);

        // A. Primary Category Update
        if (willChangePrimary && effectivePrimaryCategory) {
          const cleanPrim = String(effectivePrimaryCategory).trim();
          prod.category = cleanPrim;
          if (catalogType) {
            prod.catalogType = catalogType;
          }
          if (!updatedCategories.some(c => String(c).toLowerCase().trim() === cleanPrim.toLowerCase())) {
            updatedCategories.unshift(cleanPrim);
          }
        }

        // B. Subcategory Update
        if (willChangeSubcategory) {
          if (clearSubcategory) {
            prod.subcategory = '';
            detailsObj.subcategory = '';
          } else if (subcategory) {
            const cleanSub = String(subcategory).trim();
            prod.subcategory = cleanSub;
            detailsObj.subcategory = cleanSub;
          }
        }

        // C. Additional Categories Update
        if (willChangeAdditional && Array.isArray(additionalCategories)) {
          const cleanAdditional = additionalCategories
            .map(c => String(c).trim())
            .filter(Boolean);

          if (additionalCategoriesMode === 'replace') {
            const primary = prod.category ? [prod.category] : [];
            const combined = [...primary, ...cleanAdditional];
            const seen = new Set();
            updatedCategories = [];
            for (const item of combined) {
              const lower = item.toLowerCase();
              if (!seen.has(lower)) {
                seen.add(lower);
                updatedCategories.push(item);
              }
            }
          } else {
            const seen = new Set(updatedCategories.map(c => String(c).toLowerCase().trim()));
            for (const item of cleanAdditional) {
              const lower = item.toLowerCase();
              if (!seen.has(lower)) {
                seen.add(lower);
                updatedCategories.push(item);
              }
            }
          }
        }

        // Apply updated categories list
        prod.categories = updatedCategories;
        detailsObj.categories = updatedCategories;
        prod.details = detailsObj;

        // Add audit activity log
        if (!Array.isArray(prod.activityLogs)) {
          prod.activityLogs = [];
        }
        prod.activityLogs.push({
          action: 'bulk_category_taxonomy_updated',
          performedBy: req.user ? req.user.name : 'Admin',
          details: `Bulk Taxonomy Update: Primary='${prod.category}', Subcategory='${prod.subcategory || 'None'}', Total Categories=${prod.categories.length}`,
          timestamp: new Date()
        });

        await prod.save();

        // 4. Synchronize Prisma ProductCategory join table records
        try {
          const targetCategoryIds = new Set();
          for (const catName of prod.categories) {
            const matchedId = catMap.get(String(catName).toLowerCase().trim());
            if (matchedId) {
              targetCategoryIds.add(matchedId);
            }
          }

          if (targetCategoryIds.size > 0) {
            await prismaClient.productCategory.deleteMany({
              where: { productId: String(prod._id || prod.id) }
            });

            for (const cId of targetCategoryIds) {
              await prismaClient.productCategory.create({
                data: {
                  productId: String(prod._id || prod.id),
                  categoryId: cId
                }
              }).catch(() => {});
            }
          }
        } catch (syncErr) {
          console.warn(`ProductCategory sync error for ${prod._id}:`, syncErr.message);
        }

        modifiedCount++;
      }
      break;
    }
    case 'discount':
      if (typeof payload?.discount !== 'number') {
        res.status(400);
        throw new Error('Valid discount number required');
      }
      const discRes = await Product.updateMany({ _id: { $in: productIds } }, { discount: payload.discount });
      modifiedCount = discRes.modifiedCount;
      break;
    case 'stock':
      if (typeof payload?.countInStock !== 'number') {
        res.status(400);
        throw new Error('Valid stock count required');
      }
      const stockRes = await Product.updateMany({ _id: { $in: productIds } }, { countInStock: payload.countInStock });
      modifiedCount = stockRes.modifiedCount;
      break;
    case 'duplicate':
      const productsToDup = await Product.find({ _id: { $in: productIds } });
      for (const prod of productsToDup) {
        const dupData = prod.toObject();
        delete dupData._id;
        delete dupData.createdAt;
        delete dupData.updatedAt;
        dupData.title = `${dupData.title} (Copy)`;
        dupData.sku = dupData.sku ? `${dupData.sku}-COPY` : '';
        await Product.create(dupData);
      }
      modifiedCount = productsToDup.length;
      break;
    case 'sameday_enable':
      const sameDayOnRes = await Product.updateMany({ _id: { $in: productIds } }, { sameDay: true });
      modifiedCount = sameDayOnRes.modifiedCount;
      break;
    case 'sameday_disable':
      const sameDayOffRes = await Product.updateMany({ _id: { $in: productIds } }, { sameDay: false });
      modifiedCount = sameDayOffRes.modifiedCount;
      break;
    case 'featured_enable':
      const featOnRes = await Product.updateMany({ _id: { $in: productIds } }, { isFeatured: true });
      modifiedCount = featOnRes.modifiedCount;
      break;
    case 'featured_disable':
      const featOffRes = await Product.updateMany({ _id: { $in: productIds } }, { isFeatured: false });
      modifiedCount = featOffRes.modifiedCount;
      break;
    case 'new_enable':
      const newOnRes = await Product.updateMany({ _id: { $in: productIds } }, { isNew: true, isNewArrival: true });
      modifiedCount = newOnRes.modifiedCount;
      break;
    case 'new_disable':
      const newOffRes = await Product.updateMany({ _id: { $in: productIds } }, { isNew: false, isNewArrival: false });
      modifiedCount = newOffRes.modifiedCount;
      break;
    default:
      res.status(400);
      throw new Error(`Unsupported bulk action: ${action}`);
  }

  res.json({ success: true, action, modifiedCount, message: `Successfully executed ${action} on ${modifiedCount} products.` });
});

// @desc    Restore past version from product version history
// @route   POST /api/products/:id/restore-version
// @access  Private/Admin
const restoreProductVersion = asyncHandler(async (req, res) => {
  const { versionIndex } = req.body;
  const product = await Product.findById(req.params.id);

  if (!product) {
    res.status(404);
    throw new Error('Product not found');
  }

  if (!product.versionHistory || !product.versionHistory[versionIndex]) {
    res.status(400);
    throw new Error('Invalid version index');
  }

  const targetVersionData = product.versionHistory[versionIndex].data;
  if (!targetVersionData) {
    res.status(400);
    throw new Error('Version data unavailable for restoration');
  }

  // Restore fields
  Object.keys(targetVersionData).forEach(key => {
    if (key !== '_id' && key !== 'createdAt' && key !== 'updatedAt') {
      product[key] = targetVersionData[key];
    }
  });

  if (Array.isArray(product.activityLogs)) {
    product.activityLogs.push({
      action: 'version_restored',
      performedBy: req.user ? req.user.name : 'Admin',
      details: `Restored version`,
      timestamp: new Date(),
    });
  }

  await product.save();
  res.json({ success: true, message: 'Product version restored successfully', product });
});

const { generateProductCatalogCsv } = require('../services/productExportService');

/**
 * @desc Export Product Catalog CSV for Meta Ads & Marketing
 * @route GET /api/admin/products/export OR /api/products/export
 * @access Private/Admin or Vendor
 */
const exportProductCatalog = async (req, res) => {
  try {
    const { type, categoryIds, productIds, format } = req.query;

    const result = await generateProductCatalogCsv({
      type: type || (productIds ? 'products' : (categoryIds ? 'categories' : 'all')),
      categoryIds,
      productIds,
      user: req.user
    });

    if (format === 'json') {
      return res.json({
        success: true,
        filename: result.filename,
        totalCount: result.totalCount,
        completeCount: result.completeCount,
        warningCount: result.warningCount,
        warnings: result.warnings,
        csv: result.csv
      });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Total, X-Export-Complete, X-Export-Warnings-Count, X-Export-Warnings');
    res.setHeader('X-Export-Total', String(result.totalCount));
    res.setHeader('X-Export-Complete', String(result.completeCount));
    res.setHeader('X-Export-Warnings-Count', String(result.warningCount));
    res.setHeader('X-Export-Warnings', encodeURIComponent(JSON.stringify(result.warnings.slice(0, 50))));

    return res.status(200).send(result.csv);
  } catch (error) {
    console.error('Error generating product catalog export:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate product catalog export',
      error: error.message
    });
  }
};

// @desc Get global merchandising settings and all section strategies
// @route GET /api/products/merchandising/settings
// @access Private/Admin
const getMerchandisingSettings = asyncHandler(async (req, res) => {
  const globalSettings = await merchandisingService.getGlobalMerchandisingSettings();
  const allPrefs = await SectionSortingPreference.find();
  
  const sections = {};
  for (const pref of allPrefs) {
    sections[pref.section] = {
      section: pref.section,
      mode: pref.mode,
      pinnedProductIds: pref.pinnedProductIds || [],
      protectedTopCount: pref.protectedTopCount,
      rotationFrequency: pref.rotationFrequency,
      rotationVersion: pref.rotationVersion,
      isRotationEnabled: pref.isRotationEnabled,
      isPersonalizationEnabled: pref.isPersonalizationEnabled,
      sortBy: pref.sortBy,
      sortDirection: pref.sortDirection,
      updatedAt: pref.updatedAt
    };
  }

  res.json({
    success: true,
    global: globalSettings,
    sections,
    defaultStrategies: merchandisingService.DEFAULT_SECTION_STRATEGIES
  });
});

// @desc Update global merchandising settings or section configuration
// @route PUT /api/products/merchandising/settings
// @access Private/Admin
const updateMerchandisingSettings = asyncHandler(async (req, res) => {
  const { global: newGlobal, section, sectionConfig } = req.body;

  let updatedGlobal = null;
  if (newGlobal && typeof newGlobal === 'object') {
    updatedGlobal = await merchandisingService.updateGlobalMerchandisingSettings(newGlobal);
  }

  let updatedSection = null;
  if (section && sectionConfig && typeof sectionConfig === 'object') {
    const isOccasionSection = (section || '').startsWith('occasion:') || section === 'occasions';
    if (isOccasionSection) {
      sectionConfig.protectedTopCount = 0;
      sectionConfig.pinnedProductIds = [];
      sectionConfig.mode = 'smart_rotation';
    }
    updatedSection = await SectionSortingPreference.findOneAndUpdate(
      { section },
      sectionConfig,
      { upsert: true, new: true }
    );
    merchandisingService.invalidateMerchandisingCache(section);
  }

  res.json({
    success: true,
    message: 'Merchandising settings updated successfully',
    global: updatedGlobal,
    section: updatedSection
  });
});

// @desc Generate merchandising preview simulation without persisting
// @route GET /api/products/merchandising/preview/:section
// @access Private/Admin
const getMerchandisingPreview = asyncHandler(async (req, res) => {
  const { section } = req.params;
  const { mode, protectedTopCount, rotationFrequency, rotationVersion } = req.query;

  let products = [];
  if (section.startsWith('occasion:')) {
    const slug = section.substring(9).trim().toLowerCase();
    products = await getProductsForOccasion(slug);
  } else {
    const query = getProductsForSectionQuery(section);
    products = await Product.find(query);
  }

  const isOccasionSection = (section || '').startsWith('occasion:') || section === 'occasions';
  const customConfig = {};
  if (isOccasionSection) {
    customConfig.protectedTopCount = 0;
    customConfig.pinnedProductIds = [];
    customConfig.mode = 'smart_rotation';
  } else {
    if (protectedTopCount !== undefined) customConfig.protectedTopCount = Number(protectedTopCount);
  }
  if (rotationFrequency !== undefined) customConfig.rotationFrequency = rotationFrequency;
  if (rotationVersion !== undefined) customConfig.rotationVersion = Number(rotationVersion);

  const preview = await merchandisingService.generateMerchandisingPreview(
    products,
    section,
    mode || null,
    customConfig
  );

  res.json(preview);
});

// @desc Bump rotation version for section or globally ("Rotate Now")
// @route POST /api/products/merchandising/rotate-now/:section
// @access Private/Admin
const bumpRotationVersion = asyncHandler(async (req, res) => {
  const { section } = req.params;
  const targetSection = section === 'global' ? null : section;
  const result = await merchandisingService.bumpRotationVersion(targetSection);
  res.json({
    success: true,
    message: `Rotation version successfully bumped for ${section}`,
    ...result
  });
});

// @desc Get authentic merchandising analytics summary
// @route GET /api/products/merchandising/analytics
// @access Private/Admin
const getMerchandisingAnalytics = asyncHandler(async (req, res) => {
  const analytics = await merchandisingService.getMerchandisingAnalytics();
  res.json(analytics);
});

// @desc Record a lightweight storefront merchandising interaction event
// @route POST /api/products/merchandising/track
// @access Public
const recordMerchandisingEvent = asyncHandler(async (req, res) => {
  const result = await merchandisingService.recordMerchandisingEvent(req.body);
  res.json(result);
});

module.exports = {
  calculateFinalSellingPrice,
  getProducts,
  getBudgetFriendlyProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  getProductsByOccasionSlug,
  getHomepageOccasionsBundle,
  invalidateOccasionCaches,
  createProductReview,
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
  applySavedSortingToProducts,
  getSharePreview,
  getVideoSitemap,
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
};



const PromoCode = require('../models/PromoCode');
const Offer = require('../models/Offer');
const prisma = require('../config/prisma');

const NEW_YEAR_PROMO_PATTERN = /new[\s_-]*year|ny\s*202\d|nye|2027|2026/i;
const TEST_PROMO_CODE_PATTERN = /(?:^|[_-])(?:test|dummy|sample)|validtest/i;
const LEGACY_TEST_PROMO_IDS = [
  '68582af4ce4a8de25287f3b3', // legacy WELCOME100 (no dates/description)
  '68582b7fce4a8de25287f406', // legacy BIRTHDAY20 (no dates/description)
  '6a35492930c584432d3c9ade', // legacy MOTHERS-DAY15 (no dates/description)
  '68582b49ce4a8de25287f3e7', // legacy MIDNIGHT10 (no dates/description)
  'promo_1785414049508_mcanm', // VALIDTEST10 (0% test promo)
];

const isExcludedPublicPromo = (promo) => {
  if (!promo) return true;
  const code = String(promo.code || '').trim().toUpperCase();
  if (!code) return true;
  const discountValue = Number(promo.discountValue || 0);
  if (discountValue <= 0) return true;
  if (TEST_PROMO_CODE_PATTERN.test(code)) return true;
  // Exclude legacy migrated unconfigured promos (no expiry date and no description)
  const hasDescription = Boolean(String(promo.description || '').trim());
  const hasEndDate = Boolean(promo.validUntil || promo.endDate);
  if (!hasDescription && !hasEndDate) return true;
  return false;
};

// Idempotent startup cleanup: deactivate legacy unconfigured & test promo codes in DB
exports.cleanupLegacyTestPromoCodes = async () => {
  try {
    const result = await prisma.promoCode.updateMany({
      where: {
        isActive: true,
        OR: [
          {
            id: { in: LEGACY_TEST_PROMO_IDS },
            OR: [
              { description: null },
              { description: '' },
              { discountValue: { lte: 0 } },
              { code: { contains: 'TEST', mode: 'insensitive' } },
            ],
          },
          { discountValue: { lte: 0 } },
          { code: { contains: 'VALIDTEST', mode: 'insensitive' } },
        ],
      },
      data: { isActive: false },
    });
    if (result.count > 0) {
      console.log(`🧹 Deactivated ${result.count} legacy/test promo code(s) in database.`);
    }
    return result.count;
  } catch (err) {
    console.warn('⚠️ Legacy promo code cleanup skipped:', err.message);
    return 0;
  }
};

// Get currently active, valid promo codes for public Cart & Checkout display
exports.getActivePromoCodes = async (req, res) => {
  try {
    const now = new Date();
    const seen = new Map();

    // 1. Active PromoCode records
    const validCodes = await PromoCode.findValidCodes();
    for (const promo of validCodes || []) {
      if (isExcludedPublicPromo(promo)) continue;
      const code = String(promo.code || '').trim().toUpperCase();
      if (
        promo.usageLimit !== null &&
        promo.usageLimit !== undefined &&
        Number(promo.usedCount || 0) >= Number(promo.usageLimit)
      ) {
        continue;
      }

      const campaignName = promo.metadata?.campaignName || '';
      const combinedText = `${code} ${promo.description || ''} ${campaignName}`;
      const isNewYear = NEW_YEAR_PROMO_PATTERN.test(combinedText);

      seen.set(code, {
        id: String(promo.id || promo._id || code),
        code,
        description: promo.description || (isNewYear ? 'Celebrate New Year with instant savings on fresh flowers, cakes & gifts' : 'Instant discount on your Spring Blossoms Florist order'),
        discountType: promo.discountType === 'fixed' ? 'fixed' : 'percentage',
        discountValue: Number(promo.discountValue || 0),
        minimumOrderAmount: Number(promo.minimumOrderAmount || promo.minOrderAmount || 0),
        maximumDiscountAmount: promo.maximumDiscountAmount || promo.maxDiscountAmount ? Number(promo.maximumDiscountAmount || promo.maxDiscountAmount) : null,
        validUntil: promo.validUntil || promo.endDate || null,
        firstTimeUserOnly: Boolean(promo.firstTimeUserOnly),
        campaignName: campaignName || (isNewYear ? 'New Year Special' : ''),
        isNewYear,
        badge: isNewYear ? 'New Year Special' : (promo.firstTimeUserOnly ? 'First Order Offer' : 'Active Offer'),
      });
    }

    // 2. Fallback: Active Offer records with coupon codes (not already in PromoCode)
    try {
      const activeOffers = await Offer.find({ isActive: true });
      for (const offer of activeOffers || []) {
        const code = String(offer.code || '').trim().toUpperCase();
        if (!code || seen.has(code)) continue;
        if (offer.startDate && new Date(offer.startDate) > now) continue;
        if (offer.endDate && new Date(offer.endDate) < now) continue;

        const discountVal = Number(offer.discountPercent || offer.discountPercentage || 0);
        if (discountVal <= 0) continue;

        const combinedText = `${code} ${offer.title || ''} ${offer.description || ''} ${offer.theme || ''}`;
        const isNewYear = NEW_YEAR_PROMO_PATTERN.test(combinedText);

        seen.set(code, {
          id: String(offer.id || offer._id || code),
          code,
          description: offer.description || offer.title || 'Special Offer',
          discountType: 'percentage',
          discountValue: discountVal,
          minimumOrderAmount: 0,
          maximumDiscountAmount: null,
          validUntil: offer.endDate || null,
          firstTimeUserOnly: false,
          campaignName: offer.title || (isNewYear ? 'New Year Special' : ''),
          isNewYear,
          badge: isNewYear ? 'New Year Special' : 'Limited Offer',
        });
      }
    } catch (offerErr) {
      console.warn('Non-blocking Offer lookup in getActivePromoCodes:', offerErr.message);
    }

    // 3. Also surface enabled SeasonalCampaign coupon offers (e.g., New Year Special Celebration)
    try {
      const SeasonalCampaign = require('../models/SeasonalCampaign');
      const campaigns = await SeasonalCampaign.find({});
      for (const camp of campaigns || []) {
        if (!camp || !(camp.enabled || camp.isActive)) continue;
        const campOffers = Array.isArray(camp.offers) ? camp.offers : [];
        for (const o of campOffers) {
          if (!o || o.enabled === false) continue;
          const code = String(o.code || '').trim().toUpperCase();
          if (!code || seen.has(code)) continue;
          const discountVal = Number(o.discountValue || o.discountPercent || o.value || 0);
          if (discountVal <= 0) continue;
          const combinedText = `${code} ${o.title || ''} ${camp.name || ''} ${camp.slug || ''}`;
          const isNewYear = NEW_YEAR_PROMO_PATTERN.test(combinedText);
          seen.set(code, {
            id: String(o.id || o._id || `${camp.slug}_${code}`),
            code,
            description: o.description || o.title || camp.name || 'Seasonal Special Offer',
            discountType: o.type === 'fixed' || o.discountType === 'fixed' ? 'fixed' : 'percentage',
            discountValue: discountVal,
            minimumOrderAmount: Number(o.minimumOrderAmount || o.minOrderAmount || 0),
            maximumDiscountAmount: o.maximumDiscountAmount ? Number(o.maximumDiscountAmount) : null,
            validUntil: camp.endDate || null,
            firstTimeUserOnly: false,
            campaignName: camp.name || (isNewYear ? 'New Year Special' : ''),
            isNewYear,
            badge: isNewYear ? 'New Year Special' : (camp.name || 'Festive Offer'),
          });
        }
      }
    } catch (campErr) {
      console.warn('Non-blocking SeasonalCampaign lookup in getActivePromoCodes:', campErr.message);
    }

    const list = Array.from(seen.values()).sort((a, b) => {
      if (a.isNewYear !== b.isNewYear) return a.isNewYear ? -1 : 1;
      return b.discountValue - a.discountValue;
    });

    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      success: true,
      data: list,
    });
  } catch (error) {
    console.error('Error fetching active promo codes:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to load active promo codes',
      data: [],
    });
  }
};

// Get all promo codes (admin only)
exports.getAllPromoCodes = async (req, res) => {
  try {
    const { page = 1, limit = 10, search, status, sortBy = 'createdAt', sortOrder = 'desc' } = req.query;
    
    // Build query
    let query = {};
    
    // Search functionality
    if (search) {
      query.$or = [
        { code: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { 'metadata.campaignName': { $regex: search, $options: 'i' } }
      ];
    }
    
    // Status filter
    if (status === 'active') {
      const now = new Date();
      query.isActive = true;
      query.validFrom = { $lte: now };
      query.validUntil = { $gte: now };
    } else if (status === 'inactive') {
      query.isActive = false;
    } else if (status === 'expired') {
      query.validUntil = { $lt: new Date() };
    }
    
    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    // Build sort object
    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;
    
    // Execute query with pagination
    const [promoCodes, total] = await Promise.all([
      PromoCode.find(query)
        .sort(sort)
        .skip(skip)
        .limit(parseInt(limit))
        .populate('createdBy', 'name email')
        .lean(),
      PromoCode.countDocuments(query)
    ]);
    
    // Add computed fields
    const now = new Date();
    const enrichedPromoCodes = promoCodes.map(code => ({
      ...code,
      isCurrentlyValid: code.isActive && 
                       code.validFrom <= now && 
                       code.validUntil >= now &&
                       (code.usageLimit === null || code.usedCount < code.usageLimit),
      remainingUses: code.usageLimit ? Math.max(0, code.usageLimit - code.usedCount) : null,
      usagePercentage: code.usageLimit ? Math.round((code.usedCount / code.usageLimit) * 100) : 0
    }));
    
    res.json({
      success: true,
      data: enrichedPromoCodes,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(total / parseInt(limit)),
        totalItems: total,
        itemsPerPage: parseInt(limit)
      }
    });
  } catch (error) {
    console.error('Error fetching promo codes:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching promo codes',
      error: error.message
    });
  }
};

// Get single promo code by ID (admin only)
exports.getPromoCodeById = async (req, res) => {
  try {
    const promoCode = await PromoCode.findById(req.params.id)
      .populate('createdBy', 'name email')
      .populate('applicableProducts', 'name price category')
      .populate('excludedProducts', 'name price category');
    
    if (!promoCode) {
      return res.status(404).json({
        success: false,
        message: 'Promo code not found'
      });
    }
    
    res.json({
      success: true,
      data: promoCode
    });
  } catch (error) {
    console.error('Error fetching promo code:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching promo code',
      error: error.message
    });
  }
};

// Helper to set validUntil to the end of the specified day (23:59:59.999)
const parseUntilDate = (inputDate) => {
  if (!inputDate) return null;
  const str = String(inputDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
  }
  const dateObj = new Date(inputDate);
  if (!isNaN(dateObj.getTime()) && dateObj.getUTCHours() === 0 && dateObj.getUTCMinutes() === 0 && dateObj.getUTCSeconds() === 0) {
    dateObj.setUTCHours(23, 59, 59, 999);
  }
  return dateObj;
};

// Create new promo code (admin only)
exports.createPromoCode = async (req, res) => {
  try {
    const {
      code,
      description,
      image,
      background,
      discountType,
      discountValue,
      minimumOrderAmount,
      maximumDiscountAmount,
      usageLimit,
      validFrom,
      validUntil,
      isActive,
      applicableCategories,
      excludedCategories,
      applicableProducts,
      excludedProducts,
      firstTimeUserOnly,
      metadata
    } = req.body;
    
    // Validate required fields
    if (!code || !description || !discountType || discountValue === undefined || !validUntil) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: code, description, discountType, discountValue, validUntil'
      });
    }
    
    // Validate discount value based on type
    if (discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
      return res.status(400).json({
        success: false,
        message: 'Percentage discount must be between 0 and 100'
      });
    }
    
    if (discountType === 'fixed' && discountValue <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Fixed discount must be greater than 0'
      });
    }
    
    // Validate date range
    const fromDate = new Date(validFrom || Date.now());
    const untilDate = parseUntilDate(validUntil);
    
    if (untilDate <= fromDate) {
      return res.status(400).json({
        success: false,
        message: 'Valid until date must be after valid from date'
      });
    }
    
    // Check if promo code already exists
    const existingCode = await PromoCode.findOne({ 
      code: code.toUpperCase() 
    });
    
    if (existingCode) {
      return res.status(400).json({
        success: false,
        message: 'Promo code already exists'
      });
    }
    
    // Create new promo code
    const promoCode = new PromoCode({
      code: code.toUpperCase(),
      description,
      image: image || null,
      background: background || '#ffffff',
      discountType,
      discountValue,
      minimumOrderAmount: minimumOrderAmount || 0,
      maximumDiscountAmount: maximumDiscountAmount || null,
      usageLimit: usageLimit || null,
      validFrom: fromDate,
      validUntil: untilDate,
      isActive: isActive !== undefined ? isActive : true,
      applicableCategories: applicableCategories || [],
      excludedCategories: excludedCategories || [],
      applicableProducts: applicableProducts || [],
      excludedProducts: excludedProducts || [],
      firstTimeUserOnly: firstTimeUserOnly || false,
      createdBy: req.user._id,
      metadata: metadata || {}
    });
    
    await promoCode.save();
    
    // Populate created promo code for response
    await promoCode.populate('createdBy', 'name email');
    
    console.log(`✅ Promo code created: ${promoCode.code} by ${req.user.email}`);
    
    res.status(201).json({
      success: true,
      message: 'Promo code created successfully',
      data: promoCode
    });
  } catch (error) {
    console.error('Error creating promo code:', error);
    
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: errors
      });
    }
    
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Promo code already exists'
      });
    }
    
    res.status(500).json({
      success: false,
      message: 'Error creating promo code',
      error: error.message
    });
  }
};

// Update promo code (admin only)
exports.updatePromoCode = async (req, res) => {
  try {
    const promoCode = await PromoCode.findById(req.params.id);
    
    if (!promoCode) {
      return res.status(404).json({
        success: false,
        message: 'Promo code not found'
      });
    }
    
    // Prevent updating code if it has been used
    if (req.body.code && req.body.code !== promoCode.code && promoCode.usedCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot change code of a promo code that has been used'
      });
    }
    
    // Update fields
    const updateFields = [
      'code', 'description', 'image', 'background', 'discountType', 'discountValue',
      'minimumOrderAmount', 'maximumDiscountAmount', 'usageLimit',
      'validFrom', 'validUntil', 'isActive', 'applicableCategories',
      'excludedCategories', 'applicableProducts', 'excludedProducts',
      'firstTimeUserOnly', 'metadata'
    ];
    
    updateFields.forEach(field => {
      if (req.body[field] !== undefined) {
        if (field === 'code') {
          promoCode[field] = req.body[field].toUpperCase();
        } else if (field === 'validUntil') {
          promoCode[field] = parseUntilDate(req.body[field]);
        } else {
          promoCode[field] = req.body[field];
        }
      }
    });
    
    // Validate discount value if changed
    if (req.body.discountType || req.body.discountValue !== undefined) {
      const discountType = req.body.discountType || promoCode.discountType;
      const discountValue = req.body.discountValue !== undefined ? req.body.discountValue : promoCode.discountValue;
      
      if (discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
        return res.status(400).json({
          success: false,
          message: 'Percentage discount must be between 0 and 100'
        });
      }
      
      if (discountType === 'fixed' && discountValue <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Fixed discount must be greater than 0'
        });
      }
    }
    
    // Validate date range if changed
    if (req.body.validFrom || req.body.validUntil) {
      const fromDate = new Date(req.body.validFrom || promoCode.validFrom);
      const untilDate = parseUntilDate(req.body.validUntil || promoCode.validUntil);
      
      if (untilDate <= fromDate) {
        return res.status(400).json({
          success: false,
          message: 'Valid until date must be after valid from date'
        });
      }
    }
    
    await promoCode.save();
    
    // Populate updated promo code for response
    await promoCode.populate('createdBy', 'name email');
    
    console.log(`✅ Promo code updated: ${promoCode.code} by ${req.user.email}`);
    
    res.json({
      success: true,
      message: 'Promo code updated successfully',
      data: promoCode
    });
  } catch (error) {
    console.error('Error updating promo code:', error);
    
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: errors
      });
    }
    
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Promo code already exists'
      });
    }
    
    res.status(500).json({
      success: false,
      message: 'Error updating promo code',
      error: error.message
    });
  }
};

// Delete promo code (admin only)
exports.deletePromoCode = async (req, res) => {
  try {
    const promoCode = await PromoCode.findById(req.params.id);
    
    if (!promoCode) {
      return res.status(404).json({
        success: false,
        message: 'Promo code not found'
      });
    }
    
    // Check if promo code has been used
    if (promoCode.usedCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete a promo code that has been used. Consider deactivating it instead.',
        suggestion: 'Set isActive to false to disable the promo code'
      });
    }
    
    await PromoCode.findByIdAndDelete(req.params.id);
    
    console.log(`🗑️ Promo code deleted: ${promoCode.code} by ${req.user.email}`);
    
    res.json({
      success: true,
      message: 'Promo code deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting promo code:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting promo code',
      error: error.message
    });
  }
};

// Validate promo code (public - for checkout)
exports.validatePromoCode = async (req, res) => {
  try {
    const { code, orderAmount, items = [], userId } = req.body;
    
    if (!code || !orderAmount) {
      return res.status(400).json({
        success: false,
        message: 'Promo code and order amount are required'
      });
    }
    
    const cleanCode = code.trim().toUpperCase();
    
    // Find promo code
    let promoCode = await PromoCode.findOne({ 
      code: cleanCode,
      isActive: true 
    });
    
    // Fallback: If not found in PromoCode collection, check active Offers!
    if (!promoCode) {
      const activeOffer = await Offer.findOne({
        code: cleanCode,
        isActive: true
      });

      if (activeOffer) {
        // Auto-create / sync into PromoCode model for persistence
        const discountVal = activeOffer.discountPercent || activeOffer.discountPercentage || 10;
        try {
          promoCode = new PromoCode({
            code: cleanCode,
            description: activeOffer.description || activeOffer.title || 'Campaign Special Offer',
            discountType: 'percentage',
            discountValue: discountVal,
            minimumOrderAmount: 0,
            isActive: true,
            validFrom: activeOffer.startDate || new Date(),
            validUntil: activeOffer.endDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          });
          await promoCode.save();
        } catch (syncErr) {
          console.warn('Auto-sync promo code warning:', syncErr.message);
          // Construct in-memory promo code object for instant response
          promoCode = {
            _id: activeOffer._id,
            code: cleanCode,
            description: activeOffer.description || activeOffer.title,
            discountType: 'percentage',
            discountValue: discountVal,
            minimumOrderAmount: 0,
            isApplicableToOrder: () => ({ valid: true }),
            calculateDiscount: (amt) => Math.round((amt * discountVal) / 100)
          };
        }
      }
    }
    
    if (!promoCode || Number(promoCode.discountValue || 0) <= 0) {
      return res.status(404).json({
        success: false,
        message: 'Invalid promo code'
      });
    }
    
    // Check if promo code is applicable
    const applicabilityCheck = promoCode.isApplicableToOrder({
      totalAmount: orderAmount,
      items,
      userId
    });
    
    if (!applicabilityCheck.valid) {
      return res.status(400).json({
        success: false,
        message: applicabilityCheck.reason
      });
    }
    
    // Calculate discount
    const discountAmount = promoCode.calculateDiscount(orderAmount);
    const finalAmount = Math.max(0, orderAmount - discountAmount);
    
    res.json({
      success: true,
      message: 'Promo code is valid',
      data: {
        promoCode: {
          id: promoCode._id,
          code: promoCode.code,
          description: promoCode.description,
          discountType: promoCode.discountType,
          discountValue: promoCode.discountValue
        },
        discount: {
          amount: discountAmount,
          percentage: Math.round((discountAmount / orderAmount) * 100),
          savings: discountAmount
        },
        order: {
          originalAmount: orderAmount,
          discountAmount: discountAmount,
          finalAmount: finalAmount
        }
      }
    });
  } catch (error) {
    console.error('Error validating promo code:', error);
    res.status(500).json({
      success: false,
      message: 'Error validating promo code',
      error: error.message
    });
  }
};

// Apply promo code to order (used during order processing)
exports.applyPromoCode = async (req, res) => {
  try {
    const { code, orderId } = req.body;
    
    if (!code || !orderId) {
      return res.status(400).json({
        success: false,
        message: 'Promo code and order ID are required'
      });
    }
    
    // Find and increment usage
    const promoCode = await PromoCode.findOne({ 
      code: code.toUpperCase(),
      isActive: true 
    });
    
    if (!promoCode || Number(promoCode.discountValue || 0) <= 0) {
      return res.status(404).json({
        success: false,
        message: 'Invalid promo code'
      });
    }
    
    // Increment usage count
    await promoCode.incrementUsage();
    
    // Associate with Order
    const Order = require('../models/Order');
    const order = await Order.findById(orderId);
    if (order) {
      order.promoCode = {
        code: promoCode.code,
        discountAmount: order.discount || 0,
        promoCodeId: promoCode._id
      };
      await order.save();
      console.log(`🎟️ Promo code ${code} linked to Order ${order.orderNumber}`);
    }
    
    console.log(`🎟️ Promo code applied: ${code} for order ${orderId}`);
    
    res.json({
      success: true,
      message: 'Promo code applied successfully',
      data: {
        code: promoCode.code,
        newUsageCount: promoCode.usedCount
      }
    });
  } catch (error) {
    console.error('Error applying promo code:', error);
    res.status(500).json({
      success: false,
      message: 'Error applying promo code',
      error: error.message
    });
  }
};

// Get promo code statistics (admin only)
exports.getPromoCodeStats = async (req, res) => {
  try {
    const now = new Date();
    
    const [
      totalPromoCodes,
      activePromoCodes,
      expiredPromoCodes,
      totalUsage,
      topPromoCodes
    ] = await Promise.all([
      PromoCode.countDocuments(),
      PromoCode.countDocuments({
        isActive: true,
        validFrom: { $lte: now },
        validUntil: { $gte: now }
      }),
      PromoCode.countDocuments({
        validUntil: { $lt: now }
      }),
      PromoCode.aggregate([
        { $group: { _id: null, totalUsed: { $sum: '$usedCount' } } }
      ]),
      PromoCode.find()
        .sort({ usedCount: -1 })
        .limit(5)
        .select('code description usedCount discountType discountValue')
    ]);
    
    res.json({
      success: true,
      data: {
        overview: {
          total: totalPromoCodes,
          active: activePromoCodes,
          expired: expiredPromoCodes,
          inactive: totalPromoCodes - activePromoCodes - expiredPromoCodes
        },
        usage: {
          totalApplications: totalUsage[0]?.totalUsed || 0,
          averageUsagePerCode: totalPromoCodes > 0 ? Math.round((totalUsage[0]?.totalUsed || 0) / totalPromoCodes) : 0
        },
        topPerforming: topPromoCodes
      }
    });
  } catch (error) {
    console.error('Error fetching promo code stats:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching promo code statistics',
      error: error.message
    });
  }
}; 
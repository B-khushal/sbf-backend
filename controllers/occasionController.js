const Occasion = require('../models/Occasion');
const Product = require('../models/Product');
const prisma = require('../config/prisma');

const occasionsListCache = new Map();
const OCCASIONS_LIST_CACHE_TTL_MS = 60 * 1000;

const clearOccasionsCache = () => {
  occasionsListCache.clear();
  try {
    const { invalidateOccasionCaches } = require('./productController');
    if (typeof invalidateOccasionCaches === 'function') invalidateOccasionCaches();
  } catch {}
};

// Compute live per-occasion product counts from the authoritative ProductOccasion junction table
const attachProductCountsToOccasions = async (occasions = []) => {
  if (!Array.isArray(occasions) || occasions.length === 0) return [];
  const visibleCountMap = new Map();
  const totalCountMap = new Map();

  try {
    const links = await prisma.productOccasion.findMany({
      select: {
        occasionId: true,
        product: {
          select: { isVisible: true, approvalStatus: true },
        },
      },
    });

    for (const link of links) {
      const oid = String(link.occasionId);
      totalCountMap.set(oid, (totalCountMap.get(oid) || 0) + 1);
      if (link.product && link.product.isVisible !== false && (!link.product.approvalStatus || link.product.approvalStatus === 'approved')) {
        visibleCountMap.set(oid, (visibleCountMap.get(oid) || 0) + 1);
      }
    }
  } catch (err) {
    console.warn('Could not compute occasion product counts:', err.message);
  }

  return occasions.map((occ) => {
    const obj = typeof occ.toObject === 'function' ? occ.toObject() : { ...occ };
    const oid = String(obj.id || obj._id || '');
    const productCount = visibleCountMap.get(oid) || 0;
    const totalProductCount = totalCountMap.get(oid) || 0;
    return {
      ...obj,
      productCount,
      totalProductCount,
    };
  });
};

const slugify = (text) => {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-');
};

// @desc    Get all active occasions (public)
// @route   GET /api/occasions
// @access  Public
const getOccasions = async (req, res) => {
  try {
    const isHomepage = req.query.homepage === 'true';
    const cacheKey = isHomepage ? 'homepage' : 'all';
    const cached = occasionsListCache.get(cacheKey);
    if (cached && Date.now() - cached.at < OCCASIONS_LIST_CACHE_TTL_MS) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
      return res.json(cached.data);
    }

    const filter = { status: 'active' };
    if (isHomepage) {
      filter.visibleOnHomepage = true;
    }
    
    const occasions = await Occasion.find(filter).sort({ displayOrder: 1, name: 1 });
    const withCounts = await attachProductCountsToOccasions(occasions);
    occasionsListCache.set(cacheKey, { data: withCounts, at: Date.now() });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=180');
    res.json(withCounts);
  } catch (error) {
    console.error('Error fetching occasions:', error);
    res.status(500).json({ message: 'Error fetching occasions' });
  }
};

// @desc    Get all occasions (admin only)
// @route   GET /api/occasions/admin
// @access  Private/Admin
const getAdminOccasions = async (req, res) => {
  try {
    const occasions = await Occasion.find({}).sort({ displayOrder: 1, name: 1 });
    const withCounts = await attachProductCountsToOccasions(occasions);
    res.json(withCounts);
  } catch (error) {
    console.error('Error fetching admin occasions:', error);
    res.status(500).json({ message: 'Error fetching occasions' });
  }
};

// @desc    Create new occasion
// @route   POST /api/occasions
// @access  Private/Admin
const createOccasion = async (req, res) => {
  try {
    const {
      name,
      slug,
      description,
      image,
      icon,
      banner,
      thumbnail,
      accentColor,
      displayOrder,
      status,
      featured,
      visibleOnHomepage,
      seoTitle,
      seoDescription
    } = req.body;
    
    if (!name) {
      return res.status(400).json({ message: 'Name is required' });
    }

    const generatedSlug = slug ? slugify(slug) : slugify(name);
    
    const occasionExists = await Occasion.findOne({ slug: generatedSlug });
    if (occasionExists) {
      return res.status(400).json({ message: 'An occasion with this slug already exists' });
    }

    const occasion = await Occasion.create({
      name,
      slug: generatedSlug,
      description: description || null,
      image: image || thumbnail || null,
      icon: icon || 'Gift',
      banner: banner || '',
      thumbnail: thumbnail || '',
      accentColor: accentColor || '#D4AF37',
      displayOrder: typeof displayOrder === 'number' ? displayOrder : 0,
      status: status || 'active',
      featured: featured === true,
      visibleOnHomepage: visibleOnHomepage !== false,
      seoTitle: seoTitle || '',
      seoDescription: seoDescription || ''
    });

    clearOccasionsCache();
    res.status(201).json(occasion);
  } catch (error) {
    console.error('Error creating occasion:', error);
    res.status(500).json({ message: 'Error creating occasion' });
  }
};

// @desc    Update occasion
// @route   PUT /api/occasions/:id
// @access  Private/Admin
const updateOccasion = async (req, res) => {
  try {
    const occasion = await Occasion.findById(req.params.id);
    if (!occasion) {
      return res.status(404).json({ message: 'Occasion not found' });
    }

    const {
      name,
      slug,
      description,
      image,
      icon,
      banner,
      thumbnail,
      accentColor,
      displayOrder,
      status,
      featured,
      visibleOnHomepage,
      seoTitle,
      seoDescription
    } = req.body;

    if (name) occasion.name = name;
    if (slug) {
      const generatedSlug = slugify(slug);
      if (generatedSlug !== occasion.slug) {
        const occasionExists = await Occasion.findOne({ slug: generatedSlug });
        if (occasionExists) {
          return res.status(400).json({ message: 'An occasion with this slug already exists' });
        }
        occasion.slug = generatedSlug;
      }
    } else if (name && !slug) {
      // Re-generate slug if name changed but slug wasn't specified
      const generatedSlug = slugify(name);
      if (generatedSlug !== occasion.slug) {
        const occasionExists = await Occasion.findOne({ slug: generatedSlug });
        if (!occasionExists) {
          occasion.slug = generatedSlug;
        }
      }
    }

    if (description !== undefined) occasion.description = description || null;
    if (image !== undefined) occasion.image = image || null;
    if (icon !== undefined) occasion.icon = icon;
    if (banner !== undefined) occasion.banner = banner;
    if (thumbnail !== undefined) occasion.thumbnail = thumbnail;
    if (accentColor !== undefined) occasion.accentColor = accentColor;
    if (displayOrder !== undefined) occasion.displayOrder = typeof displayOrder === 'number' ? displayOrder : 0;
    if (status !== undefined) occasion.status = status;
    if (featured !== undefined) occasion.featured = featured;
    if (visibleOnHomepage !== undefined) occasion.visibleOnHomepage = visibleOnHomepage;
    if (seoTitle !== undefined) occasion.seoTitle = seoTitle;
    if (seoDescription !== undefined) occasion.seoDescription = seoDescription;

    const updatedOccasion = await occasion.save();
    clearOccasionsCache();
    res.json(updatedOccasion);
  } catch (error) {
    console.error('Error updating occasion:', error);
    res.status(500).json({ message: 'Error updating occasion' });
  }
};

// @desc    Delete occasion
// @route   DELETE /api/occasions/:id
// @access  Private/Admin
const deleteOccasion = async (req, res) => {
  try {
    const occasion = await Occasion.findById(req.params.id);
    if (!occasion) {
      return res.status(404).json({ message: 'Occasion not found' });
    }

    // Pull the deleted occasion ID from all associated products
    await Product.updateMany(
      { occasionIds: occasion._id },
      { $pull: { occasionIds: occasion._id } }
    );

    await Occasion.deleteOne({ _id: occasion._id });
    clearOccasionsCache();
    res.json({ message: 'Occasion deleted and removed from associated products' });
  } catch (error) {
    console.error('Error deleting occasion:', error);
    res.status(500).json({ message: 'Error deleting occasion' });
  }
};

// @desc    Trigger curated ProductOccasion sync on demand (admin only)
// @route   POST /api/occasions/sync-products
// @access  Private/Admin
const syncOccasionProducts = async (req, res) => {
  try {
    const force = req.body?.force === true || req.query?.force === 'true';
    const { syncCuratedProductOccasionsInDb } = require('../utils/occasionProductSync');
    const summary = await syncCuratedProductOccasionsInDb({ force });
    clearOccasionsCache();
    const occasions = await Occasion.find({}).sort({ displayOrder: 1, name: 1 });
    const withCounts = await attachProductCountsToOccasions(occasions);
    res.json({ success: true, summary, occasions: withCounts });
  } catch (error) {
    console.error('Error syncing occasion products:', error);
    res.status(500).json({ message: 'Error syncing occasion products' });
  }
};

module.exports = {
  getOccasions,
  getAdminOccasions,
  createOccasion,
  updateOccasion,
  deleteOccasion,
  syncOccasionProducts,
  clearOccasionsCache,
  attachProductCountsToOccasions
};

/**
 * Idempotent Database Sync: Persists curated Occasion <-> Product relationships into
 * PostgreSQL's `ProductOccasion` junction table so that:
 *  1. Every product opened in Admin Product Edit Page accurately shows all occasions it belongs to.
 *  2. Admin Occasions & Storefront Occasions share 100% identical live product counts.
 *  3. Any subsequent manual edit in Admin Product Edit Page (adding or removing an occasion
 *     on a product) is authoritative and is NEVER overwritten by later server restarts.
 */
const prisma = require('../config/prisma');
const { normalizeOccasionSlug, scoreCuratedOccasionMatch } = require('./occasionMatcher');

const SYNC_SETTING_KEY = 'curated_product_occasions_sync_v1';

const syncCuratedProductOccasionsInDb = async ({ force = false } = {}) => {
  try {
    const [occasions, existingSetting, existingLinks, allProducts] = await Promise.all([
      prisma.occasion.findMany({
        where: { isActive: true },
        orderBy: { displayOrder: 'asc' },
      }),
      prisma.setting.findUnique({ where: { key: SYNC_SETTING_KEY } }).catch(() => null),
      prisma.productOccasion.findMany({
        select: { productId: true, occasionId: true },
      }),
      prisma.product.findMany({
        where: { isVisible: true },
        include: {
          categories: { include: { category: { select: { id: true, name: true, slug: true } } } },
          occasions: { include: { occasion: { select: { id: true, name: true, slug: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    if (!occasions.length || !allProducts.length) {
      return { checked: occasions.length, syncedOccasions: 0, insertedLinks: 0 };
    }

    const existingData = (existingSetting && existingSetting.data && typeof existingSetting.data === 'object')
      ? existingSetting.data
      : {};
    const alreadySyncedSlugs = new Set(
      Array.isArray(existingData.syncedSlugs) ? existingData.syncedSlugs.map((s) => String(s).toLowerCase()) : []
    );

    // Count existing ProductOccasion links per occasionId
    const linkCountByOccId = new Map();
    const existingPairSet = new Set();
    for (const l of existingLinks) {
      const oid = String(l.occasionId);
      linkCountByOccId.set(oid, (linkCountByOccId.get(oid) || 0) + 1);
      existingPairSet.add(`${l.productId}::${oid}`);
    }

    // Normalize products once for fast curated scoring
    const normalizedProducts = allProducts
      .filter((p) => !p.approvalStatus || p.approvalStatus === 'approved')
      .map((p) => {
        const catSlugs = (p.categories || []).map((c) => c.category?.slug || '').filter(Boolean);
        const catNames = (p.categories || []).map((c) => c.category?.name || '').filter(Boolean);
        const occSlugs = (p.occasions || []).map((o) => o.occasion?.slug || '').filter(Boolean);
        const detailsObj = p.details && typeof p.details === 'object' && !Array.isArray(p.details) ? p.details : {};
        return {
          id: p.id,
          _id: p.id,
          title: p.name,
          name: p.name,
          price: Number(p.price || 0),
          category: catSlugs[0] || detailsObj.category || 'flowers',
          subcategory: detailsObj.subcategory || '',
          catalogType: detailsObj.catalogType || '',
          categories: [...catSlugs, ...catNames],
          occasions: occSlugs,
          tags: Array.isArray(detailsObj.tags) ? detailsObj.tags : [],
          isFeatured: Boolean(p.isFeatured),
          createdAt: p.createdAt,
        };
      });

    let syncedOccasions = 0;
    let totalInserted = 0;
    const updatedSyncedSlugs = new Set(alreadySyncedSlugs);

    for (const occ of occasions) {
      const rawSlug = String(occ.slug || '').toLowerCase().trim();
      if (!rawSlug) continue;
      const cleanSlug = normalizeOccasionSlug(rawSlug);
      const existingCount = linkCountByOccId.get(String(occ.id)) || 0;

      // Skip already-synced occasions unless force=true or the occasion currently has 0 links
      if (!force && alreadySyncedSlugs.has(rawSlug) && existingCount > 0) {
        continue;
      }

      const scored = [];
      const explicitCategoryMatches = [];
      for (const prod of normalizedProducts) {
        const lowerCats = prod.categories.map((c) => String(c).toLowerCase());
        const isCatDirect =
          lowerCats.includes(rawSlug) ||
          lowerCats.includes(cleanSlug) ||
          lowerCats.some((c) => c === `${cleanSlug}-combos` || c === `${cleanSlug}-gifts` || c === `${cleanSlug}-bouquets`);
        if (isCatDirect) {
          explicitCategoryMatches.push(prod);
          continue;
        }
        const score = scoreCuratedOccasionMatch(prod, cleanSlug);
        if (score > 0) {
          scored.push({ prod, score });
        }
      }

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const featDiff = (b.prod.isFeatured ? 1 : 0) - (a.prod.isFeatured ? 1 : 0);
        if (featDiff !== 0) return featDiff;
        return new Date(b.prod.createdAt || 0).getTime() - new Date(a.prod.createdAt || 0).getTime();
      });

      const rowsToInsert = [];
      let currentTotal = existingCount;

      // Always include explicit category-matched products (e.g. birthday-combos -> birthday)
      for (const prod of explicitCategoryMatches) {
        const key = `${prod.id}::${occ.id}`;
        if (existingPairSet.has(key)) continue;
        existingPairSet.add(key);
        rowsToInsert.push({ productId: prod.id, occasionId: occ.id });
        currentTotal += 1;
      }

      // Fill up to curated cap (48 for new-year, 36 for others)
      const targetCap = Math.max(currentTotal, cleanSlug === 'new-year' ? 48 : 36);
      for (const { prod } of scored) {
        if (currentTotal >= targetCap) break;
        const key = `${prod.id}::${occ.id}`;
        if (existingPairSet.has(key)) continue;
        existingPairSet.add(key);
        rowsToInsert.push({ productId: prod.id, occasionId: occ.id });
        currentTotal += 1;
      }

      if (rowsToInsert.length > 0) {
        const res = await prisma.productOccasion.createMany({
          data: rowsToInsert,
          skipDuplicates: true,
        });
        totalInserted += res.count || rowsToInsert.length;
      }

      updatedSyncedSlugs.add(rawSlug);
      syncedOccasions += 1;
    }

    if (syncedOccasions > 0 || !existingSetting) {
      await prisma.setting.upsert({
        where: { key: SYNC_SETTING_KEY },
        update: {
          data: {
            syncedSlugs: Array.from(updatedSyncedSlugs),
            lastSyncedAt: new Date().toISOString(),
            totalInsertedLastRun: totalInserted,
          },
        },
        create: {
          key: SYNC_SETTING_KEY,
          data: {
            syncedSlugs: Array.from(updatedSyncedSlugs),
            lastSyncedAt: new Date().toISOString(),
            totalInsertedLastRun: totalInserted,
          },
        },
      });
    }

    if (totalInserted > 0) {
      try {
        const { clearOccasionsCache } = require('../controllers/occasionController');
        if (typeof clearOccasionsCache === 'function') clearOccasionsCache();
      } catch {}
      console.log(`🎉 Synced ${totalInserted} ProductOccasion links across ${syncedOccasions} occasions in PostgreSQL`);
    }

    return { checked: occasions.length, syncedOccasions, insertedLinks: totalInserted };
  } catch (err) {
    console.warn('⚠️ ProductOccasion DB sync skipped:', err.message);
    return { checked: 0, syncedOccasions: 0, insertedLinks: 0, error: err.message };
  }
};

module.exports = {
  syncCuratedProductOccasionsInDb,
};

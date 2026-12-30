/**
 * Curated Occasion-to-Catalog Relevance Engine & Compact Card Serializer
 * Maps every occasion (Housewarming, Weddings, Get Well Soon, Congratulations,
 * Thank You, Baby Shower, Love & Romance, Sympathy, Mother's Day, Father's Day,
 * Women's Day, Friendship Day, Teacher's Day, Diwali, Christmas, New Year,
 * Birthday, Anniversary) to genuinely relevant live catalog products.
 */

const SYMPATHY_RE = /\b(sympathy|condolence|wreath|remembrance|memorial|funeral|tribute)\b/i;

const getProductSearchFields = (p) => {
  const title = String(p.title || p.name || '').toLowerCase();
  const cat = String(p.category || '').toLowerCase();
  const sub = String(p.subcategory || '').toLowerCase();
  const catalogType = String(p.catalogType || '').toLowerCase();
  const cats = Array.isArray(p.categories)
    ? p.categories.map((c) => String(typeof c === 'string' ? c : (c?.slug || c?.name || '')).toLowerCase())
    : [];
  const tags = Array.isArray(p.tags)
    ? p.tags.map((t) => String(typeof t === 'string' ? t : (t?.tag || '')).toLowerCase())
    : [];
  const occasions = Array.isArray(p.occasions)
    ? p.occasions.map((o) => String(typeof o === 'string' ? o : (o?.slug || o?.name || '')).toLowerCase())
    : [];
  const text = `${title} ${cat} ${sub} ${cats.join(' ')} ${tags.join(' ')} ${occasions.join(' ')}`;
  return { title, cat, sub, catalogType, cats, tags, occasions, text };
};

const isSympathyProduct = (fields) => {
  return (
    fields.cat === 'sympathy' ||
    fields.cats.includes('sympathy') ||
    SYMPATHY_RE.test(fields.title) ||
    fields.tags.some((t) => SYMPATHY_RE.test(t))
  );
};

const isPlant = (f) =>
  f.cat === 'plants' || f.cat === 'plant' || f.catalogType === 'plant' || f.cats.includes('plants') || /\b(plant|bonsai|jade|money plant|peace lily|ceramic pot|planter)\b/i.test(f.title);

const isVase = (f) =>
  f.cat === 'vase' || f.cats.includes('vase') || /\bvase\b/i.test(f.title);

const isBasket = (f) =>
  f.cat === 'baskets' || f.cat === 'basket' || f.catalogType === 'basket' || /\b(basket|stand|cascade|pyramid|sculpture|garden arrangement)\b/i.test(f.title);

const isCake = (f) =>
  f.cat === 'cakes' || f.cat === 'cake' || f.catalogType === 'cake' || /\bcake\b/i.test(f.title);

const isCombo = (f) =>
  f.cat.includes('combo') || f.catalogType === 'combo' || f.cats.some((c) => c.includes('combo')) || /\bwith\s+.*cake\b/i.test(f.title);

const isChocolate = (f) =>
  f.cat.includes('chocolate') || /\b(ferrero|chocolate|hamper)\b/i.test(f.title);

const normalizeOccasionSlug = (rawSlug) => {
  const s = String(rawSlug || '').toLowerCase().trim();
  const aliases = {
    weddings: 'wedding',
    romance: 'love-romance',
    'love-and-romance': 'love-romance',
    valentine: 'valentines-day',
    valentines: 'valentines-day',
    'get-well': 'get-well-soon',
    congrats: 'congratulations',
    thanks: 'thank-you',
    newyear: 'new-year',
    'new-year-2027': 'new-year',
    mother: 'mothers-day',
    father: 'fathers-day',
    women: 'womens-day',
    friendship: 'friendship-day',
    teacher: 'teachers-day',
    'house-warming': 'housewarming',
  };
  return aliases[s] || s;
};

/**
 * Returns a positive relevance score (> 0) if the product genuinely belongs
 * to the requested occasion, or 0 if not appropriate.
 */
const scoreCuratedOccasionMatch = (product, rawSlug) => {
  const slug = normalizeOccasionSlug(rawSlug);
  const f = getProductSearchFields(product);
  const sympathy = isSympathyProduct(f);
  const price = Number(product.price || 0);

  // Strict sympathy isolation:
  // Sympathy occasion gets ONLY dignified wreaths & pure white floral tributes.
  if (slug === 'sympathy') {
    if (sympathy) return 100;
    if (isCake(f) || isChocolate(f) || isCombo(f) || /\b(teddy|birthday|romantic|romance|love|red|valentine)\b/i.test(f.title)) {
      return 0;
    }
    if (/\bwhite\b/i.test(f.title) && /\b(rose|lily|lilies|orchid|chrysanthemum|serenity)\b/i.test(f.title)) {
      return 72;
    }
    if (/\b(pure serenity|peaceful|serenity)\b/i.test(f.title)) {
      return 68;
    }
    return 0;
  }

  // Never surface sympathy wreaths/condolence tributes in celebratory occasions
  if (sympathy) return 0;

  // Keep explicitly titled "Birthday ..." items exclusively in Birthday
  if (slug !== 'birthday' && (f.cat === 'birthday' || f.cat === 'birthday-combos' || /\bbirthday\b/i.test(f.title))) {
    return 0;
  }

  switch (slug) {
    case 'housewarming': {
      if (isPlant(f)) return 92; // Auspicious indoor plants & ceramic planters
      if (isVase(f)) return 86; // Ready-to-display glass/crystal vases
      if (/\b(orchid|lily|lilies|lisianthus|bird of paradise|peacock|garden|harmony|blossom|serenity)\b/i.test(f.title) && (isBasket(f) || f.cat === 'flowers')) {
        return 76;
      }
      if (isBasket(f) && !/\b(birthday|anniversary|romance|romantic|love|valentine|heart)\b/i.test(f.title)) {
        return 66;
      }
      if (/\b(white|yellow|golden|pastel|peach|lavender)\b/i.test(f.title) && f.cat === 'flowers') {
        return 58;
      }
      return 0;
    }

    case 'wedding': {
      if (/\b(stand|cascade|pyramid|tiered|majestic|grand celebration|grand luxe|imperial|peacock|jubilee)\b/i.test(f.title)) {
        return 94;
      }
      if (isVase(f)) return 84;
      if (/\b(50|80|100|200)\s*(red|pink|white)?\s*rose/i.test(f.title)) return 82;
      if (isBasket(f) && /\b(royal|lily|lilies|orchid|ivory|white|rose|harmony|blush|crimson)\b/i.test(f.title)) {
        return 76;
      }
      if (/\b(oriental lily|stargazer|white rose|ivory|royal elegance|royal romance|ferrero)\b/i.test(f.title)) {
        return 68;
      }
      if (price >= 2400 && (f.cat === 'flowers' || isBasket(f) || isChocolate(f))) {
        return 56;
      }
      return 0;
    }

    case 'get-well-soon': {
      if (/\b(sunflower|sunshine|yellow rose|golden delight|golden sunshine|pastel garden|peach blush)\b/i.test(f.title)) {
        return 92;
      }
      if (isPlant(f)) return 86; // Low-pollen calming indoor plants
      if (isVase(f)) return 84; // Ready-to-place table/hospital vases
      if (/\b(orchid|carnation|chrysanthemum|lavender|daisy|serenity|pastel|blush)\b/i.test(f.title) && !isCake(f) && !isChocolate(f)) {
        return 74;
      }
      if (/\b(white rose|pink rose)\b/i.test(f.title) && price <= 2200 && !/\b(romance|romantic|love|passion|forever|midnight)\b/i.test(f.title)) {
        return 64;
      }
      return 0;
    }

    case 'congratulations': {
      if (/\b(celebration|congrat|sunflower|bird of paradise|tropical|orchid|jubilee|grand|majestic|imperial)\b/i.test(f.title)) {
        return 88;
      }
      if (isChocolate(f)) return 80;
      if (isCombo(f) || isCake(f)) return 74;
      if (isVase(f) || isPlant(f)) return 70;
      if (isBasket(f) && /\b(golden|sunshine|royal|purple|lily|lilies|pink)\b/i.test(f.title)) {
        return 64;
      }
      return 0;
    }

    case 'thank-you': {
      if (/\b(pink|peach|lavender|pastel|carnation|orchid|lisianthus|blush|grace|harmony)\b/i.test(f.title) && (f.cat === 'flowers' || isBasket(f))) {
        return 86;
      }
      if (isVase(f) || isPlant(f)) return 78;
      if (isChocolate(f)) return 74;
      if (/\b(white rose|yellow rose|sunflower|lily|lilies)\b/i.test(f.title) && price <= 3000) {
        return 66;
      }
      return 0;
    }

    case 'love-romance':
    case 'valentines-day': {
      if (/\b(romance|romantic|love|heart|forever|passion|eternal|midnight elegance|valentine|ferrero romance)\b/i.test(f.title)) {
        return 94;
      }
      if (/\b(red rose|crimson|scarlet|ruby)\b/i.test(f.title)) return 86;
      if (isChocolate(f)) return 82;
      if (isCombo(f) && /\b(red|rose|velvet|chocolate|lily|pink)\b/i.test(f.title)) return 78;
      if (/\b(pink lily|oriental lily|stargazer|blush|pink rose)\b/i.test(f.title)) return 68;
      return 0;
    }

    case 'baby-shower': {
      if (/\b(red rose|ruby|scarlet|crimson|romance|romantic|passion|midnight|anniversary|valentine)\b/i.test(f.title)) {
        return 0;
      }
      if (/\b(teddy|pastel|peach blush|sweet blush|blush|pink lily|pink rose)\b/i.test(f.title)) {
        return 90;
      }
      if (/\b(white rose|yellow rose|sunflower|lavender|strawberry|pineapple)\b/i.test(f.title)) {
        return 76;
      }
      if (isBasket(f) && /\b(pink|golden|sunshine|pastel|lily|garden)\b/i.test(f.title)) {
        return 68;
      }
      return 0;
    }

    case 'mothers-day': {
      if (/\b(pink|blush|carnation|oriental lily|lily|orchid|lavender|pastel|grace)\b/i.test(f.title) && (f.cat === 'flowers' || isBasket(f))) {
        return 88;
      }
      if (isPlant(f) || isVase(f)) return 80;
      if (isCombo(f) || isCake(f)) return 74;
      if (isChocolate(f)) return 66;
      return 0;
    }

    case 'fathers-day': {
      if (isPlant(f)) return 92;
      if (isVase(f) || /\b(orchid|bird of paradise|tropical|sunflower|golden|royal|imperial|blue)\b/i.test(f.title)) {
        return 84;
      }
      if (isChocolate(f)) return 80;
      if (isCake(f) || isCombo(f)) return 72;
      return 0;
    }

    case 'womens-day': {
      if (/\b(pink|lavender|blush|orchid|lily|lilies|lisianthus|pastel|rose)\b/i.test(f.title) && (f.cat === 'flowers' || isBasket(f))) {
        return 86;
      }
      if (isChocolate(f) || isPlant(f) || isVase(f)) return 76;
      return 0;
    }

    case 'friendship-day': {
      if (/\b(yellow|sunflower|sunshine|golden|friendship)\b/i.test(f.title)) return 94;
      if (isChocolate(f)) return 84;
      if (isCombo(f) || isCake(f)) return 74;
      if (/\b(pastel|pink|mixed|blush|orchid)\b/i.test(f.title) && price <= 2500) return 66;
      return 0;
    }

    case 'teachers-day': {
      if (/\b(orchid|carnation|sunflower|sunshine|white rose|yellow rose|pastel|grace)\b/i.test(f.title)) {
        return 88;
      }
      if (isPlant(f) || isVase(f)) return 82;
      if (isChocolate(f)) return 70;
      return 0;
    }

    case 'diwali': {
      if (/\b(hamper|ferrero|chocolate|golden|sunshine|celebration|royal|majestic|grand|imperial)\b/i.test(f.title)) {
        return 88;
      }
      if (isPlant(f) || isBasket(f) || isVase(f)) return 78;
      return 0;
    }

    case 'christmas': {
      if (/\b(red|crimson|white|ivory|scarlet|ruby)\b/i.test(f.title) && (f.cat === 'flowers' || isBasket(f))) {
        return 86;
      }
      if (isCake(f) || isCombo(f) || isChocolate(f)) return 82;
      if (isPlant(f) || isVase(f)) return 70;
      return 0;
    }

    case 'new-year': {
      // Exclude mismatched baby, birthday, milestone-number, or anniversary-specific items
      if (/\b(it'?s\s*a\s*(boy|girl)|baby|birthday|anniversary|jubilee|number\s*(balloon|stand|rose)|letter\s*basket|photo\s*edition|teddy)\b/i.test(f.title)) {
        return 0;
      }
      if (/\b(midnight|moonlight|chocolate\s*celebration|grand\s*celebration|golden\s*ferrero|grand\s*ferrero|royal\s*indulgence|bloom\s*royale|crystal\s*vase|blue\s*hydrangea)\b/i.test(f.title)) {
        return 98;
      }
      if (isCake(f)) return 94;
      if (isCombo(f) && !/\banniversary\b/i.test(f.cat)) return 90;
      if (isChocolate(f)) return 88;
      if (isPlant(f)) return 86;
      if (isVase(f)) return 84;
      if (/\b(ivory\s*orchid|golden\s*sunshine|golden\s*delight|sunflower|royal\s*harmony|classic\s*harmony|imperial|majestic|royal\s*80)\b/i.test(f.title)) {
        return 80;
      }
      return 0;
    }

    case 'birthday': {
      if (f.cat === 'birthday' || f.cat === 'birthday-combos' || /\bbirthday\b/i.test(f.title)) return 96;
      if (isCake(f) || isCombo(f) || isChocolate(f)) return 80;
      if (/\b(sunflower|celebration|rose|lily|orchid|basket)\b/i.test(f.title)) return 64;
      return 0;
    }

    case 'anniversary': {
      if (f.cat === 'anniversary' || f.cat === 'anniversary-combos' || /\b(anniversary|jubilee|forever|eternal|romance)\b/i.test(f.title)) return 96;
      if (isChocolate(f) || isCombo(f)) return 80;
      if (/\b(red rose|pink rose|lily|orchid|luxury|royal)\b/i.test(f.title)) return 68;
      return 0;
    }

    default:
      return 0;
  }
};

/**
 * Compact card-only product serializer for fast homepage carousels & grids.
 * Drops heavy product-detail-only JSON blobs (versionHistory, seoSettings,
 * customizationOptions, careInstructions, long descriptions, etc.) to cut
 * payload size by ~85-95%.
 */
const toCompactProductCard = (p) => {
  if (!p || typeof p !== 'object') return p;
  const images = Array.isArray(p.images) ? p.images.slice(0, 2) : [];
  const priceVariants = Array.isArray(p.priceVariants)
    ? p.priceVariants.map((v) => ({
        label: v.label,
        price: v.price,
        discountPrice: v.discountPrice,
        comparePrice: v.comparePrice,
        stock: v.stock,
      }))
    : undefined;

  return {
    _id: p._id || p.id,
    id: p.id || p._id,
    slug: p.slug,
    title: p.title || p.name || '',
    name: p.name || p.title || '',
    price: p.price,
    comparePrice: p.comparePrice,
    discount: p.discount,
    images,
    image: p.image || images[0] || '',
    category: p.category,
    categories: Array.isArray(p.categories) ? p.categories.slice(0, 4) : [],
    rating: p.rating || 0,
    numReviews: p.numReviews || 0,
    countInStock: p.countInStock,
    stock: p.stock,
    inStock: p.inStock !== false,
    isAvailable: p.isAvailable !== false,
    isNew: Boolean(p.isNew || p.isNewArrival),
    isNewArrival: Boolean(p.isNewArrival || p.isNew),
    isFeatured: Boolean(p.isFeatured),
    isBestseller: Boolean(p.isBestseller),
    sameDay: p.sameDay !== false,
    hasPriceVariants: Boolean(p.hasPriceVariants && priceVariants && priceVariants.length > 0),
    priceVariants,
    createdAt: p.createdAt,
  };
};

module.exports = {
  normalizeOccasionSlug,
  isSympathyProduct,
  scoreCuratedOccasionMatch,
  toCompactProductCard,
};

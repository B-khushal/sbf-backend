// SBF Florist - Product & Category SEO Generation Engine
// Implements Competitor-Informed Keyword Clustering, Dynamic Title/Description/Slug Generation,
// Keyword Density & On-Page SEO Scoring, and Search Intent Analysis.

const BRAND_NAME = 'Spring Blossoms Florist';
const SHORT_BRAND = 'SBFlorist Hyderabad';
const PRIMARY_LOCATION = 'Hyderabad';

// Clean text for SEO
const cleanText = (str) => {
  if (!str) return '';
  return String(str).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
};

// Generate clean URL slug
const slugify = (text) => {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

const hasNonEmptyPlantAttributes = (attrs) => {
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return false;
  return Object.values(attrs).some(
    (v) => v !== null && v !== undefined && String(v).trim() !== '' && v !== false
  );
};

// Detect primary flower, plant, or product category intent
const detectProductIntent = (product) => {
  const name = (product.name || product.title || '').toLowerCase();
  const desc = (product.description || product.shortDescription || '').toLowerCase();
  const category = (product.category || '').toLowerCase();
  const tags = Array.isArray(product.tags) ? product.tags.map(t => String(t).toLowerCase()).join(' ') : '';
  const combined = `${name} ${desc} ${category} ${tags}`;

  const isPlantCategory = /(^|\b)(plants?|indoor[- ]plants?|outdoor[- ]plants?|live[- ]plants?|succulents?|garden[- ]plants?|air[- ]purifying|bonsai)(\b|$)/i.test(category);
  const hasPlantAttrs = hasNonEmptyPlantAttributes(product.plantAttributes);
  const isZZPlant = /\bzz\s*plant\b|zamioculcas/i.test(combined);
  const isPeperomia = /\bpeperomia\b/i.test(combined);
  const isFicus = /\bficus\b/i.test(combined);
  const isGeranium = /\bgeranium\b/i.test(combined);
  const isHouseplant = /\bhouse\s*plant\b|\bfoliage\b/i.test(combined);
  const isAglaonema = combined.includes('aglaonema') || /\bbirkin\b/i.test(combined);
  const isRedAglaonema = combined.includes('red aglaonema');
  const isBirkin = /\bbirkin\b/i.test(combined);
  const isJade = /\bjade\b/i.test(combined) && (isPlantCategory || hasPlantAttrs || /plant|planter|pot|succulent|panda|bonsai/i.test(combined));
  const isMoneyPlant = /money\s*plant|pothos/i.test(combined);
  const isBonsai = /\bbonsai\b/i.test(combined);
  const isPeaceLily = /peace\s*lil(y|ies)/i.test(combined);
  const isSnakePlant = /snake\s*plant|sansevieria/i.test(combined);
  const isSucculent = /succulent|cactus|cacti|haworthia|echeveria|aloe\s*vera/i.test(combined);
  const isLuckyBamboo = /lucky\s*bamboo/i.test(combined);
  const isCopperGreen = /copper\s*green/i.test(combined) && /plant|duo|planter|pot/i.test(combined);
  const isGoldTonePlanter = /gold[- ]?tone|golden\s*(metal\s*)?planter|gold\s*metal\s*pot/i.test(combined);
  const isCeramicPot = /ceramic|ribbed|fluted|textured|speckled|striped|teal\s*pot|coral\s*pot|blue\s*.*pot/i.test(combined);
  const isPandaPlanter = /panda\s*(planter|pot)/i.test(combined);
  const isIndoorPlant = /indoor\s*plant|house\s*plant/i.test(combined) || category === 'indoor-plants' || category === 'air-purifying';
  const isOutdoorPlant = /outdoor\s*plant|garden\s*plant/i.test(combined) || category === 'outdoor-plants' || category === 'garden-plants';
  const isPlantDuo = /(plants?\s*duo|duo\s*plants?)/i.test(combined) || (isRedAglaonema && (combined.includes('duo') || isBirkin)) || isCopperGreen;
  const isPlantNameMatch = /\b(live\s*plants?|potted\s*plants?|indoor\s*plants?|outdoor\s*plants?|tabletop\s*plant|house\s*plant|planter|plant)\b/i.test(name);
  const isPlant = Boolean(
    isPlantCategory ||
    hasPlantAttrs ||
    isZZPlant ||
    isPeperomia ||
    isFicus ||
    isGeranium ||
    isAglaonema ||
    isJade ||
    isMoneyPlant ||
    isBonsai ||
    isPeaceLily ||
    isSnakePlant ||
    isSucculent ||
    isLuckyBamboo ||
    isCopperGreen ||
    isPlantDuo ||
    isPlantNameMatch
  );

  const isRose = combined.includes('rose');
  const isCake = combined.includes('cake') || category === 'cakes';
  const isBonsaiCakeCombo = isBonsai && isCake;
  const isPlantHamper = isPlant && /(hamper|floral\s*gift|gift\s*set|basket)/i.test(combined);
  const isSerenityPlantHamper = isPlantHamper && /\bserenity\b/i.test(combined);
  const isCombo = combined.includes('combo') || category === 'combos' || (isRose && isCake) || isBonsaiCakeCombo;
  const isLily = !isPeaceLily && (combined.includes('lil') || combined.includes('asiatic') || combined.includes('oriental'));
  const isSunflower = combined.includes('sunflower');
  const isOrchid = combined.includes('orchid') || combined.includes('dendrobium') || combined.includes('cymbidium');
  const isTulip = combined.includes('tulip');
  const isLisianthus = combined.includes('lisianthus') || combined.includes('eustoma');
  const isHydrangea = combined.includes('hydrangea');
  const isCarnation = combined.includes('carnation');
  const isGerbera = combined.includes('gerbera') || combined.includes('daisy');
  const isChrysanthemum = combined.includes('chrysanthemum') || combined.includes('sevanthi');
  const isVase = combined.includes('vase');
  const isHamper = combined.includes('hamper') || combined.includes('basket');
  const isChocolate = combined.includes('chocolate') || combined.includes('ferrero') || combined.includes('cadbury');
  const isValentine = combined.includes('valentine') || combined.includes('romantic') || combined.includes('love') || product.isValentineProduct;
  const isBirthday = combined.includes('birthday');
  const isAnniversary = combined.includes('anniversary');

  let type = 'Flower Bouquet';
  if (isBonsaiCakeCombo) type = 'Bonsai Plant & Cake Combo';
  else if (isSerenityPlantHamper) type = 'Plant & Floral Gift Hamper';
  else if (isPlantHamper) type = 'Plant Gift Hamper';
  else if (isPlantDuo) type = 'Indoor Plants Duo';
  else if (isZZPlant) type = 'ZZ Plant';
  else if (isPeperomia) type = 'Peperomia Plant';
  else if (isBonsai && isFicus) type = 'Bonsai Ficus Plant';
  else if (isBonsai) type = 'Bonsai Plant';
  else if (isSnakePlant) type = 'Snake Plant';
  else if (isJade && isSucculent) type = 'Jade Succulent Plant';
  else if (isSucculent) type = 'Succulent Plant';
  else if (isJade) type = 'Jade Plant';
  else if (isAglaonema) type = 'Aglaonema Plant';
  else if (isMoneyPlant) type = 'Money Plant';
  else if (isPeaceLily) type = 'Peace Lily Plant';
  else if (isLuckyBamboo) type = 'Lucky Bamboo Plant';
  else if (isGeranium) type = 'Geranium Plant';
  else if (isOutdoorPlant) type = 'Outdoor Plant';
  else if (isIndoorPlant || isHouseplant) type = 'Indoor Plant';
  else if (isPlant) type = 'Live Plant';
  else if (isCombo) type = 'Flower & Cake Combo';
  else if (isCake) type = 'Celebration Cake';
  else if (isTulip) type = 'Tulip Bouquet';
  else if (isOrchid) type = 'Exotic Orchid Bouquet';
  else if (isLisianthus) type = 'Lisianthus Eustoma Arrangement';
  else if (isHydrangea) type = 'Hydrangea Bouquet';
  else if (isLily) type = 'Lily Arrangement';
  else if (isSunflower) type = 'Sunflower Bouquet';
  else if (isCarnation) type = 'Carnation Bouquet';
  else if (isGerbera) type = 'Gerbera Arrangement';
  else if (isChrysanthemum) type = 'Chrysanthemum Bouquet';
  else if (isRose) type = 'Rose Bouquet';
  else if (isVase) type = 'Glass Vase Arrangement';
  else if (isHamper) type = 'Luxury Gift Hamper';
  else if (isChocolate) type = 'Chocolate Gift Hamper';

  return {
    type,
    isPlant,
    isZZPlant,
    isPeperomia,
    isFicus,
    isGeranium,
    isHouseplant,
    isCeramicPot,
    isAglaonema,
    isRedAglaonema,
    isBirkin,
    isJade,
    isMoneyPlant,
    isBonsai,
    isBonsaiCakeCombo,
    isPeaceLily,
    isSnakePlant,
    isSucculent,
    isLuckyBamboo,
    isCopperGreen,
    isPlantDuo,
    isGoldTonePlanter,
    isPandaPlanter,
    isPlantHamper,
    isSerenityPlantHamper,
    isIndoorPlant,
    isOutdoorPlant,
    isRose,
    isCake,
    isCombo,
    isLily,
    isSunflower,
    isOrchid,
    isTulip,
    isLisianthus,
    isHydrangea,
    isCarnation,
    isGerbera,
    isChrysanthemum,
    isVase,
    isHamper,
    isValentine,
    isBirthday,
    isAnniversary
  };
};

// Generate complete SEO metadata for a single product
const generateProductSeo = (product, existingSeo = null) => {
  const name = cleanText(product.name || product.title || 'Handcrafted Arrangement');
  const intent = detectProductIntent(product);
  const rawPrice = Number(product.price) || 0;
  const priceStr = rawPrice > 0 ? `₹${Math.round(rawPrice)}` : '';

  // 1. Focus Keyword Selection (matches visible product title + Hyderabad intent cleanly)
  let focusKeyword = '';
  const lowerProdName = name.toLowerCase();
  if (intent.isPlant) {
    if (intent.isSerenityPlantHamper) focusKeyword = 'Serenity plant floral gift hamper';
    else if (intent.isBonsaiCakeCombo) focusKeyword = `${name} in Hyderabad`;
    else if (intent.isZZPlant && lowerProdName.includes('zz')) focusKeyword = 'ZZ plant in Hyderabad';
    else if (intent.isPeperomia && lowerProdName.includes('peperomia')) focusKeyword = 'Peperomia plant in Hyderabad';
    else if (intent.isBonsai && intent.isFicus && lowerProdName.includes('ficus')) focusKeyword = 'Bonsai ficus in Hyderabad';
    else if (intent.isBonsai && lowerProdName.includes('bonsai')) focusKeyword = 'Bonsai plant in Hyderabad';
    else if (intent.isSnakePlant && lowerProdName.includes('snake')) focusKeyword = 'Snake plant in Hyderabad';
    else if (intent.isJade && intent.isPandaPlanter) focusKeyword = intent.isBirthday ? 'Birthday jade plant in panda planter' : 'Jade plant in panda planter';
    else if (intent.isSucculent && lowerProdName.includes('succulent')) focusKeyword = 'Succulent plant in Hyderabad';
    else if (intent.isJade && lowerProdName.includes('jade')) focusKeyword = 'Jade plant in Hyderabad';
    else if (intent.isRedAglaonema && intent.isPlantDuo) focusKeyword = 'Red Aglaonema plants duo Hyderabad';
    else if (intent.isCopperGreen) focusKeyword = 'Copper green plants duo Hyderabad';
    else if (intent.isPeaceLily && lowerProdName.includes('peace lily')) focusKeyword = 'Peace lily plant in Hyderabad';
    else if (intent.isMoneyPlant && lowerProdName.includes('money plant')) focusKeyword = 'Money plant in Hyderabad';
    else if (intent.isOutdoorPlant) focusKeyword = 'Outdoor plants in Hyderabad';
    else focusKeyword = `${name} in Hyderabad`;
  } else if (intent.isValentine) {
    if (intent.isRose) focusKeyword = `${name} for Valentine's Day`;
    else if (intent.isCombo) focusKeyword = 'Valentine\'s Day Rose & Cake Combo';
    else focusKeyword = `${name} Valentine's Gift`;
  } else if (intent.isCombo) {
    focusKeyword = `${name} Flower and Cake Combo`;
  } else if (intent.isRose) {
    focusKeyword = `${name} Online`;
  } else if (intent.isCake) {
    focusKeyword = `${name} Delivery in Hyderabad`;
  } else if (intent.isBirthday) {
    focusKeyword = `${name} Birthday Flower Delivery`;
  } else if (intent.isAnniversary) {
    focusKeyword = `${name} Anniversary Gift`;
  } else {
    focusKeyword = `${name} Hyderabad Delivery`;
  }
  // Keep focus keyword concise and natural (max 4-5 words)
  focusKeyword = focusKeyword.replace(/\s+/g, ' ').trim();

  // 2. Secondary Keywords Cluster
  const secondaryKeywords = [];
  if (intent.isPlant) {
    secondaryKeywords.push(
      'plants in hyderabad',
      'plants near me',
      'indoor plants in hyderabad',
      'buy plants online hyderabad',
      'plant shop near me',
      'same day plant delivery hyderabad',
      'plants delivery in gachibowli',
      'plant nursery hyderabad'
    );
    if (intent.isZZPlant) {
      secondaryKeywords.unshift('zz plant hyderabad', 'low maintenance indoor plants hyderabad', 'air purifying plants hyderabad');
    } else if (intent.isPeperomia) {
      secondaryKeywords.unshift('peperomia plant hyderabad', 'tabletop indoor plants hyderabad', 'ceramic pot plants hyderabad');
    } else if (intent.isBonsai && intent.isFicus) {
      secondaryKeywords.unshift('bonsai ficus hyderabad', 'bonsai plants in hyderabad', 'bonsai plant delivery near me');
    } else if (intent.isBonsai) {
      secondaryKeywords.unshift('bonsai plants in hyderabad', 'ceramic pot bonsai hyderabad', 'gift plants hyderabad');
    } else if (intent.isSnakePlant) {
      secondaryKeywords.unshift('snake plant hyderabad', 'air purifying plants hyderabad', 'sansevieria plant hyderabad');
    } else if (intent.isSucculent || intent.isJade) {
      secondaryKeywords.unshift('succulent plants hyderabad', 'jade plant hyderabad', 'desk plants near me');
    } else if (intent.isGeranium || intent.isHouseplant) {
      secondaryKeywords.unshift('potted foliage plants hyderabad', 'ceramic pot plants hyderabad', 'office plants hyderabad');
    } else if (intent.isAglaonema) {
      secondaryKeywords.unshift('aglaonema plants hyderabad', 'decorative indoor plants hyderabad');
    } else if (intent.isPeaceLily) {
      secondaryKeywords.unshift('peace lily plant hyderabad', 'air purifying plants hyderabad');
    } else if (intent.isMoneyPlant) {
      secondaryKeywords.unshift('money plant hyderabad', 'pothos indoor plant hyderabad');
    } else if (intent.isOutdoorPlant) {
      secondaryKeywords.unshift('outdoor plants hyderabad', 'balcony plants near me');
    }
    if (intent.isCeramicPot) {
      secondaryKeywords.push('ceramic planter plants hyderabad');
    }
  } else if (intent.isRose) {
    secondaryKeywords.push('Buy Red Roses Online', 'Rose Bouquet Hyderabad', 'Fresh Rose Bouquet Delivery', 'Romantic Rose Bouquet');
    if (intent.isValentine) secondaryKeywords.push('Valentine\'s Day Rose Bouquet', 'Valentine\'s Roses Hyderabad');
  } else if (intent.isCombo) {
    secondaryKeywords.push('Cake and Flower Combo', 'Birthday Cake and Bouquet', 'Flower and Cake Delivery Hyderabad', 'Surprise Gift Delivery Hyderabad');
    if (intent.isValentine) secondaryKeywords.push('Valentine\'s Day Gift Combos', 'Romantic Rose and Cake Combo');
  } else if (intent.isCake) {
    secondaryKeywords.push('Order Cakes Online Hyderabad', 'Fresh Bakery Cake Delivery', 'Same Day Cake Delivery', 'Midnight Cake Surprise');
  } else if (intent.isTulip) {
    secondaryKeywords.push('Tulip Bouquets Online', 'Fresh Tulips in Hyderabad', 'Pink and Red Tulips', 'Luxury Tulip Arrangements');
  } else if (intent.isOrchid) {
    secondaryKeywords.push('Exotic Orchid Bouquets', 'Purple Orchids Online', 'Orchid Flower Delivery Hyderabad', 'Luxury Orchid Arrangements');
  } else if (intent.isLisianthus) {
    secondaryKeywords.push('Lisianthus Eustoma Bouquets', 'Lavender Lisianthus Flowers', 'Exotic Pastel Bouquets', 'Buy Eustoma Online');
  } else if (intent.isHydrangea) {
    secondaryKeywords.push('Hydrangea Flower Bouquets', 'Pink and Blue Hydrangeas', 'Luxury Hydrangea Arrangements', 'Fresh Hydrangeas Hyderabad');
  } else if (intent.isCarnation) {
    secondaryKeywords.push('Carnation Bouquets Online', 'Pink and White Carnations', 'Fresh Carnation Flowers', 'Same Day Flower Delivery');
  } else if (intent.isLily) {
    secondaryKeywords.push('Lily Flower Bouquet Online', 'Fresh Asiatic Lilies Hyderabad', 'Fragrant Lily Arrangements', 'Best Florist in Hyderabad');
  } else if (intent.isSunflower) {
    secondaryKeywords.push('Sunflower Bouquets Online', 'Fresh Sunflowers Hyderabad', 'Yellow Flower Arrangements', 'Same Day Flower Delivery');
  } else {
    secondaryKeywords.push('Online Flower Delivery Hyderabad', 'Fresh Flower Bouquets', 'Best Florist in Hyderabad', 'Same Day Flower Delivery Hyderabad');
  }

  // Enrich product-specific secondary keywords with verified color, format, and occasion attributes (up to 9 secondary / 10 total)
  const lowerNameAndDesc = `${name} ${cleanText(product.description || product.shortDescription || '')}`.toLowerCase();
  const colorMatches = [
    ['red', 'Red'],
    ['pink', 'Pink'],
    ['blush', 'Pink'],
    ['yellow', 'Yellow'],
    ['white', 'White'],
    ['ivory', 'White'],
    ['purple', 'Purple'],
    ['lavender', 'Lavender'],
    ['pastel', 'Pastel'],
  ];
  const matchedColor = colorMatches.find(([token]) => lowerNameAndDesc.includes(token));
  if (matchedColor && !intent.isPlant && !intent.isCake) {
    secondaryKeywords.push(`${matchedColor[1]} ${intent.type} Hyderabad`);
  }
  if (lowerNameAndDesc.includes('basket')) secondaryKeywords.push('Flower Basket Delivery Hyderabad');
  else if (lowerNameAndDesc.includes('vase')) secondaryKeywords.push('Glass Vase Flower Arrangement Hyderabad');
  else if (lowerNameAndDesc.includes('stand') || lowerNameAndDesc.includes('tower') || lowerNameAndDesc.includes('pyramid')) {
    secondaryKeywords.push('Grand Floral Stand Delivery Hyderabad');
  } else if (lowerNameAndDesc.includes('ferrero') || lowerNameAndDesc.includes('chocolate')) {
    secondaryKeywords.push('Chocolate Bouquet Delivery Hyderabad');
  }
  if (intent.isBirthday) secondaryKeywords.push('Birthday Flower Delivery Hyderabad');
  if (intent.isAnniversary) secondaryKeywords.push('Anniversary Flower Delivery Hyderabad');
  if (!intent.isPlant) {
    secondaryKeywords.push('Midnight Flower Delivery Hyderabad', 'Flower Delivery Secunderabad');
  } else {
    secondaryKeywords.push('Indoor Plants Delivery Hyderabad', 'Gift Plants Secunderabad');
  }

  // Deduplicate and cap secondary keywords at 9 (1 primary + up to 9 secondary = 10 total keywords max)
  const seenKw = new Set([focusKeyword.toLowerCase()]);
  const dedupedSecondary = [];
  for (const kw of secondaryKeywords) {
    const cleanedKw = cleanText(kw);
    const key = cleanedKw.toLowerCase();
    if (cleanedKw && !seenKw.has(key)) {
      seenKw.add(key);
      dedupedSecondary.push(cleanedKw);
      if (dedupedSecondary.length >= 9) break;
    }
  }
  secondaryKeywords.length = 0;
  secondaryKeywords.push(...dedupedSecondary);

  // 3. SEO Title (Target: 45–60 characters; preserve combo cake/item differentiator so combos never collide)
  let seoTitle = intent.isPlant
    ? `${name} | Plants in Hyderabad – SBFlorist`
    : `Buy ${name} Online | Fresh ${intent.type} – SBFlorist`;
  if (intent.isPlant) {
    if (seoTitle.length > 60) {
      seoTitle = `${name} in Hyderabad | SBFlorist`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} | Plants Hyderabad`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} in Hyderabad`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} | SBFlorist`;
    }
    if (seoTitle.length > 60) {
      const suffix = ' | Plants Hyderabad';
      const maxLen = 60 - suffix.length;
      const clipped = name.slice(0, maxLen).replace(/\s+\S*$/, '').trim() || name.slice(0, maxLen).trim();
      seoTitle = `${clipped}${suffix}`;
    }
  } else {
    if (seoTitle.length > 60) {
      seoTitle = `Buy ${name} Online | ${SHORT_BRAND}`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} Online | ${SHORT_BRAND}`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} | ${SHORT_BRAND}`;
    }
    if (seoTitle.length > 60) {
      seoTitle = `${name} | SBFlorist`;
    }
    if (seoTitle.length > 60) {
      const brandSuffix = ' | SBFlorist';
      const maxNameLen = 60 - brandSuffix.length;
      const withMatch = name.match(/^(.+?)\s+with\s+(.+)$/i);
      if (withMatch) {
        const leftPart = withMatch[1].replace(/\s*[–-].*$/, '').trim();
        const rightPart = withMatch[2]
          .replace(/\bchocolate cake\b/gi, 'Chocolate Cake')
          .trim();
        const compactCombo = `${leftPart} & ${rightPart}`;
        if (compactCombo.length <= maxNameLen) {
          seoTitle = `${compactCombo}${brandSuffix}`;
        } else {
          const rightKeep = rightPart.slice(0, Math.min(rightPart.length, 20)).trim();
          const leftBudget = Math.max(12, maxNameLen - rightKeep.length - 3);
          const leftKeep = leftPart.slice(0, leftBudget).replace(/\s+\S*$/, '').trim() || leftPart.slice(0, leftBudget).trim();
          seoTitle = `${leftKeep} & ${rightKeep}${brandSuffix}`;
        }
      } else {
        const clipped = name.slice(0, maxNameLen);
        const wordSafe = clipped.replace(/\s+\S*$/, '').trim() || clipped.trim();
        seoTitle = `${wordSafe}${brandSuffix}`;
      }
    }
  }

  // 4. Meta Description (Target: 130–160 characters)
  let descDetail = '';
  if (intent.isPlant) {
    if (intent.isSerenityPlantHamper) {
      descDetail = 'a curated plant and floral gift hamper pairing lush indoor greenery with fresh blooms';
    } else if (intent.isBonsaiCakeCombo) {
      descDetail = 'a live bonsai plant paired with a fresh celebration cake for memorable gifting';
    } else if (intent.isZZPlant) {
      descDetail = 'a glossy, low-maintenance indoor ZZ plant in a ceramic pot ideal for homes, desks & gifting';
    } else if (intent.isPeperomia) {
      descDetail = 'a lush tabletop Peperomia indoor plant in a ceramic pot ideal for living rooms & desks';
    } else if (intent.isBonsai && intent.isFicus) {
      descDetail = 'a sculpted live Bonsai Ficus plant for desks, living rooms & housewarming gifts';
    } else if (intent.isBonsai) {
      descDetail = 'an artistic live indoor bonsai plant in an illustrated ceramic planter for home & office decor';
    } else if (intent.isSnakePlant) {
      descDetail = 'an air-purifying variegated snake plant in a ceramic planter for effortless indoor greenery';
    } else if (intent.isJade && intent.isPandaPlanter) {
      descDetail = 'a healthy live jade plant in a panda planter for desks, homes & birthday gifts';
    } else if (intent.isSucculent || intent.isJade) {
      descDetail = 'an easy-care succulent jade plant in a ceramic planter for desks, homes & gifting';
    } else if (intent.isOutdoorPlant) {
      descDetail = 'a nursery-fresh outdoor plant selected for balconies, terraces & sunny Hyderabad gardens';
    } else {
      descDetail = `a nursery-fresh ${intent.type.toLowerCase()} in a decorative ceramic planter for homes & offices`;
    }
  } else if (intent.isCombo) {
    descDetail = `handcrafted ${intent.type.toLowerCase()} featuring fresh blooms and a delectable bakery cake`;
  } else if (intent.isRose) {
    descDetail = 'farm-fresh Dutch roses carefully hand-tied by expert florists';
  } else if (intent.isTulip) {
    descDetail = 'elegant fresh-cut tulips arranged with luxury botanical wrapping';
  } else if (intent.isOrchid) {
    descDetail = 'long-lasting exotic orchid sprays styled by master floral designers';
  } else if (intent.isHydrangea || intent.isLisianthus) {
    descDetail = `lush pastel ${intent.type.toLowerCase()} crafted for luxury celebrations`;
  } else if (intent.isCake) {
    descDetail = 'freshly baked artisan celebration cake crafted with premium ingredients';
  } else {
    descDetail = `vibrant handcrafted ${intent.type.toLowerCase()} arranged fresh for your special moments`;
  }

  const priceSuffix = priceStr ? ` (${priceStr})` : '';
  let metaDescription = intent.isPlant
    ? `Buy ${name}${priceSuffix} in Hyderabad at Spring Blossoms Florist. Order ${descDetail} with same-day plant delivery near you.`
    : `Order ${name}${priceSuffix} online at Spring Blossoms Florist. Enjoy ${descDetail} with same-day & midnight delivery in Hyderabad.`;
  if (metaDescription.length > 160) {
    metaDescription = intent.isPlant
      ? `Buy ${name}${priceSuffix} in Hyderabad. ${descDetail.charAt(0).toUpperCase() + descDetail.slice(1)} with same-day plant delivery near you.`
      : `Order ${name} online from Spring Blossoms Florist. Enjoy ${descDetail} with express same-day and midnight delivery in Hyderabad.`;
  }
  if (metaDescription.length > 160) {
    metaDescription = intent.isPlant
      ? `Buy ${name} in Hyderabad from Spring Blossoms Florist. Fresh indoor ${intent.type.toLowerCase()} with same-day plant delivery near you.`
      : `Order ${name} online from Spring Blossoms Florist. Handcrafted ${intent.type.toLowerCase()} with same-day and midnight delivery in Hyderabad.`;
  }
  if (metaDescription.length > 160) {
    metaDescription = metaDescription.slice(0, 157).trim() + '...';
  }

  // 5. Slug
  const slug = slugify(product.slug || product.name || product.title);

  // 6. Product-specific H1
  const h1 = intent.isPlant && !/hyderabad/i.test(name) && `${name} in Hyderabad`.length <= 65
    ? `${name} in Hyderabad`
    : name;

  // 7. Image Alt Text
  const imageAlt = intent.isPlant
    ? `${name} – Live ${intent.type} in Ceramic Planter | Plants in Hyderabad by Spring Blossoms Florist`
    : `${name} - Handcrafted ${intent.type} flower delivery in Hyderabad`;

  // 8. Canonical URL
  const canonicalUrl = `https://sbflorist.in/product/${product.id || product._id || slug}`;

  // Preserve manual edits if they exist (ignoring corrupted non-plant bouquet overrides on plant products)
  const corruptedPlantManualSeo = Boolean(
    intent.isPlant &&
    existingSeo?.isManual === true &&
    !/bouquet/i.test(name) &&
    /\bbouquet\b|flower\s+bouquet/i.test(
      `${existingSeo?.seoTitle || ''} ${existingSeo?.metaTitle || ''} ${existingSeo?.h1 || ''} ${existingSeo?.focusKeyword || ''} ${existingSeo?.seoDescription || ''} ${existingSeo?.metaDescription || ''}`
    )
  );
  const isManual = existingSeo?.isManual === true && !corruptedPlantManualSeo;
  const result = {
    focusKeyword: (isManual && existingSeo?.focusKeyword) ? existingSeo.focusKeyword : focusKeyword,
    secondaryKeywords: (isManual && Array.isArray(existingSeo?.secondaryKeywords) && existingSeo.secondaryKeywords.length > 0) ? existingSeo.secondaryKeywords : secondaryKeywords,
    seoTitle: (isManual && (existingSeo?.seoTitle || existingSeo?.metaTitle)) ? (existingSeo.seoTitle || existingSeo.metaTitle) : seoTitle,
    metaDescription: (isManual && (existingSeo?.seoDescription || existingSeo?.metaDescription)) ? (existingSeo.seoDescription || existingSeo.metaDescription) : metaDescription,
    slug: (isManual && existingSeo?.slug) ? existingSeo.slug : slug,
    h1: (isManual && existingSeo?.h1) ? existingSeo.h1 : h1,
    imageAlt: (isManual && existingSeo?.imageAlt && String(existingSeo.imageAlt).trim().length >= 8) ? existingSeo.imageAlt : imageAlt,
    canonicalUrl: (isManual && existingSeo?.canonicalUrl) ? existingSeo.canonicalUrl : canonicalUrl,
    noindex: isManual ? Boolean(existingSeo?.noindex) : false,
    ogImage: existingSeo?.ogImage || (product.images && product.images[0]?.url ? product.images[0].url : (Array.isArray(product.images) && typeof product.images[0] === 'string' ? product.images[0] : '')),
    isManual
  };

  // 9. Calculate SEO Score & Warnings
  const analysis = evaluateSeoScore({
    ...result,
    productName: name,
    description: product.description || product.shortDescription || ''
  });

  result.score = analysis.score;
  result.warnings = analysis.warnings;
  result.passed = analysis.passed;

  return result;
};

// Evaluate SEO Quality Score (0–100) and identify missing on-page factors
const evaluateSeoScore = (data) => {
  let score = 0;
  const warnings = [];
  const passed = [];

  const focus = (data.focusKeyword || '').toLowerCase().trim();
  const title = (data.seoTitle || '').toLowerCase().trim();
  const desc = (data.metaDescription || '').toLowerCase().trim();
  const h1 = (data.h1 || data.productName || '').toLowerCase().trim();
  const alt = (data.imageAlt || '').toLowerCase().trim();
  const content = (data.description || '').toLowerCase().trim();

  // 1. Focus Keyword presence in Title (+20)
  if (focus && title.includes(focus)) {
    score += 20;
    passed.push('Focus keyword is present in the SEO Title.');
  } else if (focus) {
    const focusWords = focus.split(/\s+/).filter(w => w.length > 3);
    const matchCount = focusWords.filter(w => title.includes(w)).length;
    if (matchCount >= Math.ceil(focusWords.length * 0.6)) {
      score += 12;
      passed.push('Key parts of the focus keyword appear in the SEO Title.');
    } else {
      warnings.push('Focus keyword is missing from the SEO Title.');
    }
  } else {
    warnings.push('No primary focus keyword defined.');
  }

  // 2. Focus Keyword in Meta Description (+20)
  if (focus && desc.includes(focus)) {
    score += 20;
    passed.push('Focus keyword is present in the Meta Description.');
  } else if (focus) {
    const focusWords = focus.split(/\s+/).filter(w => w.length > 3);
    const matchCount = focusWords.filter(w => desc.includes(w)).length;
    if (matchCount >= Math.ceil(focusWords.length * 0.6)) {
      score += 12;
      passed.push('Key parts of the focus keyword appear in the Meta Description.');
    } else {
      warnings.push('Focus keyword is missing from the Meta Description.');
    }
  }

  // 3. Focus Keyword in H1 (+15)
  if (focus && h1.includes(focus)) {
    score += 15;
    passed.push('Focus keyword is included in the primary H1 heading.');
  } else if (focus) {
    const focusWords = focus.split(/\s+/).filter(w => w.length > 3);
    const matchCount = focusWords.filter(w => h1.includes(w)).length;
    if (matchCount >= Math.ceil(focusWords.length * 0.5)) {
      score += 10;
      passed.push('Heading H1 naturally matches focus keyword topic.');
    } else {
      warnings.push('H1 does not reflect the focus keyword.');
    }
  }

  // 4. SEO Title Length (+15)
  const titleLen = (data.seoTitle || '').length;
  if (titleLen >= 35 && titleLen <= 60) {
    score += 15;
    passed.push(`SEO Title length (${titleLen} chars) is optimal (35–60 characters).`);
  } else if (titleLen > 60) {
    score += 5;
    warnings.push(`SEO Title is too long (${titleLen} chars). Google may truncate it (aim for ≤60 chars).`);
  } else if (titleLen > 0 && titleLen < 35) {
    score += 5;
    warnings.push(`SEO Title is short (${titleLen} chars). Expand to capture high-intent searches.`);
  } else {
    warnings.push('SEO Title is missing.');
  }

  // 5. Meta Description Length (+15)
  const descLen = (data.metaDescription || '').length;
  if (descLen >= 120 && descLen <= 160) {
    score += 15;
    passed.push(`Meta Description length (${descLen} chars) is optimal (120–160 characters).`);
  } else if (descLen > 160) {
    score += 8;
    warnings.push(`Meta Description is too long (${descLen} chars). Google may truncate beyond 160 characters.`);
  } else if (descLen > 0 && descLen < 120) {
    score += 6;
    warnings.push(`Meta Description is short (${descLen} chars). Enrich it with delivery details (aim for 120–160).`);
  } else {
    warnings.push('Meta Description is missing.');
  }

  // 6. Image Alt Text (+10)
  if (alt && alt.length >= 10) {
    score += 10;
    passed.push('Descriptive image alt text is configured for image search indexing.');
  } else {
    warnings.push('Image alt text is missing or too short.');
  }

  // 7. Product Content Depth (+5)
  const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;
  if (wordCount >= 30) {
    score += 5;
    passed.push(`Product description has sufficient content depth (${wordCount} words).`);
  } else {
    warnings.push('Product content is thin (<30 words). Consider adding flower care and packaging details.');
  }

  return {
    score: Math.min(100, Math.max(0, score)),
    warnings,
    passed
  };
};

// Generate dynamic Valentine's Week calendar dates for any specified or current year
const getValentineWeekCalendar = (targetYear) => {
  const current = new Date();
  const currentYear = current.getFullYear();
  const currentMonth = current.getMonth(); // 0-indexed: 1 = February
  const currentDate = current.getDate();

  // If no year specified, compute next active Valentine season
  let year = targetYear;
  if (!year) {
    if (currentMonth > 1 || (currentMonth === 1 && currentDate > 14)) {
      year = currentYear + 1;
    } else {
      year = currentYear;
    }
  }

  const days = [
    {
      id: 'rose-day',
      name: 'Rose Day',
      dayNumber: 7,
      dateString: `${year}-02-07`,
      keyword: 'Rose Day Flowers',
      secondaryKeyword: 'Rose Day Gifts',
      heading: 'Rose Day Gifts & Fresh Rose Bouquets',
      description: `Express your heartfelt romance on Rose Day with handcrafted Dutch red roses, blushing pink stems, and radiant yellow bouquets from Spring Blossoms Florist. Enjoy same-day doorstep delivery across Hyderabad.`,
      icon: '🌹',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'roses'
    },
    {
      id: 'propose-day',
      name: 'Propose Day',
      dayNumber: 8,
      dateString: `${year}-02-08`,
      keyword: 'Propose Day Gifts',
      secondaryKeyword: 'Propose Day Flowers',
      heading: 'Propose Day Gifts & Romantic Surprises',
      description: `Make your confession unforgettable on Propose Day with luxury long-stem roses, exotic orchids, and decadent celebration cakes hand-delivered with midnight precision anywhere in Hyderabad and Secunderabad.`,
      icon: '💍',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'combos'
    },
    {
      id: 'chocolate-day',
      name: 'Chocolate Day',
      dayNumber: 9,
      dateString: `${year}-02-09`,
      keyword: 'Chocolate Day Gifts',
      secondaryKeyword: 'Chocolate Day Combos',
      heading: 'Chocolate Day Gifts & Sweet Surprises',
      description: `Celebrate sweet affection on Chocolate Day with gourmet Ferrero Rocher arrangements, Cadbury hampers, and rich Dutch Truffle cakes paired with farm-fresh blossoms by Hyderabad's premier floral studio.`,
      icon: '🍫',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'combos'
    },
    {
      id: 'teddy-day',
      name: 'Teddy Day',
      dayNumber: 10,
      dateString: `${year}-02-10`,
      keyword: 'Teddy Day Gifts',
      secondaryKeyword: 'Teddy Bear and Flowers',
      heading: 'Teddy Day Gifts & Cuddly Combos',
      description: `Send adorable cuddles on Teddy Day with plush teddy bears paired with romantic pink rose bouquets and handwritten message cards delivered safely to your loved one’s doorstep in Hyderabad.`,
      icon: '🧸',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'combos'
    },
    {
      id: 'promise-day',
      name: 'Promise Day',
      dayNumber: 11,
      dateString: `${year}-02-11`,
      keyword: 'Promise Day Gifts',
      secondaryKeyword: 'Promise Day Flowers',
      heading: 'Promise Day Gifts & Meaningful Bouquets',
      description: `Seal lifelong commitments on Promise Day with pristine white lilies, vibrant mixed carnations, and elegant flower boxes symbolizing everlasting loyalty and devotion across the Twin Cities.`,
      icon: '🤝',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'bouquets'
    },
    {
      id: 'hug-day',
      name: 'Hug Day',
      dayNumber: 12,
      dateString: `${year}-02-12`,
      keyword: 'Hug Day Gifts',
      secondaryKeyword: 'Warm Hug Day Flowers',
      heading: 'Hug Day Gifts & Warm Floral Bundles',
      description: `Wrap your sweetheart in floral warmth on Hug Day with generous 50-stem rose arrangements, soothing sunflowers, and comforting sweet bundles crafted with love at our Mehdipatnam design studio.`,
      icon: '🤗',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'bouquets'
    },
    {
      id: 'kiss-day',
      name: 'Kiss Day',
      dayNumber: 13,
      dateString: `${year}-02-13`,
      keyword: 'Kiss Day Gifts',
      secondaryKeyword: 'Romantic Kiss Day Flowers',
      heading: 'Kiss Day Gifts & Romantic Floral Creations',
      description: `Ignite passionate sparks on Kiss Day with velvety crimson roses, heart-shaped floral boxes, and luxury gift hampers scheduled for midnight delivery right before Valentine's Day.`,
      icon: '💋',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'roses'
    },
    {
      id: 'valentines-day',
      name: 'Valentine\'s Day',
      dayNumber: 14,
      dateString: `${year}-02-14`,
      keyword: 'Valentine\'s Day Gifts',
      secondaryKeyword: 'Valentine\'s Day Flowers Hyderabad',
      heading: 'Valentine\'s Day Gifts & Grand Luxury Rose Bouquets',
      description: `The grand crescendo of love! Celebrate Valentine's Day with signature 100-rose presentations, heart-shaped Red Velvet cakes, and personalized romantic gift hampers delivered across 50+ Hyderabad localities.`,
      icon: '❤️',
      bannerImage: '/images/hero-flower-shop.jpg',
      targetCategory: 'roses'
    }
  ];

  return days.map(day => {
    const d = new Date(year, 1, day.dayNumber);
    const weekday = d.toLocaleDateString('en-US', { weekday: 'long' });
    const formattedDate = `${weekday}, Feb ${day.dayNumber}, ${year}`;
    return {
      ...day,
      year,
      weekday,
      formattedDate
    };
  });
};

module.exports = {
  cleanText,
  slugify,
  detectProductIntent,
  generateProductSeo,
  evaluateSeoScore,
  getValentineWeekCalendar,
  BRAND_NAME,
  SHORT_BRAND,
  PRIMARY_LOCATION
};


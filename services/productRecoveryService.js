const prisma = require('../config/prisma');

const RECOVERY_SETTING_KEY = 'recovery_product_6a35287e121d1f89ed382e17_v1';

const RECOVERED_PRODUCT_DATA = {
  id: '6a35287e121d1f89ed382e17',
  name: 'Pink Roses & Orchid Elegance Bouquet',
  slug: 'prod-6a35287e121d1f89ed382e17',
  sku: null,
  description:
    'A charming floral bouquet featuring 10 delicate pink roses and 4 vibrant purple orchids, artistically arranged with lush green foliage and wrapped in premium pastel pink paper. The soft pink roses symbolize admiration, grace, and affection, while the exotic orchids add a touch of elegance and sophistication. This beautifully handcrafted bouquet is perfect for birthdays, anniversaries, congratulations, thank-you gifts, and heartfelt celebrations.',
  shortDescription: null,
  details: {
    items: [],
    images: [
      'https://res.cloudinary.com/djtrhfqan/image/upload/v1781883458/sbf-products/migrated-6a35287e121d1f89ed382e17-0-1781883456496.jpg',
    ],
    sameDay: true,
    category: 'flowers',
    discount: 16.68,
    categories: ['flowers', 'roses', 'orchids', 'premium-roses', 'birthday', 'anniversary'],
    subcategory: 'roses',
    discountType: 'direct',
    discountPrice: 999,
    displayOrders: {
      shop: 92,
      combos: 27,
      featured: 3,
      occasions: {
        rakhi: 0,
        diwali: 0,
        newYear: 0,
        birthday: 80,
        valentine: 0,
        fathersDay: 0,
        mothersDay: 0,
        friendshipDay: 0,
      },
      categories: {
        combos: 27,
      },
      newArrivals: 0,
      recommended: 32,
    },
    priceVariants: [],
    careInstructions: null,
    seasonalCampaigns: [],
  },
  price: 1199,
  comparePrice: 1199,
  costPrice: null,
  stock: 50,
  isAvailable: true,
  isVisible: true,
  isFeatured: true,
  isBestseller: false,
  isNewArrival: true,
  rating: 0,
  reviewCount: 0,
  vendorId: null,
  personalizationEnabled: false,
  personalizationType: 'name',
  fieldLabel: '',
  placeholder: '',
  minCharacters: null,
  maxCharacters: null,
  allowedCharacters: {
    emoji: false,
    hyphen: false,
    period: false,
    spaces: true,
    numbers: false,
    alphabets: true,
    ampersand: false,
  },
  personalizationRequired: false,
  textTransform: 'original',
  helperText: '',
  pricePerCharacter: null,
  baseIncludedCharacters: null,
  maxExtraPrice: null,
  customizationOptions: {},
  dateWiseStock: {},
  dateWisePricing: {},
  dateWiseOffers: {},
  dateWiseDeliveryCharges: {},
  displayOrders: {
    shop: 92,
    combos: 27,
    featured: 3,
    occasions: {
      rakhi: 0,
      diwali: 0,
      newYear: 0,
      birthday: 80,
      valentine: 0,
      fathersDay: 0,
      mothersDay: 0,
      friendshipDay: 0,
    },
    categories: {
      combos: 27,
    },
    newArrivals: 0,
    recommended: 32,
  },
  seoSettings: {
    h1: 'Pink Roses & Orchid Elegance Bouquet',
    slug: 'prod-6a35287e121d1f89ed382e17',
    score: 87,
    passed: [
      'Key parts of the focus keyword appear in the SEO Title.',
      'Focus keyword is present in the Meta Description.',
      'Heading H1 naturally matches focus keyword topic.',
      'SEO Title length (58 chars) is optimal (35–60 characters).',
      'Meta Description length (160 chars) is optimal (120–160 characters).',
      'Descriptive image alt text is configured for image search indexing.',
      'Product description has sufficient content depth (62 words).',
    ],
    noindex: false,
    ogImage:
      'https://res.cloudinary.com/djtrhfqan/image/upload/v1781883458/sbf-products/migrated-6a35287e121d1f89ed382e17-0-1781883456496.jpg',
    imageAlt:
      'Pink Roses & Orchid Elegance Bouquet - Handcrafted Exotic Orchid Bouquet flower delivery in Hyderabad',
    isManual: false,
    seoTitle: 'Pink Roses & Orchid Elegance Bouquet | SBFlorist Hyderabad',
    warnings: [],
    canonicalUrl: 'https://sbflorist.in/product/6a35287e121d1f89ed382e17',
    focusKeyword: 'Pink Roses & Orchid Elegance Bouquet Online',
    metaDescription:
      'Order Pink Roses & Orchid Elegance Bouquet online from Spring Blossoms Florist. Handcrafted exotic orchid bouquet with same-day and midnight delivery in Hyde...',
    secondaryKeywords: [
      'Buy Red Roses Online',
      'Rose Bouquet Hyderabad',
      'Fresh Rose Bouquet Delivery',
      'Romantic Rose Bouquet',
    ],
  },
  videos: [],
  approvalStatus: 'approved',
  rejectionReason: null,
  isValentineProduct: false,
  showInValentineShop: false,
  valentineCategories: [],
  valentineSections: [],
  valentineBadge: '',
  enableValentinePricing: false,
};

const RECOVERED_IMAGE = {
  id: 'img_6a35287e121d1f89ed382e17_0_1792924778836',
  url: 'https://res.cloudinary.com/djtrhfqan/image/upload/v1781883458/sbf-products/migrated-6a35287e121d1f89ed382e17-0-1781883456496.jpg',
  publicId: null,
  alt: 'Pink Roses & Orchid Elegance Bouquet - Handcrafted Exotic Orchid Bouquet flower delivery in Hyderabad',
  displayOrder: 0,
  isPrimary: true,
};

const RECOVERED_CATEGORY_SLUGS = [
  'flowers',
  'roses',
  'orchids',
  'premium-roses',
  'birthday',
  'anniversary',
];

const RECOVERED_OCCASION_SLUGS = ['birthday', 'anniversary'];

/**
 * One-time idempotent recovery for accidentally deleted live product
 * `6a35287e121d1f89ed382e17` (Pink Roses & Orchid Elegance Bouquet).
 * Marks completion in Setting so future intentional deletions are respected.
 */
const runOneTimeProductRecovery = async () => {
  const alreadyDone = await prisma.setting.findUnique({
    where: { key: RECOVERY_SETTING_KEY },
  });
  if (alreadyDone) {
    return { skipped: true, reason: 'already_completed' };
  }

  const existing = await prisma.product.findUnique({
    where: { id: RECOVERED_PRODUCT_DATA.id },
    select: { id: true },
  });

  if (!existing) {
    const [categories, occasions] = await Promise.all([
      prisma.category.findMany({
        where: { slug: { in: RECOVERED_CATEGORY_SLUGS } },
        select: { id: true, slug: true },
      }),
      prisma.occasion.findMany({
        where: { slug: { in: RECOVERED_OCCASION_SLUGS } },
        select: { id: true, slug: true },
      }),
    ]);

    await prisma.product.create({
      data: {
        ...RECOVERED_PRODUCT_DATA,
        images: {
          create: [RECOVERED_IMAGE],
        },
        categories: {
          create: categories.map((c) => ({ categoryId: c.id })),
        },
        occasions: {
          create: occasions.map((o) => ({ occasionId: o.id })),
        },
      },
    });

    try {
      const seoService = require('./seoService');
      if (typeof seoService.invalidateSitemapCache === 'function') {
        seoService.invalidateSitemapCache();
      }
    } catch (_) {}

    console.log(
      '✅ Restored accidentally deleted product: Pink Roses & Orchid Elegance Bouquet (6a35287e121d1f89ed382e17)'
    );
  }

  await prisma.setting.upsert({
    where: { key: RECOVERY_SETTING_KEY },
    update: { data: { restoredAt: new Date().toISOString(), productId: RECOVERED_PRODUCT_DATA.id } },
    create: {
      id: RECOVERY_SETTING_KEY,
      key: RECOVERY_SETTING_KEY,
      data: { restoredAt: new Date().toISOString(), productId: RECOVERED_PRODUCT_DATA.id },
    },
  });

  return { restored: !existing, productId: RECOVERED_PRODUCT_DATA.id };
};

const TEST_ORDER_CLEANUP_KEY = 'cleanup_test_orders_261100318_261000225_261200111_v2';
const TEST_ORDER_NUMBERS_TO_DELETE = ['261100318', '261000225', '261200111'];

/**
 * One-time idempotent cleanup for test orders 261100318, 261000225 & 261200111.
 * Cascades OrderItem, OrderTimeline, Payment, DeliveryAssignment, VendorAssignment
 * and also removes any linked test reviews if present.
 */
const runOneTimeTestOrderCleanup = async () => {
  const alreadyDone = await prisma.setting.findUnique({
    where: { key: TEST_ORDER_CLEANUP_KEY },
  });
  if (alreadyDone) {
    return { skipped: true, reason: 'already_completed' };
  }

  const orders = await prisma.order.findMany({
    where: { orderNumber: { in: TEST_ORDER_NUMBERS_TO_DELETE } },
    select: { id: true, orderNumber: true },
  });

  const orderIds = orders.map((o) => o.id);
  let deletedOrders = 0;

  if (orderIds.length > 0) {
    // Clean up any test reviews tied to those test order IDs (if any exist)
    const linkedReviews = await prisma.review.findMany({
      where: { orderId: { in: orderIds } },
      select: { id: true, productId: true },
    });
    if (linkedReviews.length > 0) {
      const reviewIds = linkedReviews.map((r) => r.id);
      await prisma.review.deleteMany({ where: { id: { in: reviewIds } } });
      try {
        const { updateProductReviewStats } = require('./reviewDomainService');
        const uniqueProdIds = Array.from(new Set(linkedReviews.map((r) => r.productId).filter(Boolean)));
        for (const pid of uniqueProdIds) {
          await updateProductReviewStats(pid);
        }
      } catch (_) {}
    }

    const res = await prisma.order.deleteMany({
      where: { id: { in: orderIds } },
    });
    deletedOrders = res.count || 0;
    console.log(
      `✅ Deleted ${deletedOrders} test order(s): ${orders.map((o) => o.orderNumber).join(', ')}`
    );
  }

  await prisma.setting.upsert({
    where: { key: TEST_ORDER_CLEANUP_KEY },
    update: {
      data: {
        cleanedAt: new Date().toISOString(),
        orderNumbers: orders.map((o) => o.orderNumber),
        deletedOrders,
      },
    },
    create: {
      id: TEST_ORDER_CLEANUP_KEY,
      key: TEST_ORDER_CLEANUP_KEY,
      data: {
        cleanedAt: new Date().toISOString(),
        orderNumbers: orders.map((o) => o.orderNumber),
        deletedOrders,
      },
    },
  });

  return { deletedOrders, orderNumbers: orders.map((o) => o.orderNumber) };
};

module.exports = {
  runOneTimeProductRecovery,
  runOneTimeTestOrderCleanup,
  RECOVERED_PRODUCT_DATA,
};

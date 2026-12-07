const Product = require("../models/Product");
const Order = require("../models/Order");
const Review = require("../models/Review");
const ReviewImage = require("../models/ReviewImage");
const ReviewLike = require("../models/ReviewLike");
const ReviewReply = require("../models/ReviewReply");
const { slugify } = require("../utils/slugify");

const MAX_REVIEW_IMAGES = 6;

const sanitizeStringArray = (values, options = {}) => {
  const { maxItems = 10, maxLength = 240 } = options;

  if (!Array.isArray(values)) {
    return [];
  }

  return values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean)
    .slice(0, maxItems)
    .map((value) => value.slice(0, maxLength));
};

const sanitizeImageUrls = (values) =>
  sanitizeStringArray(values, {
    maxItems: MAX_REVIEW_IMAGES,
    maxLength: 2000,
  }).filter((url) => /^https?:\/\//i.test(url) || url.startsWith("/uploads/"));

const buildReviewPublicUrl = (product, orderId) => {
  let frontendUrl = (process.env.FRONTEND_URL || "https://sbflorist.in").replace(/\/$/, "");
  if (frontendUrl.includes("onrender.com")) {
    frontendUrl = "https://sbflorist.in";
  }
  const productSlug = slugify(product?.title || product?.name || "product");
  const query = orderId ? `?orderId=${orderId}` : "";

  return `${frontendUrl}/products/${product._id}/reviews/${productSlug}${query}`;
};

const getEligibleDeliveredOrders = async (userId, productId) => {
  const deliveredOrders = await Order.find({
    user: userId,
    status: "delivered",
    "items.product": productId,
  })
    .select("_id orderNumber status items createdAt shippingDetails.deliveryDate")
    .sort({ createdAt: -1 })
    .lean();

  if (!deliveredOrders.length) {
    return [];
  }

  const reviewedOrderIds = await Review.find({
    user: userId,
    product: productId,
    orderId: { $in: deliveredOrders.map((order) => order._id) },
  })
    .select("orderId status rating createdAt")
    .lean();

  const reviewMap = new Map(
    reviewedOrderIds.map((review) => [
      String(review.orderId),
      {
        reviewId: review._id,
        status: review.status,
        rating: review.rating,
        createdAt: review.createdAt,
      },
    ])
  );

  return deliveredOrders.map((order) => ({
    ...order,
    hasReview: reviewMap.has(String(order._id)),
    review: reviewMap.get(String(order._id)) || null,
  }));
};

const resolveEligibleReviewOrder = async ({ userId, productId, requestedOrderId }) => {
  const eligibleOrders = await getEligibleDeliveredOrders(userId, productId);

  if (!eligibleOrders.length) {
    return {
      eligibleOrders: [],
      selectedOrder: null,
      reason: "NO_DELIVERED_ORDER",
    };
  }

  if (requestedOrderId) {
    const requestedOrder = eligibleOrders.find(
      (order) => String(order._id) === String(requestedOrderId)
    );

    if (!requestedOrder) {
      return {
        eligibleOrders,
        selectedOrder: null,
        reason: "ORDER_NOT_ELIGIBLE",
      };
    }

    if (requestedOrder.hasReview) {
      return {
        eligibleOrders,
        selectedOrder: null,
        reason: "DUPLICATE_REVIEW",
      };
    }

    return {
      eligibleOrders,
      selectedOrder: requestedOrder,
      reason: null,
    };
  }

  const firstUnreviewedOrder = eligibleOrders.find((order) => !order.hasReview);

  return {
    eligibleOrders,
    selectedOrder: firstUnreviewedOrder || null,
    reason: firstUnreviewedOrder ? null : "DUPLICATE_REVIEW",
  };
};

const syncReviewImages = async ({ reviewId, productId, imageUrls, productTitle = "" }) => {
  await ReviewImage.deleteMany({ review: reviewId });

  if (!imageUrls.length) {
    await Review.findByIdAndUpdate(reviewId, {
      images: [],
      imageCount: 0,
    });
    return [];
  }

  const createdImages = await ReviewImage.insertMany(
    imageUrls.map((url, index) => ({
      review: reviewId,
      product: productId,
      url,
      alt: productTitle ? `${productTitle} review image ${index + 1}` : "",
      sortOrder: index,
    }))
  );

  await Review.findByIdAndUpdate(reviewId, {
    images: createdImages.map((image) => image.url),
    imageCount: createdImages.length,
  });

  return createdImages;
};

const buildReplyTree = (replies) => {
  const replyMap = new Map();
  const roots = [];

  replies.forEach((reply) => {
    const isAdmin = Boolean(reply.isAdminReply || reply.isOfficial);
    const messageText = reply.message || reply.replyText || "";
    if (!messageText) return;

    replyMap.set(String(reply._id || reply.id), {
      _id: reply._id || reply.id,
      review: reply.review || reply.reviewId,
      parentReply: reply.parentReply || null,
      message: messageText,
      authorRole: reply.authorRole || (isAdmin ? "admin" : "user"),
      authorName:
        reply.authorName ||
        reply.user?.name ||
        (isAdmin ? "Spring Blossoms Florist" : "Customer"),
      isAdminReply: isAdmin,
      createdAt: reply.createdAt,
      updatedAt: reply.updatedAt,
      user: reply.user
        ? {
            _id: reply.user._id || reply.user.id,
            name: reply.user.name,
            role: reply.user.role,
          }
        : null,
      children: [],
    });
  });

  replyMap.forEach((reply) => {
    if (reply.parentReply && replyMap.has(String(reply.parentReply))) {
      replyMap.get(String(reply.parentReply)).children.push(reply);
    } else {
      roots.push(reply);
    }
  });

  return roots;
};

const enrichReviews = async (reviews, viewerId = null) => {
  if (!reviews.length) {
    return [];
  }

  const reviewIds = reviews.map((review) => review._id || review.id);

  const [images, replies, viewerLikes] = await Promise.all([
    ReviewImage.find({ review: { $in: reviewIds } })
      .sort({ sortOrder: 1, createdAt: 1 })
      .lean(),
    ReviewReply.find({ review: { $in: reviewIds }, isVisible: true })
      .sort({ createdAt: 1 })
      .populate("user", "name role")
      .lean(),
    viewerId
      ? ReviewLike.find({ review: { $in: reviewIds }, user: viewerId }).select("review").lean()
      : Promise.resolve([]),
  ]);

  const replyUserIds = Array.from(
    new Set(
      replies
        .map((r) => r.userId || (typeof r.user === "string" ? r.user : r.user?._id || r.user?.id))
        .filter(Boolean)
        .map(String)
    )
  );
  const replyUserMap = new Map();
  if (replyUserIds.length > 0) {
    try {
      const prisma = require("../config/prisma");
      const users = await prisma.user.findMany({
        where: { id: { in: replyUserIds } },
        select: { id: true, name: true, role: true },
      });
      users.forEach((u) => replyUserMap.set(String(u.id), u));
    } catch (_) {}
  }

  const imageMap = new Map();
  images.forEach((image) => {
    const key = String(image.reviewId || image.review);
    const current = imageMap.get(key) || [];
    current.push({
      _id: image._id || image.id,
      url: image.url,
      publicId: image.publicId,
      alt: image.alt,
      sortOrder: image.sortOrder,
    });
    imageMap.set(key, current);
  });

  const replyMap = new Map();
  replies.forEach((reply) => {
    const key = String(reply.reviewId || reply.review);
    const matchedUser = reply.userId ? replyUserMap.get(String(reply.userId)) : null;
    const isAdmin = Boolean(
      reply.isOfficial ||
        reply.isAdminReply ||
        (matchedUser && ["admin", "vendor"].includes(matchedUser.role))
    );
    const normalizedReply = {
      ...(typeof reply.toObject === "function" ? reply.toObject() : reply),
      review: key,
      message: reply.message || reply.replyText || "",
      isAdminReply: isAdmin,
      authorRole: matchedUser?.role || (isAdmin ? "admin" : "user"),
      authorName: isAdmin
        ? "Spring Blossoms Florist"
        : matchedUser?.name || reply.authorName || "Customer",
      user: matchedUser
        ? { _id: matchedUser.id, name: matchedUser.name, role: matchedUser.role }
        : null,
    };
    const current = replyMap.get(key) || [];
    current.push(normalizedReply);
    replyMap.set(key, current);
  });

  const likedReviewIds = new Set(
    viewerLikes.map((like) => String(like.reviewId || like.review))
  );

  return reviews.map((review) => {
    const reviewObject = typeof review.toObject === "function" ? review.toObject() : { ...review };
    const reviewIdStr = String(reviewObject._id || reviewObject.id);
    const imageEntries = imageMap.get(reviewIdStr) || [];
    const replyEntries = [...(replyMap.get(reviewIdStr) || [])];

    // Fallback: if officialResponse JSON was saved directly on Review without a ReviewReply row
    const legacyResp = reviewObject.officialResponse || reviewObject.response;
    if (replyEntries.length === 0 && legacyResp && typeof legacyResp === "object" && legacyResp.text) {
      replyEntries.push({
        _id: `official_${reviewIdStr}`,
        review: reviewIdStr,
        message: legacyResp.text,
        isAdminReply: true,
        authorRole: "admin",
        authorName: "Spring Blossoms Florist",
        createdAt: legacyResp.respondedAt || reviewObject.updatedAt || reviewObject.createdAt,
        parentReply: null,
        user: null,
      });
    }

    const replyTree = buildReplyTree(replyEntries);
    const latestAdminReply = [...replyEntries]
      .reverse()
      .find((reply) => reply.isAdminReply || ["admin", "vendor"].includes(reply.authorRole));

    return {
      ...reviewObject,
      helpfulVotes: reviewObject.helpfulVotes || 0,
      totalVotes: reviewObject.totalVotes || 0,
      imageCount: reviewObject.imageCount ?? imageEntries.length,
      replyCount: reviewObject.replyCount ?? replyEntries.length,
      images: imageEntries.length ? imageEntries.map((image) => image.url) : (reviewObject.images || []),
      imageEntries,
      replies: replyTree,
      likedByViewer: likedReviewIds.has(reviewIdStr),
      response: latestAdminReply
        ? {
            text: latestAdminReply.message,
            respondedAt: latestAdminReply.createdAt,
            respondedBy: latestAdminReply.user
              ? {
                  _id: latestAdminReply.user._id,
                  name: latestAdminReply.user.name,
                  role: latestAdminReply.user.role,
                }
              : {
                  name: latestAdminReply.authorName || "Spring Blossoms Florist",
                  role: latestAdminReply.authorRole || "admin",
                },
          }
        : legacyResp || null,
    };
  });
};

const enrichSingleReview = async (review, viewerId = null) => {
  const [enriched] = await enrichReviews([review], viewerId);
  return enriched || null;
};

const deleteReviewRelations = async (reviewId) => {
  await Promise.all([
    ReviewReply.deleteMany({ review: reviewId }),
    ReviewImage.deleteMany({ review: reviewId }),
    ReviewLike.deleteMany({ review: reviewId }),
  ]);
};

const updateProductReviewStats = async (rawProductId) => {
  const productId =
    typeof rawProductId === "object" && rawProductId
      ? rawProductId._id || rawProductId.id
      : rawProductId;
  if (!productId) {
    return null;
  }

  const stats = await Review.getProductReviewStats(productId);

  await Product.findByIdAndUpdate(productId, {
    rating: stats.averageRating || 0,
    reviewCount: stats.totalReviews || 0,
    numReviews: stats.totalReviews || 0,
  });

  try {
    const prisma = require('../config/prisma');
    await prisma.product.update({
      where: { id: String(productId) },
      data: {
        rating: stats.averageRating || 0,
        reviewCount: stats.totalReviews || 0,
      }
    });
  } catch (err) {
    // Non-fatal if prisma direct update fails or already updated
  }

  return stats;
};

const getProductGalleryImages = async (productId, limit = 18) => {
  if (!productId) return [];
  const images = await ReviewImage.find({ product: String(productId), status: "approved" })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return images.map((image) => ({
    _id: image._id,
    url: image.url,
    alt: image.alt || "",
  }));
};

module.exports = {
  MAX_REVIEW_IMAGES,
  buildReviewPublicUrl,
  deleteReviewRelations,
  enrichReviews,
  enrichSingleReview,
  getEligibleDeliveredOrders,
  getProductGalleryImages,
  resolveEligibleReviewOrder,
  sanitizeImageUrls,
  sanitizeStringArray,
  syncReviewImages,
  updateProductReviewStats,
};

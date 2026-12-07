const prisma = require('../config/prisma');

class ReviewReplyDocument {
  constructor(data = {}) {
    Object.assign(this, data);
    this.id = data.id || data._id || `rev_rpl_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    this._id = this.id;
    this.reviewId = data.reviewId || (data.review ? (data.review.id || data.review._id || data.review) : null);
    this.review = this.reviewId;
    this.userId = data.userId || (data.user ? (data.user.id || data.user._id || data.user) : null);
    this.replyText = data.replyText || data.message || '';
    this.message = this.replyText;
    this.isOfficial = data.isOfficial !== undefined ? Boolean(data.isOfficial) : Boolean(data.isAdminReply);
    this.isAdminReply = this.isOfficial;
    this.authorRole = data.authorRole || (this.isOfficial ? 'admin' : 'user');
    this.authorName =
      data.authorName ||
      (typeof data.user === 'object' && data.user?.name) ||
      (this.isOfficial ? 'Spring Blossoms Florist' : 'Customer');
    this.parentReply = data.parentReply || null;
  }

  async save() {
    const saved = await prisma.reviewReply.upsert({
      where: { id: this.id },
      update: {
        replyText: this.replyText,
        isOfficial: this.isOfficial
      },
      create: {
        id: this.id,
        reviewId: String(this.reviewId),
        userId: this.userId ? String(this.userId) : null,
        replyText: this.replyText,
        isOfficial: this.isOfficial
      }
    });
    Object.assign(this, saved);
    this._id = saved.id;
    this.review = saved.reviewId;
    this.message = saved.replyText;
    this.isAdminReply = Boolean(saved.isOfficial);
    return this;
  }

  toObject() {
    return {
      ...this,
      _id: this._id,
      id: this.id,
      reviewId: this.reviewId,
      review: this.reviewId,
      userId: this.userId,
      replyText: this.replyText,
      message: this.replyText,
      isOfficial: this.isOfficial,
      isAdminReply: this.isOfficial,
      authorRole: this.authorRole,
      authorName: this.authorName,
      parentReply: this.parentReply || null,
    };
  }
}

class QueryChain {
  constructor(prismaQuery) { this.prismaQuery = prismaQuery; }
  sort() { return this; }
  skip() { return this; }
  limit() { return this; }
  lean() { return this; }
  select() { return this; }
  populate() { return this; }
  exec() { return this.then(r => r); }
  async then(resolve, reject) {
    try {
      const res = await this.prismaQuery;
      if (Array.isArray(res)) resolve(res.map(d => new ReviewReplyDocument(d)));
      else if (res) resolve(new ReviewReplyDocument(res));
      else resolve(null);
    } catch (err) { reject(err); }
  }
}

class ReviewReplyModel {
  static buildWhere(where = {}) {
    const filter = {};
    if (where.reviewId || where.review) {
      const r = where.reviewId || where.review;
      if (typeof r === 'object' && r !== null && r.$in && Array.isArray(r.$in)) {
        filter.reviewId = { in: r.$in.map(String) };
      } else {
        filter.reviewId = String(r);
      }
    }
    if (where.isAdminReply !== undefined || where.isOfficial !== undefined) {
      filter.isOfficial = Boolean(where.isOfficial !== undefined ? where.isOfficial : where.isAdminReply);
    }
    if (where.userId || where.user) {
      const u = where.userId || where.user;
      filter.userId = String(typeof u === 'object' && u ? (u.id || u._id) : u);
    }
    return filter;
  }

  static find(where = {}) {
    const filter = ReviewReplyModel.buildWhere(where);
    const query = prisma.reviewReply.findMany({ where: filter, orderBy: { createdAt: 'asc' } });
    return new QueryChain(query);
  }

  static findOne(where = {}) {
    const filter = ReviewReplyModel.buildWhere(where);
    if (where.id || where._id) filter.id = String(where.id || where._id);
    const query = prisma.reviewReply.findFirst({ where: filter });
    return new QueryChain(query);
  }

  static findById(id) {
    if (!id) return new QueryChain(Promise.resolve(null));
    const query = prisma.reviewReply.findUnique({ where: { id: String(id) } });
    return new QueryChain(query);
  }

  static async exists(where = {}) {
    const filter = ReviewReplyModel.buildWhere(where);
    const count = await prisma.reviewReply.count({ where: filter });
    return count > 0;
  }

  static async create(data) {
    const doc = new ReviewReplyDocument(data);
    await doc.save();
    return doc;
  }

  static async deleteMany(where = {}) {
    const filter = ReviewReplyModel.buildWhere(where);
    return await prisma.reviewReply.deleteMany({ where: filter });
  }

  static async countDocuments(where = {}) {
    const filter = ReviewReplyModel.buildWhere(where);
    return await prisma.reviewReply.count({ where: filter });
  }
}

module.exports = ReviewReplyModel;

const prisma = require('../config/prisma');
const bcrypt = require('bcryptjs');
const { normalizeEmail } = require('../utils/emailNormalizer');
const { unpackNotesAndAltPhone, packNotesAndAltPhone } = require('../data/serviceablePincodes');

class UserDocument {
  constructor(data) {
    Object.assign(this, data);
    this._id = data.id || data._id;
    this.cart = Array.isArray(data.cart)
      ? data.cart
      : Array.isArray(data.cartItems)
      ? data.cartItems.map(c => {
          const rawCust = c.customizations && typeof c.customizations === 'object' && !Array.isArray(c.customizations)
            ? c.customizations
            : {};
          const isAddon = Boolean(rawCust.isAddon || rawCust.productModel === 'AddonProduct');
          const resolvedProdId = isAddon && rawCust.addonId
            ? rawCust.addonId
            : (c.productId || (c.product ? c.product.id || c.product._id : null));
          const resolvedModel = rawCust.productModel || (isAddon ? 'AddonProduct' : 'Product');
          const restoredVariant = rawCust.__selectedVariant && typeof rawCust.__selectedVariant === 'object'
            ? rawCust.__selectedVariant
            : (c.variantId ? { id: c.variantId, label: c.variantId } : undefined);

          // Strip internal persistence metadata so user customizations round-trip cleanly
          const { productModel: _pm, addonId: _aid, isAddon: _ia, __selectedVariant: _sv, ...cleanCust } = rawCust;
          const normalizedCust = Object.keys(cleanCust).length > 0 ? cleanCust : undefined;
          const numericPrice = c.selectedPrice !== null && c.selectedPrice !== undefined ? Number(c.selectedPrice) : NaN;

          return {
            _id: c.id,
            id: c.id,
            productId: resolvedProdId,
            productModel: resolvedModel,
            product: c.product,
            quantity: Math.max(1, parseInt(c.quantity, 10) || 1),
            customizations: normalizedCust,
            customPrice: Number.isFinite(numericPrice) ? numericPrice : undefined,
            selectedVariant: restoredVariant
          };
        })
      : [];
    this.wishlist = Array.isArray(data.wishlist)
      ? data.wishlist
      : Array.isArray(data.wishlistItems)
      ? data.wishlistItems.map(w => ({
          _id: w.id,
          id: w.id,
          productId: w.productId || (w.product ? w.product.id || w.product._id : null),
          product: w.product,
          addedAt: w.createdAt
        }))
      : [];
    this.addresses = Array.isArray(data.addresses)
      ? data.addresses.map((a, idx) => {
          if (!a || typeof a !== 'object') return null;
          const rawName = (a.fullName || `${a.firstName || ''} ${a.lastName || ''}`).trim();
          const nameParts = rawName.split(/\s+/).filter(Boolean);
          const firstName = a.firstName || nameParts[0] || '';
          const lastName = a.lastName || nameParts.slice(1).join(' ') || '';
          const streetAddr = a.address || a.street || a.addressLine1 || a.formattedAddress || '';
          const apt = a.apartment || a.addressLine2 || '';
          const house = a.houseNo || '';
          const zip = a.zipCode || a.pincode || '';
          const { notes: cleanNotes, alternatePhone } = unpackNotesAndAltPhone(a.notes, a.alternatePhone);
          const instructions = a.deliveryInstructions || a.deliverySpecialInstructions || cleanNotes || '';
          const addrType = ['home', 'work', 'other'].includes(String(a.type || '').toLowerCase())
            ? String(a.type).toLowerCase()
            : 'home';

          return {
            id: String(a.id || a._id || `addr_${Date.now()}_${idx}`),
            firstName,
            lastName,
            fullName: rawName || `${firstName} ${lastName}`.trim(),
            address: streetAddr,
            street: streetAddr,
            addressLine1: streetAddr,
            apartment: apt,
            addressLine2: apt,
            houseNo: house,
            floor: a.floor || '',
            city: a.city || 'Hyderabad',
            state: a.state || 'Telangana',
            zipCode: zip,
            pincode: zip,
            country: a.country || 'India',
            phone: a.phone || '',
            alternatePhone,
            email: a.email || '',
            type: addrType,
            notes: cleanNotes,
            deliveryInstructions: instructions,
            deliverySpecialInstructions: a.deliverySpecialInstructions || instructions,
            deliveryOption: a.deliveryOption === 'gift' ? 'gift' : 'self',
            isDefault: !!a.isDefault,
            cardMessage: a.cardMessage || a.giftMessage || '',
            giftMessage: a.giftMessage || a.cardMessage || '',
            receiverFirstName: a.receiverFirstName || '',
            receiverLastName: a.receiverLastName || '',
            receiverEmail: a.receiverEmail || '',
            receiverPhone: a.receiverPhone || '',
            receiverAddress: a.receiverAddress || '',
            receiverApartment: a.receiverApartment || '',
            receiverCity: a.receiverCity || '',
            receiverState: a.receiverState || '',
            receiverZipCode: a.receiverZipCode || '',
            latitude: a.latitude ?? null,
            longitude: a.longitude ?? null,
            formattedAddress: a.formattedAddress || streetAddr,
            landmark: a.landmark || '',
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          };
        }).filter(Boolean).sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)))
      : [];
    this.login_history = [];
    this.permissions = [];
  }

  async matchPassword(enteredPassword) {
    if (!this.password || !enteredPassword) return false;
    return await bcrypt.compare(enteredPassword, this.password);
  }

  async updateLastActive() {
    const userId = this.id || this._id;
    if (!userId) return;
    try {
      const updated = await prisma.user.update({
        where: { id: userId },
        data: { lastActive: new Date() }
      });
      this.lastActive = updated.lastActive;
    } catch (err) {
      // Ignore background timestamp update error
    }
  }

  async deleteOne() {
    const userId = String(this.id || this._id);
    try {
      await prisma.$transaction([
        prisma.cartItem.deleteMany({ where: { userId } }),
        prisma.wishlistItem.deleteMany({ where: { userId } }),
        prisma.address.deleteMany({ where: { userId } }),
        prisma.loginHistory.deleteMany({ where: { userId } }),
        prisma.userPermission.deleteMany({ where: { userId } }),
        prisma.deviceToken.deleteMany({ where: { userId } }),
        prisma.notification.deleteMany({ where: { userId } }),
        prisma.reviewLike.deleteMany({ where: { userId } })
      ]);
      try { await prisma.vendor.deleteMany({ where: { userId } }); } catch (e) {}
      try { await prisma.review.deleteMany({ where: { userId } }); } catch (e) {}
      
      const deleted = await prisma.user.delete({ where: { id: userId } });
      return deleted;
    } catch (err) {
      console.error('Error in User.deleteOne:', err.message);
      return await prisma.user.delete({ where: { id: userId } }).catch(e => null);
    }
  }

  async save() {
    let pwd = this.password;
    if (pwd && pwd.length < 50 && !pwd.startsWith('$2a$') && !pwd.startsWith('$2b$')) {
      const salt = await bcrypt.genSalt(12);
      pwd = await bcrypt.hash(pwd, salt);
    }

    const userId = this.id || this._id;
    const updated = await prisma.user.upsert({
      where: { id: userId },
      update: {
        name: this.name,
        email: this.email ? normalizeEmail(this.email) : undefined,
        password: pwd,
        role: this.role,
        status: this.status,
        phone: this.phone,
        provider: this.provider,
        googleId: this.googleId,
        photoURL: this.photoURL
      },
      create: {
        id: userId || `usr_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        name: this.name || 'User',
        email: this.email ? normalizeEmail(this.email) : `user_${Date.now()}@example.com`,
        password: pwd || '',
        role: this.role || 'customer',
        status: this.status || 'active',
        phone: this.phone || null,
        provider: this.provider || 'local',
        googleId: this.googleId || null,
        photoURL: this.photoURL || null
      }
    });

    // Persist cart to PostgreSQL CartItem table
    if (Array.isArray(this.cart)) {
      try {
        await prisma.cartItem.deleteMany({ where: { userId } });
        const defaultProduct = await prisma.product.findFirst({ select: { id: true } });
        const fallbackProductId = defaultProduct ? defaultProduct.id : null;
        const usedCartIds = new Set();

        for (let idx = 0; idx < this.cart.length; idx++) {
          const item = this.cart[idx];
          if (!item || (!item.productId && !item.product)) continue;
          const prodId = String(item.productId || (item.product ? item.product.id || item.product._id : '')).trim();
          if (!prodId) continue;

          let validProdId = prodId;
          const isAddonItem = item.productModel === 'AddonProduct';
          const productExists = await prisma.product.findUnique({ where: { id: prodId }, select: { id: true } });

          if (!productExists) {
            validProdId = fallbackProductId || prodId;
          }

          if (!validProdId) continue;

          const rawCustObj =
            item.customizations && typeof item.customizations === 'object' && !Array.isArray(item.customizations)
              ? item.customizations
              : {};
          const { productModel: _pm, addonId: _aid, isAddon: _ia, __selectedVariant: _sv, ...cleanCustObj } = rawCustObj;

          const variantObj =
            item.selectedVariant && typeof item.selectedVariant === 'object'
              ? item.selectedVariant
              : typeof item.selectedVariant === 'string' && item.selectedVariant.trim()
              ? { id: item.selectedVariant.trim(), label: item.selectedVariant.trim() }
              : null;

          const variantIdVal = variantObj
            ? String(variantObj.id || variantObj.label || variantObj.title || '').trim() || null
            : null;

          const customizationsData = {
            ...cleanCustObj,
            productModel: item.productModel || (isAddonItem ? 'AddonProduct' : 'Product'),
            addonId: prodId,
            isAddon: isAddonItem || !productExists,
            ...(variantObj ? { __selectedVariant: variantObj } : {}),
          };

          const rawCustomPrice =
            item.customPrice !== undefined && item.customPrice !== null && item.customPrice !== ''
              ? Number(item.customPrice)
              : NaN;
          const safeSelectedPrice =
            Number.isFinite(rawCustomPrice) && rawCustomPrice >= 0 ? rawCustomPrice : undefined;

          const safeQuantity = Math.max(1, parseInt(item.quantity, 10) || 1);

          let cartItemId = String(item._id || item.id || '').trim();
          if (!cartItemId || usedCartIds.has(cartItemId)) {
            cartItemId = `cart_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
          }
          usedCartIds.add(cartItemId);

          try {
            await prisma.cartItem.create({
              data: {
                id: cartItemId,
                userId: userId,
                productId: validProdId,
                variantId: variantIdVal,
                quantity: safeQuantity,
                customizations: customizationsData,
                selectedPrice: safeSelectedPrice
              }
            });
          } catch (itemErr) {
            console.error('Error creating cart item in DB:', itemErr.message);
          }
        }
      } catch (cartErr) {
        console.error('Error persisting cart items in User.save:', cartErr.message);
      }
    }

    // Persist addresses to PostgreSQL Address table (preserving all columns)
    if (Array.isArray(this.addresses)) {
      try {
        await prisma.address.deleteMany({ where: { userId } });
        const hasAnyDefault = this.addresses.some((a) => a && a.isDefault);
        for (let idx = 0; idx < this.addresses.length; idx++) {
          const addr = this.addresses[idx];
          if (!addr) continue;
          const rawFullName = (addr.fullName || `${addr.firstName || ''} ${addr.lastName || ''}`).trim() || 'Customer';
          const parts = rawFullName.split(/\s+/).filter(Boolean);
          const fName = addr.firstName || parts[0] || '';
          const lName = addr.lastName || parts.slice(1).join(' ') || '';
          const streetVal = addr.address || addr.street || addr.addressLine1 || addr.formattedAddress || '';
          const aptVal = addr.apartment || addr.addressLine2 || '';
          const houseVal = addr.houseNo || '';
          const zipVal = addr.zipCode || addr.pincode || '';
          const addrType = ['home', 'work', 'other'].includes(String(addr.type || '').toLowerCase())
            ? String(addr.type).toLowerCase()
            : 'home';
          const packedNotes = packNotesAndAltPhone(addr.notes || '', addr.alternatePhone || '');
          const instructions = addr.deliveryInstructions || addr.deliverySpecialInstructions || '';

          await prisma.address.create({
            data: {
              id: String(addr.id || addr._id || `addr_${Date.now()}_${idx}_${Math.random().toString(36).substr(2, 5)}`),
              userId,
              fullName: rawFullName,
              firstName: fName,
              lastName: lName,
              email: addr.email || null,
              phone: addr.phone || null,
              street: streetVal,
              address: streetVal,
              addressLine1: streetVal,
              apartment: aptVal,
              addressLine2: aptVal,
              houseNo: houseVal,
              floor: addr.floor || null,
              city: addr.city || 'Hyderabad',
              state: addr.state || 'Telangana',
              pincode: zipVal,
              zipCode: zipVal,
              country: addr.country || 'India',
              landmark: addr.landmark || '',
              type: addrType,
              isDefault: hasAnyDefault ? !!addr.isDefault : idx === 0,
              deliveryOption: addr.deliveryOption === 'gift' ? 'gift' : 'self',
              deliveryInstructions: instructions || null,
              deliverySpecialInstructions: addr.deliverySpecialInstructions || instructions || null,
              notes: packedNotes || null,
              cardMessage: addr.cardMessage || addr.giftMessage || null,
              giftMessage: addr.giftMessage || addr.cardMessage || null,
              receiverFirstName: addr.receiverFirstName || null,
              receiverLastName: addr.receiverLastName || null,
              receiverEmail: addr.receiverEmail || null,
              receiverPhone: addr.receiverPhone || null,
              receiverAddress: addr.receiverAddress || null,
              receiverApartment: addr.receiverApartment || null,
              receiverCity: addr.receiverCity || null,
              receiverState: addr.receiverState || null,
              receiverZipCode: addr.receiverZipCode || null,
              latitude: typeof addr.latitude === 'number' ? addr.latitude : null,
              longitude: typeof addr.longitude === 'number' ? addr.longitude : null,
              formattedAddress: addr.formattedAddress || streetVal || null,
            }
          });
        }
      } catch (addrErr) {
        console.error('Error persisting addresses in User.save:', addrErr.message);
      }
    }
    if (Array.isArray(this.wishlist)) {
      try {
        await prisma.wishlistItem.deleteMany({ where: { userId } });
        for (const item of this.wishlist) {
          if (!item) continue;
          const prodId = String(item.productId || (item.product ? item.product.id || item.product._id : '') || item.id || item._id);
          if (!prodId) continue;

          const productExists = await prisma.product.findUnique({ where: { id: prodId }, select: { id: true } });
          if (!productExists) continue;

          try {
            await prisma.wishlistItem.create({
              data: {
                id: item._id || item.id || `wish_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
                userId: userId,
                productId: prodId
              }
            });
          } catch (itemErr) {
            console.error('Error creating wishlist item in DB:', itemErr.message);
          }
        }
      } catch (wishErr) {
        console.error('Error persisting wishlist items in User.save:', wishErr.message);
      }
    }

    Object.assign(this, updated);
    this._id = updated.id;
    return this;
  }

  toObject() {
    return {
      _id: this._id,
      id: this.id || this._id,
      name: this.name,
      email: this.email,
      role: this.role,
      status: this.status,
      phone: this.phone,
      provider: this.provider,
      googleId: this.googleId,
      photoURL: this.photoURL,
      addresses: this.addresses,
      vendor: this.vendor,
      cartItems: this.cartItems,
      wishlistItems: this.wishlistItems,
      login_history: this.login_history,
      permissions: this.permissions,
      cart: this.cart,
      wishlist: this.wishlist,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt
    };
  }
}

class UserQueryChain {
  constructor(prismaPromise) {
    this.prismaPromise = prismaPromise;
  }

  select(fields) {
    return this;
  }

  populate(relation) {
    return this;
  }

  sort(order) {
    return this;
  }

  skip(count) {
    return this;
  }

  limit(count) {
    return this;
  }

  lean() {
    return this;
  }

  exec() {
    return this.then(res => res);
  }

  async then(resolve, reject) {
    try {
      const res = await this.prismaPromise;
      if (Array.isArray(res)) {
        resolve(res.map(u => new UserDocument(u)));
      } else if (res) {
        resolve(new UserDocument(res));
      } else {
        resolve(null);
      }
    } catch (err) {
      reject(err);
    }
  }
}

function cleanUserWhere(where = {}) {
  const filter = {};
  if (!where || typeof where !== 'object') return filter;

  if (where.$or && Array.isArray(where.$or)) {
    const orConditions = where.$or.map(cond => cleanUserWhere(cond)).filter(c => Object.keys(c).length > 0);
    if (orConditions.length > 0) {
      filter.OR = orConditions;
    }
    return filter;
  }

  if (where.email) filter.email = normalizeEmail(where.email);
  if (where._id || where.id) filter.id = String(where._id || where.id);
  if (where.googleId) filter.googleId = String(where.googleId);

  if (where.role) {
    if (typeof where.role === 'string') {
      filter.role = where.role;
    } else if (typeof where.role === 'object' && where.role !== null) {
      if (where.role.$ne !== undefined) {
        filter.role = { not: where.role.$ne };
      } else if (where.role.$in && Array.isArray(where.role.$in)) {
        filter.role = { in: where.role.$in };
      } else if (where.role.$nin && Array.isArray(where.role.$nin)) {
        filter.role = { notIn: where.role.$nin };
      }
    }
  }

  if (where.status) {
    if (typeof where.status === 'string') {
      filter.status = where.status;
    } else if (typeof where.status === 'object' && where.status !== null) {
      if (where.status.$ne !== undefined) {
        filter.status = { not: where.status.$ne };
      } else if (where.status.$in && Array.isArray(where.status.$in)) {
        filter.status = { in: where.status.$in };
      } else if (where.status.$nin && Array.isArray(where.status.$nin)) {
        filter.status = { notIn: where.status.$nin };
      }
    }
  }

  if (where.assigned_store) {
    filter.assigned_store = String(where.assigned_store);
  }

  if (where.assigned_zone) {
    filter.assigned_zone = String(where.assigned_zone);
  }

  if (where.lastActive && typeof where.lastActive === 'object') {
    filter.lastActive = {};
    if (where.lastActive.$gte) filter.lastActive.gte = new Date(where.lastActive.$gte);
    if (where.lastActive.$lte) filter.lastActive.lte = new Date(where.lastActive.$lte);
    if (where.lastActive.$gt) filter.lastActive.gt = new Date(where.lastActive.$gt);
    if (where.lastActive.$lt) filter.lastActive.lt = new Date(where.lastActive.$lt);
  }

  return filter;
}

class UserModel {
  static findOne(where = {}) {
    const filter = cleanUserWhere(where);

    const promise = prisma.user.findFirst({
      where: filter,
      include: {
        addresses: true,
        vendor: true,
        cartItems: { include: { product: { include: { images: true } } } },
        wishlistItems: { include: { product: { include: { images: true } } } }
      }
    });
    return new UserQueryChain(promise);
  }

  static findById(id) {
    if (!id) return new UserQueryChain(Promise.resolve(null));
    const promise = prisma.user.findUnique({
      where: { id: String(id) },
      include: {
        addresses: true,
        vendor: true,
        cartItems: { include: { product: { include: { images: true } } } },
        wishlistItems: { include: { product: { include: { images: true } } } }
      }
    });
    return new UserQueryChain(promise);
  }

  static find(where = {}) {
    const filter = cleanUserWhere(where);

    const promise = prisma.user.findMany({
      where: filter,
      orderBy: { createdAt: 'desc' },
      include: {
        addresses: true,
        vendor: true,
        cartItems: { include: { product: { include: { images: true } } } },
        wishlistItems: { include: { product: { include: { images: true } } } }
      }
    });
    return new UserQueryChain(promise);
  }

  static async aggregate(pipeline) {
    if (pipeline && Array.isArray(pipeline)) {
      const unwindStage = pipeline.find(p => p && p.$unwind);
      if (unwindStage && (unwindStage.$unwind === '$wishlist' || unwindStage.$unwind === 'wishlist')) {
        const count = await prisma.wishlistItem.count();
        return [{ _id: null, count }];
      }
    }

    const users = await prisma.user.findMany();
    if (pipeline && Array.isArray(pipeline)) {
      const groupStage = pipeline.find(p => p.$group);
      if (groupStage && groupStage.$group) {
        const idField = groupStage.$group._id;
        
        if (typeof idField === 'object' && idField && idField.year) {
          const salesMap = {};
          users.forEach(u => {
            const d = new Date(u.createdAt);
            const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
            if (!salesMap[key]) {
              salesMap[key] = {
                _id: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() },
                users: 0
              };
            }
            salesMap[key].users += 1;
          });
          return Object.values(salesMap);
        }

        if (idField === '$role') {
          const roleMap = {};
          users.forEach(u => {
            const r = u.role || 'customer';
            roleMap[r] = (roleMap[r] || 0) + 1;
          });
          return Object.keys(roleMap).map(r => ({ _id: r, count: roleMap[r] }));
        }
      }
    }
    return [{ _id: null, count: users.length }];
  }

  static async create(data) {
    let password = data.password;
    if (password && password.length < 50 && !password.startsWith('$2a$') && !password.startsWith('$2b$')) {
      const salt = await bcrypt.genSalt(12);
      password = await bcrypt.hash(password, salt);
    }

    const created = await prisma.user.create({
      data: {
        id: data.id || data._id || `usr_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        name: data.name,
        email: normalizeEmail(data.email),
        password,
        role: data.role || 'customer',
        status: data.status || 'active',
        phone: data.phone || null,
        provider: data.provider || 'local',
        googleId: data.googleId || null,
        photoURL: data.photoURL || null
      }
    });

    return new UserDocument(created);
  }

  static async findByIdAndUpdate(id, update, options = {}) {
    const dataToUpdate = update.$set ? { ...update.$set } : { ...update };
    if (dataToUpdate && dataToUpdate.email) {
      dataToUpdate.email = normalizeEmail(dataToUpdate.email);
    }
    try {
      const updated = await prisma.user.update({
        where: { id: String(id) },
        data: dataToUpdate
      });
      return new UserDocument(updated);
    } catch (e) {
      return null;
    }
  }

  static async findByIdAndDelete(id) {
    if (!id) return null;
    try {
      const user = await UserModel.findById(id);
      if (!user) return null;
      await user.deleteOne();
      return user;
    } catch (e) {
      console.error('Error in UserModel.findByIdAndDelete:', e.message);
      return null;
    }
  }

  static async countDocuments(where = {}) {
    const filter = cleanUserWhere(where);
    return await prisma.user.count({ where: filter });
  }

  static populate() {
    return this;
  }
}

module.exports = UserModel;

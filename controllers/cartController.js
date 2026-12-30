const User = require('../models/User');
const Product = require('../models/Product');
const AddonProduct = require('../models/AddonProduct');
const ValentineSettings = require('../models/ValentineSettings');
const { logActivity } = require('../utils/activityLogger');

const sanitizeCustomizations = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const cleaned = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'productModel' || k === 'addonId' || k === 'isAddon' || k === '__selectedVariant') continue;
    if (v !== undefined && v !== null && v !== '') {
      cleaned[k] = v;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
};

const normalizeVariant = (raw) => {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? { label: trimmed } : undefined;
  }
  if (typeof raw !== 'object') return undefined;
  const label = String(raw.label || raw.title || raw.name || raw.size || '').trim();
  const id = raw.id || raw._id ? String(raw.id || raw._id).trim() : undefined;
  const priceNum = Number(raw.price);
  const stockNum = Number(raw.stock);
  if (!label && !id) return undefined;
  return {
    ...(id ? { id } : {}),
    ...(label ? { label } : {}),
    ...(Number.isFinite(priceNum) && priceNum >= 0 ? { price: priceNum } : {}),
    ...(Number.isFinite(stockNum) ? { stock: stockNum } : {}),
  };
};

const canonicalJson = (val) => {
  if (val === undefined || val === null) return 'null';
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(',')}]`;
  if (typeof val === 'object') {
    const keys = Object.keys(val).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(val[k])}`).join(',')}}`;
  }
  return JSON.stringify(val);
};

const mapCartItemsAsync = async (userWithCart) => {
  const rawCart = Array.isArray(userWithCart.cart) ? userWithCart.cart : [];
  const valentineSettings = await ValentineSettings.getSettings();
  const isValentineModeActive = Boolean(valentineSettings?.enabled);
  const results = [];

  for (const item of rawCart) {
    if (!item || !item.productId) continue;
    const isAddon = item.productModel === 'AddonProduct';
    
    let prod = item.productId;
    if (typeof prod === 'string' || typeof prod === 'number') {
      if (isAddon) {
        prod = await AddonProduct.findById(item.productId);
      } else {
        prod = await Product.findById(item.productId);
      }
    }

    if (!prod) continue;

    let price = item.customPrice !== undefined ? item.customPrice : (prod.price || 0);
    let originalPrice = prod.price || 0;
    let discount = prod.discount || 0;

    if (isAddon) {
      const hasDiscount = prod.discountedPrice && prod.discountedPrice > 0 && prod.discountedPrice < prod.price;
      price = hasDiscount ? prod.discountedPrice : prod.price;
      originalPrice = prod.price;
      discount = hasDiscount ? Math.round(((prod.price - prod.discountedPrice) / prod.price) * 100) : 0;
    } else {
      // Resolve variant base price if item has a selected variant
      let variantBasePrice = prod.price || 0;
      let variantComparePrice = null;
      if (item.selectedVariant) {
        if (typeof item.selectedVariant.price === 'number' && Number.isFinite(item.selectedVariant.price) && item.selectedVariant.price > 0) {
          variantBasePrice = item.selectedVariant.price;
        } else {
          const variantLabel = item.selectedVariant.label || item.selectedVariant.title;
          if (variantLabel && Array.isArray(prod.priceVariants)) {
            const matchV = prod.priceVariants.find(v => (v.label || v.name || v.size) === variantLabel);
            if (matchV && matchV.price) {
              variantBasePrice = Number(matchV.price);
              if (matchV.comparePrice) variantComparePrice = Number(matchV.comparePrice);
            }
          }
        }
      }

      originalPrice = variantComparePrice || variantBasePrice;
      const hasDirectDiscount = (prod.discountType === 'direct' || prod.discountType === 'fixed') && prod.discountPrice && prod.discountPrice > 0 && prod.discountPrice < prod.price;

      const hasValidCustomPrice =
        item.customPrice !== undefined &&
        item.customPrice !== null &&
        Number.isFinite(Number(item.customPrice)) &&
        Number(item.customPrice) >= 0;

      if (hasValidCustomPrice) {
        price = Number(item.customPrice);
      } else if (hasDirectDiscount) {
        if (item.selectedVariant && prod.price > 0 && Math.abs(variantBasePrice - prod.price) > 0.01) {
          const directRatio = prod.discountPrice / prod.price;
          price = Math.round(variantBasePrice * directRatio);
        } else {
          price = prod.discountPrice;
        }
      } else if (prod.discount > 0) {
        price = Math.round(variantBasePrice * (1 - prod.discount / 100));
      } else {
        price = variantBasePrice;
      }

      if (originalPrice > 0 && price > 0 && price < originalPrice) {
        discount = Math.round(((originalPrice - price) / originalPrice) * 100);
      } else if (prod.discount > 0) {
        discount = prod.discount;
      } else {
        discount = 0;
      }
    }

    results.push({
      _id: item._id || item.id || prod._id,
      id: item._id || item.id || prod._id,
      productId: prod._id || prod.id,
      productModel: item.productModel || 'Product',
      title: (item.customizations && item.customizations.title) || prod.title || prod.name || 'Product',
      name: (item.customizations && item.customizations.title) || prod.title || prod.name || 'Product',
      price: price,
      originalPrice: originalPrice,
      images: (item.customizations && item.customizations.images) || prod.images || (prod.image ? [prod.image] : []),
      discount: discount,
      category: prod.category || '',
      description: prod.description || '',
      careInstructions: prod.careInstructions || [],
      isNewArrival: Boolean(typeof prod.isNew === 'boolean' ? prod.isNew : prod.isNewArrival),
      isFeatured: Boolean(prod.isFeatured),
      customizations: item.customizations,
      selectedVariant: item.selectedVariant,
      quantity: item.quantity || 1,
      addedAt: item.addedAt || new Date(),
      productType: isValentineModeActive ? (prod.productType || 'regular') : 'regular',
      isValentineProduct: Boolean(isValentineModeActive && (prod.isValentineProduct || prod.productType === 'valentine' || prod.showInValentineShop)),
      sameDay: prod.sameDay !== undefined ? prod.sameDay : true,
    });
  }

  return results;
};

// @desc    Get user's cart
// @route   GET /api/cart
// @access  Private
const getCart = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const cartItems = await mapCartItemsAsync(user);

    res.json({
      success: true,
      cart: cartItems,
      itemCount: cartItems.length
    });
  } catch (error) {
    console.error('Error getting cart:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

const addToCart = async (req, res) => {
  try {
    const {
      productId,
      quantity: rawQuantity = 1,
      customizations: rawCustomizations,
      customPrice: rawCustomPrice,
      selectedVariant: rawSelectedVariant,
      productModel = 'Product'
    } = req.body || {};

    if (!productId || typeof productId !== 'string' && typeof productId !== 'number') {
      return res.status(400).json({ message: 'Product ID is required' });
    }

    const quantity = Math.max(1, Math.min(99, parseInt(rawQuantity, 10) || 1));
    const customizations = sanitizeCustomizations(rawCustomizations);
    const selectedVariant = normalizeVariant(rawSelectedVariant);
    const parsedCustomPrice =
      rawCustomPrice !== undefined && rawCustomPrice !== null && rawCustomPrice !== ''
        ? Number(rawCustomPrice)
        : NaN;
    const customPrice =
      Number.isFinite(parsedCustomPrice) && parsedCustomPrice >= 0 ? parsedCustomPrice : undefined;

    let resolvedProductId = String(productId).trim();
    
    if (typeof productId === 'string' && productId.startsWith('valentine-gift-')) {
      // Find or create the template product
      let templateProduct = await Product.findOne({ title: 'Custom Valentine Gift Box' });
      if (!templateProduct) {
        const adminUser = await User.findOne({ role: 'admin' });
        const ownerId = adminUser ? adminUser._id : req.user._id;
        templateProduct = await Product.create({
          user: ownerId,
          title: 'Custom Valentine Gift Box',
          price: 0,
          category: 'Valentine',
          description: 'Custom Valentine Gift Box containing selected items',
          images: ['/images/valentine-gift-box.jpg'],
          productType: 'valentine',
          isValentineProduct: true,
          hidden: true,
          countInStock: 99999
        });
      }
      resolvedProductId = templateProduct._id;
    }

    // Validate product exists and is not hidden
    let product;
    if (productModel === 'AddonProduct') {
      product = await AddonProduct.findById(resolvedProductId);
    } else {
      product = await Product.findById(resolvedProductId);
    }

    if (!product) {
      return res.status(404).json({ message: 'Product not found' });
    }
    
    if (productModel !== 'AddonProduct' && product.hidden && product.title !== 'Custom Valentine Gift Box') {
      return res.status(404).json({ message: 'Product not found' });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const valentineSettings = await ValentineSettings.getSettings();
    const isValentineModeActive = Boolean(valentineSettings?.enabled);

    // Check mixed cart conflicts (prevent regular and valentine products together while Valentine mode is active)
    if (isValentineModeActive) {
      let cartHasValentine = false;
      let cartHasRegular = false;
      for (const item of user.cart) {
        if (item.productId) {
          let cartProd;
          if (item.productModel === 'AddonProduct') {
            cartProd = await AddonProduct.findById(item.productId);
          } else {
            cartProd = await Product.findById(item.productId);
          }
          if (cartProd) {
            if (cartProd.productType === 'valentine' || cartProd.isValentineProduct || cartProd.showInValentineShop) {
              cartHasValentine = true;
            } else {
              cartHasRegular = true;
            }
          }
        }
      }

      const isIncomingValentine = product.productType === 'valentine' || product.isValentineProduct || product.showInValentineShop;
      if ((isIncomingValentine && cartHasRegular) || (!isIncomingValentine && cartHasValentine)) {
        return res.status(400).json({
          success: false,
          code: 'MIXED_CART_CONFLICT',
          message: "Valentine Special products and Regular products cannot be checked out together because they follow different delivery schedules."
        });
      }
    }

    // Check if item already exists in cart (using canonical comparison on cleaned fields)
    const incomingCustKey = canonicalJson(customizations);
    const incomingVariantKey = canonicalJson(selectedVariant);
    const existingItemIndex = user.cart.findIndex(
      item =>
        String(item.productId) === String(resolvedProductId) &&
        (item.productModel || 'Product') === productModel &&
        canonicalJson(sanitizeCustomizations(item.customizations)) === incomingCustKey &&
        canonicalJson(normalizeVariant(item.selectedVariant)) === incomingVariantKey
    );

    if (existingItemIndex > -1) {
      user.cart[existingItemIndex].quantity =
        Math.max(1, parseInt(user.cart[existingItemIndex].quantity, 10) || 1) + quantity;
      if (customPrice !== undefined) {
        user.cart[existingItemIndex].customPrice = customPrice;
      }
    } else {
      user.cart.push({
        productId: resolvedProductId,
        productModel,
        quantity,
        addedAt: new Date(),
        customizations,
        customPrice,
        selectedVariant
      });
    }

    await user.save();

    const updatedUser = await User.findById(req.user._id);
    const cartItems = await mapCartItemsAsync(updatedUser);

    res.json({
      success: true,
      message: 'Item added to cart successfully',
      cart: cartItems,
      itemCount: cartItems.length
    });

    logActivity({
      req,
      actionType: 'Add to Cart',
      method: 'POST',
      status: 'Success',
      metadata: {
        productId: resolvedProductId,
        quantity,
      },
    }).catch((logErr) => {
      console.warn('Non-blocking addToCart activity log error:', logErr?.message || logErr);
    });
  } catch (error) {
    console.error('Error adding to cart:', error);
    if (!res.headersSent) {
      res.status(500).json({ message: 'Server error' });
    }
  }
};

// @desc    Update cart item quantity
// @route   PUT /api/cart/:productId
// @access  Private
const updateCartItem = async (req, res) => {
  try {
    const { productId } = req.params;
    const { quantity, customizations, customPrice } = req.body;

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    let itemIndex = user.cart.findIndex(item => String(item._id || item.id) === productId);
    if (itemIndex === -1) {
      itemIndex = user.cart.findIndex(item => String(item.productId) === productId);
    }

    if (itemIndex === -1) {
      return res.status(404).json({ message: 'Item not found in cart' });
    }

    if (quantity !== undefined) {
      if (quantity < 1) {
        return res.status(400).json({ message: 'Valid quantity is required' });
      }
      user.cart[itemIndex].quantity = quantity;
    }
    
    if (customizations !== undefined) {
      user.cart[itemIndex].customizations = customizations;
    }
    
    if (customPrice !== undefined) {
      user.cart[itemIndex].customPrice = customPrice;
    }
    
    await user.save();

    const updatedUser = await User.findById(req.user._id);
    const cartItems = await mapCartItemsAsync(updatedUser);

    res.json({
      success: true,
      message: 'Cart item updated successfully',
      cart: cartItems,
      itemCount: cartItems.length
    });
  } catch (error) {
    console.error('Error updating cart item:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Remove item from cart
// @route   DELETE /api/cart/:productId
// @access  Private
const removeFromCart = async (req, res) => {
  try {
    const { productId } = req.params;

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const hasLineItemId = user.cart.some(item => String(item._id || item.id) === productId);

    if (hasLineItemId) {
      user.cart = user.cart.filter(item => String(item._id || item.id) !== productId);
    } else {
      user.cart = user.cart.filter(item => String(item.productId) !== productId);
    }

    await user.save();

    const updatedUser = await User.findById(req.user._id);
    const cartItems = await mapCartItemsAsync(updatedUser);

    res.json({
      success: true,
      message: 'Item removed from cart successfully',
      cart: cartItems,
      itemCount: cartItems.length
    });
  } catch (error) {
    console.error('Error removing from cart:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Clear user's cart
// @route   DELETE /api/cart
// @access  Private
const clearCart = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.cart = [];
    await user.save();

    res.json({
      success: true,
      message: 'Cart cleared successfully',
      cart: [],
      itemCount: 0
    });

    await logActivity({
      req,
      actionType: 'Remove from Cart',
      method: 'DELETE',
      status: 'Success',
      metadata: {
        clearedAll: true,
      },
    });
  } catch (error) {
    console.error('Error clearing cart:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getCart,
  addToCart,
  updateCartItem,
  removeFromCart,
  clearCart,
  mapCartItemsAsync
}; 

import { Router } from 'express';
import { broadcastRestaurantEvent, supabaseAdmin } from '../config/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import { publicOrderLimiter } from '../middleware/rateLimiter.js';
import { mapOrderRow, type RawOrderRow } from '../services/orderMapper.js';
import {
  LoyaltyCheckCouponsSchema,
  LoyaltyConfirmPhoneSchema,
  LoyaltySendOtpSchema,
  LoyaltyVerifyOtpSchema,
  PlaceQrOrderSchema,
  VerifyGpsLocationSchema,
  WaiterRequestSchema,
} from '../validators/schemas.js';

export const publicRouter = Router();

async function resolveVerifiedQrSession(
  token: string,
  queryRestaurant?: string,
  queryTableId?: string,
) {
  const { data, error } = await supabaseAdmin
    .from('qr_sessions')
    .select(
      `
      id,
      token,
      is_active,
      expires_at,
      scan_count,
      restaurant_id,
      table_id,
      tables!inner (
        id,
        table_number,
        label,
        capacity,
        zone,
        occupancy_status,
        is_active
      ),
      restaurants!inner (
        id,
        slug,
        name,
        brand_subtitle,
        tagline,
        address,
        phone,
        email,
        opening_hours,
        logo_url,
        is_active
      )
    `,
    )
    .eq('token', token)
    .maybeSingle();

  if (error || !data) {
    throw new HttpError(
      404,
      'Please scan the QR code placed on your restaurant table or ask the staff for assistance.',
      'INVALID_QR',
    );
  }

  const session = data as unknown as {
    id: string;
    token: string;
    is_active: boolean;
    expires_at: string | null;
    scan_count: number;
    restaurant_id: string;
    table_id: string;
    tables: {
      id: string;
      table_number: number;
      label: string;
      capacity: number;
      zone: string;
      occupancy_status: string;
      is_active: boolean;
    };
    restaurants: {
      id: string;
      slug: string;
      name: string;
      brand_subtitle: string;
      tagline: string;
      address: string;
      phone: string;
      email: string;
      opening_hours: string;
      logo_url: string | null;
      is_active: boolean;
    };
  };

  if (
    !session.is_active ||
    (session.expires_at && new Date(session.expires_at).getTime() < Date.now())
  ) {
    throw new HttpError(
      410,
      'Please scan the QR code placed on your restaurant table or ask the staff for assistance.',
      'INVALID_QR',
    );
  }

  // Prevent tampering with ?r= or ?t= query parameters
  if (
    queryRestaurant &&
    queryRestaurant !== session.restaurants.slug &&
    queryRestaurant !== session.restaurants.id
  ) {
    throw new HttpError(
      404,
      'Please scan the QR code placed on your restaurant table or ask the staff for assistance.',
      'INVALID_QR',
    );
  }

  if (queryTableId && queryTableId !== session.tables.id) {
    throw new HttpError(
      404,
      'Please scan the QR code placed on your restaurant table or ask the staff for assistance.',
      'INVALID_QR',
    );
  }

  if (!session.restaurants.is_active || !session.tables.is_active) {
    throw new HttpError(
      403,
      'This table is currently unavailable. Please contact restaurant staff.',
      'TABLE_UNAVAILABLE',
    );
  }

  return session;
}

const ORDER_SELECT = `
  id,
  restaurant_id,
  table_id,
  table_number,
  qr_session_id,
  order_number,
  customer_name,
  order_type,
  status,
  priority,
  subtotal,
  tax_amount,
  service_charge_amount,
  discount_amount,
  coupon_code,
  total,
  payment_method,
  payment_status,
  estimated_minutes,
  kitchen_note,
  cancellation_reason,
  created_at,
  updated_at,
  tables ( table_number, label ),
  qr_sessions ( token ),
  order_items (
    id,
    menu_item_id,
    item_name,
    quantity,
    unit_price,
    selected_customizations,
    special_instructions,
    is_prepared
  ),
  order_status_history (
    id,
    from_status,
    to_status,
    note,
    created_at
  )
`;

/**
 * GET /api/public/qr/:token
 * Resolves QR token -> Restaurant + Settings + Table + Menu + Table Orders
 */
publicRouter.get('/qr/:token', async (req, res, next) => {
  try {
    const queryRestaurant = typeof req.query.r === 'string' ? req.query.r : undefined;
    const queryTableId = typeof req.query.t === 'string' ? req.query.t : undefined;
    const session = await resolveVerifiedQrSession(
      req.params.token,
      queryRestaurant,
      queryTableId,
    );

    // Record scan activity non-blockingly
    void supabaseAdmin
      .from('qr_sessions')
      .update({
        last_scanned_at: new Date().toISOString(),
        scan_count: session.scan_count + 1,
      })
      .eq('id', session.id)
      .then(
        () => {},
        () => {},
      );

    const [settingsRes, categoriesRes, itemsRes, ordersRes] = await Promise.all([
      supabaseAdmin
        .from('restaurant_settings')
        .select('tax_rate_percent, service_charge_percent, currency_symbol, gst_number, wifi_password')
        .eq('restaurant_id', session.restaurant_id)
        .single(),
      supabaseAdmin
        .from('menu_categories')
        .select('id, name, sort_order, is_active')
        .eq('restaurant_id', session.restaurant_id)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabaseAdmin
        .from('menu_items')
        .select(
          `
          id,
          name,
          description,
          price,
          image_url,
          is_bestseller,
          is_recommended,
          is_special_offer,
          offer_label,
          is_veg,
          prep_time_minutes,
          is_available,
          calories,
          customizations,
          menu_categories!inner ( name )
        `,
        )
        .eq('restaurant_id', session.restaurant_id)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('orders')
        .select(ORDER_SELECT)
        .eq('restaurant_id', session.restaurant_id)
        .eq('table_id', session.table_id)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    if (settingsRes.error) throw settingsRes.error;
    if (categoriesRes.error) throw categoriesRes.error;
    if (itemsRes.error) throw itemsRes.error;
    if (ordersRes.error) throw ordersRes.error;

    const menuItems = (itemsRes.data ?? []).map((row) => {
      const r = row as unknown as {
        id: string;
        name: string;
        description: string;
        price: number | string;
        image_url: string;
        is_bestseller: boolean;
        is_recommended: boolean;
        is_special_offer: boolean;
        offer_label: string | null;
        is_veg: boolean;
        prep_time_minutes: number;
        is_available: boolean;
        calories: number | null;
        customizations: Array<{ id: string; label: string; priceDelta: number }>;
        menu_categories: { name: string };
      };
      return {
        id: r.id,
        name: r.name,
        category: r.menu_categories.name,
        description: r.description,
        price: Number(r.price),
        image: r.image_url,
        isBestseller: r.is_bestseller,
        isRecommended: r.is_recommended,
        isSpecialOffer: r.is_special_offer,
        offerLabel: r.offer_label ?? undefined,
        isVeg: r.is_veg,
        prepTimeMinutes: r.prep_time_minutes,
        available: r.is_available,
        calories: r.calories ?? undefined,
        customizations: Array.isArray(r.customizations) ? r.customizations : [],
      };
    });

    res.json({
      restaurant: {
        id: session.restaurants.id,
        slug: session.restaurants.slug,
        name: session.restaurants.name,
        brandSubtitle: session.restaurants.brand_subtitle,
        tagline: session.restaurants.tagline,
        address: session.restaurants.address,
        phone: session.restaurants.phone,
        email: session.restaurants.email,
        openingHours: session.restaurants.opening_hours,
        logoUrl: session.restaurants.logo_url,
      },
      settings: {
        restaurantId: session.restaurants.slug,
        restaurantUuid: session.restaurants.id,
        name: session.restaurants.name,
        brandSubtitle: session.restaurants.brand_subtitle,
        tagline: session.restaurants.tagline,
        address: session.restaurants.address,
        phone: session.restaurants.phone,
        email: session.restaurants.email,
        openingHours: session.restaurants.opening_hours,
        taxRatePercent: Number(settingsRes.data.tax_rate_percent),
        serviceChargePercent: Number(settingsRes.data.service_charge_percent),
        currencySymbol: settingsRes.data.currency_symbol,
        gstNumber: settingsRes.data.gst_number,
        wifiPassword: settingsRes.data.wifi_password,
      },
      table: {
        id: session.tables.id,
        restaurantId: session.restaurants.slug,
        number: session.tables.table_number,
        token: session.token,
        label: session.tables.label,
        capacity: session.tables.capacity,
        zone: session.tables.zone,
        status: session.tables.occupancy_status,
        isActive: session.tables.is_active,
        qrSessionId: session.id,
      },
      categories: (categoriesRes.data ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        sortOrder: c.sort_order,
      })),
      menuItems,
      orders: ((ordersRes.data ?? []) as unknown as RawOrderRow[]).map(mapOrderRow),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/orders/:token
 * Returns live orders strictly for the validated QR table session.
 */
publicRouter.get('/orders/:token', async (req, res, next) => {
  try {
    const session = await resolveVerifiedQrSession(req.params.token);
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select(ORDER_SELECT)
      .eq('restaurant_id', session.restaurant_id)
      .eq('table_id', session.table_id)
      .order('created_at', { ascending: false })
      .limit(25);

    if (error) throw error;
    res.json({
      orders: ((data ?? []) as unknown as RawOrderRow[]).map(mapOrderRow),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/loyalty/confirm-phone
 * Confirms customer mobile number without generating an OTP and returns
 * a DB-backed verification token plus eligible loyalty coupons.
 */
publicRouter.post('/loyalty/confirm-phone', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = LoyaltyConfirmPhoneSchema.parse(req.body);
    const { data, error } = await supabaseAdmin.rpc('confirm_loyalty_phone', {
      p_qr_token: body.qrToken,
      p_phone: body.phone,
      p_subtotal: body.subtotal,
    });
    if (error) {
      throw new Error(error.message);
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/loyalty/send-otp
 * Generates a salted, server-hashed 6-digit OTP for verifying customer mobile ownership.
 */
publicRouter.post('/loyalty/send-otp', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = LoyaltySendOtpSchema.parse(req.body);
    const hasSmsGateway = Boolean(process.env.SMS_WEBHOOK_URL?.trim());
    const { data, error } = await supabaseAdmin.rpc('request_loyalty_phone_otp', {
      p_qr_token: body.qrToken,
      p_phone: body.phone,
      p_return_preview: true,
    });
    if (error) {
      throw new Error(error.message);
    }

    const challenge = data as {
      challengeId: string;
      normalizedPhone: string;
      expiresAt: string;
      deliveryChannel: 'sms' | 'in_app_otp';
      otpPreview?: string | null;
    };

    if (hasSmsGateway && process.env.SMS_WEBHOOK_URL && challenge.otpPreview) {
      await fetch(process.env.SMS_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: challenge.normalizedPhone,
          otp: challenge.otpPreview,
          challengeId: challenge.challengeId,
        }),
      });
    }

    res.json({
      challengeId: challenge.challengeId,
      normalizedPhone: challenge.normalizedPhone,
      expiresAt: challenge.expiresAt,
      deliveryChannel: challenge.deliveryChannel,
      otpPreview: hasSmsGateway ? undefined : (challenge.otpPreview ?? undefined),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/loyalty/verify-otp
 * Verifies OTP and returns a DB-backed phone verification token plus eligible loyalty coupons.
 */
publicRouter.post('/loyalty/verify-otp', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = LoyaltyVerifyOtpSchema.parse(req.body);
    const { data: verifyData, error: verifyErr } = await supabaseAdmin.rpc(
      'verify_loyalty_phone_otp',
      {
        p_qr_token: body.qrToken,
        p_phone: body.phone,
        p_otp: body.otp,
      },
    );
    if (verifyErr) {
      throw new Error(verifyErr.message);
    }

    const verified = verifyData as {
      verified: boolean;
      normalizedPhone: string;
      verificationToken: string;
      expiresAt: string;
    };

    const { data: couponData, error: couponErr } = await supabaseAdmin.rpc('check_loyalty_coupons', {
      p_qr_token: body.qrToken,
      p_phone: verified.normalizedPhone,
      p_verification_token: verified.verificationToken,
      p_subtotal: body.subtotal,
    });
    if (couponErr) {
      throw new Error(couponErr.message);
    }

    res.json({
      ...verified,
      loyalty: couponData,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/loyalty/check
 * Checks unused, unexpired coupons and selects the best eligible coupon for the verified phone.
 */
publicRouter.post('/loyalty/check', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = LoyaltyCheckCouponsSchema.parse(req.body);
    const { data, error } = await supabaseAdmin.rpc('check_loyalty_coupons', {
      p_qr_token: body.qrToken,
      p_phone: body.phone,
      p_verification_token: body.verificationToken,
      p_subtotal: body.subtotal,
    });
    if (error) {
      throw new Error(error.message);
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/verify-gps
 * Verifies customer coordinates against restaurant GPS radius on the backend
 * without exposing owner GPS configuration.
 */
publicRouter.post('/verify-gps', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = VerifyGpsLocationSchema.parse(req.body);
    const { data, error } = await supabaseAdmin.rpc('verify_qr_gps_location', {
      p_token: body.qrToken,
      p_latitude: body.latitude,
      p_longitude: body.longitude,
    });
    if (error) {
      throw new Error(error.message);
    }
    res.json(data);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/orders
 * Transaction-safe order creation with server-side price/tax verification.
 */
publicRouter.post('/orders', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = PlaceQrOrderSchema.parse(req.body);
    const session = await resolveVerifiedQrSession(
      body.qrToken,
      body.restaurantSlug,
      body.tableId,
    );

    const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc('create_qr_order', {
      p_qr_token: body.qrToken,
      p_customer_name: body.customerName,
      p_order_type: body.orderType,
      p_payment_method: body.paymentMethod,
      p_kitchen_note: body.kitchenNote,
      p_idempotency_key: body.idempotencyKey ?? null,
      p_items: body.items,
      p_gps_auth_token: body.gpsAuthToken ?? null,
      p_customer_lat: body.customerLat ?? null,
      p_customer_lng: body.customerLng ?? null,
      p_customer_phone: body.customerPhone ?? null,
      p_loyalty_verification_token: body.loyaltyVerificationToken ?? null,
      p_expected_coupon_id: body.expectedCouponId ?? null,
    });

    if (rpcErr) {
      throw new Error(rpcErr.message);
    }

    const resultObj = rpcResult as { order_id: string; deduplicated: boolean };

    const { data: createdOrderRow, error: fetchErr } = await supabaseAdmin
      .from('orders')
      .select(ORDER_SELECT)
      .eq('id', resultObj.order_id)
      .single();

    if (fetchErr || !createdOrderRow) {
      throw fetchErr ?? new HttpError(500, 'Failed to fetch created order.');
    }

    const mappedOrder = mapOrderRow(createdOrderRow as unknown as RawOrderRow);

    if (!resultObj.deduplicated) {
      await Promise.all([
        broadcastRestaurantEvent(`restaurant:${session.restaurant_id}`, 'order:created', {
          order: mappedOrder,
        }),
        broadcastRestaurantEvent(`qr-table:${session.id}`, 'order:updated', {
          order: mappedOrder,
        }),
      ]);
    }

    res.status(resultObj.deduplicated ? 200 : 201).json({
      order: mappedOrder,
      deduplicated: resultObj.deduplicated,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/waiter-requests
 * Creates a waiter or bill request scoped strictly to the QR table session.
 */
publicRouter.post('/waiter-requests', publicOrderLimiter, async (req, res, next) => {
  try {
    const body = WaiterRequestSchema.parse(req.body);
    const session = await resolveVerifiedQrSession(body.qrToken);

    const { data, error } = await supabaseAdmin
      .from('waiter_requests')
      .insert({
        restaurant_id: session.restaurant_id,
        table_id: session.table_id,
        qr_session_id: session.id,
        request_type: body.requestType,
        reason: body.reason.trim(),
        status: 'pending',
      })
      .select('id, table_id, request_type, reason, status, created_at')
      .single();

    if (error) throw error;

    const payload = {
      id: data.id,
      tableId: data.table_id,
      tableNumber: session.tables.table_number,
      tableToken: session.token,
      requestType: data.request_type,
      reason: data.reason,
      status: data.status,
      createdAt: data.created_at,
    };

    await broadcastRestaurantEvent(`restaurant:${session.restaurant_id}`, 'waiter:created', {
      request: payload,
    });

    res.status(201).json({ waiterRequest: payload });
  } catch (err) {
    next(err);
  }
});

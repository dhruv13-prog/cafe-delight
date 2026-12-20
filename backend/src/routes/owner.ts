import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { broadcastRestaurantEvent, supabaseAdmin } from '../config/supabase.js';
import { requireRole, requireStaffAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { generateSecureToken, mapOrderRow, type RawOrderRow } from '../services/orderMapper.js';
import {
  CategorySchema,
  CreateStaffSchema,
  GpsSettingsUpdateSchema,
  MenuItemSchema,
  RestaurantSettingsUpdateSchema,
  TableCreateSchema,
  TableUpdateSchema,
  UpdateOrderPaymentSchema,
  UpdateStaffSchema,
} from '../validators/schemas.js';

export const ownerRouter = Router();

ownerRouter.use(requireStaffAuth, requireRole('owner'));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new HttpError(400, 'Only JPEG, PNG, and WebP images up to 5MB are allowed.'));
    }
  },
});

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
 * GET /api/owner/bootstrap
 * Returns complete owner restaurant workspace data from PostgreSQL.
 */
ownerRouter.get('/bootstrap', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;

    const [
      restRes,
      settingsRes,
      categoriesRes,
      menuRes,
      tablesRes,
      ordersRes,
      waiterRes,
      staffRes,
      gpsRes,
      couponStatsRes,
    ] = await Promise.all([
      supabaseAdmin.from('restaurants').select('*').eq('id', restaurantId).single(),
      supabaseAdmin
        .from('restaurant_settings')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .single(),
      supabaseAdmin
        .from('menu_categories')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('sort_order', { ascending: true }),
      supabaseAdmin
        .from('menu_items')
        .select('*, menu_categories!inner(name)')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('tables')
        .select('*, qr_sessions(id, token, is_active, created_at, scan_count, last_scanned_at)')
        .eq('restaurant_id', restaurantId)
        .order('table_number', { ascending: true }),
      supabaseAdmin
        .from('orders')
        .select(ORDER_SELECT)
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(250),
      supabaseAdmin
        .from('waiter_requests')
        .select('*, tables!inner(table_number), qr_sessions(token)')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(80),
      supabaseAdmin
        .from('restaurant_staff')
        .select('id, role, is_active, created_at, profiles!inner(id, full_name, email, phone)')
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('restaurant_gps_settings')
        .select('gps_enabled, gps_radius_metres, updated_at')
        .eq('restaurant_id', restaurantId)
        .maybeSingle(),
      supabaseAdmin.rpc('owner_get_coupon_analytics', {
        p_restaurant_id: restaurantId,
      }),
    ]);

    if (restRes.error) throw restRes.error;
    if (settingsRes.error) throw settingsRes.error;
    if (categoriesRes.error) throw categoriesRes.error;
    if (menuRes.error) throw menuRes.error;
    if (tablesRes.error) throw tablesRes.error;
    if (ordersRes.error) throw ordersRes.error;
    if (waiterRes.error) throw waiterRes.error;
    if (staffRes.error) throw staffRes.error;

    const r = restRes.data;
    const s = settingsRes.data;

    const settings = {
      restaurantId: r.slug,
      restaurantUuid: r.id,
      name: r.name,
      brandSubtitle: r.brand_subtitle,
      tagline: r.tagline,
      address: r.address,
      phone: r.phone,
      email: r.email,
      openingHours: r.opening_hours,
      taxRatePercent: Number(s.tax_rate_percent),
      serviceChargePercent: Number(s.service_charge_percent),
      currencySymbol: s.currency_symbol,
      gstNumber: s.gst_number,
      wifiPassword: s.wifi_password,
      qrBaseUrl: s.qr_base_url ?? undefined,
    };

    const categories = (categoriesRes.data ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      sortOrder: c.sort_order,
      isActive: c.is_active,
    }));

    const menuItems = (menuRes.data ?? []).map((row) => {
      const m = row as unknown as {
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
        id: m.id,
        name: m.name,
        category: m.menu_categories.name,
        description: m.description,
        price: Number(m.price),
        image: m.image_url,
        isBestseller: m.is_bestseller,
        isRecommended: m.is_recommended,
        isSpecialOffer: m.is_special_offer,
        offerLabel: m.offer_label ?? undefined,
        isVeg: m.is_veg,
        prepTimeMinutes: m.prep_time_minutes,
        available: m.is_available,
        calories: m.calories ?? undefined,
        customizations: Array.isArray(m.customizations) ? m.customizations : [],
      };
    });

    const tables = (tablesRes.data ?? []).map((row) => {
      const t = row as unknown as {
        id: string;
        table_number: number;
        label: string;
        capacity: number;
        zone: string;
        occupancy_status: string;
        is_active: boolean;
        qr_sessions: Array<{
          id: string;
          token: string;
          is_active: boolean;
          created_at: string;
          scan_count: number;
          last_scanned_at: string | null;
        }>;
      };
      const activeQr = t.qr_sessions?.find((q) => q.is_active) ?? t.qr_sessions?.[0];
      return {
        id: t.id,
        restaurantId: r.slug,
        number: t.table_number,
        token: activeQr?.token ?? '',
        label: t.label,
        capacity: t.capacity,
        zone: t.zone,
        status: t.occupancy_status,
        isActive: t.is_active,
        qrGeneratedAt: activeQr?.created_at ?? new Date().toISOString(),
        scanCount: activeQr?.scan_count ?? 0,
      };
    });

    const orders = ((ordersRes.data ?? []) as unknown as RawOrderRow[]).map(mapOrderRow);

    const waiterCalls = (waiterRes.data ?? []).map((row) => {
      const w = row as unknown as {
        id: string;
        table_id: string;
        request_type: string;
        reason: string;
        status: string;
        created_at: string;
        tables: { table_number: number };
        qr_sessions: { token: string } | null;
      };
      return {
        id: w.id,
        tableId: w.table_id,
        tableNumber: w.tables.table_number,
        tableToken: w.qr_sessions?.token ?? '',
        requestType: w.request_type,
        reason: w.reason,
        status: w.status,
        createdAt: w.created_at,
      };
    });

    const staff = (staffRes.data ?? []).map((row) => {
      const st = row as unknown as {
        id: string;
        role: 'owner' | 'manager';
        is_active: boolean;
        created_at: string;
        profiles: { id: string; full_name: string; email: string; phone: string | null };
      };
      return {
        id: st.id,
        userId: st.profiles.id,
        fullName: st.profiles.full_name,
        email: st.profiles.email,
        phone: st.profiles.phone ?? '',
        role: st.role,
        isActive: st.is_active,
        createdAt: st.created_at,
      };
    });

    const gpsSettings = {
      gpsEnabled: Boolean(gpsRes.data?.gps_enabled ?? false),
      gpsRadiusMetres: Number(gpsRes.data?.gps_radius_metres ?? 100),
      updatedAt: gpsRes.data?.updated_at ?? undefined,
    };

    const couponStats = couponStatsRes.error
      ? {
          couponsGenerated: 0,
          couponsActive: 0,
          couponsRedeemed: 0,
          couponsExpired: 0,
          totalDiscountGranted: 0,
        }
      : (couponStatsRes.data as {
          couponsGenerated: number;
          couponsActive: number;
          couponsRedeemed: number;
          couponsExpired: number;
          totalDiscountGranted: number;
        });

    res.json({
      settings,
      gpsSettings,
      couponStats,
      categories,
      menuItems,
      tables,
      orders,
      waiterCalls,
      staff,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/owner/analytics?period=daily|weekly|monthly
 * Computes real SQL-backed metrics from PostgreSQL orders & order_items.
 */
ownerRouter.get('/analytics', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const period =
      req.query.period === 'daily' || req.query.period === 'monthly'
        ? req.query.period
        : 'weekly';

    const [{ data: ordersData, error }, { data: couponStatsData, error: couponStatsErr }] =
      await Promise.all([
        supabaseAdmin
          .from('orders')
          .select(
            'id, status, total, payment_method, payment_status, created_at, order_items(menu_item_id, item_name, quantity, unit_price)',
          )
          .eq('restaurant_id', restaurantId)
          .order('created_at', { ascending: false })
          .limit(2000),
        supabaseAdmin.rpc('owner_get_coupon_analytics', {
          p_restaurant_id: restaurantId,
        }),
      ]);

    if (error) throw error;

    const orders = (ordersData ?? []) as unknown as Array<{
      id: string;
      status: string;
      total: number | string;
      payment_method: string;
      payment_status: string;
      created_at: string;
      order_items: Array<{
        menu_item_id: string | null;
        item_name: string;
        quantity: number;
        unit_price: number | string;
      }>;
    }>;

    const nonCancelled = orders.filter((o) => o.status !== 'cancelled');
    const completedOrders = orders.filter(
      (o) => o.status === 'completed' || o.status === 'served',
    );
    const activeOrders = orders.filter((o) =>
      ['new', 'accepted', 'preparing', 'ready'].includes(o.status),
    );
    const cancelledOrders = orders.filter((o) => o.status === 'cancelled');

    const totalRevenue = nonCancelled.reduce((s, o) => s + Number(o.total), 0);
    const avgOrderValue =
      nonCancelled.length > 0 ? Math.round(totalRevenue / nonCancelled.length) : 0;

    // Build time-series buckets from actual timestamps
    const bucketMap = new Map<string, { label: string; revenue: number; orders: number }>();
    const now = new Date();

    if (period === 'daily') {
      for (let h = 8; h <= 22; h += 2) {
        const lbl = `${String(h).padStart(2, '0')}:00`;
        bucketMap.set(lbl, { label: lbl, revenue: 0, orders: 0 });
      }
      const todayStr = now.toISOString().slice(0, 10);
      nonCancelled
        .filter((o) => o.created_at.slice(0, 10) === todayStr)
        .forEach((o) => {
          const hr = new Date(o.created_at).getHours();
          const evenHr = Math.min(22, Math.max(8, hr - (hr % 2)));
          const lbl = `${String(evenHr).padStart(2, '0')}:00`;
          const cur = bucketMap.get(lbl) ?? { label: lbl, revenue: 0, orders: 0 };
          cur.revenue += Number(o.total);
          cur.orders += 1;
          bucketMap.set(lbl, cur);
        });
    } else if (period === 'weekly') {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date(now.getTime() - i * 86_400_000);
        const key = d.toISOString().slice(0, 10);
        bucketMap.set(key, { label: days[d.getDay()], revenue: 0, orders: 0 });
      }
      nonCancelled.forEach((o) => {
        const key = o.created_at.slice(0, 10);
        const cur = bucketMap.get(key);
        if (cur) {
          cur.revenue += Number(o.total);
          cur.orders += 1;
        }
      });
    } else {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        bucketMap.set(key, { label: months[d.getMonth()], revenue: 0, orders: 0 });
      }
      nonCancelled.forEach((o) => {
        const key = o.created_at.slice(0, 7);
        const cur = bucketMap.get(key);
        if (cur) {
          cur.revenue += Number(o.total);
          cur.orders += 1;
        }
      });
    }

    const paymentMap = new Map<string, number>();
    const bestMap = new Map<string, { name: string; qty: number; rev: number }>();

    nonCancelled.forEach((o) => {
      paymentMap.set(o.payment_method, (paymentMap.get(o.payment_method) ?? 0) + Number(o.total));
      (o.order_items ?? []).forEach((i) => {
        const key = i.menu_item_id ?? i.item_name;
        const prev = bestMap.get(key) ?? { name: i.item_name, qty: 0, rev: 0 };
        prev.qty += i.quantity;
        prev.rev += i.quantity * Number(i.unit_price);
        bestMap.set(key, prev);
      });
    });

    res.json({
      summary: {
        totalRevenue: Math.round(totalRevenue),
        totalOrders: orders.length,
        completedOrders: completedOrders.length,
        activeOrders: activeOrders.length,
        cancelledOrders: cancelledOrders.length,
        avgOrderValue,
      },
      series: Array.from(bucketMap.values()),
      paymentBreakdown: Array.from(paymentMap.entries()).map(([name, value]) => ({
        name,
        value: Math.round(value),
      })),
      bestSelling: Array.from(bestMap.values())
        .sort((a, b) => b.rev - a.rev)
        .slice(0, 8),
      couponStats: couponStatsErr
        ? {
            couponsGenerated: 0,
            couponsActive: 0,
            couponsRedeemed: 0,
            couponsExpired: 0,
            totalDiscountGranted: 0,
          }
        : couponStatsData,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/owner/orders/:id/payment
 */
ownerRouter.patch('/orders/:id/payment', async (req, res, next) => {
  try {
    const body = UpdateOrderPaymentSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const orderId = req.params.id;

    const { data, error } = await supabaseAdmin.rpc('update_order_payment_status_atomic', {
      p_restaurant_id: restaurantId,
      p_order_id: orderId,
      p_payment_status: body.paymentStatus,
      p_actor_id: req.staff!.userId,
      p_actor_role: 'owner',
    });

    if (error) throw new Error(error.message);
    if (!data) throw new HttpError(404, 'Order not found.');

    const updated = data as { id: string; payment_status: string };
    res.json({ id: updated.id, paymentStatus: updated.payment_status });
  } catch (err) {
    next(err);
  }
});

/**
 * Menu Categories CRUD
 */
ownerRouter.get('/categories', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('menu_categories')
      .select('*')
      .eq('restaurant_id', req.staff!.restaurantId)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    res.json({ categories: data ?? [] });
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/categories', async (req, res, next) => {
  try {
    const body = CategorySchema.parse(req.body);
    const { data, error } = await supabaseAdmin
      .from('menu_categories')
      .insert({
        restaurant_id: req.staff!.restaurantId,
        name: body.name.trim(),
        sort_order: body.sortOrder,
        is_active: body.isActive,
      })
      .select('*')
      .single();
    if (error) throw error;
    res.status(201).json({ category: data });
  } catch (err) {
    next(err);
  }
});

ownerRouter.patch('/categories/:id', async (req, res, next) => {
  try {
    const body = CategorySchema.partial().parse(req.body);
    const { data, error } = await supabaseAdmin
      .from('menu_categories')
      .update({
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.sortOrder !== undefined ? { sort_order: body.sortOrder } : {}),
        ...(body.isActive !== undefined ? { is_active: body.isActive } : {}),
      })
      .eq('id', req.params.id)
      .eq('restaurant_id', req.staff!.restaurantId)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Category not found.');
    res.json({ category: data });
  } catch (err) {
    next(err);
  }
});

ownerRouter.delete('/categories/:id', async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin
      .from('menu_categories')
      .delete()
      .eq('id', req.params.id)
      .eq('restaurant_id', req.staff!.restaurantId);
    if (error) {
      throw new HttpError(409, 'Cannot delete category that still has menu items.');
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Owner-only GPS Radius Settings
 */
ownerRouter.get('/gps-settings', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: existing, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('gps_enabled, gps_radius_metres, updated_at')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (error) throw error;

    if (!existing) {
      const { data: created, error: insErr } = await supabaseAdmin
        .from('restaurant_gps_settings')
        .upsert(
          { restaurant_id: restaurantId, gps_enabled: false, gps_radius_metres: 100 },
          { onConflict: 'restaurant_id' },
        )
        .select('gps_enabled, gps_radius_metres, updated_at')
        .single();
      if (insErr) throw insErr;

      res.json({
        gpsEnabled: Boolean(created.gps_enabled),
        gpsRadiusMetres: Number(created.gps_radius_metres),
        updatedAt: created.updated_at,
      });
      return;
    }

    res.json({
      gpsEnabled: Boolean(existing.gps_enabled),
      gpsRadiusMetres: Number(existing.gps_radius_metres),
      updatedAt: existing.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/gps-settings', async (req, res, next) => {
  try {
    const body = GpsSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: current } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('settings_version, restaurant_lat, restaurant_lng')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const nextVersion = Number(current?.settings_version ?? 0) + 1;

    const { data: saved, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .upsert(
        {
          restaurant_id: restaurantId,
          gps_enabled: body.gpsEnabled,
          gps_radius_metres: body.gpsRadiusMetres,
          restaurant_lat: body.latitude ?? current?.restaurant_lat ?? 12.97837,
          restaurant_lng: body.longitude ?? current?.restaurant_lng ?? 77.64084,
          settings_version: nextVersion,
        },
        { onConflict: 'restaurant_id' },
      )
      .select('gps_enabled, gps_radius_metres, settings_version, updated_at')
      .single();

    if (error) throw error;

    await supabaseAdmin
      .from('gps_verifications')
      .update({ revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .is('revoked_at', null);

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'gps.settings_updated',
      entity_type: 'restaurant_gps_settings',
      entity_id: restaurantId,
      metadata: {
        gps_enabled: saved.gps_enabled,
        gps_radius_metres: saved.gps_radius_metres,
        settings_version: saved.settings_version,
      },
    });

    res.json({
      gpsEnabled: Boolean(saved.gps_enabled),
      gpsRadiusMetres: Number(saved.gps_radius_metres),
      updatedAt: saved.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Menu Item Image Upload -> Supabase Storage ('menu-images')
 */
ownerRouter.post('/menu/upload-image', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new HttpError(400, 'Image file is required.');
    }
    const ext = req.file.originalname.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${req.staff!.restaurantId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const { error: upErr } = await supabaseAdmin.storage
      .from('menu-images')
      .upload(path, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: false,
      });

    if (upErr) throw upErr;

    const { data: pub } = supabaseAdmin.storage.from('menu-images').getPublicUrl(path);
    res.status(201).json({ imageUrl: pub.publicUrl });
  } catch (err) {
    next(err);
  }
});

/**
 * Menu Items CRUD
 */
async function resolveOrCreateCategoryId(restaurantId: string, categoryName: string): Promise<string> {
  const { data: existing } = await supabaseAdmin
    .from('menu_categories')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('name', categoryName.trim())
    .maybeSingle();

  if (existing) return existing.id;

  const { data: created, error } = await supabaseAdmin
    .from('menu_categories')
    .insert({ restaurant_id: restaurantId, name: categoryName.trim(), sort_order: 99 })
    .select('id')
    .single();
  if (error) throw error;
  return created.id;
}

ownerRouter.post('/menu', async (req, res, next) => {
  try {
    const body = MenuItemSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const categoryId = await resolveOrCreateCategoryId(restaurantId, body.category);

    const { data, error } = await supabaseAdmin
      .from('menu_items')
      .insert({
        restaurant_id: restaurantId,
        category_id: categoryId,
        name: body.name.trim(),
        description: body.description.trim(),
        price: body.price,
        image_url: body.image,
        is_bestseller: body.isBestseller,
        is_recommended: body.isRecommended,
        is_special_offer: body.isSpecialOffer,
        offer_label: body.offerLabel ?? null,
        is_veg: body.isVeg,
        prep_time_minutes: body.prepTimeMinutes,
        is_available: body.available,
        calories: body.calories ?? null,
        customizations: body.customizations,
      })
      .select('*, menu_categories!inner(name)')
      .single();

    if (error) throw error;

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'menu:updated', {
      id: data.id,
    });

    res.status(201).json({
      menuItem: {
        id: data.id,
        name: data.name,
        category: (data as unknown as { menu_categories: { name: string } }).menu_categories.name,
        description: data.description,
        price: Number(data.price),
        image: data.image_url,
        isBestseller: data.is_bestseller,
        isRecommended: data.is_recommended,
        isSpecialOffer: data.is_special_offer,
        offerLabel: data.offer_label ?? undefined,
        isVeg: data.is_veg,
        prepTimeMinutes: data.prep_time_minutes,
        available: data.is_available,
        calories: data.calories ?? undefined,
        customizations: data.customizations,
      },
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.patch('/menu/:id', async (req, res, next) => {
  try {
    const body = MenuItemSchema.partial().parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) patch.name = body.name.trim();
    if (body.description !== undefined) patch.description = body.description.trim();
    if (body.price !== undefined) patch.price = body.price;
    if (body.image !== undefined) patch.image_url = body.image;
    if (body.isBestseller !== undefined) patch.is_bestseller = body.isBestseller;
    if (body.isRecommended !== undefined) patch.is_recommended = body.isRecommended;
    if (body.isSpecialOffer !== undefined) patch.is_special_offer = body.isSpecialOffer;
    if (body.offerLabel !== undefined) patch.offer_label = body.offerLabel;
    if (body.isVeg !== undefined) patch.is_veg = body.isVeg;
    if (body.prepTimeMinutes !== undefined) patch.prep_time_minutes = body.prepTimeMinutes;
    if (body.available !== undefined) patch.is_available = body.available;
    if (body.calories !== undefined) patch.calories = body.calories;
    if (body.customizations !== undefined) patch.customizations = body.customizations;
    if (body.category !== undefined) {
      patch.category_id = await resolveOrCreateCategoryId(restaurantId, body.category);
    }

    const { data, error } = await supabaseAdmin
      .from('menu_items')
      .update(patch)
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('*, menu_categories!inner(name)')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Menu item not found.');

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'menu:updated', {
      id: data.id,
    });

    res.json({
      menuItem: {
        id: data.id,
        name: data.name,
        category: (data as unknown as { menu_categories: { name: string } }).menu_categories.name,
        description: data.description,
        price: Number(data.price),
        image: data.image_url,
        isBestseller: data.is_bestseller,
        isRecommended: data.is_recommended,
        isSpecialOffer: data.is_special_offer,
        offerLabel: data.offer_label ?? undefined,
        isVeg: data.is_veg,
        prepTimeMinutes: data.prep_time_minutes,
        available: data.is_available,
        calories: data.calories ?? undefined,
        customizations: data.customizations,
      },
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.delete('/menu/:id', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { error } = await supabaseAdmin
      .from('menu_items')
      .delete()
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId);
    if (error) throw error;

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'menu:updated', {
      id: req.params.id,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Owner-only GPS Radius Settings
 */
ownerRouter.get('/gps-settings', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: existing, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('gps_enabled, gps_radius_metres, updated_at')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (error) throw error;

    if (!existing) {
      const { data: created, error: insErr } = await supabaseAdmin
        .from('restaurant_gps_settings')
        .upsert(
          { restaurant_id: restaurantId, gps_enabled: false, gps_radius_metres: 100 },
          { onConflict: 'restaurant_id' },
        )
        .select('gps_enabled, gps_radius_metres, updated_at')
        .single();
      if (insErr) throw insErr;

      res.json({
        gpsEnabled: Boolean(created.gps_enabled),
        gpsRadiusMetres: Number(created.gps_radius_metres),
        updatedAt: created.updated_at,
      });
      return;
    }

    res.json({
      gpsEnabled: Boolean(existing.gps_enabled),
      gpsRadiusMetres: Number(existing.gps_radius_metres),
      updatedAt: existing.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/gps-settings', async (req, res, next) => {
  try {
    const body = GpsSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: current } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('settings_version, restaurant_lat, restaurant_lng')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const nextVersion = Number(current?.settings_version ?? 0) + 1;

    const { data: saved, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .upsert(
        {
          restaurant_id: restaurantId,
          gps_enabled: body.gpsEnabled,
          gps_radius_metres: body.gpsRadiusMetres,
          restaurant_lat: body.latitude ?? current?.restaurant_lat ?? 12.97837,
          restaurant_lng: body.longitude ?? current?.restaurant_lng ?? 77.64084,
          settings_version: nextVersion,
        },
        { onConflict: 'restaurant_id' },
      )
      .select('gps_enabled, gps_radius_metres, settings_version, updated_at')
      .single();

    if (error) throw error;

    await supabaseAdmin
      .from('gps_verifications')
      .update({ revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .is('revoked_at', null);

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'gps.settings_updated',
      entity_type: 'restaurant_gps_settings',
      entity_id: restaurantId,
      metadata: {
        gps_enabled: saved.gps_enabled,
        gps_radius_metres: saved.gps_radius_metres,
        settings_version: saved.settings_version,
      },
    });

    res.json({
      gpsEnabled: Boolean(saved.gps_enabled),
      gpsRadiusMetres: Number(saved.gps_radius_metres),
      updatedAt: saved.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Tables & QR Sessions Management
 */
ownerRouter.post('/tables', async (req, res, next) => {
  try {
    const body = TableCreateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: table, error: tErr } = await supabaseAdmin
      .from('tables')
      .insert({
        restaurant_id: restaurantId,
        table_number: body.number,
        label: body.label.trim(),
        capacity: body.capacity,
        zone: body.zone,
        occupancy_status: body.status,
        is_active: body.isActive,
      })
      .select('*')
      .single();

    if (tErr) {
      if (tErr.code === '23505') {
        throw new HttpError(409, `Table number ${body.number} already exists.`);
      }
      throw tErr;
    }

    const token = generateSecureToken(req.staff!.restaurantSlug, body.number);
    const { data: qr, error: qErr } = await supabaseAdmin
      .from('qr_sessions')
      .insert({
        restaurant_id: restaurantId,
        table_id: table.id,
        token,
        is_active: true,
        created_by: req.staff!.userId,
      })
      .select('*')
      .single();

    if (qErr) throw qErr;

    res.status(201).json({
      table: {
        id: table.id,
        restaurantId: req.staff!.restaurantSlug,
        number: table.table_number,
        token: qr.token,
        label: table.label,
        capacity: table.capacity,
        zone: table.zone,
        status: table.occupancy_status,
        isActive: table.is_active,
        qrGeneratedAt: qr.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.patch('/tables/:id', async (req, res, next) => {
  try {
    const body = TableUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const patch: Record<string, unknown> = {};
    if (body.number !== undefined) patch.table_number = body.number;
    if (body.label !== undefined) patch.label = body.label.trim();
    if (body.capacity !== undefined) patch.capacity = body.capacity;
    if (body.zone !== undefined) patch.zone = body.zone;
    if (body.status !== undefined) patch.occupancy_status = body.status;
    if (body.isActive !== undefined) patch.is_active = body.isActive;

    const { data, error } = await supabaseAdmin
      .from('tables')
      .update(patch)
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Table not found.');
    res.json({
      table: {
        id: data.id,
        number: data.table_number,
        label: data.label,
        capacity: data.capacity,
        zone: data.zone,
        status: data.occupancy_status,
        isActive: data.is_active,
      },
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.delete('/tables/:id', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('tables')
      .delete()
      .eq('id', req.params.id)
      .eq('restaurant_id', req.staff!.restaurantId)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new HttpError(404, 'Table not found.');
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Owner-only GPS Radius Settings
 */
ownerRouter.get('/gps-settings', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: existing, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('gps_enabled, gps_radius_metres, updated_at')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (error) throw error;

    if (!existing) {
      const { data: created, error: insErr } = await supabaseAdmin
        .from('restaurant_gps_settings')
        .upsert(
          { restaurant_id: restaurantId, gps_enabled: false, gps_radius_metres: 100 },
          { onConflict: 'restaurant_id' },
        )
        .select('gps_enabled, gps_radius_metres, updated_at')
        .single();
      if (insErr) throw insErr;

      res.json({
        gpsEnabled: Boolean(created.gps_enabled),
        gpsRadiusMetres: Number(created.gps_radius_metres),
        updatedAt: created.updated_at,
      });
      return;
    }

    res.json({
      gpsEnabled: Boolean(existing.gps_enabled),
      gpsRadiusMetres: Number(existing.gps_radius_metres),
      updatedAt: existing.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/gps-settings', async (req, res, next) => {
  try {
    const body = GpsSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: current } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('settings_version, restaurant_lat, restaurant_lng')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const nextVersion = Number(current?.settings_version ?? 0) + 1;

    const { data: saved, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .upsert(
        {
          restaurant_id: restaurantId,
          gps_enabled: body.gpsEnabled,
          gps_radius_metres: body.gpsRadiusMetres,
          restaurant_lat: body.latitude ?? current?.restaurant_lat ?? 12.97837,
          restaurant_lng: body.longitude ?? current?.restaurant_lng ?? 77.64084,
          settings_version: nextVersion,
        },
        { onConflict: 'restaurant_id' },
      )
      .select('gps_enabled, gps_radius_metres, settings_version, updated_at')
      .single();

    if (error) throw error;

    await supabaseAdmin
      .from('gps_verifications')
      .update({ revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .is('revoked_at', null);

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'gps.settings_updated',
      entity_type: 'restaurant_gps_settings',
      entity_id: restaurantId,
      metadata: {
        gps_enabled: saved.gps_enabled,
        gps_radius_metres: saved.gps_radius_metres,
        settings_version: saved.settings_version,
      },
    });

    res.json({
      gpsEnabled: Boolean(saved.gps_enabled),
      gpsRadiusMetres: Number(saved.gps_radius_metres),
      updatedAt: saved.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/tables/:id/regenerate-qr', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const tableId = req.params.id;

    const { data: table, error: tErr } = await supabaseAdmin
      .from('tables')
      .select('id, table_number')
      .eq('id', tableId)
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (tErr || !table) throw new HttpError(404, 'Table not found.');

    // Revoke previous QR sessions for this table
    await supabaseAdmin
      .from('qr_sessions')
      .update({ is_active: false, revoked_at: new Date().toISOString() })
      .eq('table_id', tableId)
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true);

    const newToken = generateSecureToken(req.staff!.restaurantSlug, table.table_number);
    const { data: qr, error: qErr } = await supabaseAdmin
      .from('qr_sessions')
      .insert({
        restaurant_id: restaurantId,
        table_id: tableId,
        token: newToken,
        is_active: true,
        created_by: req.staff!.userId,
      })
      .select('*')
      .single();

    if (qErr) throw qErr;

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'qr.regenerated',
      entity_type: 'table',
      entity_id: tableId,
      metadata: { token: newToken },
    });

    res.json({ token: qr.token, qrGeneratedAt: qr.created_at });
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/tables/regenerate-all-qr', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: tables, error } = await supabaseAdmin
      .from('tables')
      .select('id, table_number')
      .eq('restaurant_id', restaurantId);

    if (error) throw error;

    await supabaseAdmin
      .from('qr_sessions')
      .update({ is_active: false, revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true);

    const inserts = (tables ?? []).map((t) => ({
      restaurant_id: restaurantId,
      table_id: t.id,
      token: generateSecureToken(req.staff!.restaurantSlug, t.table_number),
      is_active: true,
      created_by: req.staff!.userId,
    }));

    const { data: created, error: insErr } = await supabaseAdmin
      .from('qr_sessions')
      .insert(inserts)
      .select('table_id, token, created_at');

    if (insErr) throw insErr;

    res.json({ sessions: created ?? [] });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/owner/tables/:id/qr-png
 * Server-side QR PNG generation via `qrcode` package
 */
ownerRouter.get('/tables/:id/qr-png', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: qr, error } = await supabaseAdmin
      .from('qr_sessions')
      .select('token, table_id')
      .eq('table_id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !qr) throw new HttpError(404, 'Active QR session not found.');

    const { data: settings } = await supabaseAdmin
      .from('restaurant_settings')
      .select('qr_base_url')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const base = (settings?.qr_base_url || env.FRONTEND_BASE_URL).replace(/\/+$/, '');
    const url = `${base}/menu/${encodeURIComponent(qr.token)}?r=${encodeURIComponent(
      req.staff!.restaurantSlug,
    )}&t=${encodeURIComponent(qr.table_id)}`;

    const pngBuffer = await QRCode.toBuffer(url, {
      type: 'png',
      width: 512,
      margin: 2,
      color: { dark: '#113226', light: '#fdfaf5' },
    });

    res.setHeader('Content-Type', 'image/png');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${req.staff!.restaurantSlug}-${qr.token}.png"`,
    );
    res.send(pngBuffer);
  } catch (err) {
    next(err);
  }
});

/**
 * Restaurant Settings & Info
 */
ownerRouter.patch('/settings', async (req, res, next) => {
  try {
    const body = RestaurantSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const restPatch: Record<string, unknown> = {};
    if (body.name !== undefined) restPatch.name = body.name;
    if (body.brandSubtitle !== undefined) restPatch.brand_subtitle = body.brandSubtitle;
    if (body.tagline !== undefined) restPatch.tagline = body.tagline;
    if (body.address !== undefined) restPatch.address = body.address;
    if (body.phone !== undefined) restPatch.phone = body.phone;
    if (body.email !== undefined) restPatch.email = body.email;
    if (body.openingHours !== undefined) restPatch.opening_hours = body.openingHours;

    if (Object.keys(restPatch).length > 0) {
      const { error } = await supabaseAdmin
        .from('restaurants')
        .update(restPatch)
        .eq('id', restaurantId);
      if (error) throw error;
    }

    const setPatch: Record<string, unknown> = {};
    if (body.taxRatePercent !== undefined) setPatch.tax_rate_percent = body.taxRatePercent;
    if (body.serviceChargePercent !== undefined) setPatch.service_charge_percent = body.serviceChargePercent;
    if (body.currencySymbol !== undefined) setPatch.currency_symbol = body.currencySymbol;
    if (body.gstNumber !== undefined) setPatch.gst_number = body.gstNumber;
    if (body.wifiPassword !== undefined) setPatch.wifi_password = body.wifiPassword;
    if (body.qrBaseUrl !== undefined) setPatch.qr_base_url = body.qrBaseUrl || null;

    if (Object.keys(setPatch).length > 0) {
      const { error } = await supabaseAdmin
        .from('restaurant_settings')
        .update(setPatch)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
    }

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'settings.updated',
      entity_type: 'restaurant_settings',
      entity_id: restaurantId,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Owner-only GPS Radius Settings
 */
ownerRouter.get('/gps-settings', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: existing, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('gps_enabled, gps_radius_metres, updated_at')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (error) throw error;

    if (!existing) {
      const { data: created, error: insErr } = await supabaseAdmin
        .from('restaurant_gps_settings')
        .upsert(
          { restaurant_id: restaurantId, gps_enabled: false, gps_radius_metres: 100 },
          { onConflict: 'restaurant_id' },
        )
        .select('gps_enabled, gps_radius_metres, updated_at')
        .single();
      if (insErr) throw insErr;

      res.json({
        gpsEnabled: Boolean(created.gps_enabled),
        gpsRadiusMetres: Number(created.gps_radius_metres),
        updatedAt: created.updated_at,
      });
      return;
    }

    res.json({
      gpsEnabled: Boolean(existing.gps_enabled),
      gpsRadiusMetres: Number(existing.gps_radius_metres),
      updatedAt: existing.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/gps-settings', async (req, res, next) => {
  try {
    const body = GpsSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: current } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('settings_version, restaurant_lat, restaurant_lng')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const nextVersion = Number(current?.settings_version ?? 0) + 1;

    const { data: saved, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .upsert(
        {
          restaurant_id: restaurantId,
          gps_enabled: body.gpsEnabled,
          gps_radius_metres: body.gpsRadiusMetres,
          restaurant_lat: body.latitude ?? current?.restaurant_lat ?? 12.97837,
          restaurant_lng: body.longitude ?? current?.restaurant_lng ?? 77.64084,
          settings_version: nextVersion,
        },
        { onConflict: 'restaurant_id' },
      )
      .select('gps_enabled, gps_radius_metres, settings_version, updated_at')
      .single();

    if (error) throw error;

    await supabaseAdmin
      .from('gps_verifications')
      .update({ revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .is('revoked_at', null);

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'gps.settings_updated',
      entity_type: 'restaurant_gps_settings',
      entity_id: restaurantId,
      metadata: {
        gps_enabled: saved.gps_enabled,
        gps_radius_metres: saved.gps_radius_metres,
        settings_version: saved.settings_version,
      },
    });

    res.json({
      gpsEnabled: Boolean(saved.gps_enabled),
      gpsRadiusMetres: Number(saved.gps_radius_metres),
      updatedAt: saved.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Manager / Staff Account Management (Owner Only)
 */
ownerRouter.get('/staff', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('restaurant_staff')
      .select('id, role, is_active, created_at, profiles!inner(id, full_name, email, phone)')
      .eq('restaurant_id', req.staff!.restaurantId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json({
      staff: (data ?? []).map((row) => {
        const st = row as unknown as {
          id: string;
          role: 'owner' | 'manager';
          is_active: boolean;
          created_at: string;
          profiles: { id: string; full_name: string; email: string; phone: string | null };
        };
        return {
          id: st.id,
          userId: st.profiles.id,
          fullName: st.profiles.full_name,
          email: st.profiles.email,
          phone: st.profiles.phone ?? '',
          role: st.role,
          isActive: st.is_active,
          createdAt: st.created_at,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.post('/staff', async (req, res, next) => {
  try {
    const body = CreateStaffSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const email = body.email.trim().toLowerCase();

    const { data: createdAuth, error: authErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: body.fullName.trim() },
    });

    if (authErr || !createdAuth.user) {
      throw new HttpError(400, authErr?.message || 'Unable to create staff user.');
    }

    const userId = createdAuth.user.id;

    // Ensure profile exists with full_name
    await supabaseAdmin.from('profiles').upsert({
      id: userId,
      full_name: body.fullName.trim(),
      email,
    });

    const { data: staffRow, error: staffErr } = await supabaseAdmin
      .from('restaurant_staff')
      .insert({
        restaurant_id: restaurantId,
        user_id: userId,
        role: body.role,
        is_active: true,
      })
      .select('id, role, is_active, created_at')
      .single();

    if (staffErr) throw staffErr;

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'staff.created',
      entity_type: 'restaurant_staff',
      entity_id: staffRow.id,
      metadata: { email, role: body.role },
    });

    res.status(201).json({
      staffMember: {
        id: staffRow.id,
        userId,
        fullName: body.fullName.trim(),
        email,
        phone: '',
        role: staffRow.role,
        isActive: staffRow.is_active,
        createdAt: staffRow.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.patch('/staff/:id', async (req, res, next) => {
  try {
    const body = UpdateStaffSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: target } = await supabaseAdmin
      .from('restaurant_staff')
      .select('id, user_id')
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (!target) throw new HttpError(404, 'Staff member not found.');
    if (target.user_id === req.staff!.userId && body.isActive === false) {
      throw new HttpError(400, 'You cannot deactivate your own owner account.');
    }

    const patch: Record<string, unknown> = {};
    if (body.role !== undefined) patch.role = body.role;
    if (body.isActive !== undefined) patch.is_active = body.isActive;

    const { data, error } = await supabaseAdmin
      .from('restaurant_staff')
      .update(patch)
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('id, role, is_active')
      .single();

    if (error) throw error;
    res.json({ staffMember: data });
  } catch (err) {
    next(err);
  }
});

ownerRouter.delete('/staff/:id', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: target } = await supabaseAdmin
      .from('restaurant_staff')
      .select('id, user_id')
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (!target) throw new HttpError(404, 'Staff member not found.');
    if (target.user_id === req.staff!.userId) {
      throw new HttpError(400, 'You cannot delete your own owner account.');
    }

    const { error } = await supabaseAdmin
      .from('restaurant_staff')
      .delete()
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId);
    if (error) throw error;

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Owner-only GPS Radius Settings
 */
ownerRouter.get('/gps-settings', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data: existing, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('gps_enabled, gps_radius_metres, updated_at')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (error) throw error;

    if (!existing) {
      const { data: created, error: insErr } = await supabaseAdmin
        .from('restaurant_gps_settings')
        .upsert(
          { restaurant_id: restaurantId, gps_enabled: false, gps_radius_metres: 100 },
          { onConflict: 'restaurant_id' },
        )
        .select('gps_enabled, gps_radius_metres, updated_at')
        .single();
      if (insErr) throw insErr;

      res.json({
        gpsEnabled: Boolean(created.gps_enabled),
        gpsRadiusMetres: Number(created.gps_radius_metres),
        updatedAt: created.updated_at,
      });
      return;
    }

    res.json({
      gpsEnabled: Boolean(existing.gps_enabled),
      gpsRadiusMetres: Number(existing.gps_radius_metres),
      updatedAt: existing.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

ownerRouter.put('/gps-settings', async (req, res, next) => {
  try {
    const body = GpsSettingsUpdateSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data: current } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .select('settings_version, restaurant_lat, restaurant_lng')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    const nextVersion = Number(current?.settings_version ?? 0) + 1;

    const { data: saved, error } = await supabaseAdmin
      .from('restaurant_gps_settings')
      .upsert(
        {
          restaurant_id: restaurantId,
          gps_enabled: body.gpsEnabled,
          gps_radius_metres: body.gpsRadiusMetres,
          restaurant_lat: body.latitude ?? current?.restaurant_lat ?? 12.97837,
          restaurant_lng: body.longitude ?? current?.restaurant_lng ?? 77.64084,
          settings_version: nextVersion,
        },
        { onConflict: 'restaurant_id' },
      )
      .select('gps_enabled, gps_radius_metres, settings_version, updated_at')
      .single();

    if (error) throw error;

    await supabaseAdmin
      .from('gps_verifications')
      .update({ revoked_at: new Date().toISOString() })
      .eq('restaurant_id', restaurantId)
      .is('revoked_at', null);

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: 'owner',
      action: 'gps.settings_updated',
      entity_type: 'restaurant_gps_settings',
      entity_id: restaurantId,
      metadata: {
        gps_enabled: saved.gps_enabled,
        gps_radius_metres: saved.gps_radius_metres,
        settings_version: saved.settings_version,
      },
    });

    res.json({
      gpsEnabled: Boolean(saved.gps_enabled),
      gpsRadiusMetres: Number(saved.gps_radius_metres),
      updatedAt: saved.updated_at,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Audit Logs (Owner Only)
 */
ownerRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('audit_logs')
      .select('*')
      .eq('restaurant_id', req.staff!.restaurantId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    res.json({ logs: data ?? [] });
  } catch (err) {
    next(err);
  }
});

import type {
  AuthUser,
  GpsSettings,
  LoyaltyCouponCheckResponse,
  LoyaltyOtpSendResponse,
  LoyaltyOtpVerifyResponse,
  MenuCategoryRecord,
  MenuItem,
  Order,
  OrderPriority,
  OrderStatus,
  OrderType,
  OwnerAnalyticsResponse,
  OwnerCouponStats,
  PaymentMethod,
  PaymentStatus,
  RestaurantSettings,
  StaffMember,
  TableInfo,
  WaiterCall,
} from '../types/domain';
import { generateSecureTableToken } from '../utils/qrTokens';
import {
  createEphemeralSupabaseClient,
  getSupabaseClientForPortal,
  type StaffPortal,
  type SupabasePortal,
} from './supabaseClient';
import type { SupabaseClient } from '@supabase/supabase-js';

function requireClient(portal: SupabasePortal = 'public'): SupabaseClient {
  const client = getSupabaseClientForPortal(portal);
  if (!client) {
    throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
  return client;
}

export function broadcastRealtime(
  topic: string,
  event: string,
  payload: Record<string, unknown> = {},
  portal: SupabasePortal = 'public',
) {
  const client = getSupabaseClientForPortal(portal);
  if (!client) return;
  const ch = client.channel(topic);
  ch.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      void ch
        .send({ type: 'broadcast', event, payload })
        .finally(() => {
          window.setTimeout(() => {
            void client.removeChannel(ch);
          }, 250);
        });
    }
  });
}

function mapSupabaseOrderRow(row: Record<string, unknown>, slug: string): Order {
  const tables = row.tables as { table_number?: number } | null | undefined;
  const qr = row.qr_sessions as { token?: string } | null | undefined;
  const items = (row.order_items as Array<Record<string, unknown>> | undefined) ?? [];
  const history = (row.order_status_history as Array<Record<string, unknown>> | undefined) ?? [];

  return {
    id: String(row.id),
    restaurantId: slug,
    orderNumber: String(row.order_number),
    tableId: row.table_id ? String(row.table_id) : '',
    tableNumber: Number(tables?.table_number ?? row.table_number ?? 0),
    tableToken: String(qr?.token ?? ''),
    customerName: String(row.customer_name ?? 'Table Guest'),
    orderType: (row.order_type as OrderType) ?? 'Dine-In',
    status: (row.status as OrderStatus) ?? 'new',
    priority: (row.priority as OrderPriority) ?? 'normal',
    items: items.map((it) => ({
      id: String(it.id),
      menuItemId: String(it.menu_item_id ?? it.id),
      name: String(it.item_name),
      quantity: Number(it.quantity),
      unitPrice: Number(it.unit_price),
      selectedCustomizations: Array.isArray(it.selected_customizations)
        ? (it.selected_customizations as Order['items'][number]['selectedCustomizations'])
        : [],
      specialInstructions: (it.special_instructions as string | null) ?? undefined,
      isPrepared: Boolean(it.is_prepared),
    })),
    statusHistory: history
      .slice()
      .sort(
        (a, b) =>
          new Date(String(a.created_at)).getTime() - new Date(String(b.created_at)).getTime(),
      )
      .map((h) => ({
        id: String(h.id),
        fromStatus: (h.from_status as string | null) ?? null,
        toStatus: String(h.to_status),
        note: (h.note as string | null) ?? null,
        createdAt: String(h.created_at),
      })),
    subtotal: Number(row.subtotal),
    taxAmount: Number(row.tax_amount),
    serviceChargeAmount: Number(row.service_charge_amount ?? 0),
    discountAmount: Number(row.discount_amount ?? 0),
    couponCode: (row.coupon_code as string | null) ?? undefined,
    total: Number(row.total),
    paymentMethod: (row.payment_method as PaymentMethod) ?? 'UPI',
    paymentStatus: (row.payment_status as PaymentStatus) ?? 'Pending',
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    estimatedMinutes: Number(row.estimated_minutes ?? 15),
    kitchenNote: (row.kitchen_note as string | null) ?? undefined,
    cancellationReason: (row.cancellation_reason as string | null) ?? undefined,
  };
}

const ORDER_SELECT = `
  id, restaurant_id, table_id, table_number, qr_session_id, order_number, customer_name,
  order_type, status, priority, subtotal, tax_amount, service_charge_amount,
  discount_amount, coupon_code, total, payment_method, payment_status, estimated_minutes,
  kitchen_note, cancellation_reason, created_at, updated_at,
  tables ( table_number, label ),
  qr_sessions ( token ),
  order_items ( id, menu_item_id, item_name, quantity, unit_price, selected_customizations, special_instructions, is_prepared ),
  order_status_history ( id, from_status, to_status, note, created_at )
`;

function normalizeLoginEmail(idOrEmail: string): string {
  const raw = idOrEmail.trim().toLowerCase();
  if (raw === 'owner' || raw === 'cd-owner') return 'owner@cafedelight.in';
  if (raw === 'kitchen' || raw === 'cd-kitchen') return 'kitchen@cafedelight.in';
  return raw;
}

export const directAuth = {
  async login(idOrEmail: string, password: string, portal: StaffPortal): Promise<AuthUser> {
    const sb = requireClient(portal);
    const normalizedEmail = normalizeLoginEmail(idOrEmail);
    const { data, error } = await sb.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (error || !data.user) {
      throw new Error(error?.message || 'Invalid email or password.');
    }

    let user: AuthUser;
    try {
      user = await directAuth.resolveStaffProfile(data.user.id, data.user.email ?? '', portal);
    } catch (err) {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      throw err;
    }

    if (portal === 'owner' && user.role !== 'owner') {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      throw new Error('Manager accounts cannot access Owner Console. Use Kitchen / Manager Login.');
    }
    if (portal === 'manager' && user.role !== 'manager') {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      throw new Error('Owner accounts cannot access the Kitchen Manager portal. Use Owner Console Login.');
    }
    return user;
  },

  async resolveStaffProfile(
    userId: string,
    fallbackEmail: string,
    portal: StaffPortal,
  ): Promise<AuthUser> {
    const sb = requireClient(portal);
    const { data: memberships, error } = await sb
      .from('restaurant_staff')
      .select('role, is_active, restaurant_id, restaurants!inner(id, slug, name, is_active)')
      .eq('user_id', userId)
      .eq('is_active', true)
      .limit(1);

    if (error) {
      if (error.code === 'PGRST205' || error.message.includes('schema cache')) {
        throw new Error(
          'Supabase database tables are not initialized (missing restaurant_staff). Run supabase/ALL_IN_ONE_SETUP.sql in your Supabase SQL Editor.',
        );
      }
      throw new Error(error.message || 'Unable to verify restaurant staff assignment.');
    }

    if (!memberships || memberships.length === 0) {
      throw new Error('No active restaurant assignment found for this staff account.');
    }

    const m = memberships[0] as unknown as {
      role: 'owner' | 'manager';
      restaurant_id: string;
      restaurants: { id: string; slug: string; name: string; is_active: boolean };
    };

    if (!m.restaurants.is_active) {
      throw new Error('Assigned restaurant is currently inactive.');
    }

    const { data: profile } = await sb
      .from('profiles')
      .select('full_name, email')
      .eq('id', userId)
      .maybeSingle();

    return {
      userId,
      email: profile?.email ?? fallbackEmail,
      fullName: profile?.full_name ?? fallbackEmail,
      role: m.role,
      restaurantId: m.restaurant_id,
      restaurantSlug: m.restaurants.slug,
      restaurantName: m.restaurants.name,
    };
  },

  async getCurrentSessionUser(portal: StaffPortal): Promise<AuthUser | null> {
    const sb = requireClient(portal);
    const { data: sessionData } = await sb.auth.getSession();
    if (!sessionData.session) return null;

    const { data, error } = await sb.auth.getUser();
    if (error || !data.user) {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {});
      return null;
    }
    try {
      const resolved = await directAuth.resolveStaffProfile(
        data.user.id,
        data.user.email ?? '',
        portal,
      );
      if (resolved.role !== portal) {
        await sb.auth.signOut({ scope: 'local' }).catch(() => {});
        return null;
      }
      return resolved;
    } catch {
      return null;
    }
  },

  async logout(portal: StaffPortal) {
    const sb = requireClient(portal);
    await sb.auth.signOut({ scope: 'local' });
  },
};

export const directPublic = {
  async resolveQr(token: string, r?: string | null, t?: string | null) {
    const sb = requireClient();
    const { data, error } = await sb.rpc('resolve_qr_menu', {
      p_token: token,
      p_query_r: r ?? null,
      p_query_t: t ?? null,
    });
    if (error) throw new Error(error.message);
    return data as {
      settings: RestaurantSettings;
      table: TableInfo & { qrSessionId: string };
      categories: MenuCategoryRecord[];
      menuItems: MenuItem[];
      orders: Order[];
    };
  },

  async placeOrder(payload: {
    qrToken: string;
    customerName: string;
    orderType: OrderType;
    paymentMethod: PaymentMethod;
    kitchenNote: string;
    idempotencyKey: string;
    gpsAuthToken?: string;
    customerLat?: number;
    customerLng?: number;
    customerPhone?: string;
    loyaltyVerificationToken?: string;
    expectedCouponId?: string;
    items: Array<{
      menuItemId: string;
      quantity: number;
      customizationIds: string[];
      specialInstructions: string;
    }>;
  }) {
    const sb = requireClient();
    const { data, error } = await sb.rpc('create_qr_order', {
      p_qr_token: payload.qrToken,
      p_customer_name: payload.customerName,
      p_order_type: payload.orderType,
      p_payment_method: payload.paymentMethod,
      p_kitchen_note: payload.kitchenNote,
      p_idempotency_key: payload.idempotencyKey,
      p_items: payload.items,
      p_gps_auth_token: payload.gpsAuthToken ?? null,
      p_customer_lat: payload.customerLat ?? null,
      p_customer_lng: payload.customerLng ?? null,
      p_customer_phone: payload.customerPhone ?? null,
      p_loyalty_verification_token: payload.loyaltyVerificationToken ?? null,
      p_expected_coupon_id: payload.expectedCouponId ?? null,
    });
    if (error) throw new Error(error.message);
    return data as {
      order_id: string;
      order_number: string;
      status: OrderStatus;
      total: number;
      deduplicated: boolean;
      restaurantUuid?: string;
      order?: Order;
    };
  },

  async verifyGpsLocation(
    token: string,
    latitude: number,
    longitude: number,
  ): Promise<{ gpsRequired: boolean; authorized: boolean; gpsAuthToken: string | null }> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('verify_qr_gps_location', {
      p_token: token,
      p_latitude: latitude,
      p_longitude: longitude,
    });
    if (error) throw new Error(error.message);
    return data as { gpsRequired: boolean; authorized: boolean; gpsAuthToken: string | null };
  },

  async confirmLoyaltyPhone(
    qrToken: string,
    phone: string,
    subtotal = 0,
  ): Promise<LoyaltyOtpVerifyResponse> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('confirm_loyalty_phone', {
      p_qr_token: qrToken,
      p_phone: phone,
      p_subtotal: subtotal,
    });
    if (error) throw new Error(error.message);
    return data as LoyaltyOtpVerifyResponse;
  },

  async sendLoyaltyOtp(qrToken: string, phone: string): Promise<LoyaltyOtpSendResponse> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('request_loyalty_phone_otp', {
      p_qr_token: qrToken,
      p_phone: phone,
      p_return_preview: true,
    });
    if (error) throw new Error(error.message);
    return data as LoyaltyOtpSendResponse;
  },

  async verifyLoyaltyOtp(
    qrToken: string,
    phone: string,
    otp: string,
    subtotal = 0,
  ): Promise<LoyaltyOtpVerifyResponse> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('verify_loyalty_phone_otp', {
      p_qr_token: qrToken,
      p_phone: phone,
      p_otp: otp,
    });
    if (error) throw new Error(error.message);
    const verified = data as LoyaltyOtpVerifyResponse;
    const { data: loyaltyData, error: loyaltyErr } = await sb.rpc('check_loyalty_coupons', {
      p_qr_token: qrToken,
      p_phone: verified.normalizedPhone,
      p_verification_token: verified.verificationToken,
      p_subtotal: subtotal,
    });
    if (loyaltyErr) throw new Error(loyaltyErr.message);
    return {
      ...verified,
      loyalty: loyaltyData as LoyaltyCouponCheckResponse,
    };
  },

  async checkLoyaltyCoupons(
    qrToken: string,
    phone: string,
    verificationToken: string,
    subtotal: number,
  ): Promise<LoyaltyCouponCheckResponse> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('check_loyalty_coupons', {
      p_qr_token: qrToken,
      p_phone: phone,
      p_verification_token: verificationToken,
      p_subtotal: subtotal,
    });
    if (error) throw new Error(error.message);
    return data as LoyaltyCouponCheckResponse;
  },

  async requestWaiter(
    token: string,
    requestType: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other',
    reason: string,
  ): Promise<WaiterCall & { restaurantUuid?: string }> {
    const sb = requireClient();
    const { data, error } = await sb.rpc('create_qr_waiter_request', {
      p_token: token,
      p_request_type: requestType,
      p_reason: reason,
    });
    if (error) throw new Error(error.message);
    return data as WaiterCall & { restaurantUuid?: string };
  },
};

export const directStaff = {
  async loadWorkspace(user: AuthUser) {
    const sb = requireClient(user.role);
    const rid = user.restaurantId;

    const [restRes, setRes, catRes, menuRes, tblRes, ordRes, wcRes, staffRes, gpsRes, couponRes] = await Promise.all([
      sb.from('restaurants').select('*').eq('id', rid).single(),
      sb.from('restaurant_settings').select('*').eq('restaurant_id', rid).single(),
      sb.from('menu_categories').select('*').eq('restaurant_id', rid).order('sort_order', { ascending: true }),
      sb.from('menu_items').select('*, menu_categories!inner(name)').eq('restaurant_id', rid).order('created_at', { ascending: true }),
      sb.from('tables').select('*, qr_sessions(id, token, is_active, created_at)').eq('restaurant_id', rid).order('table_number', { ascending: true }),
      sb.from('orders').select(ORDER_SELECT).eq('restaurant_id', rid).order('created_at', { ascending: false }).limit(200),
      sb.from('waiter_requests').select('*, tables!inner(table_number), qr_sessions(token)').eq('restaurant_id', rid).order('created_at', { ascending: false }).limit(80),
      user.role === 'owner'
        ? sb.from('restaurant_staff').select('id, role, is_active, created_at, profiles!inner(id, full_name, email, phone)').eq('restaurant_id', rid).order('created_at', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      user.role === 'owner'
        ? sb.rpc('owner_get_gps_settings')
        : Promise.resolve({ data: null, error: null }),
      user.role === 'owner'
        ? sb.rpc('owner_get_coupon_analytics', { p_restaurant_id: rid })
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (restRes.error) throw restRes.error;
    if (setRes.error) throw setRes.error;
    if (catRes.error) throw catRes.error;
    if (menuRes.error) throw menuRes.error;
    if (tblRes.error) throw tblRes.error;
    if (ordRes.error) throw ordRes.error;
    if (wcRes.error) throw wcRes.error;

    const r = restRes.data;
    const s = setRes.data;

    const settings: RestaurantSettings = {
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

    const categories: MenuCategoryRecord[] = (catRes.data ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      sortOrder: c.sort_order,
      isActive: c.is_active,
    }));

    const menuItems: MenuItem[] = (menuRes.data ?? []).map((row) => {
      const m = row as unknown as Record<string, unknown> & { menu_categories: { name: string } };
      return {
        id: String(m.id),
        name: String(m.name),
        category: m.menu_categories.name as MenuItem['category'],
        description: String(m.description ?? ''),
        price: Number(m.price),
        image: String(m.image_url),
        isBestseller: Boolean(m.is_bestseller),
        isRecommended: Boolean(m.is_recommended),
        isSpecialOffer: Boolean(m.is_special_offer),
        offerLabel: (m.offer_label as string | null) ?? undefined,
        isVeg: Boolean(m.is_veg),
        prepTimeMinutes: Number(m.prep_time_minutes ?? 12),
        available: Boolean(m.is_available),
        calories: m.calories ? Number(m.calories) : undefined,
        customizations: Array.isArray(m.customizations)
          ? (m.customizations as MenuItem['customizations'])
          : [],
      };
    });

    const tables: TableInfo[] = (tblRes.data ?? []).map((row) => {
      const t = row as unknown as {
        id: string;
        table_number: number;
        label: string;
        capacity: number;
        zone: TableInfo['zone'];
        occupancy_status: TableInfo['status'];
        is_active: boolean;
        qr_sessions: Array<{ token: string; is_active: boolean; created_at: string }>;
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
      };
    });

    const orders: Order[] = (ordRes.data ?? []).map((row) =>
      mapSupabaseOrderRow(row as unknown as Record<string, unknown>, r.slug),
    );

    const waiterCalls: WaiterCall[] = (wcRes.data ?? []).map((row) => {
      const w = row as unknown as {
        id: string;
        table_id: string;
        request_type: WaiterCall['requestType'];
        reason: string;
        status: WaiterCall['status'];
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

    const staff: StaffMember[] = (staffRes.data ?? []).map((row) => {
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

    const gpsSettings: GpsSettings | undefined =
      user.role === 'owner'
        ? ((gpsRes.data as GpsSettings | null) ?? { gpsEnabled: false, gpsRadiusMetres: 100 })
        : undefined;

    const couponStats: OwnerCouponStats | undefined =
      user.role === 'owner'
        ? ((couponRes.data as OwnerCouponStats | null) ?? {
            couponsGenerated: 0,
            couponsActive: 0,
            couponsRedeemed: 0,
            couponsExpired: 0,
            totalDiscountGranted: 0,
          })
        : undefined;

    return {
      settings,
      gpsSettings,
      couponStats,
      categories,
      menuItems,
      tables,
      orders,
      waiterCalls,
      staff,
    };
  },

  async updateOrderStatus(
    user: AuthUser,
    orderId: string,
    status: OrderStatus,
    note?: string,
  ): Promise<Order> {
    const sb = requireClient(user.role);
    const { error } = await sb.rpc('transition_order_status', {
      p_restaurant_id: user.restaurantId,
      p_order_id: orderId,
      p_to_status: status,
      p_actor_id: user.userId,
      p_actor_role: user.role,
      p_note: note ?? null,
    });
    if (error) throw new Error(error.message);

    const { data: updated, error: fetchErr } = await sb
      .from('orders')
      .select(ORDER_SELECT)
      .eq('id', orderId)
      .single();
    if (fetchErr || !updated) throw new Error('Order updated but could not reload.');
    const mapped = mapSupabaseOrderRow(updated as unknown as Record<string, unknown>, user.restaurantSlug);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'order:updated', { order: mapped }, user.role);
    if (updated.qr_session_id) {
      broadcastRealtime(
        `qr-table:${String(updated.qr_session_id)}`,
        'order:updated',
        {
          orderId: mapped.id,
          status: mapped.status,
        },
        user.role,
      );
    }
    return mapped;
  },

  async toggleItemPrepared(user: AuthUser, orderId: string, itemId: string, current: boolean) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('order_items')
      .update({ is_prepared: !current })
      .eq('id', itemId)
      .eq('order_id', orderId)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(
      `restaurant:${user.restaurantId}`,
      'order:item_updated',
      {
        orderId,
        itemId,
        isPrepared: !current,
      },
      user.role,
    );
    return !current;
  },

  async updateOrderPriority(user: AuthUser, orderId: string, priority: OrderPriority) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('orders')
      .update({ priority })
      .eq('id', orderId)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(
      `restaurant:${user.restaurantId}`,
      'order:priority_updated',
      {
        id: orderId,
        priority,
      },
      user.role,
    );
  },

  async updateOrderEta(user: AuthUser, orderId: string, estimatedMinutes: number) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('orders')
      .update({ estimated_minutes: estimatedMinutes })
      .eq('id', orderId)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(
      `restaurant:${user.restaurantId}`,
      'order:eta_updated',
      {
        id: orderId,
        estimatedMinutes,
      },
      user.role,
    );
  },

  async updateWaiterRequest(
    user: AuthUser,
    id: string,
    status: 'pending' | 'acknowledged' | 'resolved',
  ) {
    const sb = requireClient(user.role);
    const patch: Record<string, unknown> = { status };
    if (status === 'acknowledged') patch.acknowledged_by = user.userId;
    if (status === 'resolved') patch.resolved_by = user.userId;
    const { error } = await sb
      .from('waiter_requests')
      .update(patch)
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'waiter:updated', { id, status }, user.role);
  },

  async resolveAllWaiterRequests(user: AuthUser) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('waiter_requests')
      .update({ status: 'resolved', resolved_by: user.userId })
      .eq('restaurant_id', user.restaurantId)
      .neq('status', 'resolved');
    if (error) throw new Error(error.message);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'waiter:cleared', {}, user.role);
  },

  async toggleAvailability(
    menuItemId: string,
    available: boolean,
    restaurantId?: string,
    portal: StaffPortal = 'owner',
  ) {
    const sb = requireClient(portal);
    let query = sb
      .from('menu_items')
      .update({ is_available: available })
      .eq('id', menuItemId);
    if (restaurantId) {
      query = query.eq('restaurant_id', restaurantId);
    }
    const { error } = await query;
    if (error) throw new Error(error.message);
    if (restaurantId) broadcastRealtime(`restaurant:${restaurantId}`, 'menu:updated', {}, portal);
  },

  async updateOrderPayment(user: AuthUser, orderId: string, paymentStatus: PaymentStatus) {
    const sb = requireClient(user.role);
    const { error } = await sb.rpc('update_order_payment_status_atomic', {
      p_restaurant_id: user.restaurantId,
      p_order_id: orderId,
      p_payment_status: paymentStatus,
      p_actor_id: user.userId,
      p_actor_role: user.role,
    });
    if (error) throw new Error(error.message);
    broadcastRealtime(
      `restaurant:${user.restaurantId}`,
      'order:payment_updated',
      {
        id: orderId,
        paymentStatus,
      },
      user.role,
    );
  },

  async fetchOwnerCouponStats(user: AuthUser): Promise<OwnerCouponStats | null> {
    if (user.role !== 'owner') return null;
    const sb = requireClient(user.role);
    const { data, error } = await sb.rpc('owner_get_coupon_analytics', {
      p_restaurant_id: user.restaurantId,
    });
    if (error) return null;
    return data as OwnerCouponStats;
  },

  async uploadMenuImage(user: AuthUser, file: File): Promise<string> {
    const sb = requireClient(user.role);
    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${user.restaurantId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await sb.storage.from('menu-images').upload(path, file);
    if (error) throw new Error(error.message);
    const { data } = sb.storage.from('menu-images').getPublicUrl(path);
    return data.publicUrl;
  },

  async createMenuItem(user: AuthUser, item: Omit<MenuItem, 'id'>): Promise<MenuItem> {
    const sb = requireClient(user.role);
    const { data: cat } = await sb
      .from('menu_categories')
      .select('id')
      .eq('restaurant_id', user.restaurantId)
      .eq('name', item.category)
      .maybeSingle();

    let categoryId = cat?.id;
    if (!categoryId) {
      const { data: newCat, error: catErr } = await sb
        .from('menu_categories')
        .insert({ restaurant_id: user.restaurantId, name: item.category, sort_order: 99 })
        .select('id')
        .single();
      if (catErr) throw new Error(catErr.message);
      categoryId = newCat.id;
    }

    const { data, error } = await sb
      .from('menu_items')
      .insert({
        restaurant_id: user.restaurantId,
        category_id: categoryId,
        name: item.name,
        description: item.description,
        price: item.price,
        image_url: item.image,
        is_bestseller: Boolean(item.isBestseller),
        is_recommended: Boolean(item.isRecommended),
        is_special_offer: Boolean(item.isSpecialOffer),
        offer_label: item.offerLabel ?? null,
        is_veg: item.isVeg,
        prep_time_minutes: item.prepTimeMinutes,
        is_available: item.available,
        calories: item.calories ?? null,
        customizations: item.customizations,
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'menu:updated', {}, user.role);
    return { ...item, id: data.id };
  },

  async updateMenuItem(user: AuthUser, id: string, patch: Partial<MenuItem>) {
    const sb = requireClient(user.role);
    const dbPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) dbPatch.name = patch.name;
    if (patch.description !== undefined) dbPatch.description = patch.description;
    if (patch.price !== undefined) dbPatch.price = patch.price;
    if (patch.image !== undefined) dbPatch.image_url = patch.image;
    if (patch.isBestseller !== undefined) dbPatch.is_bestseller = patch.isBestseller;
    if (patch.isRecommended !== undefined) dbPatch.is_recommended = patch.isRecommended;
    if (patch.isSpecialOffer !== undefined) dbPatch.is_special_offer = patch.isSpecialOffer;
    if (patch.offerLabel !== undefined) dbPatch.offer_label = patch.offerLabel ?? null;
    if (patch.isVeg !== undefined) dbPatch.is_veg = patch.isVeg;
    if (patch.prepTimeMinutes !== undefined) dbPatch.prep_time_minutes = patch.prepTimeMinutes;
    if (patch.available !== undefined) dbPatch.is_available = patch.available;
    if (patch.calories !== undefined) dbPatch.calories = patch.calories ?? null;
    if (patch.customizations !== undefined) dbPatch.customizations = patch.customizations;
    if (patch.category !== undefined) {
      const { data: cat } = await sb
        .from('menu_categories')
        .select('id')
        .eq('restaurant_id', user.restaurantId)
        .eq('name', patch.category)
        .maybeSingle();
      if (cat?.id) {
        dbPatch.category_id = cat.id;
      } else {
        const { data: newCat, error: catErr } = await sb
          .from('menu_categories')
          .insert({ restaurant_id: user.restaurantId, name: patch.category, sort_order: 99 })
          .select('id')
          .single();
        if (catErr) throw new Error(catErr.message);
        dbPatch.category_id = newCat.id;
      }
    }

    const { error } = await sb
      .from('menu_items')
      .update(dbPatch)
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'menu:updated', {}, user.role);
  },

  async deleteMenuItem(user: AuthUser, id: string) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('menu_items')
      .delete()
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
    broadcastRealtime(`restaurant:${user.restaurantId}`, 'menu:updated', {}, user.role);
  },

  async createCategory(user: AuthUser, name: string, sortOrder: number): Promise<MenuCategoryRecord> {
    const sb = requireClient(user.role);
    const { data, error } = await sb
      .from('menu_categories')
      .insert({ restaurant_id: user.restaurantId, name, sort_order: sortOrder })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return { id: data.id, name: data.name, sortOrder: data.sort_order, isActive: data.is_active };
  },

  async deleteCategory(user: AuthUser, id: string) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('menu_categories')
      .delete()
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error('Category cannot be deleted while items belong to it.');
  },

  async createTable(
    user: AuthUser,
    table: Omit<TableInfo, 'id' | 'token' | 'restaurantId' | 'qrGeneratedAt'>,
  ): Promise<TableInfo> {
    const sb = requireClient(user.role);
    const { data: tRow, error: tErr } = await sb
      .from('tables')
      .insert({
        restaurant_id: user.restaurantId,
        table_number: table.number,
        label: table.label,
        capacity: table.capacity,
        zone: table.zone,
        occupancy_status: table.status,
        is_active: table.isActive,
      })
      .select('*')
      .single();
    if (tErr) {
      if (tErr.code === '23505') {
        throw new Error(`Table #${table.number} already exists. Please choose another table number.`);
      }
      throw new Error(tErr.message);
    }

    const token = generateSecureTableToken(user.restaurantSlug, table.number);
    const { data: qRow, error: qErr } = await sb
      .from('qr_sessions')
      .insert({
        restaurant_id: user.restaurantId,
        table_id: tRow.id,
        token,
        is_active: true,
        created_by: user.userId,
      })
      .select('*')
      .single();
    if (qErr) {
      await sb.from('tables').delete().eq('id', tRow.id);
      throw new Error(qErr.message);
    }

    return {
      ...table,
      id: tRow.id,
      restaurantId: user.restaurantSlug,
      token: qRow.token,
      qrGeneratedAt: qRow.created_at,
    };
  },

  async updateTable(user: AuthUser, id: string, patch: Partial<TableInfo>) {
    const sb = requireClient(user.role);
    const dbPatch: Record<string, unknown> = {};
    if (patch.number !== undefined) dbPatch.table_number = patch.number;
    if (patch.label !== undefined) dbPatch.label = patch.label;
    if (patch.capacity !== undefined) dbPatch.capacity = patch.capacity;
    if (patch.zone !== undefined) dbPatch.zone = patch.zone;
    if (patch.status !== undefined) dbPatch.occupancy_status = patch.status;
    if (patch.isActive !== undefined) dbPatch.is_active = patch.isActive;
    const { error } = await sb
      .from('tables')
      .update(dbPatch)
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
  },

  async deleteTable(user: AuthUser, id: string) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('tables')
      .delete()
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
  },

  async regenerateQr(user: AuthUser, tableId: string, tableNumber: number) {
    const sb = requireClient(user.role);
    await sb
      .from('qr_sessions')
      .update({ is_active: false, revoked_at: new Date().toISOString() })
      .eq('table_id', tableId)
      .eq('is_active', true);

    const token = generateSecureTableToken(user.restaurantSlug, tableNumber);
    const { data, error } = await sb
      .from('qr_sessions')
      .insert({
        restaurant_id: user.restaurantId,
        table_id: tableId,
        token,
        is_active: true,
        created_by: user.userId,
      })
      .select('token, created_at')
      .single();
    if (error) throw new Error(error.message);
    return { token: data.token, qrGeneratedAt: data.created_at };
  },

  async updateSettings(user: AuthUser, patch: Partial<RestaurantSettings>) {
    const sb = requireClient(user.role);
    const rPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) rPatch.name = patch.name;
    if (patch.brandSubtitle !== undefined) rPatch.brand_subtitle = patch.brandSubtitle;
    if (patch.tagline !== undefined) rPatch.tagline = patch.tagline;
    if (patch.address !== undefined) rPatch.address = patch.address;
    if (patch.phone !== undefined) rPatch.phone = patch.phone;
    if (patch.email !== undefined) rPatch.email = patch.email;
    if (patch.openingHours !== undefined) rPatch.opening_hours = patch.openingHours;
    if (Object.keys(rPatch).length > 0) {
      const { error } = await sb.from('restaurants').update(rPatch).eq('id', user.restaurantId);
      if (error) throw new Error(error.message);
    }

    const sPatch: Record<string, unknown> = {};
    if (patch.taxRatePercent !== undefined) sPatch.tax_rate_percent = patch.taxRatePercent;
    if (patch.serviceChargePercent !== undefined) sPatch.service_charge_percent = patch.serviceChargePercent;
    if (patch.currencySymbol !== undefined) sPatch.currency_symbol = patch.currencySymbol;
    if (patch.gstNumber !== undefined) sPatch.gst_number = patch.gstNumber;
    if (patch.wifiPassword !== undefined) sPatch.wifi_password = patch.wifiPassword;
    if (patch.qrBaseUrl !== undefined) sPatch.qr_base_url = patch.qrBaseUrl || null;
    if (Object.keys(sPatch).length > 0) {
      const { error } = await sb
        .from('restaurant_settings')
        .update(sPatch)
        .eq('restaurant_id', user.restaurantId);
      if (error) throw new Error(error.message);
    }
  },

  async loadLiveQueue(user: AuthUser) {
    const sb = requireClient(user.role);
    const rid = user.restaurantId;

    const [tblRes, ordRes, wcRes] = await Promise.all([
      sb
        .from('tables')
        .select('*, qr_sessions(id, token, is_active, created_at)')
        .eq('restaurant_id', rid)
        .order('table_number', { ascending: true }),
      sb
        .from('orders')
        .select(ORDER_SELECT)
        .eq('restaurant_id', rid)
        .order('created_at', { ascending: false })
        .limit(150),
      sb
        .from('waiter_requests')
        .select('*, tables!inner(table_number), qr_sessions(token)')
        .eq('restaurant_id', rid)
        .order('created_at', { ascending: false })
        .limit(60),
    ]);

    if (tblRes.error) throw tblRes.error;
    if (ordRes.error) throw ordRes.error;
    if (wcRes.error) throw wcRes.error;

    const tables: TableInfo[] = (tblRes.data ?? []).map((row) => {
      const t = row as unknown as {
        id: string;
        table_number: number;
        label: string;
        capacity: number;
        zone: TableInfo['zone'];
        occupancy_status: TableInfo['status'];
        is_active: boolean;
        qr_sessions: Array<{ token: string; is_active: boolean; created_at: string }>;
      };
      const activeQr = t.qr_sessions?.find((q) => q.is_active) ?? t.qr_sessions?.[0];
      return {
        id: t.id,
        restaurantId: user.restaurantSlug,
        number: t.table_number,
        token: activeQr?.token ?? '',
        label: t.label,
        capacity: t.capacity,
        zone: t.zone,
        status: t.occupancy_status,
        isActive: t.is_active,
        qrGeneratedAt: activeQr?.created_at ?? new Date().toISOString(),
      };
    });

    const orders: Order[] = (ordRes.data ?? []).map((row) =>
      mapSupabaseOrderRow(row as unknown as Record<string, unknown>, user.restaurantSlug),
    );

    const waiterCalls: WaiterCall[] = (wcRes.data ?? []).map((row) => {
      const w = row as unknown as {
        id: string;
        table_id: string;
        request_type: WaiterCall['requestType'];
        reason: string;
        status: WaiterCall['status'];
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

    return { tables, orders, waiterCalls };
  },

  async fetchOrderById(user: AuthUser, orderId: string): Promise<Order | null> {
    const sb = requireClient(user.role);
    const { data, error } = await sb
      .from('orders')
      .select(ORDER_SELECT)
      .eq('id', orderId)
      .eq('restaurant_id', user.restaurantId)
      .maybeSingle();
    if (error || !data) return null;
    return mapSupabaseOrderRow(data as unknown as Record<string, unknown>, user.restaurantSlug);
  },

  async fetchWaiterCallById(user: AuthUser, callId: string): Promise<WaiterCall | null> {
    const sb = requireClient(user.role);
    const { data, error } = await sb
      .from('waiter_requests')
      .select('*, tables!inner(table_number), qr_sessions(token)')
      .eq('id', callId)
      .eq('restaurant_id', user.restaurantId)
      .maybeSingle();
    if (error || !data) return null;
    const w = data as unknown as {
      id: string;
      table_id: string;
      request_type: WaiterCall['requestType'];
      reason: string;
      status: WaiterCall['status'];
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
  },

  async createStaffMember(
    user: AuthUser,
    payload: { fullName: string; email: string; password: string; role: 'manager' | 'owner' },
  ): Promise<StaffMember> {
    const ownerSb = requireClient(user.role);
    const ephemeralSb = createEphemeralSupabaseClient();
    if (!ephemeralSb) {
      throw new Error('Supabase is not configured.');
    }

    const email = payload.email.trim().toLowerCase();
    const fullName = payload.fullName.trim();
    let isExistingUser = false;

    const { data: signUpData, error: signUpErr } = await ephemeralSb.auth.signUp({
      email,
      password: payload.password,
      options: {
        data: { full_name: fullName },
      },
    });

    if (signUpErr) {
      const msg = signUpErr.message.toLowerCase();
      if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
        isExistingUser = true;
      } else {
        throw new Error(signUpErr.message);
      }
    } else if (
      signUpData.user &&
      Array.isArray(signUpData.user.identities) &&
      signUpData.user.identities.length === 0
    ) {
      // Supabase returns empty identities when email already exists and confirmation is on
      isExistingUser = true;
    }

    const { data: staffData, error: rpcErr } = await ownerSb.rpc('owner_provision_staff_member', {
      p_email: email,
      p_full_name: fullName,
      p_role: payload.role,
      p_password: isExistingUser ? payload.password : null,
    });

    if (rpcErr) {
      throw new Error(rpcErr.message);
    }
    return staffData as StaffMember;
  },

  async getGpsSettings(user: AuthUser): Promise<GpsSettings> {
    if (user.role !== 'owner') {
      throw new Error('Only an active restaurant owner can view GPS settings.');
    }
    const sb = requireClient(user.role);
    const { data, error } = await sb.rpc('owner_get_gps_settings');
    if (error) throw new Error(error.message);
    return data as GpsSettings;
  },

  async saveGpsSettings(
    user: AuthUser,
    payload: {
      gpsEnabled: boolean;
      gpsRadiusMetres: number;
      latitude?: number;
      longitude?: number;
    },
  ): Promise<GpsSettings> {
    if (user.role !== 'owner') {
      throw new Error('Only an active restaurant owner can modify GPS settings.');
    }
    const sb = requireClient(user.role);
    const { data, error } = await sb.rpc('owner_save_gps_settings', {
      p_gps_enabled: payload.gpsEnabled,
      p_gps_radius_metres: payload.gpsRadiusMetres,
      p_latitude: payload.latitude ?? null,
      p_longitude: payload.longitude ?? null,
    });
    if (error) throw new Error(error.message);
    return data as GpsSettings;
  },

  async updateStaffMember(
    user: AuthUser,
    id: string,
    patch: { role?: 'manager' | 'owner'; isActive?: boolean },
  ) {
    const sb = requireClient(user.role);
    const dbPatch: Record<string, unknown> = {};
    if (patch.role !== undefined) dbPatch.role = patch.role;
    if (patch.isActive !== undefined) dbPatch.is_active = patch.isActive;
    const { error } = await sb
      .from('restaurant_staff')
      .update(dbPatch)
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
  },

  async deleteStaffMember(user: AuthUser, id: string) {
    const sb = requireClient(user.role);
    const { error } = await sb
      .from('restaurant_staff')
      .delete()
      .eq('id', id)
      .eq('restaurant_id', user.restaurantId);
    if (error) throw new Error(error.message);
  },

  computeAnalyticsFromOrders(
    orders: Order[],
    period: 'daily' | 'weekly' | 'monthly',
  ): OwnerAnalyticsResponse {
    const nonCancelled = orders.filter((o) => o.status !== 'cancelled');
    const completed = orders.filter((o) => o.status === 'completed' || o.status === 'served');
    const active = orders.filter((o) => ['new', 'accepted', 'preparing', 'ready'].includes(o.status));
    const cancelled = orders.filter((o) => o.status === 'cancelled');
    const totalRevenue = nonCancelled.reduce((s, o) => s + o.total, 0);
    const avgOrderValue = nonCancelled.length ? Math.round(totalRevenue / nonCancelled.length) : 0;

    const bucketMap = new Map<string, { label: string; revenue: number; orders: number }>();
    const now = new Date();
    if (period === 'daily') {
      for (let h = 8; h <= 22; h += 2) {
        const lbl = `${String(h).padStart(2, '0')}:00`;
        bucketMap.set(lbl, { label: lbl, revenue: 0, orders: 0 });
      }
      const todayStr = now.toISOString().slice(0, 10);
      nonCancelled
        .filter((o) => o.createdAt.slice(0, 10) === todayStr)
        .forEach((o) => {
          const hr = new Date(o.createdAt).getHours();
          const evenHr = Math.min(22, Math.max(8, hr - (hr % 2)));
          const lbl = `${String(evenHr).padStart(2, '0')}:00`;
          const cur = bucketMap.get(lbl)!;
          cur.revenue += o.total;
          cur.orders += 1;
        });
    } else if (period === 'weekly') {
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date(now.getTime() - i * 86_400_000);
        bucketMap.set(d.toISOString().slice(0, 10), {
          label: days[d.getDay()],
          revenue: 0,
          orders: 0,
        });
      }
      nonCancelled.forEach((o) => {
        const cur = bucketMap.get(o.createdAt.slice(0, 10));
        if (cur) {
          cur.revenue += o.total;
          cur.orders += 1;
        }
      });
    } else {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        bucketMap.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, {
          label: months[d.getMonth()],
          revenue: 0,
          orders: 0,
        });
      }
      nonCancelled.forEach((o) => {
        const cur = bucketMap.get(o.createdAt.slice(0, 7));
        if (cur) {
          cur.revenue += o.total;
          cur.orders += 1;
        }
      });
    }

    const payMap = new Map<string, number>();
    const bestMap = new Map<string, { name: string; qty: number; rev: number }>();
    nonCancelled.forEach((o) => {
      payMap.set(o.paymentMethod, (payMap.get(o.paymentMethod) ?? 0) + o.total);
      o.items.forEach((i) => {
        const prev = bestMap.get(i.name) ?? { name: i.name, qty: 0, rev: 0 };
        prev.qty += i.quantity;
        prev.rev += i.quantity * i.unitPrice;
        bestMap.set(i.name, prev);
      });
    });

    return {
      summary: {
        totalRevenue: Math.round(totalRevenue),
        totalOrders: orders.length,
        completedOrders: completed.length,
        activeOrders: active.length,
        cancelledOrders: cancelled.length,
        avgOrderValue,
      },
      series: Array.from(bucketMap.values()),
      paymentBreakdown: Array.from(payMap.entries()).map(([name, value]) => ({
        name,
        value: Math.round(value),
      })),
      bestSelling: Array.from(bestMap.values())
        .sort((a, b) => b.rev - a.rev)
        .slice(0, 8),
    };
  },
};

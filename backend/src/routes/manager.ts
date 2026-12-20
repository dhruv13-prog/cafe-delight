import { Router } from 'express';
import { broadcastRestaurantEvent, supabaseAdmin } from '../config/supabase.js';
import { requireRole, requireStaffAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { mapOrderRow, type RawOrderRow } from '../services/orderMapper.js';
import {
  ToggleAvailabilitySchema,
  UpdateOrderEtaSchema,
  UpdateOrderPrioritySchema,
  UpdateOrderStatusSchema,
  UpdateWaiterRequestSchema,
} from '../validators/schemas.js';

export const managerRouter = Router();

managerRouter.use(requireStaffAuth, requireRole('manager', 'owner'));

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
 * GET /api/manager/workspace
 * Loads complete kitchen/manager workspace scoped strictly to the staff's restaurant.
 */
managerRouter.get('/workspace', requireRole('manager'), async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;

    const [restRes, settingsRes, tablesRes, ordersRes, waiterRes, menuRes] = await Promise.all([
      supabaseAdmin
        .from('restaurants')
        .select('id, slug, name, brand_subtitle, tagline, address, phone, email, opening_hours')
        .eq('id', restaurantId)
        .single(),
      supabaseAdmin
        .from('restaurant_settings')
        .select('tax_rate_percent, service_charge_percent, currency_symbol')
        .eq('restaurant_id', restaurantId)
        .single(),
      supabaseAdmin
        .from('tables')
        .select(
          `
          id,
          table_number,
          label,
          capacity,
          zone,
          occupancy_status,
          is_active,
          qr_sessions ( id, token, is_active, created_at )
        `,
        )
        .eq('restaurant_id', restaurantId)
        .order('table_number', { ascending: true }),
      supabaseAdmin
        .from('orders')
        .select(ORDER_SELECT)
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(150),
      supabaseAdmin
        .from('waiter_requests')
        .select(
          `
          id,
          table_id,
          request_type,
          reason,
          status,
          created_at,
          updated_at,
          tables!inner ( table_number ),
          qr_sessions ( token )
        `,
        )
        .eq('restaurant_id', restaurantId)
        .order('created_at', { ascending: false })
        .limit(60),
      supabaseAdmin
        .from('menu_items')
        .select(
          `
          id,
          name,
          description,
          price,
          image_url,
          is_veg,
          prep_time_minutes,
          is_available,
          menu_categories!inner ( name )
        `,
        )
        .eq('restaurant_id', restaurantId)
        .order('name', { ascending: true }),
    ]);

    if (restRes.error) throw restRes.error;
    if (tablesRes.error) throw tablesRes.error;
    if (ordersRes.error) throw ordersRes.error;
    if (waiterRes.error) throw waiterRes.error;
    if (menuRes.error) throw menuRes.error;

    const orders = ((ordersRes.data ?? []) as unknown as RawOrderRow[]).map(mapOrderRow);

    const tables = (tablesRes.data ?? []).map((t) => {
      const row = t as unknown as {
        id: string;
        table_number: number;
        label: string;
        capacity: number;
        zone: string;
        occupancy_status: string;
        is_active: boolean;
        qr_sessions: Array<{ id: string; token: string; is_active: boolean; created_at: string }>;
      };
      const activeQr = row.qr_sessions?.find((q) => q.is_active) ?? row.qr_sessions?.[0];
      const activeTableOrders = orders.filter(
        (o) =>
          o.tableId === row.id &&
          !['completed', 'cancelled'].includes(o.status),
      );
      return {
        id: row.id,
        restaurantId: restRes.data.slug,
        number: row.table_number,
        token: activeQr?.token ?? '',
        label: row.label,
        capacity: row.capacity,
        zone: row.zone,
        status: row.occupancy_status,
        isActive: row.is_active,
        activeOrderCount: activeTableOrders.length,
        activeOrderTotal: activeTableOrders.reduce((s, o) => s + o.total, 0),
      };
    });

    const waiterCalls = (waiterRes.data ?? []).map((w) => {
      const row = w as unknown as {
        id: string;
        table_id: string;
        request_type: string;
        reason: string;
        status: string;
        created_at: string;
        updated_at: string;
        tables: { table_number: number };
        qr_sessions: { token: string } | null;
      };
      return {
        id: row.id,
        tableId: row.table_id,
        tableNumber: row.tables.table_number,
        tableToken: row.qr_sessions?.token ?? '',
        requestType: row.request_type,
        reason: row.reason,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    const menuItems = (menuRes.data ?? []).map((m) => {
      const row = m as unknown as {
        id: string;
        name: string;
        description: string;
        price: number | string;
        image_url: string;
        is_veg: boolean;
        prep_time_minutes: number;
        is_available: boolean;
        menu_categories: { name: string };
      };
      return {
        id: row.id,
        name: row.name,
        category: row.menu_categories.name,
        description: row.description,
        price: Number(row.price),
        image: row.image_url,
        isVeg: row.is_veg,
        prepTimeMinutes: row.prep_time_minutes,
        available: row.is_available,
        customizations: [],
      };
    });

    res.json({
      restaurant: restRes.data,
      settings: {
        currencySymbol: settingsRes.data?.currency_symbol ?? '₹',
        taxRatePercent: Number(settingsRes.data?.tax_rate_percent ?? 5),
        serviceChargePercent: Number(settingsRes.data?.service_charge_percent ?? 0),
      },
      tables,
      orders,
      waiterCalls,
      menuItems,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/manager/orders
 * Supports filtering by status, orderType, dateFrom, dateTo, search
 */
managerRouter.get('/orders', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { status, orderType, dateFrom, dateTo, search } = req.query;

    let query = supabaseAdmin
      .from('orders')
      .select(ORDER_SELECT)
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(200);

    if (typeof status === 'string' && status !== 'all') {
      if (status === 'active') {
        query = query.in('status', ['new', 'accepted', 'preparing', 'ready', 'served']);
      } else {
        query = query.eq('status', status);
      }
    }

    if (typeof orderType === 'string' && (orderType === 'Dine-In' || orderType === 'Takeaway')) {
      query = query.eq('order_type', orderType);
    }

    if (typeof dateFrom === 'string' && dateFrom) {
      query = query.gte('created_at', dateFrom);
    }
    if (typeof dateTo === 'string' && dateTo) {
      query = query.lte('created_at', dateTo);
    }

    const { data, error } = await query;
    if (error) throw error;

    let orders = ((data ?? []) as unknown as RawOrderRow[]).map(mapOrderRow);
    if (typeof search === 'string' && search.trim()) {
      const q = search.trim().toLowerCase();
      orders = orders.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q) ||
          String(o.tableNumber).includes(q) ||
          o.items.some((i) => i.name.toLowerCase().includes(q)),
      );
    }

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/orders/:id/status
 * Updates order status via atomic PostgreSQL RPC + audit log + Realtime broadcast
 */
managerRouter.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const body = UpdateOrderStatusSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const orderId = req.params.id;

    const { error: rpcErr } = await supabaseAdmin.rpc('transition_order_status', {
      p_restaurant_id: restaurantId,
      p_order_id: orderId,
      p_to_status: body.status,
      p_actor_id: req.staff!.userId,
      p_actor_role: req.staff!.role,
      p_note: body.note ?? null,
    });

    if (rpcErr) {
      throw new Error(rpcErr.message);
    }

    const { data: updatedRow, error: fetchErr } = await supabaseAdmin
      .from('orders')
      .select(ORDER_SELECT)
      .eq('id', orderId)
      .eq('restaurant_id', restaurantId)
      .single();

    if (fetchErr || !updatedRow) {
      throw fetchErr ?? new HttpError(404, 'Order not found.');
    }

    const mapped = mapOrderRow(updatedRow as unknown as RawOrderRow);
    const rawQrId = (updatedRow as unknown as { qr_session_id: string | null }).qr_session_id;

    await Promise.all([
      broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'order:updated', { order: mapped }),
      rawQrId
        ? broadcastRestaurantEvent(`qr-table:${rawQrId}`, 'order:updated', { order: mapped })
        : Promise.resolve(),
    ]);

    res.json({ order: mapped });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/orders/:id/items/:itemId/prepared
 */
managerRouter.patch('/orders/:id/items/:itemId/prepared', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { id: orderId, itemId } = req.params;

    const { data: existing, error: findErr } = await supabaseAdmin
      .from('order_items')
      .select('id, is_prepared')
      .eq('id', itemId)
      .eq('order_id', orderId)
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (findErr || !existing) {
      throw new HttpError(404, 'Order item not found.');
    }

    const { data: updated, error: updErr } = await supabaseAdmin
      .from('order_items')
      .update({ is_prepared: !existing.is_prepared })
      .eq('id', itemId)
      .eq('restaurant_id', restaurantId)
      .select('id, is_prepared')
      .single();

    if (updErr) throw updErr;

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'order:item_updated', {
      orderId,
      itemId: updated.id,
      isPrepared: updated.is_prepared,
    });

    res.json({ item: updated });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/orders/:id/priority
 */
managerRouter.patch('/orders/:id/priority', async (req, res, next) => {
  try {
    const body = UpdateOrderPrioritySchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const { data, error } = await supabaseAdmin
      .from('orders')
      .update({ priority: body.priority })
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('id, priority')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Order not found.');

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'order:priority_updated', data);
    res.json({ order: data });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/orders/:id/eta
 */
managerRouter.patch('/orders/:id/eta', async (req, res, next) => {
  try {
    const body = UpdateOrderEtaSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;
    const { data, error } = await supabaseAdmin
      .from('orders')
      .update({ estimated_minutes: body.estimatedMinutes })
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('id, estimated_minutes, qr_session_id')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Order not found.');

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'order:eta_updated', {
      id: data.id,
      estimatedMinutes: data.estimated_minutes,
    });
    res.json({ id: data.id, estimatedMinutes: data.estimated_minutes });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/manager/waiter-requests & PATCH /api/manager/waiter-requests/:id
 */
managerRouter.get('/waiter-requests', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;
    const { data, error } = await supabaseAdmin
      .from('waiter_requests')
      .select(
        `
        id,
        table_id,
        request_type,
        reason,
        status,
        created_at,
        updated_at,
        tables!inner ( table_number ),
        qr_sessions ( token )
      `,
      )
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(80);

    if (error) throw error;
    res.json({
      waiterCalls: (data ?? []).map((w) => {
        const row = w as unknown as {
          id: string;
          table_id: string;
          request_type: string;
          reason: string;
          status: string;
          created_at: string;
          updated_at: string;
          tables: { table_number: number };
          qr_sessions: { token: string } | null;
        };
        return {
          id: row.id,
          tableId: row.table_id,
          tableNumber: row.tables.table_number,
          tableToken: row.qr_sessions?.token ?? '',
          requestType: row.request_type,
          reason: row.reason,
          status: row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/waiter-requests/resolve-all
 */
managerRouter.patch('/waiter-requests/resolve-all', async (req, res, next) => {
  try {
    const restaurantId = req.staff!.restaurantId;

    const { data, error } = await supabaseAdmin
      .from('waiter_requests')
      .update({
        status: 'resolved',
        resolved_by: req.staff!.userId,
      })
      .eq('restaurant_id', restaurantId)
      .neq('status', 'resolved')
      .select('id');

    if (error) throw error;

    const clearedCount = (data ?? []).length;

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: req.staff!.role,
      action: 'waiter_request.cleared_all',
      entity_type: 'waiter_request',
      metadata: { clearedCount },
    });

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'waiter:cleared', {
      clearedCount,
    });

    res.json({ clearedCount });
  } catch (err) {
    next(err);
  }
});

managerRouter.patch('/waiter-requests/:id', async (req, res, next) => {
  try {
    const body = UpdateWaiterRequestSchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const patch: Record<string, unknown> = { status: body.status };
    if (body.status === 'acknowledged') patch.acknowledged_by = req.staff!.userId;
    if (body.status === 'resolved') patch.resolved_by = req.staff!.userId;

    const { data, error } = await supabaseAdmin
      .from('waiter_requests')
      .update(patch)
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('id, status, qr_session_id')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Waiter request not found.');

    await supabaseAdmin.from('audit_logs').insert({
      restaurant_id: restaurantId,
      actor_user_id: req.staff!.userId,
      actor_role: req.staff!.role,
      action: `waiter_request.${body.status}`,
      entity_type: 'waiter_request',
      entity_id: data.id,
    });

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'waiter:updated', {
      id: data.id,
      status: data.status,
    });

    res.json({ waiterRequest: data });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/manager/menu/:id/availability (86 / Sold Out toggle)
 */
managerRouter.patch('/menu/:id/availability', async (req, res, next) => {
  try {
    const body = ToggleAvailabilitySchema.parse(req.body);
    const restaurantId = req.staff!.restaurantId;

    const { data, error } = await supabaseAdmin
      .from('menu_items')
      .update({ is_available: body.available })
      .eq('id', req.params.id)
      .eq('restaurant_id', restaurantId)
      .select('id, name, is_available')
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new HttpError(404, 'Menu item not found.');

    await broadcastRestaurantEvent(`restaurant:${restaurantId}`, 'menu:updated', {
      id: data.id,
      available: data.is_available,
    });

    res.json({ id: data.id, available: data.is_available });
  } catch (err) {
    next(err);
  }
});

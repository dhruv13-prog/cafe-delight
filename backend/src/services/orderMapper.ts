import crypto from 'node:crypto';

export function generateSecureToken(slug: string, tableNumber: number): string {
  const prefix =
    slug
      .split(/[^a-zA-Z0-9]+/)
      .filter(Boolean)
      .map((p) => p[0]?.toLowerCase() ?? '')
      .join('')
      .slice(0, 3) || 'tt';

  const padded = String(tableNumber).padStart(2, '0');
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let rand = '';
  for (let i = 0; i < bytes.length; i += 1) {
    rand += alphabet[bytes[i] % alphabet.length];
  }
  return `${prefix}-t${padded}-${rand}`;
}

export interface RawOrderRow {
  id: string;
  restaurant_id: string;
  table_id: string | null;
  table_number?: number | null;
  qr_session_id: string | null;
  order_number: string;
  customer_name: string;
  order_type: 'Dine-In' | 'Takeaway';
  status: string;
  priority: 'normal' | 'rush';
  subtotal: number | string;
  tax_amount: number | string;
  service_charge_amount: number | string;
  discount_amount: number | string;
  coupon_code?: string | null;
  total: number | string;
  payment_method: string;
  payment_status: string;
  estimated_minutes: number;
  kitchen_note: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  tables?: { table_number: number; label: string } | null;
  qr_sessions?: { token: string } | null;
  order_items?: Array<{
    id: string;
    menu_item_id: string | null;
    item_name: string;
    quantity: number;
    unit_price: number | string;
    selected_customizations: Array<{ id: string; label: string; priceDelta: number }>;
    special_instructions: string | null;
    is_prepared: boolean;
  }>;
  order_status_history?: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    note: string | null;
    created_at: string;
  }>;
}

export function mapOrderRow(row: RawOrderRow) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    orderNumber: row.order_number,
    tableId: row.table_id ?? '',
    tableNumber: row.tables?.table_number ?? row.table_number ?? 0,
    tableToken: row.qr_sessions?.token ?? '',
    customerName: row.customer_name,
    orderType: row.order_type,
    status: row.status,
    priority: row.priority,
    items: (row.order_items ?? []).map((item) => ({
      id: item.id,
      menuItemId: item.menu_item_id ?? item.id,
      name: item.item_name,
      quantity: item.quantity,
      unitPrice: Number(item.unit_price),
      selectedCustomizations: Array.isArray(item.selected_customizations)
        ? item.selected_customizations
        : [],
      specialInstructions: item.special_instructions ?? undefined,
      isPrepared: item.is_prepared,
    })),
    statusHistory: (row.order_status_history ?? [])
      .slice()
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .map((h) => ({
        id: h.id,
        fromStatus: h.from_status,
        toStatus: h.to_status,
        note: h.note,
        createdAt: h.created_at,
      })),
    subtotal: Number(row.subtotal),
    taxAmount: Number(row.tax_amount),
    serviceChargeAmount: Number(row.service_charge_amount ?? 0),
    discountAmount: Number(row.discount_amount ?? 0),
    couponCode: row.coupon_code ?? undefined,
    total: Number(row.total),
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    estimatedMinutes: row.estimated_minutes,
    kitchenNote: row.kitchen_note ?? undefined,
    cancellationReason: row.cancellation_reason ?? undefined,
  };
}

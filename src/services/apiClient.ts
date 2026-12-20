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

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '')
  .trim()
  .replace(/\/+$/, '');

export const isBackendConfigured = Boolean(API_BASE);

const SESSION_KEY = 'tadka_staff_session_v1';

export interface StoredStaffSession {
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
  user: AuthUser;
}

export function loadStoredSession(): StoredStaffSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StoredStaffSession) : null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredStaffSession | null): void {
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_KEY);
    } else {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let refreshInFlight: Promise<StoredStaffSession | null> | null = null;
let authExpiredListener: (() => void) | null = null;

export function setAuthExpiredListener(listener: (() => void) | null): void {
  authExpiredListener = listener;
}

async function refreshStoredSession(session: StoredStaffSession): Promise<StoredStaffSession | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const refreshRes = await fetch(`${API_BASE}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: session.refreshToken }),
        });
        if (!refreshRes.ok) {
          saveStoredSession(null);
          return null;
        }
        const refreshed = (await refreshRes.json()) as {
          accessToken: string;
          refreshToken: string;
          expiresAt?: number;
        };
        const updatedSession: StoredStaffSession = {
          ...session,
          accessToken: refreshed.accessToken,
          refreshToken: refreshed.refreshToken,
          expiresAt: refreshed.expiresAt,
        };
        saveStoredSession(updatedSession);
        return updatedSession;
      } catch {
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

async function rawFetch<T>(
  path: string,
  options: RequestInit = {},
  authRequired = false,
): Promise<T> {
  if (!API_BASE) {
    throw new ApiRequestError(503, 'Backend API URL is not configured.');
  }

  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const session = loadStoredSession();
  if (authRequired && session?.accessToken) {
    headers.set('Authorization', `Bearer ${session.accessToken}`);
  }

  let res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  // Auto-refresh expired JWT once (deduplicated across concurrent requests)
  if (res.status === 401 && authRequired && session?.refreshToken) {
    const updatedSession = await refreshStoredSession(session);
    if (updatedSession) {
      headers.set('Authorization', `Bearer ${updatedSession.accessToken}`);
      res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers,
      });
    }
  }

  if (res.status === 401 && authRequired) {
    saveStoredSession(null);
    authExpiredListener?.();
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    throw new ApiRequestError(
      res.status,
      (data as { error?: string } | null)?.error || `Request failed (${res.status})`,
      (data as { code?: string } | null)?.code,
    );
  }

  return data as T;
}

export const authApi = {
  login: (payload: { email: string; password: string; portal: 'owner' | 'manager' }) =>
    rawFetch<{
      session: { accessToken: string; refreshToken: string; expiresAt?: number };
      user: AuthUser;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => rawFetch<{ user: AuthUser }>('/api/auth/me', {}, true),
  logout: () => rawFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, true),
};

export const publicApi = {
  resolveQr: (token: string, r?: string | null, t?: string | null) => {
    const params = new URLSearchParams();
    if (r) params.set('r', r);
    if (t) params.set('t', t);
    const qs = params.toString();
    return rawFetch<{
      restaurant: { id: string; slug: string; name: string };
      settings: RestaurantSettings;
      table: TableInfo & { qrSessionId: string };
      categories: MenuCategoryRecord[];
      menuItems: MenuItem[];
      orders: Order[];
    }>(`/api/public/qr/${encodeURIComponent(token)}${qs ? `?${qs}` : ''}`);
  },

  getOrdersByToken: (token: string) =>
    rawFetch<{ orders: Order[] }>(`/api/public/orders/${encodeURIComponent(token)}`),

  placeOrder: (payload: {
    qrToken: string;
    restaurantSlug?: string;
    tableId?: string;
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
  }) =>
    rawFetch<{ order: Order; deduplicated: boolean }>('/api/public/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyGpsLocation: (payload: {
    qrToken: string;
    latitude: number;
    longitude: number;
  }) =>
    rawFetch<{ gpsRequired: boolean; authorized: boolean; gpsAuthToken: string | null }>(
      '/api/public/verify-gps',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  confirmLoyaltyPhone: (payload: { qrToken: string; phone: string; subtotal?: number }) =>
    rawFetch<LoyaltyOtpVerifyResponse>('/api/public/loyalty/confirm-phone', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  sendLoyaltyOtp: (payload: { qrToken: string; phone: string }) =>
    rawFetch<LoyaltyOtpSendResponse>('/api/public/loyalty/send-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyLoyaltyOtp: (payload: {
    qrToken: string;
    phone: string;
    otp: string;
    subtotal?: number;
  }) =>
    rawFetch<LoyaltyOtpVerifyResponse>('/api/public/loyalty/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  checkLoyaltyCoupons: (payload: {
    qrToken: string;
    phone: string;
    verificationToken: string;
    subtotal: number;
  }) =>
    rawFetch<LoyaltyCouponCheckResponse>('/api/public/loyalty/check', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestWaiter: (payload: {
    qrToken: string;
    requestType: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other';
    reason: string;
  }) =>
    rawFetch<{ waiterRequest: WaiterCall }>('/api/public/waiter-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export const managerApi = {
  getWorkspace: () =>
    rawFetch<{
      restaurant: { id: string; slug: string; name: string };
      settings: Pick<RestaurantSettings, 'currencySymbol' | 'taxRatePercent' | 'serviceChargePercent'>;
      tables: TableInfo[];
      orders: Order[];
      waiterCalls: WaiterCall[];
      menuItems: MenuItem[];
    }>('/api/manager/workspace', {}, true),

  getOrders: (filters: {
    status?: string;
    orderType?: string;
    dateFrom?: string;
    dateTo?: string;
    search?: string;
  }) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString();
    return rawFetch<{ orders: Order[] }>(`/api/manager/orders${qs ? `?${qs}` : ''}`, {}, true);
  },

  updateOrderStatus: (orderId: string, status: OrderStatus, note?: string) =>
    rawFetch<{ order: Order }>(
      `/api/manager/orders/${orderId}/status`,
      { method: 'PATCH', body: JSON.stringify({ status, note }) },
      true,
    ),

  toggleItemPrepared: (orderId: string, itemId: string) =>
    rawFetch<{ item: { id: string; is_prepared: boolean } }>(
      `/api/manager/orders/${orderId}/items/${itemId}/prepared`,
      { method: 'PATCH' },
      true,
    ),

  updatePriority: (orderId: string, priority: OrderPriority) =>
    rawFetch<{ order: { id: string; priority: OrderPriority } }>(
      `/api/manager/orders/${orderId}/priority`,
      { method: 'PATCH', body: JSON.stringify({ priority }) },
      true,
    ),

  updateEta: (orderId: string, estimatedMinutes: number) =>
    rawFetch<{ id: string; estimatedMinutes: number }>(
      `/api/manager/orders/${orderId}/eta`,
      { method: 'PATCH', body: JSON.stringify({ estimatedMinutes }) },
      true,
    ),

  updateWaiterRequest: (id: string, status: 'pending' | 'acknowledged' | 'resolved') =>
    rawFetch<{ waiterRequest: { id: string; status: string } }>(
      `/api/manager/waiter-requests/${id}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
      true,
    ),

  resolveAllWaiterRequests: () =>
    rawFetch<{ clearedCount: number }>(
      '/api/manager/waiter-requests/resolve-all',
      { method: 'PATCH' },
      true,
    ),

  toggleAvailability: (menuItemId: string, available: boolean) =>
    rawFetch<{ id: string; available: boolean }>(
      `/api/manager/menu/${menuItemId}/availability`,
      { method: 'PATCH', body: JSON.stringify({ available }) },
      true,
    ),
};

export const ownerApi = {
  getBootstrap: () =>
    rawFetch<{
      settings: RestaurantSettings;
      gpsSettings?: GpsSettings;
      couponStats?: OwnerCouponStats;
      categories: MenuCategoryRecord[];
      menuItems: MenuItem[];
      tables: TableInfo[];
      orders: Order[];
      waiterCalls: WaiterCall[];
      staff: StaffMember[];
    }>('/api/owner/bootstrap', {}, true),

  getAnalytics: (period: 'daily' | 'weekly' | 'monthly') =>
    rawFetch<OwnerAnalyticsResponse>(`/api/owner/analytics?period=${period}`, {}, true),

  updateOrderPayment: (orderId: string, paymentStatus: PaymentStatus) =>
    rawFetch<{ id: string; paymentStatus: PaymentStatus }>(
      `/api/owner/orders/${orderId}/payment`,
      { method: 'PATCH', body: JSON.stringify({ paymentStatus }) },
      true,
    ),

  createCategory: (payload: { name: string; sortOrder: number; isActive: boolean }) =>
    rawFetch<{ category: MenuCategoryRecord }>(
      '/api/owner/categories',
      { method: 'POST', body: JSON.stringify(payload) },
      true,
    ),

  deleteCategory: (id: string) =>
    rawFetch<{ ok: boolean }>(`/api/owner/categories/${id}`, { method: 'DELETE' }, true),

  uploadMenuImage: (file: File) => {
    const form = new FormData();
    form.append('image', file);
    return rawFetch<{ imageUrl: string }>(
      '/api/owner/menu/upload-image',
      { method: 'POST', body: form },
      true,
    );
  },

  createMenuItem: (payload: Omit<MenuItem, 'id'>) =>
    rawFetch<{ menuItem: MenuItem }>(
      '/api/owner/menu',
      { method: 'POST', body: JSON.stringify(payload) },
      true,
    ),

  updateMenuItem: (id: string, patch: Partial<MenuItem>) =>
    rawFetch<{ menuItem: MenuItem }>(
      `/api/owner/menu/${id}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      true,
    ),

  deleteMenuItem: (id: string) =>
    rawFetch<{ ok: boolean }>(`/api/owner/menu/${id}`, { method: 'DELETE' }, true),

  createTable: (payload: {
    number: number;
    label: string;
    capacity: number;
    zone: TableInfo['zone'];
    status: TableInfo['status'];
    isActive: boolean;
  }) =>
    rawFetch<{ table: TableInfo }>(
      '/api/owner/tables',
      { method: 'POST', body: JSON.stringify(payload) },
      true,
    ),

  updateTable: (id: string, patch: Partial<TableInfo>) =>
    rawFetch<{ table: Partial<TableInfo> }>(
      `/api/owner/tables/${id}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      true,
    ),

  deleteTable: (id: string) =>
    rawFetch<{ ok: boolean }>(`/api/owner/tables/${id}`, { method: 'DELETE' }, true),

  regenerateQr: (tableId: string) =>
    rawFetch<{ token: string; qrGeneratedAt: string }>(
      `/api/owner/tables/${tableId}/regenerate-qr`,
      { method: 'POST' },
      true,
    ),

  regenerateAllQr: () =>
    rawFetch<{ sessions: Array<{ table_id: string; token: string; created_at: string }> }>(
      '/api/owner/tables/regenerate-all-qr',
      { method: 'POST' },
      true,
    ),

  updateSettings: (patch: Partial<RestaurantSettings>) =>
    rawFetch<{ ok: boolean }>(
      '/api/owner/settings',
      { method: 'PATCH', body: JSON.stringify(patch) },
      true,
    ),

  getGpsSettings: () => rawFetch<GpsSettings>('/api/owner/gps-settings', {}, true),

  saveGpsSettings: (payload: {
    gpsEnabled: boolean;
    gpsRadiusMetres: number;
    latitude?: number;
    longitude?: number;
  }) =>
    rawFetch<GpsSettings>(
      '/api/owner/gps-settings',
      { method: 'PUT', body: JSON.stringify(payload) },
      true,
    ),

  getStaff: () => rawFetch<{ staff: StaffMember[] }>('/api/owner/staff', {}, true),

  createStaff: (payload: {
    fullName: string;
    email: string;
    password: string;
    role: 'manager' | 'owner';
  }) =>
    rawFetch<{ staffMember: StaffMember }>(
      '/api/owner/staff',
      { method: 'POST', body: JSON.stringify(payload) },
      true,
    ),

  updateStaff: (id: string, patch: { role?: 'manager' | 'owner'; isActive?: boolean }) =>
    rawFetch<{ staffMember: { id: string; role: string; is_active: boolean } }>(
      `/api/owner/staff/${id}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      true,
    ),

  deleteStaff: (id: string) =>
    rawFetch<{ ok: boolean }>(`/api/owner/staff/${id}`, { method: 'DELETE' }, true),
};

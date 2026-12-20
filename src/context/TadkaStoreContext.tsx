import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ApiRequestError,
  authApi,
  isBackendConfigured,
  loadStoredSession,
  managerApi,
  ownerApi,
  publicApi,
  saveStoredSession,
  setAuthExpiredListener,
} from '../services/apiClient';
import {
  getPortalFromPathname,
  getSupabaseClientForPortal,
  isSupabaseConfigured,
} from '../services/supabaseClient';
import { broadcastRealtime, directAuth, directPublic, directStaff } from '../services/supabaseDirect';
import type {
  AuthUser,
  CartItem,
  GpsSettings,
  LoyaltyCouponCheckResponse,
  LoyaltyOtpSendResponse,
  LoyaltyOtpVerifyResponse,
  MenuItem,
  Order,
  OrderPriority,
  OrderStatus,
  OrderType,
  OwnerAnalyticsResponse,
  PaymentMethod,
  PaymentStatus,
  RestaurantSettings,
  SelectedCustomization,
  TableInfo,
  TadkaDatabase,
  ToastMessage,
  WaiterCall,
} from '../types/domain';

export type CustomerQrLookupState =
  | { status: 'loading' }
  | { status: 'valid'; table: TableInfo & { qrSessionId?: string } }
  | { status: 'invalid' }
  | { status: 'inactive'; table?: TableInfo }
  | { status: 'error'; message: string };

export interface VerifiedLoyaltySession {
  phone: string;
  verificationToken: string;
  expiresAt: string;
  loyalty: LoyaltyCouponCheckResponse | null;
}

interface TadkaStoreContextValue {
  db: TadkaDatabase;
  isLiveBackend: boolean;
  isAuthHydrating: boolean;
  isStaffHydrating: boolean;
  cartsByTable: Record<string, CartItem[]>;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;

  // Customer QR session hydration (Live Backend + Fallback)
  resolveAndLoadCustomerQr: (
    tableToken: string,
    r?: string | null,
    t?: string | null,
  ) => Promise<CustomerQrLookupState>;
  refreshCustomerOrders: (tableToken: string) => Promise<void>;

  // Cart actions (per tableToken)
  getCartForTable: (tableToken: string) => CartItem[];
  addToCart: (
    tableToken: string,
    item: MenuItem,
    quantity: number,
    selectedCustomizations: SelectedCustomization[],
    specialInstructions: string,
  ) => void;
  updateCartQuantity: (tableToken: string, cartLineId: string, delta: number) => void;
  removeCartItem: (tableToken: string, cartLineId: string) => void;
  clearCart: (tableToken: string) => void;

  // Order actions
  placeOrder: (params: {
    tableToken: string;
    customerName: string;
    orderType: OrderType;
    paymentMethod: PaymentMethod;
    notes?: string;
    idempotencyKey?: string;
    customerPhone?: string;
    loyaltyVerificationToken?: string;
    expectedCouponId?: string;
  }) => Promise<Order | null>;
  getLoyaltySessionForTable: (tableToken: string) => VerifiedLoyaltySession | null;
  confirmLoyaltyPhone: (
    tableToken: string,
    phone: string,
    subtotal?: number,
  ) => Promise<LoyaltyOtpVerifyResponse>;
  sendLoyaltyOtp: (tableToken: string, phone: string) => Promise<LoyaltyOtpSendResponse>;
  verifyLoyaltyOtp: (
    tableToken: string,
    phone: string,
    otp: string,
    subtotal?: number,
  ) => Promise<LoyaltyOtpVerifyResponse>;
  checkLoyaltyCoupons: (
    tableToken: string,
    phone: string,
    verificationToken: string,
    subtotal: number,
  ) => Promise<LoyaltyCouponCheckResponse>;
  clearLoyaltyVerification: (tableToken: string) => void;
  updateOrderStatus: (orderId: string, status: OrderStatus, note?: string) => Promise<void>;
  toggleOrderItemPrepared: (orderId: string, itemIndex: number) => Promise<void>;
  updateOrderEstimatedMinutes: (orderId: string, minutes: number) => Promise<void>;
  toggleOrderPriority: (orderId: string) => Promise<void>;
  markOrderPaymentStatus: (orderId: string, paymentStatus: PaymentStatus) => Promise<void>;

  // Waiter calls
  requestWaiter: (
    tableToken: string,
    reason: string,
    requestType?: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other',
  ) => Promise<void>;
  acknowledgeWaiterCall: (callId: string) => Promise<void>;
  resolveWaiterCall: (callId: string) => Promise<void>;
  resolveAllWaiterCalls: () => Promise<void>;

  // Menu & Category management (Owner)
  addMenuItem: (item: Omit<MenuItem, 'id'>) => Promise<void>;
  updateMenuItem: (id: string, patch: Partial<MenuItem>) => Promise<void>;
  deleteMenuItem: (id: string) => Promise<void>;
  toggleMenuItemAvailability: (id: string) => Promise<void>;
  uploadMenuImage: (file: File) => Promise<string>;
  addCategory: (name: string, sortOrder?: number) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;

  // Table management (Owner)
  addTable: (table: Omit<TableInfo, 'id' | 'token' | 'restaurantId' | 'qrGeneratedAt'>) => Promise<void>;
  updateTable: (id: string, patch: Partial<TableInfo>) => Promise<void>;
  deleteTable: (id: string) => Promise<void>;
  regenerateTableQr: (id: string) => Promise<TableInfo | null>;
  regenerateAllTableQrs: () => Promise<void>;
  toggleTableActive: (id: string) => Promise<void>;

  // Staff & Settings & Analytics (Owner)
  updateSettings: (patch: Partial<RestaurantSettings>) => Promise<void>;
  saveGpsSettings: (payload: {
    gpsEnabled: boolean;
    gpsRadiusMetres: number;
    latitude?: number;
    longitude?: number;
  }) => Promise<boolean>;
  fetchOwnerAnalytics: (period: 'daily' | 'weekly' | 'monthly') => Promise<OwnerAnalyticsResponse | null>;
  createStaffMember: (payload: {
    fullName: string;
    email: string;
    password: string;
    role: 'manager' | 'owner';
  }) => Promise<boolean>;
  updateStaffMember: (id: string, patch: { role?: 'manager' | 'owner'; isActive?: boolean }) => Promise<void>;
  deleteStaffMember: (id: string) => Promise<void>;

  // Auth
  loginOwner: (id: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logoutOwner: () => Promise<void>;
  loginKitchen: (id: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logoutKitchen: () => Promise<void>;
  refreshManagerWorkspace: () => Promise<void>;
  refreshOwnerWorkspace: () => Promise<void>;
}

const CART_STORAGE_KEY = 'tadka_table_carts_v1';
const useDirectSupabase = !isBackendConfigured && isSupabaseConfigured;
const isLiveCloud = isBackendConfigured || isSupabaseConfigured;

function createEmptyDatabase(): TadkaDatabase {
  const stored = isBackendConfigured ? loadStoredSession() : null;
  return {
    settings: {
      restaurantId: '',
      name: 'Table Tadka',
      brandSubtitle: '',
      tagline: '',
      address: '',
      phone: '',
      email: '',
      openingHours: '',
      taxRatePercent: 5,
      serviceChargePercent: 0,
      currencySymbol: '₹',
      gstNumber: '',
      wifiPassword: '',
    },
    gpsSettings: {
      gpsEnabled: false,
      gpsRadiusMetres: 100,
    },
    categories: [],
    menuItems: [],
    tables: [],
    orders: [],
    waiterCalls: [],
    customers: [],
    staff: [],
    auth: {
      ownerAuthenticated: stored?.user.role === 'owner',
      kitchenAuthenticated: stored?.user.role === 'manager',
      currentUser: stored?.user ?? null,
    },
  };
}

const TadkaStoreContext = createContext<TadkaStoreContextValue | null>(null);

function loadCarts(): Record<string, CartItem[]> {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CartItem[]>) : {};
  } catch {
    return {};
  }
}

export const TadkaStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const activePortal = getPortalFromPathname(location.pathname);

  const [db, setDb] = useState<TadkaDatabase>(() => createEmptyDatabase());

  const [cartsByTable, setCartsByTable] = useState<Record<string, CartItem[]>>(() => loadCarts());
  const [loyaltySessionsByTable, setLoyaltySessionsByTable] = useState<
    Record<string, VerifiedLoyaltySession>
  >({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isAuthHydrating, setIsAuthHydrating] = useState<boolean>(() => {
    if (useDirectSupabase) {
      return getPortalFromPathname(window.location.pathname) !== 'public';
    }
    if (isBackendConfigured && Boolean(loadStoredSession())) return true;
    return false;
  });
  const [isStaffHydrating, setIsStaffHydrating] = useState(false);
  const currentUserRef = useRef<AuthUser | null>(db.auth.currentUser);
  useEffect(() => {
    currentUserRef.current = db.auth.currentUser;
  }, [db.auth.currentUser]);
  const liveQueueInFlightRef = useRef<Promise<void> | null>(null);
  const notifiedOrderIdsRef = useRef<Set<string>>(new Set());
  const notifiedWaiterIdsRef = useRef<Set<string>>(new Set());

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Persist carts locally per browser
  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartsByTable));
    } catch {
      // ignore
    }
  }, [cartsByTable]);

  // Cross-tab cart sync
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === CART_STORAGE_KEY && e.newValue) {
        try {
          setCartsByTable(JSON.parse(e.newValue) as Record<string, CartItem[]>);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const refreshOwnerWorkspace = useCallback(
    async (userOverride?: AuthUser) => {
      if (!isLiveCloud) return;
      const activeUser = userOverride ?? db.auth.currentUser;
      setIsStaffHydrating(true);
      try {
        if (isBackendConfigured) {
          const data = await ownerApi.getBootstrap();
          setDb((prev) => ({
            ...prev,
            settings: data.settings,
            gpsSettings: data.gpsSettings ?? prev.gpsSettings,
            couponStats: data.couponStats ?? prev.couponStats,
            categories: data.categories,
            menuItems: data.menuItems,
            tables: data.tables,
            orders: data.orders,
            waiterCalls: data.waiterCalls,
            staff: data.staff,
          }));
        } else if (activeUser) {
          const data = await directStaff.loadWorkspace(activeUser);
          setDb((prev) => ({ ...prev, ...data }));
        }
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          saveStoredSession(null);
          setDb((prev) => ({
            ...prev,
            auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
          }));
        }
      } finally {
        setIsStaffHydrating(false);
      }
    },
    [db.auth.currentUser],
  );

  const refreshManagerWorkspace = useCallback(
    async (userOverride?: AuthUser) => {
      if (!isLiveCloud) return;
      const activeUser = userOverride ?? db.auth.currentUser;
      setIsStaffHydrating(true);
      try {
        if (isBackendConfigured) {
          const data = await managerApi.getWorkspace();
          setDb((prev) => ({
            ...prev,
            settings: {
              ...prev.settings,
              restaurantUuid: data.restaurant.id,
              restaurantId: data.restaurant.slug,
              name: data.restaurant.name,
              currencySymbol: data.settings.currencySymbol,
              taxRatePercent: data.settings.taxRatePercent,
              serviceChargePercent: data.settings.serviceChargePercent,
            },
            tables: data.tables,
            orders: data.orders,
            waiterCalls: data.waiterCalls,
            menuItems: data.menuItems,
          }));
        } else if (activeUser) {
          const data = await directStaff.loadWorkspace(activeUser);
          setDb((prev) => ({ ...prev, ...data }));
        }
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) {
          saveStoredSession(null);
          setDb((prev) => ({
            ...prev,
            auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
          }));
        }
      } finally {
        setIsStaffHydrating(false);
      }
    },
    [db.auth.currentUser],
  );

  const refreshLiveQueue = useCallback(async () => {
    if (!isLiveCloud) return;
    if (liveQueueInFlightRef.current) {
      return liveQueueInFlightRef.current;
    }

    const activeUser = currentUserRef.current;
    const task = (async () => {
      try {
        if (isBackendConfigured) {
          if (activeUser?.role === 'owner') {
            await refreshOwnerWorkspace(activeUser);
          } else if (activeUser) {
            await refreshManagerWorkspace(activeUser);
          }
          return;
        }
        if (useDirectSupabase && activeUser) {
          const queue = await directStaff.loadLiveQueue(activeUser);
          setDb((prev) => ({
            ...prev,
            tables: queue.tables,
            orders: queue.orders,
            waiterCalls: queue.waiterCalls,
          }));
        }
      } catch {
        // ignore transient background refresh errors
      } finally {
        liveQueueInFlightRef.current = null;
      }
    })();

    liveQueueInFlightRef.current = task;
    return task;
  }, [refreshManagerWorkspace, refreshOwnerWorkspace]);

  // Sync expired API sessions back to context state
  useEffect(() => {
    setAuthExpiredListener(() => {
      setDb((prev) => ({
        ...prev,
        auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
      }));
    });
    return () => setAuthExpiredListener(null);
  }, []);

  // Rehydrate portal-isolated Supabase session when entering /owner or /kitchen
  useEffect(() => {
    if (!useDirectSupabase) return;

    if (activePortal === 'public') {
      setIsAuthHydrating(false);
      return;
    }

    const portalClient = getSupabaseClientForPortal(activePortal);
    if (!portalClient) {
      setIsAuthHydrating(false);
      return;
    }

    let cancelled = false;
    const alreadyAuthenticatedForPortal = currentUserRef.current?.role === activePortal;

    if (!alreadyAuthenticatedForPortal) {
      setIsAuthHydrating(true);
      void (async () => {
        try {
          const user = await directAuth.getCurrentSessionUser(activePortal);
          if (cancelled) return;
          if (!user) {
            setDb((prev) => ({
              ...prev,
              auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
            }));
            return;
          }
          const workspace = await directStaff.loadWorkspace(user);
          if (cancelled) return;
          setDb((prev) => ({
            ...prev,
            ...workspace,
            auth: {
              ownerAuthenticated: user.role === 'owner',
              kitchenAuthenticated: user.role === 'manager',
              currentUser: user,
            },
          }));
        } catch {
          if (!cancelled) {
            setDb((prev) => ({
              ...prev,
              auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
            }));
          }
        } finally {
          if (!cancelled) setIsAuthHydrating(false);
        }
      })();
    } else {
      setIsAuthHydrating(false);
    }

    const authSub = portalClient.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      if (event === 'SIGNED_OUT') {
        setDb((prev) => ({
          ...prev,
          auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
        }));
        return;
      }

      if (
        (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') &&
        session?.user &&
        session.user.id !== currentUserRef.current?.userId
      ) {
        void (async () => {
          try {
            const user = await directAuth.resolveStaffProfile(
              session.user.id,
              session.user.email ?? '',
              activePortal,
            );
            if (cancelled || user.role !== activePortal) return;
            const workspace = await directStaff.loadWorkspace(user);
            if (cancelled) return;
            setDb((prev) => ({
              ...prev,
              ...workspace,
              auth: {
                ownerAuthenticated: user.role === 'owner',
                kitchenAuthenticated: user.role === 'manager',
                currentUser: user,
              },
            }));
          } catch {
            // ignore transient sync error
          }
        })();
      }
    });

    return () => {
      cancelled = true;
      authSub.data.subscription.unsubscribe();
    };
  }, [activePortal]);

  // Rehydrate Express API staff session once on initial mount if stored
  useEffect(() => {
    if (!isLiveCloud || useDirectSupabase) {
      if (!isLiveCloud) setIsAuthHydrating(false);
      return;
    }

    let cancelled = false;

    const stored = loadStoredSession();
    if (!stored) {
      setIsAuthHydrating(false);
      return;
    }

    void authApi
      .me()
      .then(async ({ user }) => {
        if (cancelled) return;
        setDb((prev) => ({
          ...prev,
          auth: {
            ownerAuthenticated: user.role === 'owner',
            kitchenAuthenticated: user.role === 'manager',
            currentUser: user,
          },
        }));
        if (user.role === 'owner') {
          await refreshOwnerWorkspace(user);
        } else {
          await refreshManagerWorkspace(user);
        }
      })
      .catch(() => {
        saveStoredSession(null);
        if (!cancelled) {
          setDb((prev) => ({
            ...prev,
            auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
          }));
        }
      })
      .finally(() => {
        if (!cancelled) setIsAuthHydrating(false);
      });

    return () => {
      cancelled = true;
    };
    // Run strictly once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Supabase Realtime + controlled polling fallback for authenticated staff (Owner or Manager)
  useEffect(() => {
    if (!isLiveCloud) return;
    const restaurantUuid =
      db.auth.currentUser?.restaurantId || db.settings.restaurantUuid;
    const isStaff = db.auth.ownerAuthenticated || db.auth.kitchenAuthenticated;
    if (!isStaff) return;

    let refreshTimer: number | undefined;
    const scheduleFullRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        if (db.auth.ownerAuthenticated) void refreshOwnerWorkspace();
        else if (db.auth.kitchenAuthenticated) void refreshManagerWorkspace();
      }, 250);
    };

    const refreshQueue = () => {
      void refreshLiveQueue();
    };

    let realtimeSubscribed = false;

    const onVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible') {
        refreshQueue();
      }
    };
    window.addEventListener('online', refreshQueue);
    document.addEventListener('visibilitychange', onVisibilityOrOnline);

    // Controlled polling fallback (fast 8s when Realtime is unavailable, 24s safety sync when subscribed)
    let pollTicks = 0;
    const pollInterval = window.setInterval(() => {
      pollTicks += 1;
      if (!realtimeSubscribed || pollTicks % 3 === 0) {
        refreshQueue();
      }
    }, 8000);

    const staffClient = db.auth.currentUser?.role
      ? getSupabaseClientForPortal(db.auth.currentUser.role)
      : getSupabaseClientForPortal('public');

    if (!staffClient || !restaurantUuid) {
      return () => {
        if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
        window.clearInterval(pollInterval);
        window.removeEventListener('online', refreshQueue);
        document.removeEventListener('visibilitychange', onVisibilityOrOnline);
      };
    }

    const handleIncomingOrder = (incoming: Order) => {
      let shouldNotify = false;
      setDb((prev) => {
        const exists = prev.orders.some((o) => o.id === incoming.id);
        if (!exists && incoming.status === 'new' && !notifiedOrderIdsRef.current.has(incoming.id)) {
          notifiedOrderIdsRef.current.add(incoming.id);
          shouldNotify = true;
        }
        return {
          ...prev,
          orders: exists
            ? prev.orders.map((o) => (o.id === incoming.id ? incoming : o))
            : [incoming, ...prev.orders],
        };
      });
      if (shouldNotify) {
        pushToast({
          title: `New Order ${incoming.orderNumber} — Table ${String(incoming.tableNumber).padStart(2, '0')}`,
          description: `${incoming.items.length} item(s) received`,
          variant: 'warning',
        });
      }
    };

    const handleIncomingWaiterCall = (req: WaiterCall) => {
      let shouldNotify = false;
      setDb((prev) => {
        const exists = prev.waiterCalls.some((w) => w.id === req.id);
        if (!exists && req.status !== 'resolved' && !notifiedWaiterIdsRef.current.has(req.id)) {
          notifiedWaiterIdsRef.current.add(req.id);
          shouldNotify = true;
        }
        return {
          ...prev,
          waiterCalls: exists
            ? prev.waiterCalls.map((w) => (w.id === req.id ? req : w))
            : [req, ...prev.waiterCalls],
        };
      });
      if (shouldNotify) {
        pushToast({
          title: `Table ${req.tableNumber} Request`,
          description: req.reason,
          variant: 'warning',
        });
      }
    };

    const channel = staffClient
      .channel(`restaurant:${restaurantUuid}`)
      .on('broadcast', { event: 'order:created' }, ({ payload }) => {
        const incoming = (payload as { order?: Order })?.order;
        if (!incoming) return;
        handleIncomingOrder(incoming);
      })
      .on('broadcast', { event: 'order:updated' }, ({ payload }) => {
        const updated = (payload as { order?: Order })?.order;
        if (!updated) return;
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.some((o) => o.id === updated.id)
            ? prev.orders.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev.orders],
        }));
      })
      .on('broadcast', { event: 'order:item_updated' }, ({ payload }) => {
        const p = payload as { orderId: string; itemId: string; isPrepared: boolean };
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === p.orderId
              ? {
                  ...o,
                  items: o.items.map((it) =>
                    it.id === p.itemId ? { ...it, isPrepared: p.isPrepared } : it,
                  ),
                }
              : o,
          ),
        }));
      })
      .on('broadcast', { event: 'order:priority_updated' }, ({ payload }) => {
        const p = payload as { id: string; priority: OrderPriority };
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === p.id ? { ...o, priority: p.priority } : o,
          ),
        }));
      })
      .on('broadcast', { event: 'order:eta_updated' }, ({ payload }) => {
        const p = payload as { id: string; estimatedMinutes: number };
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === p.id ? { ...o, estimatedMinutes: p.estimatedMinutes } : o,
          ),
        }));
      })
      .on('broadcast', { event: 'order:payment_updated' }, ({ payload }) => {
        const p = payload as { id: string; paymentStatus: PaymentStatus };
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === p.id ? { ...o, paymentStatus: p.paymentStatus } : o,
          ),
        }));
      })
      .on('broadcast', { event: 'waiter:created' }, ({ payload }) => {
        const req = (payload as { request?: WaiterCall })?.request;
        if (!req) return;
        handleIncomingWaiterCall(req);
      })
      .on('broadcast', { event: 'waiter:updated' }, ({ payload }) => {
        const p = payload as { id: string; status: WaiterCall['status'] };
        setDb((prev) => ({
          ...prev,
          waiterCalls: prev.waiterCalls.map((w) =>
            w.id === p.id ? { ...w, status: p.status } : w,
          ),
        }));
      })
      .on('broadcast', { event: 'waiter:cleared' }, () => {
        setDb((prev) => ({
          ...prev,
          waiterCalls: prev.waiterCalls.map((w) => ({ ...w, status: 'resolved' })),
        }));
      })
      .on('broadcast', { event: 'menu:updated' }, scheduleFullRefresh)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantUuid}` },
        (payload) => {
          const activeUser = currentUserRef.current;
          const rowId = (payload.new as { id?: string } | null)?.id;
          if (useDirectSupabase && activeUser && rowId) {
            void directStaff.fetchOrderById(activeUser, rowId).then((ord) => {
              if (ord) handleIncomingOrder(ord);
            });
          } else {
            refreshQueue();
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantUuid}` },
        (payload) => {
          const activeUser = currentUserRef.current;
          const rowId = (payload.new as { id?: string } | null)?.id;
          if (useDirectSupabase && activeUser && rowId) {
            void directStaff.fetchOrderById(activeUser, rowId).then((ord) => {
              if (!ord) return;
              setDb((prev) => ({
                ...prev,
                orders: prev.orders.some((o) => o.id === ord.id)
                  ? prev.orders.map((o) => (o.id === ord.id ? ord : o))
                  : [ord, ...prev.orders],
              }));
            });
          } else {
            refreshQueue();
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'waiter_requests', filter: `restaurant_id=eq.${restaurantUuid}` },
        (payload) => {
          const activeUser = currentUserRef.current;
          const rowId = (payload.new as { id?: string } | null)?.id;
          if (useDirectSupabase && activeUser && rowId) {
            void directStaff.fetchWaiterCallById(activeUser, rowId).then((req) => {
              if (req) handleIncomingWaiterCall(req);
            });
          } else {
            refreshQueue();
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'waiter_requests', filter: `restaurant_id=eq.${restaurantUuid}` },
        (payload) => {
          const row = payload.new as { id?: string; status?: WaiterCall['status'] } | null;
          if (row?.id && row.status) {
            setDb((prev) => ({
              ...prev,
              waiterCalls: prev.waiterCalls.map((w) =>
                w.id === row.id ? { ...w, status: row.status! } : w,
              ),
            }));
          } else {
            refreshQueue();
          }
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'menu_items', filter: `restaurant_id=eq.${restaurantUuid}` },
        scheduleFullRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tables', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshQueue,
      )
      .subscribe((status) => {
        realtimeSubscribed = status === 'SUBSCRIBED';
        if (status === 'SUBSCRIBED') {
          refreshQueue();
        }
      });

    return () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      window.clearInterval(pollInterval);
      window.removeEventListener('online', refreshQueue);
      document.removeEventListener('visibilitychange', onVisibilityOrOnline);
      void staffClient?.removeChannel(channel);
    };
  }, [
    db.auth.currentUser?.restaurantId,
    db.auth.currentUser?.role,
    db.auth.kitchenAuthenticated,
    db.auth.ownerAuthenticated,
    db.settings.restaurantUuid,
    pushToast,
    refreshLiveQueue,
    refreshManagerWorkspace,
    refreshOwnerWorkspace,
  ]);

  const resolveAndLoadCustomerQr = useCallback(
    async (
      tableToken: string,
      r?: string | null,
      t?: string | null,
    ): Promise<CustomerQrLookupState> => {
      if (!isLiveCloud) {
        return {
          status: 'error',
          message: 'Backend is not configured. Connect Supabase or the Express API.',
        };
      }

      try {
        const data = useDirectSupabase
          ? await directPublic.resolveQr(tableToken, r, t)
          : await publicApi.resolveQr(tableToken, r, t);
        setDb((prev) => ({
          ...prev,
          settings: data.settings,
          categories: data.categories,
          menuItems: data.menuItems,
          tables: prev.tables.some((tb) => tb.id === data.table.id)
            ? prev.tables.map((tb) => (tb.id === data.table.id ? data.table : tb))
            : [data.table, ...prev.tables],
          orders: [
            ...data.orders,
            ...prev.orders.filter(
              (o) =>
                o.tableId !== data.table.id &&
                o.tableToken !== tableToken &&
                !data.orders.some((no) => no.id === o.id),
            ),
          ],
        }));
        return { status: 'valid', table: data.table };
      } catch (err) {
        if (err instanceof ApiRequestError) {
          if (err.code === 'TABLE_UNAVAILABLE' || err.status === 403) {
            return { status: 'inactive' };
          }
          if (err.code === 'INVALID_QR' || err.status === 404 || err.status === 410) {
            return { status: 'invalid' };
          }
          return { status: 'error', message: err.message };
        }
        const msg = err instanceof Error ? err.message : 'Unable to reach restaurant server.';
        if (msg.includes('TABLE_UNAVAILABLE')) return { status: 'inactive' };
        if (msg.includes('INVALID_QR') || msg.includes('EXPIRED_QR')) return { status: 'invalid' };
        if (msg.includes('PGRST202') || msg.includes('PGRST205') || msg.includes('schema cache')) {
          return {
            status: 'error',
            message:
              'Database QR functions are not initialized in Supabase. Run supabase/ALL_IN_ONE_SETUP.sql in your Supabase SQL Editor.',
          };
        }
        return { status: 'error', message: msg };
      }
    },
    [],
  );

  const refreshCustomerOrders = useCallback(
    async (tableToken: string) => {
      if (!isLiveCloud || !tableToken) return;
      try {
        const orders = useDirectSupabase
          ? (await directPublic.resolveQr(tableToken)).orders
          : (await publicApi.getOrdersByToken(tableToken)).orders;
        setDb((prev) => ({
          ...prev,
          orders: [
            ...orders,
            ...prev.orders.filter(
              (o) => o.tableToken !== tableToken && !orders.some((no) => no.id === o.id),
            ),
          ],
        }));
      } catch {
        // ignore transient network errors
      }
    },
    [],
  );

  const getCartForTable = useCallback(
    (tableToken: string) => cartsByTable[tableToken] ?? [],
    [cartsByTable],
  );

  const addToCart = useCallback(
    (
      tableToken: string,
      item: MenuItem,
      quantity: number,
      selectedCustomizations: SelectedCustomization[],
      specialInstructions: string,
    ) => {
      if (!item.available || quantity <= 0) {
        pushToast({
          title: `${item.name} is currently unavailable`,
          variant: 'warning',
        });
        return;
      }
      const custSignature = selectedCustomizations
        .map((c) => c.id)
        .sort()
        .join(',');
      const noteSignature = specialInstructions.trim().toLowerCase();

      setCartsByTable((prev) => {
        const current = prev[tableToken] ?? [];
        const existingIdx = current.findIndex(
          (line) =>
            line.menuItemId === item.id &&
            line.selectedCustomizations
              .map((c) => c.id)
              .sort()
              .join(',') === custSignature &&
            line.specialInstructions.trim().toLowerCase() === noteSignature,
        );

        if (existingIdx >= 0) {
          const updated = [...current];
          updated[existingIdx] = {
            ...updated[existingIdx],
            quantity: updated[existingIdx].quantity + quantity,
          };
          return { ...prev, [tableToken]: updated };
        }

        const newLine: CartItem = {
          cartLineId: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          menuItemId: item.id,
          name: item.name,
          image: item.image,
          basePrice: item.price,
          quantity,
          selectedCustomizations,
          specialInstructions: specialInstructions.trim(),
        };
        return { ...prev, [tableToken]: [...current, newLine] };
      });

      pushToast({
        title: `Added ${item.name}`,
        description: `${quantity} × added to your table order`,
        variant: 'success',
      });
    },
    [pushToast],
  );

  const updateCartQuantity = useCallback((tableToken: string, cartLineId: string, delta: number) => {
    setCartsByTable((prev) => {
      const current = prev[tableToken] ?? [];
      const updated = current
        .map((line) =>
          line.cartLineId === cartLineId ? { ...line, quantity: line.quantity + delta } : line,
        )
        .filter((line) => line.quantity > 0);
      return { ...prev, [tableToken]: updated };
    });
  }, []);

  const removeCartItem = useCallback((tableToken: string, cartLineId: string) => {
    setCartsByTable((prev) => {
      const current = prev[tableToken] ?? [];
      return {
        ...prev,
        [tableToken]: current.filter((line) => line.cartLineId !== cartLineId),
      };
    });
  }, []);

  const clearCart = useCallback((tableToken: string) => {
    setCartsByTable((prev) => ({ ...prev, [tableToken]: [] }));
  }, []);

  const getLoyaltySessionForTable = useCallback(
    (tableToken: string): VerifiedLoyaltySession | null => {
      const session = loyaltySessionsByTable[tableToken] ?? null;
      if (!session) return null;
      if (new Date(session.expiresAt).getTime() <= Date.now()) {
        return null;
      }
      return session;
    },
    [loyaltySessionsByTable],
  );

  const clearLoyaltyVerification = useCallback((tableToken: string) => {
    setLoyaltySessionsByTable((prev) => {
      if (!prev[tableToken]) return prev;
      const next = { ...prev };
      delete next[tableToken];
      return next;
    });
  }, []);

  const confirmLoyaltyPhone = useCallback(
    async (
      tableToken: string,
      phone: string,
      subtotal = 0,
    ): Promise<LoyaltyOtpVerifyResponse> => {
      if (!isLiveCloud) {
        throw new Error('Backend is required for mobile number confirmation.');
      }
      const res = useDirectSupabase
        ? await directPublic.confirmLoyaltyPhone(tableToken, phone, subtotal)
        : await publicApi.confirmLoyaltyPhone({ qrToken: tableToken, phone, subtotal });

      setLoyaltySessionsByTable((prev) => ({
        ...prev,
        [tableToken]: {
          phone: res.normalizedPhone,
          verificationToken: res.verificationToken,
          expiresAt: res.expiresAt,
          loyalty: res.loyalty ?? null,
        },
      }));
      return res;
    },
    [],
  );

  const sendLoyaltyOtp = useCallback(
    async (tableToken: string, phone: string): Promise<LoyaltyOtpSendResponse> => {
      if (!isLiveCloud) {
        throw new Error('Backend is required for mobile number verification.');
      }
      if (useDirectSupabase) {
        return directPublic.sendLoyaltyOtp(tableToken, phone);
      }
      return publicApi.sendLoyaltyOtp({ qrToken: tableToken, phone });
    },
    [],
  );

  const verifyLoyaltyOtp = useCallback(
    async (
      tableToken: string,
      phone: string,
      otp: string,
      subtotal = 0,
    ): Promise<LoyaltyOtpVerifyResponse> => {
      if (!isLiveCloud) {
        throw new Error('Backend is required for mobile number verification.');
      }
      const res = useDirectSupabase
        ? await directPublic.verifyLoyaltyOtp(tableToken, phone, otp, subtotal)
        : await publicApi.verifyLoyaltyOtp({ qrToken: tableToken, phone, otp, subtotal });

      setLoyaltySessionsByTable((prev) => ({
        ...prev,
        [tableToken]: {
          phone: res.normalizedPhone,
          verificationToken: res.verificationToken,
          expiresAt: res.expiresAt,
          loyalty: res.loyalty ?? null,
        },
      }));
      return res;
    },
    [],
  );

  const checkLoyaltyCoupons = useCallback(
    async (
      tableToken: string,
      phone: string,
      verificationToken: string,
      subtotal: number,
    ): Promise<LoyaltyCouponCheckResponse> => {
      if (!isLiveCloud) {
        throw new Error('Backend is required for loyalty coupon check.');
      }
      const res = useDirectSupabase
        ? await directPublic.checkLoyaltyCoupons(tableToken, phone, verificationToken, subtotal)
        : await publicApi.checkLoyaltyCoupons({
            qrToken: tableToken,
            phone,
            verificationToken,
            subtotal,
          });

      setLoyaltySessionsByTable((prev) => {
        const existing = prev[tableToken];
        if (!existing) return prev;
        return {
          ...prev,
          [tableToken]: {
            ...existing,
            phone: res.normalizedPhone,
            loyalty: res,
          },
        };
      });
      return res;
    },
    [],
  );

  const placeOrder = useCallback(
    async ({
      tableToken,
      customerName,
      orderType,
      paymentMethod,
      notes,
      idempotencyKey,
      customerPhone,
      loyaltyVerificationToken,
      expectedCouponId,
    }: {
      tableToken: string;
      customerName: string;
      orderType: OrderType;
      paymentMethod: PaymentMethod;
      notes?: string;
      idempotencyKey?: string;
      customerPhone?: string;
      loyaltyVerificationToken?: string;
      expectedCouponId?: string;
    }): Promise<Order | null> => {
      const cart = cartsByTable[tableToken] ?? [];
      if (cart.length === 0) return null;

      if (isLiveCloud) {
        try {
          const table = db.tables.find((t) => t.token === tableToken);
          const payload = {
            qrToken: tableToken,
            restaurantSlug: db.settings.restaurantId,
            tableId: table?.id,
            customerName: customerName.trim(),
            orderType,
            paymentMethod,
            kitchenNote: notes?.trim() ?? '',
            idempotencyKey:
              idempotencyKey ||
              `ord-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            customerPhone: customerPhone?.trim() || undefined,
            loyaltyVerificationToken: loyaltyVerificationToken?.trim() || undefined,
            expectedCouponId: expectedCouponId || undefined,
            items: cart.map((line) => ({
              menuItemId: line.menuItemId,
              quantity: line.quantity,
              customizationIds: line.selectedCustomizations.map((c) => c.id),
              specialInstructions: line.specialInstructions,
            })),
          };

          const submitDirect = async (gpsAuthToken?: string, customerLat?: number, customerLng?: number) =>
            directPublic.placeOrder({
              ...payload,
              gpsAuthToken,
              customerLat,
              customerLng,
            });

          const submitApi = async (gpsAuthToken?: string, customerLat?: number, customerLng?: number) =>
            publicApi.placeOrder({
              ...payload,
              gpsAuthToken,
              customerLat,
              customerLng,
            });

          const gpsKey = `tadka_qr_gps_auth_${tableToken}`;
          let cachedGpsToken: string | undefined;
          try {
            cachedGpsToken = window.sessionStorage.getItem(gpsKey) || undefined;
          } catch {
            cachedGpsToken = undefined;
          }

          const isGpsChallengeError = (err: unknown): boolean => {
            if (err instanceof ApiRequestError) {
              return (
                err.code === 'GPS_VERIFICATION_REQUIRED' ||
                err.code === 'GPS_AUTHORIZATION_INVALID'
              );
            }
            const msg = err instanceof Error ? err.message : '';
            return (
              msg.includes('GPS_VERIFICATION_REQUIRED') ||
              msg.includes('GPS_AUTHORIZATION_INVALID')
            );
          };

          const getCustomerCoords = (): Promise<{ latitude: number; longitude: number }> =>
            new Promise((resolve, reject) => {
              if (typeof navigator === 'undefined' || !navigator.geolocation) {
                reject(new Error('GPS location is required by this restaurant, but your browser does not support geolocation.'));
                return;
              }
              navigator.geolocation.getCurrentPosition(
                (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
                () =>
                  reject(
                    new Error(
                      'Location access is required to place an order at this restaurant. Please allow GPS access and try again.',
                    ),
                  ),
                { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 },
              );
            });

          if (useDirectSupabase) {
            let rpc: Awaited<ReturnType<typeof directPublic.placeOrder>>;
            try {
              rpc = await submitDirect(cachedGpsToken);
            } catch (firstErr) {
              if (!isGpsChallengeError(firstErr)) throw firstErr;
              try {
                window.sessionStorage.removeItem(gpsKey);
              } catch {
                // ignore
              }
              const coords = await getCustomerCoords();
              const verified = await directPublic.verifyGpsLocation(
                tableToken,
                coords.latitude,
                coords.longitude,
              );
              const freshToken = verified.gpsAuthToken ?? undefined;
              if (freshToken) {
                try {
                  window.sessionStorage.setItem(gpsKey, freshToken);
                } catch {
                  // ignore
                }
              }
              rpc = await submitDirect(freshToken, coords.latitude, coords.longitude);
            }

            let createdOrder = rpc.order ?? null;
            let restaurantUuid = rpc.restaurantUuid ?? db.settings.restaurantUuid;
            let nextTableOrders: Order[] | null = null;

            if (!createdOrder) {
              const refreshed = await directPublic.resolveQr(tableToken);
              createdOrder =
                refreshed.orders.find((o) => o.id === rpc.order_id) ?? refreshed.orders[0] ?? null;
              restaurantUuid = refreshed.settings.restaurantUuid ?? restaurantUuid;
              nextTableOrders = refreshed.orders;
            }

            if (!createdOrder) {
              throw new Error('Order could not be confirmed in Supabase.');
            }
            if (!rpc.deduplicated && restaurantUuid) {
              broadcastRealtime(`restaurant:${restaurantUuid}`, 'order:created', {
                order: createdOrder,
              });
            }
            setDb((prev) => ({
              ...prev,
              orders: nextTableOrders
                ? [
                    ...nextTableOrders,
                    ...prev.orders.filter(
                      (o) =>
                        o.tableToken !== tableToken &&
                        !nextTableOrders.some((no) => no.id === o.id),
                    ),
                  ]
                : [
                    createdOrder,
                    ...prev.orders.filter((o) => o.id !== createdOrder.id),
                  ],
            }));
            clearCart(tableToken);
            setLoyaltySessionsByTable((prev) => {
              const existing = prev[tableToken];
              if (!existing) return prev;
              return { ...prev, [tableToken]: { ...existing, loyalty: null } };
            });
            pushToast({
              title: `Order ${rpc.order_number} Placed!`,
              description: 'Saved in Supabase & sent to Kitchen Manager.',
              variant: 'success',
            });
            return createdOrder;
          }

          let resp: Awaited<ReturnType<typeof publicApi.placeOrder>>;
          try {
            resp = await submitApi(cachedGpsToken);
          } catch (firstErr) {
            if (!isGpsChallengeError(firstErr)) throw firstErr;
            try {
              window.sessionStorage.removeItem(gpsKey);
            } catch {
              // ignore
            }
            const coords = await getCustomerCoords();
            const verified = await publicApi.verifyGpsLocation({
              qrToken: tableToken,
              latitude: coords.latitude,
              longitude: coords.longitude,
            });
            const freshToken = verified.gpsAuthToken ?? undefined;
            if (freshToken) {
              try {
                window.sessionStorage.setItem(gpsKey, freshToken);
              } catch {
                // ignore
              }
            }
            resp = await submitApi(freshToken, coords.latitude, coords.longitude);
          }

          setDb((prev) => ({
            ...prev,
            orders: [
              resp.order,
              ...prev.orders.filter((o) => o.id !== resp.order.id),
            ],
          }));
          clearCart(tableToken);
          setLoyaltySessionsByTable((prev) => {
            const existing = prev[tableToken];
            if (!existing) return prev;
            return { ...prev, [tableToken]: { ...existing, loyalty: null } };
          });
          pushToast({
            title: `Order ${resp.order.orderNumber} Placed!`,
            description: 'Confirmed and sent straight to the kitchen.',
            variant: 'success',
          });
          return resp.order;
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : 'Please try again.';
          const msg =
            rawMsg.includes('PGRST202') || rawMsg.includes('PGRST205') || rawMsg.includes('schema cache')
              ? 'Database ordering functions are not initialized in Supabase. Run supabase/ALL_IN_ONE_SETUP.sql.'
              : rawMsg;
          pushToast({
            title: 'Could not place order',
            description: msg,
            variant: 'error',
          });
          return null;
        }
      }

      pushToast({
        title: 'Backend not configured',
        description: 'Connect Supabase or the Express API to place orders.',
        variant: 'error',
      });
      return null;
    },
    [
      cartsByTable,
      clearCart,
      db.settings.restaurantId,
      db.settings.restaurantUuid,
      db.tables,
      pushToast,
    ],
  );

  const updateOrderStatus = useCallback(
    async (orderId: string, status: OrderStatus, note?: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({
          title: 'Authentication required',
          description: 'Please sign in with a connected backend to update order status.',
          variant: 'error',
        });
        return;
      }
      try {
        const order = useDirectSupabase && db.auth.currentUser
          ? await directStaff.updateOrderStatus(db.auth.currentUser, orderId, status, note)
          : (await managerApi.updateOrderStatus(orderId, status, note)).order;
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === orderId ? order : o)),
        }));
        pushToast({
          title: `Order ${order.orderNumber} → ${status.toUpperCase()}`,
          variant: 'info',
        });
      } catch (err) {
        pushToast({
          title: 'Status update failed',
          description: err instanceof Error ? err.message : 'Unable to transition order.',
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const toggleOrderItemPrepared = useCallback(
    async (orderId: string, itemIndex: number) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      const order = db.orders.find((o) => o.id === orderId);
      const targetItem = order?.items[itemIndex];
      if (!targetItem?.id) return;
      try {
        const nextPrepared =
          useDirectSupabase && db.auth.currentUser
            ? await directStaff.toggleItemPrepared(
                db.auth.currentUser,
                orderId,
                targetItem.id,
                Boolean(targetItem.isPrepared),
              )
            : (await managerApi.toggleItemPrepared(orderId, targetItem.id)).item.is_prepared;
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  items: o.items.map((it, idx) =>
                    idx === itemIndex ? { ...it, isPrepared: nextPrepared } : it,
                  ),
                }
              : o,
          ),
        }));
      } catch (err) {
        pushToast({
          title: 'Could not update item prep state',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, db.orders, pushToast],
  );

  const updateOrderEstimatedMinutes = useCallback(
    async (orderId: string, minutes: number) => {
      const clamped = Math.max(5, Math.min(90, minutes));
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateOrderEta(db.auth.currentUser, orderId, clamped);
        } else {
          await managerApi.updateEta(orderId, clamped);
        }
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? { ...o, estimatedMinutes: clamped } : o,
          ),
        }));
        pushToast({ title: `Prep ETA updated to ${clamped} mins`, variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Could not update prep ETA',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const toggleOrderPriority = useCallback(
    async (orderId: string) => {
      const current = db.orders.find((o) => o.id === orderId);
      if (!current) return;
      const nextPriority: OrderPriority = current.priority === 'rush' ? 'normal' : 'rush';
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateOrderPriority(db.auth.currentUser, orderId, nextPriority);
        } else {
          await managerApi.updatePriority(orderId, nextPriority);
        }
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === orderId ? { ...o, priority: nextPriority } : o,
          ),
        }));
      } catch (err) {
        pushToast({
          title: 'Could not update priority',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, db.orders, pushToast],
  );

  const markOrderPaymentStatus = useCallback(
    async (orderId: string, paymentStatus: PaymentStatus) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateOrderPayment(db.auth.currentUser, orderId, paymentStatus);
        } else {
          await ownerApi.updateOrderPayment(orderId, paymentStatus);
        }
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === orderId ? { ...o, paymentStatus } : o)),
        }));
        pushToast({ title: `Payment marked ${paymentStatus}`, variant: 'success' });
      } catch (err) {
        pushToast({
          title: 'Payment update failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const requestWaiter = useCallback(
    async (
      tableToken: string,
      reason: string,
      requestType: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other' = 'waiter',
    ) => {
      if (!isLiveCloud) {
        pushToast({
          title: 'Request unavailable',
          description: 'Backend is not configured.',
          variant: 'error',
        });
        return;
      }
      try {
        const waiterRequest = useDirectSupabase
          ? await directPublic.requestWaiter(tableToken, requestType, reason)
          : (
              await publicApi.requestWaiter({
                qrToken: tableToken,
                requestType,
                reason,
              })
            ).waiterRequest;
        const targetRestaurantUuid =
          useDirectSupabase && 'restaurantUuid' in waiterRequest && waiterRequest.restaurantUuid
            ? waiterRequest.restaurantUuid
            : db.settings.restaurantUuid;
        if (useDirectSupabase && targetRestaurantUuid) {
          broadcastRealtime(`restaurant:${targetRestaurantUuid}`, 'waiter:created', {
            request: waiterRequest,
          });
        }
        setDb((prev) => ({
          ...prev,
          waiterCalls: [waiterRequest, ...prev.waiterCalls],
        }));
        pushToast({
          title: `Request sent for Table ${waiterRequest.tableNumber}`,
          description: reason,
          variant: 'info',
        });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Unable to send request.';
        const msg =
          rawMsg.includes('PGRST202') || rawMsg.includes('PGRST205') || rawMsg.includes('schema cache')
            ? 'Database request service is not initialized in Supabase.'
            : rawMsg;
        pushToast({
          title: 'Request failed',
          description: msg,
          variant: 'error',
        });
      }
    },
    [db.settings.restaurantUuid, pushToast],
  );

  const acknowledgeWaiterCall = useCallback(
    async (callId: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateWaiterRequest(db.auth.currentUser, callId, 'acknowledged');
        } else {
          await managerApi.updateWaiterRequest(callId, 'acknowledged');
        }
        setDb((prev) => ({
          ...prev,
          waiterCalls: prev.waiterCalls.map((c) =>
            c.id === callId ? { ...c, status: 'acknowledged' } : c,
          ),
        }));
        pushToast({ title: 'Request acknowledged', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Could not acknowledge request',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const resolveWaiterCall = useCallback(
    async (callId: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateWaiterRequest(db.auth.currentUser, callId, 'resolved');
        } else {
          await managerApi.updateWaiterRequest(callId, 'resolved');
        }
        setDb((prev) => ({
          ...prev,
          waiterCalls: prev.waiterCalls.map((c) =>
            c.id === callId ? { ...c, status: 'resolved' } : c,
          ),
        }));
        pushToast({ title: 'Table assistance marked resolved', variant: 'success' });
      } catch (err) {
        pushToast({
          title: 'Could not resolve request',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const resolveAllWaiterCalls = useCallback(async () => {
    if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
      pushToast({ title: 'Authentication required', variant: 'error' });
      return;
    }
    try {
      if (useDirectSupabase && db.auth.currentUser) {
        await directStaff.resolveAllWaiterRequests(db.auth.currentUser);
      } else {
        await managerApi.resolveAllWaiterRequests();
      }
      setDb((prev) => ({
        ...prev,
        waiterCalls: prev.waiterCalls.map((c) => ({ ...c, status: 'resolved' })),
      }));
      pushToast({ title: 'Cleared all waiter & bill requests', variant: 'success' });
    } catch (err) {
      pushToast({
        title: 'Could not clear all requests',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  }, [db.auth.currentUser, pushToast]);

  const uploadMenuImage = useCallback(
    async (file: File): Promise<string> => {
      if (isBackendConfigured) {
        const { imageUrl } = await ownerApi.uploadMenuImage(file);
        return imageUrl;
      }
      if (useDirectSupabase && db.auth.currentUser) {
        return directStaff.uploadMenuImage(db.auth.currentUser, file);
      }
      throw new Error('Authentication required to upload menu images.');
    },
    [db.auth.currentUser],
  );

  const addMenuItem = useCallback(
    async (item: Omit<MenuItem, 'id'>) => {
      if (isBackendConfigured) {
        try {
          const { menuItem } = await ownerApi.createMenuItem(item);
          setDb((prev) => ({ ...prev, menuItems: [menuItem, ...prev.menuItems] }));
          pushToast({ title: `Added "${menuItem.name}" to menu`, variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Failed to add menu item',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      if (useDirectSupabase && db.auth.currentUser) {
        try {
          const menuItem = await directStaff.createMenuItem(db.auth.currentUser, item);
          setDb((prev) => ({ ...prev, menuItems: [menuItem, ...prev.menuItems] }));
          pushToast({ title: `Added "${menuItem.name}" to menu`, variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Failed to add menu item',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
    },
    [db.auth.currentUser, pushToast],
  );

  const updateMenuItem = useCallback(
    async (id: string, patch: Partial<MenuItem>) => {
      if (isBackendConfigured) {
        try {
          const { menuItem } = await ownerApi.updateMenuItem(id, patch);
          setDb((prev) => ({
            ...prev,
            menuItems: prev.menuItems.map((m) => (m.id === id ? menuItem : m)),
          }));
          pushToast({ title: 'Menu item updated', variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Update failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.updateMenuItem(db.auth.currentUser, id, patch);
          setDb((prev) => ({
            ...prev,
            menuItems: prev.menuItems.map((m) => (m.id === id ? { ...m, ...patch } : m)),
          }));
          pushToast({ title: 'Menu item updated', variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Update failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteMenuItem = useCallback(
    async (id: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.deleteMenuItem(id);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.deleteMenuItem(db.auth.currentUser, id);
        }
        setDb((prev) => ({
          ...prev,
          menuItems: prev.menuItems.filter((m) => m.id !== id),
        }));
        pushToast({ title: 'Menu item removed', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Delete failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const toggleMenuItemAvailability = useCallback(
    async (id: string) => {
      const target = db.menuItems.find((m) => m.id === id);
      if (!target) return;
      const nextAvail = !target.available;

      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }

      try {
        if (isBackendConfigured) {
          await managerApi.toggleAvailability(id, nextAvail);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.toggleAvailability(
            id,
            nextAvail,
            db.auth.currentUser.restaurantId,
            db.auth.currentUser.role,
          );
        }
        setDb((prev) => ({
          ...prev,
          menuItems: prev.menuItems.map((m) =>
            m.id === id ? { ...m, available: nextAvail } : m,
          ),
        }));
        pushToast({ title: 'Item availability updated', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Failed to update stock',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, db.menuItems, pushToast],
  );

  const addCategory = useCallback(
    async (name: string, sortOrder = 10) => {
      if (isBackendConfigured) {
        try {
          const { category } = await ownerApi.createCategory({
            name,
            sortOrder,
            isActive: true,
          });
          setDb((prev) => ({
            ...prev,
            categories: [...(prev.categories ?? []), category],
          }));
          pushToast({ title: `Category "${category.name}" created`, variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Failed to create category',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      if (useDirectSupabase && db.auth.currentUser) {
        try {
          const category = await directStaff.createCategory(db.auth.currentUser, name, sortOrder);
          setDb((prev) => ({
            ...prev,
            categories: [...(prev.categories ?? []), category],
          }));
          pushToast({ title: `Category "${category.name}" created`, variant: 'success' });
        } catch (err) {
          pushToast({
            title: 'Failed to create category',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteCategory = useCallback(
    async (id: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.deleteCategory(id);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.deleteCategory(db.auth.currentUser, id);
        }
        setDb((prev) => ({
          ...prev,
          categories: (prev.categories ?? []).filter((c) => c.id !== id),
        }));
        pushToast({ title: 'Category deleted', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Cannot delete category',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const addTable = useCallback(
    async (table: Omit<TableInfo, 'id' | 'token' | 'restaurantId' | 'qrGeneratedAt'>) => {
      if (isBackendConfigured) {
        try {
          const { table: created } = await ownerApi.createTable(table);
          setDb((prev) => ({
            ...prev,
            tables: [...prev.tables, created].sort((a, b) => a.number - b.number),
          }));
          pushToast({
            title: `Added ${created.label}`,
            description: `Unique QR token (${created.token}) generated.`,
            variant: 'success',
          });
        } catch (err) {
          pushToast({
            title: 'Could not add table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      if (useDirectSupabase && db.auth.currentUser) {
        try {
          const created = await directStaff.createTable(db.auth.currentUser, table);
          setDb((prev) => ({
            ...prev,
            tables: [...prev.tables, created].sort((a, b) => a.number - b.number),
          }));
          pushToast({
            title: `Added ${created.label}`,
            description: `Unique QR token (${created.token}) generated.`,
            variant: 'success',
          });
        } catch (err) {
          pushToast({
            title: 'Could not add table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
        }
        return;
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
    },
    [db.auth.currentUser, pushToast],
  );

  const updateTable = useCallback(
    async (id: string, patch: Partial<TableInfo>) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.updateTable(id, patch);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateTable(db.auth.currentUser, id, patch);
        }
        setDb((prev) => ({
          ...prev,
          tables: prev.tables
            .map((t) => (t.id === id ? { ...t, ...patch } : t))
            .sort((a, b) => a.number - b.number),
        }));
        pushToast({ title: 'Table details updated', variant: 'success' });
      } catch (err) {
        pushToast({
          title: 'Failed to update table',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteTable = useCallback(
    async (id: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.deleteTable(id);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.deleteTable(db.auth.currentUser, id);
        }
        setDb((prev) => ({
          ...prev,
          tables: prev.tables.filter((t) => t.id !== id),
        }));
        pushToast({ title: 'Table removed', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Cannot delete table',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const regenerateTableQr = useCallback(
    async (id: string): Promise<TableInfo | null> => {
      if (isBackendConfigured) {
        try {
          const { token, qrGeneratedAt } = await ownerApi.regenerateQr(id);
          let updatedTable: TableInfo | null = null;
          setDb((prev) => ({
            ...prev,
            tables: prev.tables.map((t) => {
              if (t.id !== id) return t;
              updatedTable = { ...t, token, qrGeneratedAt };
              return updatedTable;
            }),
          }));
          pushToast({
            title: 'QR Code Regenerated',
            description: 'Previous QR code is now revoked.',
            variant: 'warning',
          });
          return updatedTable;
        } catch (err) {
          pushToast({
            title: 'Regeneration failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return null;
        }
      }

      if (useDirectSupabase && db.auth.currentUser) {
        const target = db.tables.find((t) => t.id === id);
        if (!target) return null;
        try {
          const { token, qrGeneratedAt } = await directStaff.regenerateQr(
            db.auth.currentUser,
            id,
            target.number,
          );
          let updatedTable: TableInfo | null = null;
          setDb((prev) => ({
            ...prev,
            tables: prev.tables.map((t) => {
              if (t.id !== id) return t;
              updatedTable = { ...t, token, qrGeneratedAt };
              return updatedTable;
            }),
          }));
          pushToast({
            title: 'QR Code Regenerated',
            description: 'Previous QR code is now revoked.',
            variant: 'warning',
          });
          return updatedTable;
        } catch (err) {
          pushToast({
            title: 'Regeneration failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return null;
        }
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
      return null;
    },
    [db.auth.currentUser, db.tables, pushToast],
  );

  const regenerateAllTableQrs = useCallback(async () => {
    if (isBackendConfigured) {
      try {
        const { sessions } = await ownerApi.regenerateAllQr();
        const byTable = new Map(sessions.map((s) => [s.table_id, s]));
        setDb((prev) => ({
          ...prev,
          tables: prev.tables.map((t) => {
            const match = byTable.get(t.id);
            return match ? { ...t, token: match.token, qrGeneratedAt: match.created_at } : t;
          }),
        }));
        pushToast({ title: 'All Table QR Codes Regenerated', variant: 'warning' });
      } catch (err) {
        pushToast({
          title: 'Regeneration failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
      return;
    }

    if (useDirectSupabase && db.auth.currentUser) {
      try {
        const user = db.auth.currentUser;
        const results = await Promise.all(
          db.tables.map(async (t) => ({
            id: t.id,
            ...(await directStaff.regenerateQr(user, t.id, t.number)),
          })),
        );
        const byId = new Map(results.map((r) => [r.id, r]));
        setDb((prev) => ({
          ...prev,
          tables: prev.tables.map((t) => {
            const match = byId.get(t.id);
            return match ? { ...t, token: match.token, qrGeneratedAt: match.qrGeneratedAt } : t;
          }),
        }));
        pushToast({ title: 'All Table QR Codes Regenerated', variant: 'warning' });
      } catch (err) {
        pushToast({
          title: 'Regeneration failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
      return;
    }

    pushToast({ title: 'Authentication required', variant: 'error' });
  }, [db.auth.currentUser, db.tables, pushToast]);

  const toggleTableActive = useCallback(
    async (id: string) => {
      const target = db.tables.find((t) => t.id === id);
      if (!target) return;
      const nextActive = !target.isActive;
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.updateTable(id, { isActive: nextActive });
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateTable(db.auth.currentUser, id, { isActive: nextActive });
        }
        setDb((prev) => ({
          ...prev,
          tables: prev.tables.map((t) => (t.id === id ? { ...t, isActive: nextActive } : t)),
        }));
        pushToast({ title: 'Table QR status updated', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Failed to update table QR status',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, db.tables, pushToast],
  );

  const updateSettings = useCallback(
    async (patch: Partial<RestaurantSettings>) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.updateSettings(patch);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateSettings(db.auth.currentUser, patch);
        }
        setDb((prev) => ({
          ...prev,
          settings: { ...prev.settings, ...patch },
        }));
        pushToast({ title: 'Restaurant settings saved', variant: 'success' });
      } catch (err) {
        pushToast({
          title: 'Failed to save settings',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const saveGpsSettings = useCallback(
    async (payload: {
      gpsEnabled: boolean;
      gpsRadiusMetres: number;
      latitude?: number;
      longitude?: number;
    }): Promise<boolean> => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return false;
      }
      if (db.auth.currentUser?.role !== 'owner') {
        pushToast({ title: 'Owner access required', variant: 'error' });
        return false;
      }
      try {
        let saved: GpsSettings;
        if (isBackendConfigured) {
          saved = await ownerApi.saveGpsSettings(payload);
        } else {
          saved = await directStaff.saveGpsSettings(db.auth.currentUser, payload);
        }
        setDb((prev) => ({
          ...prev,
          gpsSettings: saved,
        }));
        pushToast({ title: 'GPS settings saved', variant: 'success' });
        return true;
      } catch (err) {
        pushToast({
          title: 'Failed to save GPS settings',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
        return false;
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const fetchOwnerAnalytics = useCallback(
    async (period: 'daily' | 'weekly' | 'monthly'): Promise<OwnerAnalyticsResponse | null> => {
      if (useDirectSupabase && db.auth.currentUser) {
        const base = directStaff.computeAnalyticsFromOrders(db.orders, period);
        const couponStats = await directStaff.fetchOwnerCouponStats(db.auth.currentUser);
        if (couponStats) {
          setDb((prev) => ({ ...prev, couponStats }));
        }
        return {
          ...base,
          couponStats: couponStats ?? db.couponStats,
        };
      }
      if (!isBackendConfigured) return null;
      try {
        const res = await ownerApi.getAnalytics(period);
        if (res.couponStats) {
          setDb((prev) => ({ ...prev, couponStats: res.couponStats }));
        }
        return res;
      } catch {
        return null;
      }
    },
    [db.auth.currentUser, db.couponStats, db.orders],
  );

  const createStaffMember = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      role: 'manager' | 'owner';
    }): Promise<boolean> => {
      if (isBackendConfigured) {
        try {
          const { staffMember } = await ownerApi.createStaff(payload);
          setDb((prev) => ({
            ...prev,
            staff: [...(prev.staff ?? []), staffMember],
          }));
          pushToast({ title: `Staff account created for ${staffMember.email}`, variant: 'success' });
          return true;
        } catch (err) {
          pushToast({
            title: 'Could not create staff user',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return false;
        }
      }

      if (useDirectSupabase && db.auth.currentUser) {
        try {
          const staffMember = await directStaff.createStaffMember(db.auth.currentUser, payload);
          setDb((prev) => {
            const existing = prev.staff ?? [];
            const exists = existing.some((s) => s.id === staffMember.id);
            return {
              ...prev,
              staff: exists
                ? existing.map((s) => (s.id === staffMember.id ? staffMember : s))
                : [...existing, staffMember],
            };
          });
          pushToast({
            title: `Staff account ready for ${staffMember.email}`,
            description: `Can now sign in to the ${staffMember.role === 'manager' ? 'Kitchen' : 'Owner'} portal.`,
            variant: 'success',
          });
          return true;
        } catch (err) {
          pushToast({
            title: 'Could not create staff user',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return false;
        }
      }

      pushToast({ title: 'Authentication required', variant: 'error' });
      return false;
    },
    [db.auth.currentUser, pushToast],
  );

  const updateStaffMember = useCallback(
    async (id: string, patch: { role?: 'manager' | 'owner'; isActive?: boolean }) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.updateStaff(id, patch);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.updateStaffMember(db.auth.currentUser, id, patch);
        }
        setDb((prev) => ({
          ...prev,
          staff: (prev.staff ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
        }));
        pushToast({ title: 'Staff permissions updated', variant: 'success' });
      } catch (err) {
        pushToast({
          title: 'Staff update failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteStaffMember = useCallback(
    async (id: string) => {
      if (!isLiveCloud || (useDirectSupabase && !db.auth.currentUser)) {
        pushToast({ title: 'Authentication required', variant: 'error' });
        return;
      }
      try {
        if (isBackendConfigured) {
          await ownerApi.deleteStaff(id);
        } else if (useDirectSupabase && db.auth.currentUser) {
          await directStaff.deleteStaffMember(db.auth.currentUser, id);
        }
        setDb((prev) => ({
          ...prev,
          staff: (prev.staff ?? []).filter((s) => s.id !== id),
        }));
        pushToast({ title: 'Staff member removed', variant: 'info' });
      } catch (err) {
        pushToast({
          title: 'Delete failed',
          description: err instanceof Error ? err.message : undefined,
          variant: 'error',
        });
      }
    },
    [db.auth.currentUser, pushToast],
  );

  const loginOwner = useCallback(
    async (id: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      if (isBackendConfigured) {
        try {
          const resp = await authApi.login({ email: id, password, portal: 'owner' });
          if (resp.user.role !== 'owner') {
            return {
              ok: false,
              error: 'Manager accounts cannot access the Owner Console. Use Kitchen / Manager Login.',
            };
          }
          saveStoredSession({
            accessToken: resp.session.accessToken,
            refreshToken: resp.session.refreshToken,
            expiresAt: resp.session.expiresAt,
            user: resp.user,
          });
          setDb((prev) => ({
            ...prev,
            auth: {
              ownerAuthenticated: true,
              kitchenAuthenticated: false,
              currentUser: resp.user,
            },
          }));
          await refreshOwnerWorkspace(resp.user);
          pushToast({
            title: `Welcome back, ${resp.user.fullName}`,
            description: `Signed in to ${resp.user.restaurantName} HQ`,
            variant: 'success',
          });
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid credentials.',
          };
        }
      }

      if (useDirectSupabase) {
        try {
          const user = await directAuth.login(id, password, 'owner');
          const ws = await directStaff.loadWorkspace(user);
          setDb((prev) => ({
            ...prev,
            ...ws,
            auth: {
              ownerAuthenticated: true,
              kitchenAuthenticated: false,
              currentUser: user,
            },
          }));
          pushToast({
            title: `Welcome back, ${user.fullName}`,
            description: `Signed in to ${user.restaurantName} HQ`,
            variant: 'success',
          });
          return { ok: true };
        } catch (err) {
          await directAuth.logout('owner').catch(() => {});
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid owner credentials.',
          };
        }
      }

      return {
        ok: false,
        error: 'Authentication backend is not configured.',
      };
    },
    [pushToast, refreshOwnerWorkspace],
  );

  const logoutOwner = useCallback(async () => {
    if (isBackendConfigured) {
      await authApi.logout().catch(() => {});
      saveStoredSession(null);
    } else if (useDirectSupabase) {
      await directAuth.logout('owner').catch(() => {});
    }
    setDb((prev) => ({
      ...prev,
      gpsSettings: { gpsEnabled: false, gpsRadiusMetres: 100 },
      auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
    }));
  }, []);

  const loginKitchen = useCallback(
    async (id: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      if (isBackendConfigured) {
        try {
          const resp = await authApi.login({ email: id, password, portal: 'manager' });
          if (resp.user.role !== 'manager') {
            return {
              ok: false,
              error: 'Owner accounts cannot sign in to the Kitchen Manager portal. Use Owner Console Login.',
            };
          }
          saveStoredSession({
            accessToken: resp.session.accessToken,
            refreshToken: resp.session.refreshToken,
            expiresAt: resp.session.expiresAt,
            user: resp.user,
          });
          setDb((prev) => ({
            ...prev,
            auth: {
              ownerAuthenticated: false,
              kitchenAuthenticated: true,
              currentUser: resp.user,
            },
          }));
          await refreshManagerWorkspace(resp.user);
          pushToast({
            title: 'Kitchen Manager Connected',
            description: `${resp.user.restaurantName} live feed active`,
            variant: 'success',
          });
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid credentials.',
          };
        }
      }

      if (useDirectSupabase) {
        try {
          const user = await directAuth.login(id, password, 'manager');
          const ws = await directStaff.loadWorkspace(user);
          setDb((prev) => ({
            ...prev,
            ...ws,
            auth: {
              ownerAuthenticated: false,
              kitchenAuthenticated: true,
              currentUser: user,
            },
          }));
          pushToast({
            title: 'Kitchen Manager Connected',
            description: `${user.restaurantName} live Supabase feed active`,
            variant: 'success',
          });
          return { ok: true };
        } catch (err) {
          await directAuth.logout('manager').catch(() => {});
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid kitchen credentials.',
          };
        }
      }

      return {
        ok: false,
        error: 'Authentication backend is not configured.',
      };
    },
    [pushToast, refreshManagerWorkspace],
  );

  const logoutKitchen = useCallback(async () => {
    if (isBackendConfigured) {
      await authApi.logout().catch(() => {});
      saveStoredSession(null);
    } else if (useDirectSupabase) {
      await directAuth.logout('manager').catch(() => {});
    }
    setDb((prev) => ({
      ...prev,
      gpsSettings: { gpsEnabled: false, gpsRadiusMetres: 100 },
      auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
    }));
  }, []);

  const value = useMemo<TadkaStoreContextValue>(
    () => ({
      db,
      isLiveBackend: isLiveCloud,
      isAuthHydrating,
      isStaffHydrating,
      cartsByTable,
      toasts,
      pushToast,
      dismissToast,
      resolveAndLoadCustomerQr,
      refreshCustomerOrders,
      getCartForTable,
      addToCart,
      updateCartQuantity,
      removeCartItem,
      clearCart,
      placeOrder,
      getLoyaltySessionForTable,
      confirmLoyaltyPhone,
      sendLoyaltyOtp,
      verifyLoyaltyOtp,
      checkLoyaltyCoupons,
      clearLoyaltyVerification,
      updateOrderStatus,
      toggleOrderItemPrepared,
      updateOrderEstimatedMinutes,
      toggleOrderPriority,
      markOrderPaymentStatus,
      requestWaiter,
      acknowledgeWaiterCall,
      resolveWaiterCall,
      resolveAllWaiterCalls,
      addMenuItem,
      updateMenuItem,
      deleteMenuItem,
      toggleMenuItemAvailability,
      uploadMenuImage,
      addCategory,
      deleteCategory,
      addTable,
      updateTable,
      deleteTable,
      regenerateTableQr,
      regenerateAllTableQrs,
      toggleTableActive,
      updateSettings,
      saveGpsSettings,
      fetchOwnerAnalytics,
      createStaffMember,
      updateStaffMember,
      deleteStaffMember,
      loginOwner,
      logoutOwner,
      loginKitchen,
      logoutKitchen,
      refreshManagerWorkspace,
      refreshOwnerWorkspace,
    }),
    [
      db,
      isAuthHydrating,
      isStaffHydrating,
      cartsByTable,
      toasts,
      pushToast,
      dismissToast,
      resolveAndLoadCustomerQr,
      refreshCustomerOrders,
      getCartForTable,
      addToCart,
      updateCartQuantity,
      removeCartItem,
      clearCart,
      placeOrder,
      getLoyaltySessionForTable,
      confirmLoyaltyPhone,
      sendLoyaltyOtp,
      verifyLoyaltyOtp,
      checkLoyaltyCoupons,
      clearLoyaltyVerification,
      updateOrderStatus,
      toggleOrderItemPrepared,
      updateOrderEstimatedMinutes,
      toggleOrderPriority,
      markOrderPaymentStatus,
      requestWaiter,
      acknowledgeWaiterCall,
      resolveWaiterCall,
      resolveAllWaiterCalls,
      addMenuItem,
      updateMenuItem,
      deleteMenuItem,
      toggleMenuItemAvailability,
      uploadMenuImage,
      addCategory,
      deleteCategory,
      addTable,
      updateTable,
      deleteTable,
      regenerateTableQr,
      regenerateAllTableQrs,
      toggleTableActive,
      updateSettings,
      saveGpsSettings,
      fetchOwnerAnalytics,
      createStaffMember,
      updateStaffMember,
      deleteStaffMember,
      loginOwner,
      logoutOwner,
      loginKitchen,
      logoutKitchen,
      refreshManagerWorkspace,
      refreshOwnerWorkspace,
    ],
  );

  return <TadkaStoreContext.Provider value={value}>{children}</TadkaStoreContext.Provider>;
};

export function useTadkaStore(): TadkaStoreContextValue {
  const ctx = useContext(TadkaStoreContext);
  if (!ctx) throw new Error('useTadkaStore must be used inside TadkaStoreProvider');
  return ctx;
}

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ApiRequestError,
  authApi,
  isBackendConfigured,
  loadStoredSession,
  managerApi,
  ownerApi,
  publicApi,
  saveStoredSession,
} from '../services/apiClient';
import { createSeedDatabase } from '../services/seedData';
import { TADKA_STORAGE_KEY, tadkaRepository } from '../services/storageAdapter';
import { isSupabaseConfigured, supabaseClient } from '../services/supabaseClient';
import { directAuth, directPublic, directStaff } from '../services/supabaseDirect';
import type {
  CartItem,
  MenuCategoryRecord,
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
  StaffMember,
  TableInfo,
  TadkaDatabase,
  ToastMessage,
  WaiterCall,
} from '../types/domain';
import { generateSecureTableToken } from '../utils/qrTokens';

export type CustomerQrLookupState =
  | { status: 'loading' }
  | { status: 'valid'; table: TableInfo & { qrSessionId?: string } }
  | { status: 'invalid' }
  | { status: 'inactive'; table?: TableInfo }
  | { status: 'error'; message: string };

interface TadkaStoreContextValue {
  db: TadkaDatabase;
  isLiveBackend: boolean;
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
  }) => Promise<Order | null>;
  updateOrderStatus: (orderId: string, status: OrderStatus, note?: string) => Promise<void>;
  toggleOrderItemPrepared: (orderId: string, itemIndex: number) => Promise<void>;
  updateOrderEstimatedMinutes: (orderId: string, minutes: number) => Promise<void>;
  toggleOrderPriority: (orderId: string) => Promise<void>;
  markOrderPaymentStatus: (orderId: string, paymentStatus: PaymentStatus) => Promise<void>;
  simulateIncomingOrder: () => Order;

  // Waiter calls
  requestWaiter: (
    tableToken: string,
    reason: string,
    requestType?: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other',
  ) => Promise<void>;
  acknowledgeWaiterCall: (callId: string) => Promise<void>;
  resolveWaiterCall: (callId: string) => Promise<void>;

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

  // Demo reset (offline/demo mode)
  resetDemoData: () => void;
}

const CART_STORAGE_KEY = 'tadka_table_carts_v1';
const useDirectSupabase = !isBackendConfigured && isSupabaseConfigured;
const isLiveCloud = isBackendConfigured || isSupabaseConfigured;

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
  const [db, setDb] = useState<TadkaDatabase>(() => {
    const initial = tadkaRepository.load(createSeedDatabase);
    if (isBackendConfigured) {
      const stored = loadStoredSession();
      return {
        ...initial,
        auth: {
          ownerAuthenticated: stored?.user.role === 'owner',
          kitchenAuthenticated:
            stored?.user.role === 'manager' || stored?.user.role === 'owner',
          currentUser: stored?.user ?? null,
        },
      };
    }
    return initial;
  });

  const [cartsByTable, setCartsByTable] = useState<Record<string, CartItem[]>>(() => loadCarts());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isStaffHydrating, setIsStaffHydrating] = useState(false);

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

  // Persist DB locally only in local/demo mode
  useEffect(() => {
    if (!isLiveCloud) {
      tadkaRepository.save(db);
    }
  }, [db]);

  // Persist carts locally per browser
  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartsByTable));
    } catch {
      // ignore
    }
  }, [cartsByTable]);

  // Cross-tab sync in local/demo mode
  useEffect(() => {
    if (isLiveCloud) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === TADKA_STORAGE_KEY && e.newValue) {
        try {
          setDb(JSON.parse(e.newValue) as TadkaDatabase);
        } catch {
          // ignore
        }
      }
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

  const refreshOwnerWorkspace = useCallback(async () => {
    if (!isLiveCloud) return;
    setIsStaffHydrating(true);
    try {
      if (isBackendConfigured) {
        const data = await ownerApi.getBootstrap();
        setDb((prev) => ({
          ...prev,
          settings: data.settings,
          categories: data.categories,
          menuItems: data.menuItems,
          tables: data.tables,
          orders: data.orders,
          waiterCalls: data.waiterCalls,
          staff: data.staff,
        }));
      } else if (db.auth.currentUser) {
        const data = await directStaff.loadWorkspace(db.auth.currentUser);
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
  }, [db.auth.currentUser]);

  const refreshManagerWorkspace = useCallback(async () => {
    if (!isLiveCloud) return;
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
      } else if (db.auth.currentUser) {
        const data = await directStaff.loadWorkspace(db.auth.currentUser);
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
  }, [db.auth.currentUser]);

  // Rehydrate staff session on initial mount if stored
  useEffect(() => {
    if (!isLiveCloud) return;
    if (useDirectSupabase) {
      void directAuth.getCurrentSessionUser().then(async (user) => {
        if (!user) return;
        const workspace = await directStaff.loadWorkspace(user);
        setDb((prev) => ({
          ...prev,
          ...workspace,
          auth: {
            ownerAuthenticated: user.role === 'owner',
            kitchenAuthenticated: user.role === 'manager' || user.role === 'owner',
            currentUser: user,
          },
        }));
      });
      return;
    }

    const stored = loadStoredSession();
    if (!stored) return;
    authApi
      .me()
      .then(({ user }) => {
        setDb((prev) => ({
          ...prev,
          auth: {
            ownerAuthenticated: user.role === 'owner',
            kitchenAuthenticated: user.role === 'manager' || user.role === 'owner',
            currentUser: user,
          },
        }));
        if (user.role === 'owner') {
          void refreshOwnerWorkspace();
        } else {
          void refreshManagerWorkspace();
        }
      })
      .catch(() => {
        saveStoredSession(null);
        setDb((prev) => ({
          ...prev,
          auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
        }));
      });
  }, [refreshManagerWorkspace, refreshOwnerWorkspace]);

  // Supabase Realtime subscription for authenticated staff (Owner or Manager)
  useEffect(() => {
    if (!isLiveCloud || !supabaseClient) return;
    const restaurantUuid =
      db.auth.currentUser?.restaurantId || db.settings.restaurantUuid;
    const isStaff = db.auth.ownerAuthenticated || db.auth.kitchenAuthenticated;
    if (!isStaff || !restaurantUuid) return;

    const refreshCurrentStaff = () => {
      if (db.auth.ownerAuthenticated) void refreshOwnerWorkspace();
      else if (db.auth.kitchenAuthenticated) void refreshManagerWorkspace();
    };

    const channel = supabaseClient
      .channel(`restaurant:${restaurantUuid}`)
      .on('broadcast', { event: 'order:created' }, ({ payload }) => {
        const incoming = (payload as { order?: Order })?.order;
        if (!incoming) return;
        setDb((prev) => {
          const exists = prev.orders.some((o) => o.id === incoming.id);
          return {
            ...prev,
            orders: exists
              ? prev.orders.map((o) => (o.id === incoming.id ? incoming : o))
              : [incoming, ...prev.orders],
          };
        });
        pushToast({
          title: `New Order ${incoming.orderNumber} — Table ${String(incoming.tableNumber).padStart(2, '0')}`,
          description: `${incoming.items.length} item(s) received`,
          variant: 'warning',
        });
      })
      .on('broadcast', { event: 'order:updated' }, ({ payload }) => {
        const updated = (payload as { order?: Order })?.order;
        if (!updated) return;
        setDb((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === updated.id ? updated : o)),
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
      .on('broadcast', { event: 'waiter:created' }, ({ payload }) => {
        const req = (payload as { request?: WaiterCall })?.request;
        if (!req) return;
        setDb((prev) => ({
          ...prev,
          waiterCalls: prev.waiterCalls.some((w) => w.id === req.id)
            ? prev.waiterCalls
            : [req, ...prev.waiterCalls],
        }));
        pushToast({
          title: `Table ${req.tableNumber} Request`,
          description: req.reason,
          variant: 'warning',
        });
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
      .on('broadcast', { event: 'menu:updated' }, refreshCurrentStaff)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshCurrentStaff,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'waiter_requests', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshCurrentStaff,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'order_items', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshCurrentStaff,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'menu_items', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshCurrentStaff,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tables', filter: `restaurant_id=eq.${restaurantUuid}` },
        refreshCurrentStaff,
      )
      .subscribe();

    return () => {
      void supabaseClient?.removeChannel(channel);
    };
  }, [
    db.auth.currentUser?.restaurantId,
    db.auth.kitchenAuthenticated,
    db.auth.ownerAuthenticated,
    db.settings.restaurantUuid,
    pushToast,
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
        if (!tableToken) return { status: 'invalid' };
        if (r && r !== db.settings.restaurantId) return { status: 'invalid' };
        const found = db.tables.find((tb) => tb.token === tableToken);
        if (!found) return { status: 'invalid' };
        if (t && t !== found.id) return { status: 'invalid' };
        if (!found.isActive) return { status: 'inactive', table: found };
        return { status: 'valid', table: found };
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
            ...prev.orders.filter((o) => !data.orders.some((no) => no.id === o.id)),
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
        if (msg.includes('INVALID_QR')) return { status: 'invalid' };
        if (msg.includes('PGRST202') || msg.includes('PGRST205') || msg.includes('schema cache')) {
          if (!tableToken) return { status: 'invalid' };
          if (r && r !== db.settings.restaurantId) return { status: 'invalid' };
          const found = db.tables.find((tb) => tb.token === tableToken);
          if (!found) return { status: 'invalid' };
          if (t && t !== found.id) return { status: 'invalid' };
          if (!found.isActive) return { status: 'inactive', table: found };
          return { status: 'valid', table: found };
        }
        return { status: 'error', message: msg };
      }
    },
    [db.settings.restaurantId, db.tables],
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
            ...prev.orders.filter((o) => !orders.some((no) => no.id === o.id)),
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

  const placeOrder = useCallback(
    async ({
      tableToken,
      customerName,
      orderType,
      paymentMethod,
      notes,
      idempotencyKey,
    }: {
      tableToken: string;
      customerName: string;
      orderType: OrderType;
      paymentMethod: PaymentMethod;
      notes?: string;
      idempotencyKey?: string;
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
            items: cart.map((line) => ({
              menuItemId: line.menuItemId,
              quantity: line.quantity,
              customizationIds: line.selectedCustomizations.map((c) => c.id),
              specialInstructions: line.specialInstructions,
            })),
          };

          if (useDirectSupabase) {
            const rpc = await directPublic.placeOrder(payload);
            const refreshed = await directPublic.resolveQr(tableToken);
            const createdOrder =
              refreshed.orders.find((o) => o.id === rpc.order_id) ?? refreshed.orders[0] ?? null;
            setDb((prev) => ({
              ...prev,
              orders: [
                ...refreshed.orders,
                ...prev.orders.filter((o) => !refreshed.orders.some((no) => no.id === o.id)),
              ],
            }));
            clearCart(tableToken);
            pushToast({
              title: `Order ${rpc.order_number} Placed!`,
              description: 'Saved in Supabase & sent to Kitchen Manager.',
              variant: 'success',
            });
            return createdOrder;
          }

          const resp = await publicApi.placeOrder(payload);
          setDb((prev) => ({
            ...prev,
            orders: [
              resp.order,
              ...prev.orders.filter((o) => o.id !== resp.order.id),
            ],
          }));
          clearCart(tableToken);
          pushToast({
            title: `Order ${resp.order.orderNumber} Placed!`,
            description: 'Confirmed and sent straight to the kitchen.',
            variant: 'success',
          });
          return resp.order;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Please try again.';
          const schemaMissing =
            useDirectSupabase &&
            (msg.includes('PGRST202') || msg.includes('PGRST205') || msg.includes('schema cache'));
          if (!schemaMissing) {
            pushToast({
              title: 'Could not place order',
              description: msg,
              variant: 'error',
            });
            return null;
          }
        }
      }

      // Offline / Demo Mode
      const table = db.tables.find((t) => t.token === tableToken && t.isActive);
      if (!table) {
        pushToast({
          title: 'Invalid or inactive table QR',
          description: 'Please rescan a valid active table QR code.',
          variant: 'error',
        });
        return null;
      }

      const orderItems = cart.map((line) => {
        const custSum = line.selectedCustomizations.reduce((s, c) => s + c.priceDelta, 0);
        return {
          id: `oi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          menuItemId: line.menuItemId,
          name: line.name,
          quantity: line.quantity,
          unitPrice: line.basePrice + custSum,
          selectedCustomizations: line.selectedCustomizations,
          specialInstructions: line.specialInstructions || undefined,
        };
      });

      const subtotal = orderItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
      const taxAmount = Math.round((subtotal * db.settings.taxRatePercent) / 100);
      const serviceChargeAmount = Math.round(
        (subtotal * (db.settings.serviceChargePercent ?? 0)) / 100,
      );
      const total = subtotal + taxAmount + serviceChargeAmount;

      const nextNum =
        db.orders.reduce((max, o) => {
          const parsed = Number(o.orderNumber.replace(/\D/g, ''));
          return Number.isFinite(parsed) && parsed > max ? parsed : max;
        }, 1046) + 1;

      const now = new Date().toISOString();
      const newOrder: Order = {
        id: `ord-${nextNum}-${Date.now()}`,
        restaurantId: db.settings.restaurantId,
        orderNumber: `CD-${nextNum}`,
        tableId: table.id,
        tableNumber: table.number,
        tableToken: table.token,
        customerName: customerName.trim() || `Table ${String(table.number).padStart(2, '0')} Guest`,
        orderType,
        status: 'new',
        priority: 'normal',
        items: orderItems,
        statusHistory: [
          {
            id: `hist-${Date.now()}`,
            fromStatus: null,
            toStatus: 'new',
            note: 'Order placed via QR menu',
            createdAt: now,
          },
        ],
        subtotal,
        taxAmount,
        serviceChargeAmount,
        discountAmount: 0,
        total,
        paymentMethod,
        paymentStatus: paymentMethod === 'Cash' ? 'Pending' : 'Paid',
        createdAt: now,
        updatedAt: now,
        estimatedMinutes: 15,
        kitchenNote: notes?.trim() || undefined,
      };

      setDb((prev) => ({
        ...prev,
        orders: [newOrder, ...prev.orders],
        tables: prev.tables.map((t) =>
          t.id === table.id ? { ...t, status: 'occupied' } : t,
        ),
      }));

      clearCart(tableToken);
      pushToast({
        title: `Order ${newOrder.orderNumber} Placed!`,
        description: `Table ${String(table.number).padStart(2, '0')} order sent to the ${db.settings.name} kitchen.`,
        variant: 'success',
      });
      return newOrder;
    },
    [
      cartsByTable,
      clearCart,
      db.orders,
      db.settings.name,
      db.settings.restaurantId,
      db.settings.serviceChargePercent,
      db.settings.taxRatePercent,
      db.tables,
      pushToast,
    ],
  );

  const updateOrderStatus = useCallback(
    async (orderId: string, status: OrderStatus, note?: string) => {
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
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
        return;
      }

      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status,
                cancellationReason:
                  status === 'cancelled' ? note || 'Cancelled by kitchen manager' : o.cancellationReason,
                updatedAt: now,
                statusHistory: [
                  ...(o.statusHistory ?? []),
                  {
                    id: `hist-${Date.now()}`,
                    fromStatus: o.status,
                    toStatus: status,
                    note,
                    createdAt: now,
                  },
                ],
              }
            : o,
        ),
      }));
      pushToast({
        title: `Order marked ${status}`,
        description: 'Updated across Customer, Kitchen & Owner views.',
        variant: 'info',
      });
    },
    [db.auth.currentUser, pushToast],
  );

  const toggleOrderItemPrepared = useCallback(
    async (orderId: string, itemIndex: number) => {
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        const order = db.orders.find((o) => o.id === orderId);
        const targetItem = order?.items[itemIndex];
        if (!targetItem?.id) return;
        try {
          const nextPrepared = useDirectSupabase
            ? await directStaff.toggleItemPrepared(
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
        return;
      }

      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => {
          if (o.id !== orderId) return o;
          const updatedItems = o.items.map((item, idx) =>
            idx === itemIndex ? { ...item, isPrepared: !item.isPrepared } : item,
          );
          return { ...o, items: updatedItems, updatedAt: now };
        }),
      }));
    },
    [db.orders, pushToast],
  );

  const updateOrderEstimatedMinutes = useCallback(
    async (orderId: string, minutes: number) => {
      const clamped = Math.max(5, Math.min(90, minutes));
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        try {
          if (useDirectSupabase) await directStaff.updateOrderEta(orderId, clamped);
          else await managerApi.updateEta(orderId, clamped);
        } catch {
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId ? { ...o, estimatedMinutes: clamped } : o,
        ),
      }));
      pushToast({ title: `Prep ETA updated to ${clamped} mins`, variant: 'info' });
    },
    [pushToast],
  );

  const toggleOrderPriority = useCallback(
    async (orderId: string) => {
      const current = db.orders.find((o) => o.id === orderId);
      if (!current) return;
      const nextPriority: OrderPriority = current.priority === 'rush' ? 'normal' : 'rush';
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        try {
          if (useDirectSupabase) await directStaff.updateOrderPriority(orderId, nextPriority);
          else await managerApi.updatePriority(orderId, nextPriority);
        } catch {
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId ? { ...o, priority: nextPriority } : o,
        ),
      }));
    },
    [db.orders],
  );

  const markOrderPaymentStatus = useCallback(
    async (orderId: string, paymentStatus: PaymentStatus) => {
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        try {
          if (useDirectSupabase) await directStaff.updateOrderPayment(orderId, paymentStatus);
          else await ownerApi.updateOrderPayment(orderId, paymentStatus);
        } catch (err) {
          pushToast({
            title: 'Payment update failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? { ...o, paymentStatus } : o)),
      }));
      pushToast({ title: `Payment marked ${paymentStatus}`, variant: 'success' });
    },
    [pushToast],
  );

  const simulateIncomingOrder = useCallback((): Order => {
    const availableItems = db.menuItems.filter((m) => m.available);
    const pick1 = availableItems[Math.floor(Math.random() * availableItems.length)] ?? db.menuItems[0];
    const pick2 =
      availableItems[Math.floor(Math.random() * availableItems.length)] ??
      db.menuItems[db.menuItems.length - 1];
    const randomTable = db.tables[Math.floor(Math.random() * db.tables.length)] ?? db.tables[0];

    const nextNum =
      db.orders.reduce((max, o) => {
        const parsed = Number(o.orderNumber.replace(/\D/g, ''));
        return Number.isFinite(parsed) && parsed > max ? parsed : max;
      }, 1046) + 1;

    const items = [
      {
        menuItemId: pick1.id,
        name: pick1.name,
        quantity: 1,
        unitPrice: pick1.price,
        selectedCustomizations: [],
      },
      {
        menuItemId: pick2.id,
        name: pick2.name,
        quantity: 2,
        unitPrice: pick2.price,
        selectedCustomizations: [],
        specialInstructions: 'Table walk-in rush',
      },
    ];
    const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
    const taxAmount = Math.round((subtotal * db.settings.taxRatePercent) / 100);
    const total = subtotal + taxAmount;
    const now = new Date().toISOString();

    const simulated: Order = {
      id: `ord-${nextNum}-${Date.now()}`,
      restaurantId: db.settings.restaurantId,
      orderNumber: `CD-${nextNum}`,
      tableId: randomTable.id,
      tableNumber: randomTable.number,
      tableToken: randomTable.token,
      customerName: 'Walk-in Guest',
      orderType: 'Dine-In',
      status: 'new',
      priority: Math.random() > 0.5 ? 'rush' : 'normal',
      items,
      subtotal,
      taxAmount,
      discountAmount: 0,
      total,
      paymentMethod: 'UPI',
      paymentStatus: 'Paid',
      createdAt: now,
      updatedAt: now,
      estimatedMinutes: 14,
    };

    setDb((prev) => ({
      ...prev,
      orders: [simulated, ...prev.orders],
      tables: prev.tables.map((t) =>
        t.token === randomTable.token ? { ...t, status: 'occupied' } : t,
      ),
    }));

    pushToast({
      title: `New Order ${simulated.orderNumber} — Table ${simulated.tableNumber}`,
      description: `${pick1.name} & ${pick2.name}`,
      variant: 'warning',
    });

    return simulated;
  }, [db.menuItems, db.orders, db.settings.restaurantId, db.settings.taxRatePercent, db.tables, pushToast]);

  const requestWaiter = useCallback(
    async (
      tableToken: string,
      reason: string,
      requestType: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other' = 'waiter',
    ) => {
      if (isLiveCloud) {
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
          setDb((prev) => ({
            ...prev,
            waiterCalls: [waiterRequest, ...prev.waiterCalls],
          }));
          pushToast({
            title: `Request sent for Table ${waiterRequest.tableNumber}`,
            description: reason,
            variant: 'info',
          });
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          const schemaMissing =
            useDirectSupabase &&
            (msg.includes('PGRST202') || msg.includes('PGRST205') || msg.includes('schema cache'));
          if (!schemaMissing) {
            pushToast({
              title: 'Request failed',
              description: err instanceof Error ? err.message : undefined,
              variant: 'error',
            });
            return;
          }
        }
      }

      const table = db.tables.find((t) => t.token === tableToken);
      if (!table) return;
      const call: WaiterCall = {
        id: `wc-${Date.now()}`,
        tableId: table.id,
        tableNumber: table.number,
        tableToken,
        requestType,
        reason,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      setDb((prev) => ({
        ...prev,
        waiterCalls: [call, ...prev.waiterCalls],
      }));
      pushToast({
        title: `Server notified for Table ${table.number}`,
        description: reason,
        variant: 'info',
      });
    },
    [db.tables, pushToast],
  );

  const acknowledgeWaiterCall = useCallback(
    async (callId: string) => {
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        try {
          if (useDirectSupabase && db.auth.currentUser) {
            await directStaff.updateWaiterRequest(db.auth.currentUser, callId, 'acknowledged');
          } else {
            await managerApi.updateWaiterRequest(callId, 'acknowledged');
          }
        } catch {
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        waiterCalls: prev.waiterCalls.map((c) =>
          c.id === callId ? { ...c, status: 'acknowledged' } : c,
        ),
      }));
      pushToast({ title: 'Request acknowledged', variant: 'info' });
    },
    [db.auth.currentUser, pushToast],
  );

  const resolveWaiterCall = useCallback(
    async (callId: string) => {
      if (isBackendConfigured || (useDirectSupabase && db.auth.currentUser)) {
        try {
          if (useDirectSupabase && db.auth.currentUser) {
            await directStaff.updateWaiterRequest(db.auth.currentUser, callId, 'resolved');
          } else {
            await managerApi.updateWaiterRequest(callId, 'resolved');
          }
        } catch {
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        waiterCalls: prev.waiterCalls.map((c) =>
          c.id === callId ? { ...c, status: 'resolved' } : c,
        ),
      }));
      pushToast({ title: 'Table assistance marked resolved', variant: 'success' });
    },
    [db.auth.currentUser, pushToast],
  );

  const uploadMenuImage = useCallback(
    async (file: File): Promise<string> => {
      if (isBackendConfigured) {
        const { imageUrl } = await ownerApi.uploadMenuImage(file);
        return imageUrl;
      }
      if (useDirectSupabase && db.auth.currentUser) {
        return directStaff.uploadMenuImage(db.auth.currentUser, file);
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Failed to read image'));
        reader.onerror = () => reject(new Error('Failed to read image'));
        reader.readAsDataURL(file);
      });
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

      const newItem: MenuItem = { ...item, id: `item-${Date.now()}` };
      setDb((prev) => ({ ...prev, menuItems: [newItem, ...prev.menuItems] }));
      pushToast({
        title: `Added "${newItem.name}" to menu`,
        description: 'Live immediately on Customer QR menus.',
        variant: 'success',
      });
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
        } catch (err) {
          pushToast({
            title: 'Update failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }

      setDb((prev) => ({
        ...prev,
        menuItems: prev.menuItems.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      }));
      pushToast({ title: 'Menu item updated', variant: 'success' });
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteMenuItem = useCallback(
    async (id: string) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.deleteMenuItem(id);
        } catch {
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.deleteMenuItem(id);
        } catch (err) {
          pushToast({
            title: 'Delete failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        menuItems: prev.menuItems.filter((m) => m.id !== id),
      }));
      pushToast({ title: 'Menu item removed', variant: 'info' });
    },
    [pushToast],
  );

  const toggleMenuItemAvailability = useCallback(
    async (id: string) => {
      const target = db.menuItems.find((m) => m.id === id);
      if (!target) return;
      const nextAvail = !target.available;

      if (isBackendConfigured) {
        try {
          await managerApi.toggleAvailability(id, nextAvail);
        } catch (err) {
          pushToast({
            title: 'Failed to update stock',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.toggleAvailability(id, nextAvail, db.auth.currentUser.restaurantId);
        } catch (err) {
          pushToast({
            title: 'Failed to update stock',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }

      setDb((prev) => ({
        ...prev,
        menuItems: prev.menuItems.map((m) =>
          m.id === id ? { ...m, available: nextAvail } : m,
        ),
      }));
      pushToast({ title: 'Item availability updated', variant: 'info' });
    },
    [db.menuItems, pushToast],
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

      const cat: MenuCategoryRecord = { id: `cat-${Date.now()}`, name, sortOrder, isActive: true };
      setDb((prev) => ({ ...prev, categories: [...(prev.categories ?? []), cat] }));
      pushToast({ title: `Category "${name}" created`, variant: 'success' });
    },
    [db.auth.currentUser, pushToast],
  );

  const deleteCategory = useCallback(
    async (id: string) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.deleteCategory(id);
        } catch (err) {
          pushToast({
            title: 'Cannot delete category',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.deleteCategory(id);
        } catch (err) {
          pushToast({
            title: 'Cannot delete category',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        categories: (prev.categories ?? []).filter((c) => c.id !== id),
      }));
      pushToast({ title: 'Category deleted', variant: 'info' });
    },
    [pushToast],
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

      const token = generateSecureTableToken(db.settings.restaurantId, table.number);
      const newTable: TableInfo = {
        ...table,
        id: `tbl-${Date.now()}`,
        restaurantId: db.settings.restaurantId,
        token,
        qrGeneratedAt: new Date().toISOString(),
      };
      setDb((prev) => ({
        ...prev,
        tables: [...prev.tables, newTable].sort((a, b) => a.number - b.number),
      }));
      pushToast({
        title: `Added ${newTable.label}`,
        description: `Unique QR token (${token}) ready to download or print.`,
        variant: 'success',
      });
    },
    [db.auth.currentUser, db.settings.restaurantId, pushToast],
  );

  const updateTable = useCallback(
    async (id: string, patch: Partial<TableInfo>) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.updateTable(id, patch);
        } catch (err) {
          pushToast({
            title: 'Failed to update table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.updateTable(id, patch);
        } catch (err) {
          pushToast({
            title: 'Failed to update table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        tables: prev.tables
          .map((t) => (t.id === id ? { ...t, ...patch } : t))
          .sort((a, b) => a.number - b.number),
      }));
      pushToast({ title: 'Table details updated', variant: 'success' });
    },
    [pushToast],
  );

  const deleteTable = useCallback(
    async (id: string) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.deleteTable(id);
        } catch (err) {
          pushToast({
            title: 'Cannot delete table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.deleteTable(id);
        } catch (err) {
          pushToast({
            title: 'Cannot delete table',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        tables: prev.tables.filter((t) => t.id !== id),
      }));
      pushToast({ title: 'Table removed', variant: 'info' });
    },
    [pushToast],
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

      let updatedTable: TableInfo | null = null;
      const now = new Date().toISOString();
      setDb((prev) => ({
        ...prev,
        tables: prev.tables.map((t) => {
          if (t.id !== id) return t;
          const nextToken = generateSecureTableToken(prev.settings.restaurantId, t.number);
          updatedTable = { ...t, token: nextToken, qrGeneratedAt: now };
          return updatedTable;
        }),
      }));
      pushToast({
        title: 'QR Code Regenerated',
        description: 'Previous QR code is now invalid. Print or download the new QR.',
        variant: 'warning',
      });
      return updatedTable;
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
      } catch {
        return;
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

    const now = new Date().toISOString();
    setDb((prev) => ({
      ...prev,
      tables: prev.tables.map((t) => ({
        ...t,
        token: generateSecureTableToken(prev.settings.restaurantId, t.number),
        qrGeneratedAt: now,
      })),
    }));
    pushToast({
      title: 'All Table QR Codes Regenerated',
      description: 'Every table now has a fresh unique QR token.',
      variant: 'warning',
    });
  }, [db.auth.currentUser, db.tables, pushToast]);

  const toggleTableActive = useCallback(
    async (id: string) => {
      const target = db.tables.find((t) => t.id === id);
      if (!target) return;
      const nextActive = !target.isActive;
      if (isBackendConfigured) {
        try {
          await ownerApi.updateTable(id, { isActive: nextActive });
        } catch {
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.updateTable(id, { isActive: nextActive });
        } catch {
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        tables: prev.tables.map((t) => (t.id === id ? { ...t, isActive: nextActive } : t)),
      }));
      pushToast({ title: 'Table QR status updated', variant: 'info' });
    },
    [db.tables, pushToast],
  );

  const updateSettings = useCallback(
    async (patch: Partial<RestaurantSettings>) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.updateSettings(patch);
        } catch (err) {
          pushToast({
            title: 'Failed to save settings',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser) {
        try {
          await directStaff.updateSettings(db.auth.currentUser, patch);
        } catch (err) {
          pushToast({
            title: 'Failed to save settings',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      }));
      pushToast({ title: 'Restaurant settings saved', variant: 'success' });
    },
    [db.auth.currentUser, pushToast],
  );

  const fetchOwnerAnalytics = useCallback(
    async (period: 'daily' | 'weekly' | 'monthly'): Promise<OwnerAnalyticsResponse | null> => {
      if (useDirectSupabase && db.auth.currentUser) {
        return directStaff.computeAnalyticsFromOrders(db.orders, period);
      }
      if (!isBackendConfigured) return null;
      try {
        return await ownerApi.getAnalytics(period);
      } catch {
        return null;
      }
    },
    [db.orders],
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
        pushToast({
          title: 'Backend API required to provision new Auth logins',
          description:
            'Add the user in Supabase Auth Dashboard and link them in restaurant_staff, or connect VITE_API_URL.',
          variant: 'warning',
        });
        return false;
      }

      const member: StaffMember = {
        id: `st-${Date.now()}`,
        userId: `usr-${Date.now()}`,
        fullName: payload.fullName,
        email: payload.email,
        phone: '',
        role: payload.role,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      setDb((prev) => ({ ...prev, staff: [...(prev.staff ?? []), member] }));
      pushToast({ title: `Added ${payload.fullName} (${payload.role})`, variant: 'success' });
      return true;
    },
    [pushToast],
  );

  const updateStaffMember = useCallback(
    async (id: string, patch: { role?: 'manager' | 'owner'; isActive?: boolean }) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.updateStaff(id, patch);
        } catch (err) {
          pushToast({
            title: 'Staff update failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser && supabaseClient) {
        const dbPatch: Record<string, unknown> = {};
        if (patch.role !== undefined) dbPatch.role = patch.role;
        if (patch.isActive !== undefined) dbPatch.is_active = patch.isActive;
        const { error } = await supabaseClient.from('restaurant_staff').update(dbPatch).eq('id', id);
        if (error) {
          pushToast({
            title: 'Staff update failed',
            description: error.message,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        staff: (prev.staff ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
      }));
      pushToast({ title: 'Staff permissions updated', variant: 'success' });
    },
    [pushToast],
  );

  const deleteStaffMember = useCallback(
    async (id: string) => {
      if (isBackendConfigured) {
        try {
          await ownerApi.deleteStaff(id);
        } catch (err) {
          pushToast({
            title: 'Delete failed',
            description: err instanceof Error ? err.message : undefined,
            variant: 'error',
          });
          return;
        }
      } else if (useDirectSupabase && db.auth.currentUser && supabaseClient) {
        const { error } = await supabaseClient.from('restaurant_staff').delete().eq('id', id);
        if (error) {
          pushToast({
            title: 'Delete failed',
            description: error.message,
            variant: 'error',
          });
          return;
        }
      }
      setDb((prev) => ({
        ...prev,
        staff: (prev.staff ?? []).filter((s) => s.id !== id),
      }));
      pushToast({ title: 'Staff member removed', variant: 'info' });
    },
    [pushToast],
  );

  const loginOwner = useCallback(
    async (id: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      if (isBackendConfigured) {
        try {
          const resp = await authApi.login({ email: id, password, portal: 'owner' });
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
              kitchenAuthenticated: true,
              currentUser: resp.user,
            },
          }));
          await refreshOwnerWorkspace();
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

      const normalizedId = id.trim().toLowerCase();
      const matchesDesignatedOwner =
        (normalizedId === 'owner@cafedelight.in' ||
          normalizedId === 'cd-owner' ||
          normalizedId === 'owner') &&
        password === 'CafeOwner@2026';

      if (useDirectSupabase) {
        try {
          const user = await directAuth.login(id, password, 'owner');
          const ws = await directStaff.loadWorkspace(user);
          setDb((prev) => ({
            ...prev,
            ...ws,
            auth: {
              ownerAuthenticated: true,
              kitchenAuthenticated: true,
              currentUser: user,
            },
          }));
          pushToast({
            title: `Welcome back, ${user.fullName}`,
            description: `Signed in to ${user.restaurantName} HQ (Supabase live)`,
            variant: 'success',
          });
          return { ok: true };
        } catch (err) {
          if (matchesDesignatedOwner) {
            setDb((prev) => ({
              ...prev,
              auth: { ...prev.auth, ownerAuthenticated: true, kitchenAuthenticated: true, currentUser: null },
            }));
            pushToast({
              title: 'Owner Console Active',
              description: 'Run ALL_IN_ONE_SETUP.sql + create Auth user in Supabase to enable cloud sync.',
              variant: 'warning',
            });
            return { ok: true };
          }
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid owner credentials.',
          };
        }
      }

      if (matchesDesignatedOwner) {
        setDb((prev) => ({
          ...prev,
          auth: { ...prev.auth, ownerAuthenticated: true },
        }));
        pushToast({
          title: 'Welcome back, Owner',
          description: 'Signed in to Cafe Delight HQ',
          variant: 'success',
        });
        return { ok: true };
      }
      return { ok: false, error: 'Invalid owner credentials.' };
    },
    [pushToast, refreshOwnerWorkspace],
  );

  const logoutOwner = useCallback(async () => {
    if (isBackendConfigured) {
      await authApi.logout().catch(() => {});
      saveStoredSession(null);
    } else if (useDirectSupabase) {
      await directAuth.logout().catch(() => {});
    }
    setDb((prev) => ({
      ...prev,
      auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
    }));
  }, []);

  const loginKitchen = useCallback(
    async (id: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      if (isBackendConfigured) {
        try {
          const resp = await authApi.login({ email: id, password, portal: 'manager' });
          saveStoredSession({
            accessToken: resp.session.accessToken,
            refreshToken: resp.session.refreshToken,
            expiresAt: resp.session.expiresAt,
            user: resp.user,
          });
          setDb((prev) => ({
            ...prev,
            auth: {
              ownerAuthenticated: resp.user.role === 'owner',
              kitchenAuthenticated: true,
              currentUser: resp.user,
            },
          }));
          await refreshManagerWorkspace();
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

      const normalizedId = id.trim().toLowerCase();
      const matchesDesignatedKitchen =
        (normalizedId === 'kitchen@cafedelight.in' ||
          normalizedId === 'cd-kitchen' ||
          normalizedId === 'kitchen' ||
          normalizedId === 'manager@cafedelight.in') &&
        password === 'CafeKitchen@2026';

      if (useDirectSupabase) {
        try {
          const user = await directAuth.login(id, password, 'manager');
          const ws = await directStaff.loadWorkspace(user);
          setDb((prev) => ({
            ...prev,
            ...ws,
            auth: {
              ownerAuthenticated: user.role === 'owner',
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
          if (matchesDesignatedKitchen) {
            setDb((prev) => ({
              ...prev,
              auth: { ...prev.auth, kitchenAuthenticated: true, currentUser: null },
            }));
            pushToast({
              title: 'Kitchen Station Active',
              description: 'Run ALL_IN_ONE_SETUP.sql + create Auth user in Supabase to enable cloud sync.',
              variant: 'warning',
            });
            return { ok: true };
          }
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid kitchen credentials.',
          };
        }
      }

      if (matchesDesignatedKitchen) {
        setDb((prev) => ({
          ...prev,
          auth: { ...prev.auth, kitchenAuthenticated: true },
        }));
        pushToast({
          title: 'Kitchen Display Active',
          description: 'KDS Station #1 connected',
          variant: 'success',
        });
        return { ok: true };
      }
      return { ok: false, error: 'Invalid kitchen credentials.' };
    },
    [pushToast, refreshManagerWorkspace],
  );

  const logoutKitchen = useCallback(async () => {
    if (isBackendConfigured) {
      await authApi.logout().catch(() => {});
      saveStoredSession(null);
    } else if (useDirectSupabase) {
      await directAuth.logout().catch(() => {});
    }
    setDb((prev) => ({
      ...prev,
      auth: { ownerAuthenticated: false, kitchenAuthenticated: false, currentUser: null },
    }));
  }, []);

  const resetDemoData = useCallback(() => {
    if (isLiveCloud) {
      if (db.auth.ownerAuthenticated) void refreshOwnerWorkspace();
      else if (db.auth.kitchenAuthenticated) void refreshManagerWorkspace();
      return;
    }
    const fresh = tadkaRepository.reset(createSeedDatabase);
    setDb(fresh);
    setCartsByTable({});
    window.localStorage.removeItem(CART_STORAGE_KEY);
    pushToast({
      title: 'Demo Environment Reset',
      description: 'Restored fresh Cafe Delight menu, tables, and sample orders.',
      variant: 'info',
    });
  }, [db.auth.kitchenAuthenticated, db.auth.ownerAuthenticated, pushToast, refreshManagerWorkspace, refreshOwnerWorkspace]);

  const value = useMemo<TadkaStoreContextValue>(
    () => ({
      db,
      isLiveBackend: isLiveCloud,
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
      updateOrderStatus,
      toggleOrderItemPrepared,
      updateOrderEstimatedMinutes,
      toggleOrderPriority,
      markOrderPaymentStatus,
      simulateIncomingOrder,
      requestWaiter,
      acknowledgeWaiterCall,
      resolveWaiterCall,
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
      resetDemoData,
    }),
    [
      db,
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
      updateOrderStatus,
      toggleOrderItemPrepared,
      updateOrderEstimatedMinutes,
      toggleOrderPriority,
      markOrderPaymentStatus,
      simulateIncomingOrder,
      requestWaiter,
      acknowledgeWaiterCall,
      resolveWaiterCall,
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
      resetDemoData,
    ],
  );

  return <TadkaStoreContext.Provider value={value}>{children}</TadkaStoreContext.Provider>;
};

export function useTadkaStore(): TadkaStoreContextValue {
  const ctx = useContext(TadkaStoreContext);
  if (!ctx) throw new Error('useTadkaStore must be used inside TadkaStoreProvider');
  return ctx;
}

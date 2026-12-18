import type { Order, TableInfo, TadkaDatabase, WaiterCall } from '../types/domain';
import { generateSecureTableToken } from '../utils/qrTokens';

/**
 * Data Persistence Interface
 * Designed so LocalStorageRepository can be swapped cleanly for a SupabaseRepository
 * without changing UI components or business logic.
 */
export interface TadkaDataRepository {
  load(seedFactory: () => TadkaDatabase): TadkaDatabase;
  save(data: TadkaDatabase): void;
  reset(seedFactory: () => TadkaDatabase): TadkaDatabase;
}

const STORAGE_KEY = 'tadka_table_cafe_delight_v1';

function migrateTablesAndLinks(
  parsed: Partial<TadkaDatabase>,
  fallback: TadkaDatabase,
): {
  settings: TadkaDatabase['settings'];
  tables: TableInfo[];
  orders: Order[];
  waiterCalls: WaiterCall[];
} {
  const settings: TadkaDatabase['settings'] = {
    ...fallback.settings,
    ...(parsed.settings ?? {}),
    restaurantId: parsed.settings?.restaurantId || fallback.settings.restaurantId,
  };

  const rawTables =
    Array.isArray(parsed.tables) && parsed.tables.length > 0
      ? parsed.tables
      : fallback.tables;

  const oldTokenToNew = new Map<string, { token: string; id: string }>();
  const now = new Date().toISOString();

  const tables: TableInfo[] = rawTables.map((t) => {
    const isLegacyPredictable = /^table-\d+$/.test(t.token);
    const token = isLegacyPredictable
      ? generateSecureTableToken(settings.restaurantId, t.number)
      : t.token;
    if (token !== t.token) {
      oldTokenToNew.set(t.token, { token, id: t.id });
    }
    return {
      ...t,
      restaurantId: t.restaurantId || settings.restaurantId,
      token,
      isActive: typeof t.isActive === 'boolean' ? t.isActive : true,
      qrGeneratedAt: t.qrGeneratedAt || now,
    };
  });

  const findTableByNumber = (num: number) => tables.find((t) => t.number === num);

  const legacyStatusMap: Record<string, Order['status']> = {
    received: 'new',
    queued: 'accepted',
    cooking: 'preparing',
  };

  const orders: Order[] = (Array.isArray(parsed.orders) ? parsed.orders : fallback.orders).map(
    (o) => {
      const remapped = oldTokenToNew.get(o.tableToken);
      const matchedTable = remapped
        ? { token: remapped.token, id: remapped.id }
        : findTableByNumber(o.tableNumber);
      const normalizedStatus = legacyStatusMap[o.status] ?? o.status;
      return {
        ...o,
        status: normalizedStatus,
        restaurantId: o.restaurantId || settings.restaurantId,
        tableId: o.tableId || matchedTable?.id || `tbl-${o.tableNumber}`,
        tableToken: remapped?.token || o.tableToken,
      };
    },
  );

  const waiterCalls: WaiterCall[] = (
    Array.isArray(parsed.waiterCalls) ? parsed.waiterCalls : fallback.waiterCalls
  ).map((wc) => ({
    ...wc,
    tableToken: oldTokenToNew.get(wc.tableToken)?.token || wc.tableToken,
  }));

  return { settings, tables, orders, waiterCalls };
}

export class LocalStorageRepository implements TadkaDataRepository {
  load(seedFactory: () => TadkaDatabase): TadkaDatabase {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const initial = seedFactory();
        this.save(initial);
        return initial;
      }
      const parsed = JSON.parse(raw) as Partial<TadkaDatabase>;
      const fallback = seedFactory();
      const migrated = migrateTablesAndLinks(parsed, fallback);

      const db: TadkaDatabase = {
        settings: migrated.settings,
        menuItems:
          Array.isArray(parsed.menuItems) && parsed.menuItems.length > 0
            ? parsed.menuItems
            : fallback.menuItems,
        tables: migrated.tables,
        orders: migrated.orders,
        waiterCalls: migrated.waiterCalls,
        customers: Array.isArray(parsed.customers) ? parsed.customers : fallback.customers,
        auth: parsed.auth ?? fallback.auth,
      };
      this.save(db);
      return db;
    } catch {
      const initial = seedFactory();
      this.save(initial);
      return initial;
    }
  }

  save(data: TadkaDatabase): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors in demo mode
    }
  }

  reset(seedFactory: () => TadkaDatabase): TadkaDatabase {
    const fresh = seedFactory();
    this.save(fresh);
    return fresh;
  }
}

export const tadkaRepository: TadkaDataRepository = new LocalStorageRepository();
export const TADKA_STORAGE_KEY = STORAGE_KEY;

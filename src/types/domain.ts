export type MenuCategory =
  | 'Burgers'
  | 'Pizza'
  | 'Starters'
  | 'Main Course'
  | 'Sandwiches'
  | 'Desserts'
  | 'Beverages';

export const MENU_CATEGORIES: MenuCategory[] = [
  'Burgers',
  'Pizza',
  'Starters',
  'Main Course',
  'Sandwiches',
  'Desserts',
  'Beverages',
];

export type OrderStatus =
  | 'new'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'served'
  | 'completed'
  | 'cancelled';
export type OrderType = 'Dine-In' | 'Takeaway';
export type OrderPriority = 'normal' | 'rush';
export type PaymentMethod = 'UPI' | 'Card' | 'Cash' | 'Apple Pay';
export type PaymentStatus = 'Paid' | 'Pending' | 'Refunded' | 'Failed';

export interface CustomizationChoice {
  id: string;
  label: string;
  priceDelta: number;
}

export interface MenuItem {
  id: string;
  name: string;
  category: MenuCategory;
  description: string;
  price: number;
  image: string;
  isBestseller?: boolean;
  isRecommended?: boolean;
  isSpecialOffer?: boolean;
  offerLabel?: string;
  isVeg: boolean;
  prepTimeMinutes: number;
  available: boolean;
  calories?: number;
  customizations: CustomizationChoice[];
}

export interface TableInfo {
  id: string;
  restaurantId: string;
  number: number;
  token: string;
  label: string;
  capacity: number;
  zone: 'Main Dining' | 'Window Booth' | 'Garden Patio' | 'Chef Counter';
  status: 'available' | 'occupied' | 'reserved';
  isActive: boolean;
  qrGeneratedAt: string;
}

export interface SelectedCustomization {
  id: string;
  label: string;
  priceDelta: number;
}

export interface CartItem {
  cartLineId: string;
  menuItemId: string;
  name: string;
  image: string;
  basePrice: number;
  quantity: number;
  selectedCustomizations: SelectedCustomization[];
  specialInstructions: string;
}

export interface OrderItem {
  id?: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  selectedCustomizations: SelectedCustomization[];
  specialInstructions?: string;
  isPrepared?: boolean;
}

export interface OrderStatusHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note?: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  restaurantId: string;
  orderNumber: string;
  tableId: string;
  tableNumber: number;
  tableToken: string;
  customerName: string;
  orderType: OrderType;
  status: OrderStatus;
  priority: OrderPriority;
  items: OrderItem[];
  statusHistory?: OrderStatusHistoryEntry[];
  subtotal: number;
  taxAmount: number;
  serviceChargeAmount?: number;
  discountAmount: number;
  couponCode?: string;
  earnedCoupon?: {
    discountPercent: number;
    minOrderAmount: number;
    status: 'active' | 'redeemed' | 'expired';
    expiresAt: string;
  } | null;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  createdAt: string;
  updatedAt: string;
  estimatedMinutes: number;
  kitchenNote?: string;
  cancellationReason?: string;
}

export interface WaiterCall {
  id: string;
  tableId?: string;
  tableNumber: number;
  tableToken: string;
  requestType?: 'waiter' | 'bill' | 'water' | 'cutlery' | 'other';
  reason: string;
  status: 'pending' | 'acknowledged' | 'resolved';
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  visits: number;
  totalSpent: number;
  favoriteItem: string;
  lastVisit: string;
}

export interface RestaurantSettings {
  restaurantId: string;
  restaurantUuid?: string;
  name: string;
  brandSubtitle: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  openingHours: string;
  taxRatePercent: number;
  serviceChargePercent?: number;
  currencySymbol: string;
  gstNumber: string;
  wifiPassword: string;
  qrBaseUrl?: string;
}

export interface GpsSettings {
  gpsEnabled: boolean;
  gpsRadiusMetres: number;
  updatedAt?: string;
}

export interface MenuCategoryRecord {
  id: string;
  name: string;
  sortOrder: number;
  isActive?: boolean;
}

export interface AuthUser {
  userId: string;
  email: string;
  fullName: string;
  role: 'owner' | 'manager';
  restaurantId: string;
  restaurantSlug: string;
  restaurantName: string;
}

export interface StaffMember {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  role: 'owner' | 'manager';
  isActive: boolean;
  createdAt: string;
}

export interface LoyaltyCouponSummary {
  id: string;
  couponCode: string;
  discountPercent: number;
  minOrderAmount: number;
  originalOrderAmount: number;
  status: 'active' | 'redeemed' | 'expired';
  createdAt: string;
  expiresAt: string;
}

export interface LoyaltyOtpSendResponse {
  challengeId: string;
  normalizedPhone: string;
  expiresAt: string;
  deliveryChannel: 'sms' | 'in_app_otp';
  otpPreview?: string | null;
}

export interface LoyaltyCouponCheckResponse {
  normalizedPhone: string;
  subtotal: number;
  discountAmount: number;
  bestCoupon: LoyaltyCouponSummary | null;
  activeCoupons: LoyaltyCouponSummary[];
}

export interface LoyaltyOtpVerifyResponse {
  verified: boolean;
  normalizedPhone: string;
  verificationToken: string;
  expiresAt: string;
  loyalty?: LoyaltyCouponCheckResponse;
}

export interface OwnerCouponStats {
  couponsGenerated: number;
  couponsActive: number;
  couponsRedeemed: number;
  couponsExpired: number;
  totalDiscountGranted: number;
}

export interface OwnerAnalyticsResponse {
  summary: {
    totalRevenue: number;
    totalOrders: number;
    completedOrders: number;
    activeOrders: number;
    cancelledOrders: number;
    avgOrderValue: number;
  };
  series: Array<{ label: string; revenue: number; orders: number }>;
  paymentBreakdown: Array<{ name: string; value: number }>;
  bestSelling: Array<{ name: string; qty: number; rev: number }>;
  couponStats?: OwnerCouponStats;
}

export interface DailyRevenuePoint {
  day: string;
  revenue: number;
  orders: number;
}

export interface WeeklyRevenuePoint {
  week: string;
  revenue: number;
  orders: number;
}

export interface MonthlyRevenuePoint {
  month: string;
  revenue: number;
  orders: number;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'info' | 'warning' | 'error';
}

export interface AuthState {
  ownerAuthenticated: boolean;
  kitchenAuthenticated: boolean;
  currentUser?: AuthUser | null;
}

export interface TadkaDatabase {
  settings: RestaurantSettings;
  gpsSettings?: GpsSettings;
  couponStats?: OwnerCouponStats;
  categories?: MenuCategoryRecord[];
  menuItems: MenuItem[];
  tables: TableInfo[];
  orders: Order[];
  waiterCalls: WaiterCall[];
  customers: CustomerRecord[];
  staff?: StaffMember[];
  auth: AuthState;
}


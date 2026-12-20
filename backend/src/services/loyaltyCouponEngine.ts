import crypto from 'node:crypto';

export type CouponStatus = 'active' | 'redeemed' | 'expired';

export interface LoyaltyCouponRecord {
  id: string;
  couponCode: string;
  restaurantId: string;
  customerPhone: string;
  originalOrderId: string;
  originalOrderAmount: number;
  discountPercent: 5 | 10;
  minOrderAmount: 500 | 1000;
  status: CouponStatus;
  reservedOrderId?: string | null;
  redeemedOrderId?: string | null;
  createdAt: string;
  expiresAt: string;
  redeemedAt?: string | null;
}

export interface CouponTierResult {
  discountPercent: 5 | 10;
  minOrderAmount: 500 | 1000;
}

export const COUPON_VALIDITY_DAYS = 15;

export function normalizeLoyaltyPhone(rawPhone: string): string {
  let digits = rawPhone.trim().replace(/\D/g, '');
  if (digits.length > 12 && digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length < 10 || digits.length > 15) {
    throw new Error('INVALID_PHONE: Enter a valid 10 to 15 digit mobile number.');
  }
  return `+${digits}`;
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function determineCouponTier(eligibleFoodSubtotal: number): CouponTierResult | null {
  const amount = roundCurrency(Math.max(0, eligibleFoodSubtotal));
  if (amount < 500) return null;
  if (amount < 1000) {
    return { discountPercent: 5, minOrderAmount: 500 };
  }
  return { discountPercent: 10, minOrderAmount: 1000 };
}

export function computeCouponExpirationIso(completedAt: Date | string): string {
  const base = typeof completedAt === 'string' ? new Date(completedAt) : completedAt;
  const expiresMs = base.getTime() + COUPON_VALIDITY_DAYS * 86_400_000;
  return new Date(expiresMs).toISOString();
}

export function isCouponExpiredAt(expiresAt: string, now: Date = new Date()): boolean {
  return new Date(expiresAt).getTime() <= now.getTime();
}

export function calculateCouponDiscount(
  foodSubtotal: number,
  discountPercent: number,
): number {
  const cleanSubtotal = roundCurrency(Math.max(0, foodSubtotal));
  const rawDiscount = roundCurrency((cleanSubtotal * discountPercent) / 100);
  return Math.min(cleanSubtotal, rawDiscount);
}

export function selectBestEligibleCoupon(
  coupons: LoyaltyCouponRecord[],
  params: {
    restaurantId: string;
    customerPhone: string;
    foodSubtotal: number;
    now?: Date;
  },
): { coupon: LoyaltyCouponRecord | null; discountAmount: number } {
  const now = params.now ?? new Date();
  const normalizedPhone = normalizeLoyaltyPhone(params.customerPhone);
  const cleanSubtotal = roundCurrency(Math.max(0, params.foodSubtotal));

  const eligible = coupons
    .filter((c) => {
      if (c.restaurantId !== params.restaurantId) return false;
      if (c.customerPhone !== normalizedPhone) return false;
      if (c.status !== 'active') return false;
      if (c.reservedOrderId) return false;
      if (isCouponExpiredAt(c.expiresAt, now)) return false;
      if (cleanSubtotal < c.minOrderAmount) return false;
      return true;
    })
    .sort((a, b) => {
      if (b.discountPercent !== a.discountPercent) {
        return b.discountPercent - a.discountPercent;
      }
      const expDiff = new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
      if (expDiff !== 0) return expDiff;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

  const best = eligible[0] ?? null;
  if (!best) {
    return { coupon: null, discountAmount: 0 };
  }

  return {
    coupon: best,
    discountAmount: calculateCouponDiscount(cleanSubtotal, best.discountPercent),
  };
}

export function generateCouponCode(): string {
  return `TT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function computeCheckoutTotals(params: {
  foodSubtotal: number;
  taxRatePercent: number;
  serviceChargePercent: number;
  discountAmount: number;
}): {
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  serviceChargeAmount: number;
  total: number;
} {
  const subtotal = roundCurrency(Math.max(0, params.foodSubtotal));
  const discountAmount = Math.min(subtotal, roundCurrency(Math.max(0, params.discountAmount)));
  const taxAmount = roundCurrency((subtotal * params.taxRatePercent) / 100);
  const serviceChargeAmount = roundCurrency((subtotal * params.serviceChargePercent) / 100);
  const total = roundCurrency(Math.max(0, subtotal - discountAmount) + taxAmount + serviceChargeAmount);
  return {
    subtotal,
    discountAmount,
    taxAmount,
    serviceChargeAmount,
    total,
  };
}

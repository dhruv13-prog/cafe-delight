import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  calculateCouponDiscount,
  computeCheckoutTotals,
  computeCouponExpirationIso,
  determineCouponTier,
  generateCouponCode,
  isCouponExpiredAt,
  normalizeLoyaltyPhone,
  selectBestEligibleCoupon,
  type LoyaltyCouponRecord,
} from './loyaltyCouponEngine.js';

interface TestOrder {
  id: string;
  restaurantId: string;
  customerPhone: string | null;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  serviceChargeAmount: number;
  total: number;
  couponId: string | null;
  status: 'new' | 'accepted' | 'preparing' | 'ready' | 'served' | 'completed' | 'cancelled';
  paymentMethod: 'UPI' | 'Card' | 'Cash' | 'Apple Pay';
  paymentStatus: 'Paid' | 'Pending' | 'Refunded' | 'Failed';
  createdAt: string;
}

/**
 * In-memory atomic harness mirroring the SQL transaction semantics in
 * supabase/migrations/011_phone_loyalty_coupons.sql (advisory lock + row status transitions).
 */
class AtomicLoyaltyHarness {
  coupons: LoyaltyCouponRecord[] = [];
  orders: TestOrder[] = [];
  private otps = new Map<string, { phone: string; hash: string; salt: string; expiresAt: number }>();
  private verifications = new Map<
    string,
    { restaurantId: string; phone: string; expiresAt: number }
  >();
  private activeLocks = new Set<string>();

  requestOtp(restaurantId: string, rawPhone: string, now = new Date()): { phone: string; otp: string } {
    const phone = normalizeLoyaltyPhone(rawPhone);
    const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const salt = crypto.randomBytes(8).toString('hex');
    const hash = crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex');
    this.otps.set(`${restaurantId}:${phone}`, {
      phone,
      hash,
      salt,
      expiresAt: now.getTime() + 10 * 60_000,
    });
    return { phone, otp };
  }

  verifyOtp(restaurantId: string, rawPhone: string, otp: string, now = new Date()): string {
    const phone = normalizeLoyaltyPhone(rawPhone);
    const rec = this.otps.get(`${restaurantId}:${phone}`);
    if (!rec || rec.expiresAt <= now.getTime()) {
      throw new Error('OTP_EXPIRED');
    }
    const candidate = crypto.createHash('sha256').update(`${rec.salt}:${otp}`).digest('hex');
    if (candidate !== rec.hash) {
      throw new Error('INVALID_OTP');
    }
    this.otps.delete(`${restaurantId}:${phone}`);
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    this.verifications.set(tokenHash, {
      restaurantId,
      phone,
      expiresAt: now.getTime() + 60 * 60_000,
    });
    return token;
  }

  private assertVerifiedToken(restaurantId: string, rawPhone: string, token: string, now: Date): string {
    const phone = normalizeLoyaltyPhone(rawPhone);
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const verif = this.verifications.get(tokenHash);
    if (
      !verif ||
      verif.restaurantId !== restaurantId ||
      verif.phone !== phone ||
      verif.expiresAt <= now.getTime()
    ) {
      throw new Error('PHONE_VERIFICATION_REQUIRED');
    }
    return phone;
  }

  expireOverdue(now = new Date()): void {
    for (const c of this.coupons) {
      if (c.status === 'active' && !c.reservedOrderId && isCouponExpiredAt(c.expiresAt, now)) {
        c.status = 'expired';
      }
    }
  }

  async placeOrder(params: {
    restaurantId: string;
    rawPhone?: string;
    verificationToken?: string;
    expectedCouponId?: string;
    subtotal: number;
    taxRatePercent?: number;
    serviceChargePercent?: number;
    paymentMethod?: TestOrder['paymentMethod'];
    now?: Date;
    simulateAsyncYield?: boolean;
  }): Promise<TestOrder> {
    const now = params.now ?? new Date();
    const lockKey = params.rawPhone
      ? `${params.restaurantId}:${normalizeLoyaltyPhone(params.rawPhone)}`
      : null;

    if (lockKey) {
      while (this.activeLocks.has(lockKey)) {
        await new Promise((r) => setTimeout(r, 2));
      }
      this.activeLocks.add(lockKey);
    }

    try {
      this.expireOverdue(now);
      let verifiedPhone: string | null = null;
      let selectedCoupon: LoyaltyCouponRecord | null = null;
      let discountAmount = 0;

      if (params.rawPhone) {
        if (!params.verificationToken) {
          throw new Error('PHONE_VERIFICATION_REQUIRED');
        }
        verifiedPhone = this.assertVerifiedToken(
          params.restaurantId,
          params.rawPhone,
          params.verificationToken,
          now,
        );

        const eligibleResult = selectBestEligibleCoupon(this.coupons, {
          restaurantId: params.restaurantId,
          customerPhone: verifiedPhone,
          foodSubtotal: params.subtotal,
          now,
        });

        if (params.expectedCouponId) {
          if (!eligibleResult.coupon || eligibleResult.coupon.id !== params.expectedCouponId) {
            const explicit = this.coupons.find(
              (c) =>
                c.id === params.expectedCouponId &&
                c.restaurantId === params.restaurantId &&
                c.customerPhone === verifiedPhone &&
                c.status === 'active' &&
                !c.reservedOrderId &&
                !isCouponExpiredAt(c.expiresAt, now) &&
                params.subtotal >= c.minOrderAmount,
            );
            if (!explicit) {
              throw new Error('COUPON_UNAVAILABLE');
            }
            selectedCoupon = explicit;
            discountAmount = calculateCouponDiscount(params.subtotal, explicit.discountPercent);
          } else {
            selectedCoupon = eligibleResult.coupon;
            discountAmount = eligibleResult.discountAmount;
          }
        } else {
          selectedCoupon = eligibleResult.coupon;
          discountAmount = eligibleResult.discountAmount;
        }
      }

      if (params.simulateAsyncYield) {
        await new Promise((r) => setTimeout(r, 15));
      }

      const totals = computeCheckoutTotals({
        foodSubtotal: params.subtotal,
        taxRatePercent: params.taxRatePercent ?? 5,
        serviceChargePercent: params.serviceChargePercent ?? 0,
        discountAmount,
      });

      const method = params.paymentMethod ?? 'UPI';
      const order: TestOrder = {
        id: crypto.randomUUID(),
        restaurantId: params.restaurantId,
        customerPhone: verifiedPhone,
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxAmount: totals.taxAmount,
        serviceChargeAmount: totals.serviceChargeAmount,
        total: totals.total,
        couponId: selectedCoupon?.id ?? null,
        status: 'new',
        paymentMethod: method,
        paymentStatus: method === 'Cash' ? 'Pending' : 'Paid',
        createdAt: now.toISOString(),
      };
      this.orders.push(order);

      if (selectedCoupon) {
        if (selectedCoupon.reservedOrderId || selectedCoupon.status !== 'active') {
          throw new Error('COUPON_UNAVAILABLE');
        }
        selectedCoupon.reservedOrderId = order.id;
      }

      return order;
    } finally {
      if (lockKey) {
        this.activeLocks.delete(lockKey);
      }
    }
  }

  transitionOrderStatus(
    restaurantId: string,
    orderId: string,
    toStatus: TestOrder['status'],
    now = new Date(),
  ): TestOrder {
    const order = this.orders.find((o) => o.id === orderId && o.restaurantId === restaurantId);
    if (!order) throw new Error('ORDER_NOT_FOUND');

    order.status = toStatus;
    if (toStatus === 'completed') {
      this.finalizeOrderCompletion(order, now);
    } else if (toStatus === 'cancelled') {
      this.releaseOrderCoupon(order.id, now);
    }
    return order;
  }

  updatePaymentStatus(
    restaurantId: string,
    orderId: string,
    paymentStatus: TestOrder['paymentStatus'],
    now = new Date(),
  ): TestOrder {
    const order = this.orders.find((o) => o.id === orderId && o.restaurantId === restaurantId);
    if (!order) throw new Error('ORDER_NOT_FOUND');
    order.paymentStatus = paymentStatus;
    if (paymentStatus === 'Failed' || paymentStatus === 'Refunded') {
      this.releaseOrderCoupon(order.id, now);
    } else if (paymentStatus === 'Paid' && order.status === 'completed') {
      this.finalizeOrderCompletion(order, now);
    }
    return order;
  }

  private finalizeOrderCompletion(order: TestOrder, now: Date): void {
    if (order.paymentStatus === 'Failed' || order.paymentStatus === 'Refunded') return;
    if (order.paymentMethod !== 'Cash' && order.paymentStatus !== 'Paid') return;

    if (order.couponId) {
      const coupon = this.coupons.find((c) => c.id === order.couponId);
      if (coupon && coupon.status === 'active') {
        coupon.status = 'redeemed';
        coupon.redeemedOrderId = order.id;
        coupon.redeemedAt = now.toISOString();
        coupon.reservedOrderId = null;
      }
    }

    if (!order.customerPhone) return;
    if (this.coupons.some((c) => c.originalOrderId === order.id)) return;

    const qualifyingSubtotal = Math.max(0, order.subtotal - order.discountAmount);
    const tier = determineCouponTier(qualifyingSubtotal);
    if (!tier) return;

    this.coupons.push({
      id: crypto.randomUUID(),
      couponCode: generateCouponCode(),
      restaurantId: order.restaurantId,
      customerPhone: order.customerPhone,
      originalOrderId: order.id,
      originalOrderAmount: qualifyingSubtotal,
      discountPercent: tier.discountPercent,
      minOrderAmount: tier.minOrderAmount,
      status: 'active',
      createdAt: now.toISOString(),
      expiresAt: computeCouponExpirationIso(now),
    });
  }

  private releaseOrderCoupon(orderId: string, now: Date): void {
    const coupon = this.coupons.find((c) => c.reservedOrderId === orderId);
    if (!coupon || coupon.status === 'redeemed') return;
    coupon.reservedOrderId = null;
    coupon.status = isCouponExpiredAt(coupon.expiresAt, now) ? 'expired' : 'active';
  }

  getOwnerCouponStats(restaurantId: string, now = new Date()) {
    this.expireOverdue(now);
    const scoped = this.coupons.filter((c) => c.restaurantId === restaurantId);
    const redeemedOrders = new Set(
      this.orders.filter((o) => o.status !== 'cancelled').map((o) => o.id),
    );
    const totalDiscountGranted = scoped
      .filter((c) => c.status === 'redeemed' && c.redeemedOrderId && redeemedOrders.has(c.redeemedOrderId))
      .reduce((sum, c) => {
        const ord = this.orders.find((o) => o.id === c.redeemedOrderId);
        return sum + (ord?.discountAmount ?? 0);
      }, 0);

    return {
      couponsGenerated: scoped.length,
      couponsActive: scoped.filter((c) => c.status === 'active').length,
      couponsRedeemed: scoped.filter((c) => c.status === 'redeemed').length,
      couponsExpired: scoped.filter((c) => c.status === 'expired').length,
      totalDiscountGranted,
    };
  }
}

test('Coupon generation thresholds: 499, 500, 999, 1000, 2000', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const cases: Array<{ amount: number; expectedPct: 5 | 10 | null; expectedMin: 500 | 1000 | null }> = [
    { amount: 499, expectedPct: null, expectedMin: null },
    { amount: 500, expectedPct: 5, expectedMin: 500 },
    { amount: 999, expectedPct: 5, expectedMin: 500 },
    { amount: 1000, expectedPct: 10, expectedMin: 1000 },
    { amount: 2000, expectedPct: 10, expectedMin: 1000 },
  ];

  for (let i = 0; i < cases.length; i += 1) {
    const tc = cases[i];
    const phone = `987650000${i}`;
    const { otp } = h.requestOtp(r, phone);
    const token = h.verifyOtp(r, phone, otp);
    // Use 5% tax to prove ₹499 food subtotal stays ineligible even when gross total > ₹500
    const ord = await h.placeOrder({
      restaurantId: r,
      rawPhone: phone,
      verificationToken: token,
      subtotal: tc.amount,
      taxRatePercent: 5,
    });
    assert.equal(h.coupons.filter((c) => c.originalOrderId === ord.id).length, 0, 'no coupon before completion');
    h.transitionOrderStatus(r, ord.id, 'completed');

    const issued = h.coupons.find((c) => c.originalOrderId === ord.id) ?? null;
    if (tc.expectedPct === null) {
      assert.equal(issued, null, `₹${tc.amount} food order should not generate coupon`);
    } else {
      assert.ok(issued, `₹${tc.amount} order should generate coupon`);
      assert.equal(issued.discountPercent, tc.expectedPct);
      assert.equal(issued.minOrderAmount, tc.expectedMin);
      assert.equal(issued.customerPhone, normalizeLoyaltyPhone(phone));
    }
  }
});

test('Same mobile auto-applies with format normalization; different mobile & unverified mobile rejected', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const day0 = new Date('2026-01-01T10:00:00Z');

  const { otp } = h.requestOtp(r, '9876543210', day0);
  const tok1 = h.verifyOtp(r, '9876543210', otp, day0);
  const o1 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9876543210',
    verificationToken: tok1,
    subtotal: 1200,
    taxRatePercent: 0,
    now: day0,
  });
  h.transitionOrderStatus(r, o1.id, 'completed', day0);

  // Unverified caller cannot spoof customerPhone
  await assert.rejects(
    () =>
      h.placeOrder({
        restaurantId: r,
        rawPhone: '+91 98765-43210',
        verificationToken: 'forged-token',
        subtotal: 1200,
        now: day0,
      }),
    /PHONE_VERIFICATION_REQUIRED/,
  );

  // Different mobile number gets 0 discount
  const { otp: otpOther } = h.requestOtp(r, '9999988888', day0);
  const tokOther = h.verifyOtp(r, '9999988888', otpOther, day0);
  const otherOrd = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9999988888',
    verificationToken: tokOther,
    subtotal: 1200,
    taxRatePercent: 0,
    now: day0,
  });
  assert.equal(otherOrd.discountAmount, 0);
  assert.equal(otherOrd.total, 1200);

  // Same mobile entered with +91 formatting matches & applies 10% OFF (₹120 off ₹1200 = ₹1080)
  const { otp: otpSame } = h.requestOtp(r, '+91 98765-43210', day0);
  const tokSame = h.verifyOtp(r, '+91 98765-43210', otpSame, day0);
  const o2 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '+91 98765-43210',
    verificationToken: tokSame,
    subtotal: 1200,
    taxRatePercent: 0,
    now: day0,
  });
  assert.equal(o2.discountAmount, 120);
  assert.equal(o2.total, 1080);

  h.transitionOrderStatus(r, o2.id, 'completed', day0);

  // Already redeemed coupon cannot be reused (Wait: o2 also earned a fresh coupon from completing ₹1080 net, verify o1 coupon is redeemed and o2's order cannot re-use o1's coupon)
  const firstCoupon = h.coupons.find((c) => c.originalOrderId === o1.id)!;
  assert.equal(firstCoupon.status, 'redeemed');
  await assert.rejects(
    () =>
      h.placeOrder({
        restaurantId: r,
        rawPhone: '9876543210',
        verificationToken: tokSame,
        expectedCouponId: firstCoupon.id,
        subtotal: 1200,
        now: day0,
      }),
    /COUPON_UNAVAILABLE/,
  );
});

test('Order below minimum food subtotal (excluding taxes) does not apply coupon', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const { otp } = h.requestOtp(r, '9111122222');
  const tok = h.verifyOtp(r, '9111122222', otp);

  const o1 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9111122222',
    verificationToken: tok,
    subtotal: 1000,
  });
  h.transitionOrderStatus(r, o1.id, 'completed');

  // Food subtotal = ₹950 (< ₹1,000), even though 10% tax+charge makes gross total > ₹1,000
  const o2 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9111122222',
    verificationToken: tok,
    subtotal: 950,
    taxRatePercent: 10,
    serviceChargePercent: 5,
  });
  assert.equal(o2.discountAmount, 0);
  assert.equal(o2.couponId, null);
});

test('Coupon expires strictly after 15 days using server timestamps', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const issuedAt = new Date('2026-01-01T12:00:00Z');
  const { otp } = h.requestOtp(r, '9222233333', issuedAt);
  const tok = h.verifyOtp(r, '9222233333', otp, issuedAt);

  const o1 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9222233333',
    verificationToken: tok,
    subtotal: 600,
    now: issuedAt,
  });
  h.transitionOrderStatus(r, o1.id, 'completed', issuedAt);

  // Just before 15 days (14d 23h 59m): still valid
  const beforeExpiry = new Date(issuedAt.getTime() + 15 * 86_400_000 - 60_000);
  h.expireOverdue(beforeExpiry);
  assert.equal(h.coupons[0].status, 'active');

  // At 15 days + 1 second: marked expired and never applied
  const afterExpiry = new Date(issuedAt.getTime() + 15 * 86_400_000 + 1000);
  const { otp: otp2 } = h.requestOtp(r, '9222233333', afterExpiry);
  const tok2 = h.verifyOtp(r, '9222233333', otp2, afterExpiry);

  const o2 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9222233333',
    verificationToken: tok2,
    subtotal: 600,
    now: afterExpiry,
  });
  assert.equal(h.coupons[0].status, 'expired');
  assert.equal(o2.discountAmount, 0);
});

test('Cancelled or failed order releases coupon and preserves original expiry timestamp', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const day0 = new Date('2026-02-01T09:00:00Z');
  const { otp } = h.requestOtp(r, '9333344444', day0);
  const tok = h.verifyOtp(r, '9333344444', otp, day0);

  const o1 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9333344444',
    verificationToken: tok,
    subtotal: 800,
    now: day0,
  });
  h.transitionOrderStatus(r, o1.id, 'completed', day0);
  const originalExpiry = h.coupons[0].expiresAt;

  // Apply coupon on Order 2, then cancel Order 2 before completion
  const day2 = new Date('2026-02-03T09:00:00Z');
  const { otp: otp2 } = h.requestOtp(r, '9333344444', day2);
  const tok2 = h.verifyOtp(r, '9333344444', otp2, day2);
  const o2 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9333344444',
    verificationToken: tok2,
    subtotal: 600,
    now: day2,
  });
  assert.equal(o2.discountAmount, 30);
  assert.equal(h.coupons[0].status, 'active');
  assert.equal(h.coupons[0].reservedOrderId, o2.id);

  h.transitionOrderStatus(r, o2.id, 'cancelled', day2);
  assert.equal(h.coupons[0].status, 'active');
  assert.equal(h.coupons[0].reservedOrderId, null);
  assert.equal(h.coupons[0].expiresAt, originalExpiry);

  // Apply again on Order 3 and mark payment Failed -> coupon released again
  const o3 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9333344444',
    verificationToken: tok2,
    subtotal: 600,
    now: day2,
  });
  assert.equal(o3.discountAmount, 30);
  h.updatePaymentStatus(r, o3.id, 'Failed', day2);
  assert.equal(h.coupons[0].status, 'active');
  assert.equal(h.coupons[0].reservedOrderId, null);
  assert.equal(h.coupons[0].expiresAt, originalExpiry);
});

test('Multiple active coupons: auto-selects best eligible coupon without stacking and preserves others', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const day0 = new Date('2026-03-01T10:00:00Z');
  const { otp } = h.requestOtp(r, '9444455555', day0);
  const tok = h.verifyOtp(r, '9444455555', otp, day0);

  // Earn a 5% coupon (min 500) and a 10% coupon (min 1000)
  const ordSmall = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9444455555',
    verificationToken: tok,
    subtotal: 600,
    now: day0,
  });
  h.transitionOrderStatus(r, ordSmall.id, 'completed', day0);

  const ordBig = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9444455555',
    verificationToken: tok,
    subtotal: 1200,
    now: day0,
  });
  // Before completing ordBig, customer shouldn't use 10% yet; let's verify ordBig had only the 5% reserved unless we test fresh customer with 2 active coupons:
  h.transitionOrderStatus(r, ordBig.id, 'cancelled', day0);

  // Manually verify pure selection with two active coupons for same phone:
  const coupons: LoyaltyCouponRecord[] = [
    {
      id: 'c-5',
      couponCode: 'TT-FIVE0001',
      restaurantId: r,
      customerPhone: '+919444455555',
      originalOrderId: 'ord-a',
      originalOrderAmount: 600,
      discountPercent: 5,
      minOrderAmount: 500,
      status: 'active',
      createdAt: '2026-03-01T10:00:00Z',
      expiresAt: '2026-03-16T10:00:00Z',
    },
    {
      id: 'c-10',
      couponCode: 'TT-TEN00001',
      restaurantId: r,
      customerPhone: '+919444455555',
      originalOrderId: 'ord-b',
      originalOrderAmount: 1200,
      discountPercent: 10,
      minOrderAmount: 1000,
      status: 'active',
      createdAt: '2026-03-02T10:00:00Z',
      expiresAt: '2026-03-17T10:00:00Z',
    },
  ];

  // For ₹1,500 order: selects 10% (₹150, NOT 15% stacked)
  const for1500 = selectBestEligibleCoupon(coupons, {
    restaurantId: r,
    customerPhone: '9444455555',
    foodSubtotal: 1500,
    now: new Date('2026-03-05T10:00:00Z'),
  });
  assert.equal(for1500.coupon?.id, 'c-10');
  assert.equal(for1500.discountAmount, 150);

  // For ₹700 order: 10% ineligible, selects 5% (₹35) while 10% remains preserved
  const for700 = selectBestEligibleCoupon(coupons, {
    restaurantId: r,
    customerPhone: '9444455555',
    foodSubtotal: 700,
    now: new Date('2026-03-05T10:00:00Z'),
  });
  assert.equal(for700.coupon?.id, 'c-5');
  assert.equal(for700.discountAmount, 35);
});

test('Two simultaneous redemption attempts: only one succeeds', async () => {
  const h = new AtomicLoyaltyHarness();
  const r = 'rest-1';
  const { otp } = h.requestOtp(r, '9555566666');
  const tok = h.verifyOtp(r, '9555566666', otp);

  const o1 = await h.placeOrder({
    restaurantId: r,
    rawPhone: '9555566666',
    verificationToken: tok,
    subtotal: 1000,
  });
  h.transitionOrderStatus(r, o1.id, 'completed');
  const targetCouponId = h.coupons[0].id;

  const attempts = await Promise.allSettled([
    h.placeOrder({
      restaurantId: r,
      rawPhone: '9555566666',
      verificationToken: tok,
      expectedCouponId: targetCouponId,
      subtotal: 1000,
      simulateAsyncYield: true,
    }),
    h.placeOrder({
      restaurantId: r,
      rawPhone: '9555566666',
      verificationToken: tok,
      expectedCouponId: targetCouponId,
      subtotal: 1000,
      simulateAsyncYield: true,
    }),
  ]);

  const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
  const rejected = attempts.filter((a) => a.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'exactly one concurrent redemption must succeed');
  assert.equal(rejected.length, 1, 'second concurrent redemption must be rejected');
  assert.match(String(rejected[0].reason), /COUPON_UNAVAILABLE/);
});

test('Different restaurants remain strictly isolated and owner coupon stats reflect accurate counts', async () => {
  const h = new AtomicLoyaltyHarness();
  const restA = 'rest-A';
  const restB = 'rest-B';
  const day0 = new Date('2026-04-01T10:00:00Z');

  // Customer earns a 10% coupon at Restaurant A
  const { otp: otpA } = h.requestOtp(restA, '9666677777', day0);
  const tokA = h.verifyOtp(restA, '9666677777', otpA, day0);
  const orderA1 = await h.placeOrder({
    restaurantId: restA,
    rawPhone: '9666677777',
    verificationToken: tokA,
    subtotal: 1100,
    now: day0,
  });
  h.transitionOrderStatus(restA, orderA1.id, 'completed', day0);

  // Same mobile number orders at Restaurant B -> Restaurant A's coupon must NOT apply
  const { otp: otpB } = h.requestOtp(restB, '9666677777', day0);
  const tokB = h.verifyOtp(restB, '9666677777', otpB, day0);
  const orderB1 = await h.placeOrder({
    restaurantId: restB,
    rawPhone: '9666677777',
    verificationToken: tokB,
    subtotal: 1100,
    taxRatePercent: 0,
    now: day0,
  });
  assert.equal(orderB1.discountAmount, 0);
  assert.equal(orderB1.total, 1100);

  // Verify owner stats at Restaurant A vs Restaurant B
  const orderA2 = await h.placeOrder({
    restaurantId: restA,
    rawPhone: '9666677777',
    verificationToken: tokA,
    subtotal: 1000,
    taxRatePercent: 0,
    now: day0,
  });
  assert.equal(orderA2.discountAmount, 100);
  h.transitionOrderStatus(restA, orderA2.id, 'completed', day0);

  const statsA = h.getOwnerCouponStats(restA, day0);
  const statsB = h.getOwnerCouponStats(restB, day0);
  // Restaurant A: orderA1 generated coupon #1 (redeemed on orderA2 for ₹100), orderA2 (net ₹900) generated coupon #2 (active)
  assert.equal(statsA.couponsGenerated, 2);
  assert.equal(statsA.couponsRedeemed, 1);
  assert.equal(statsA.couponsExpired, 0);
  assert.equal(statsA.totalDiscountGranted, 100);
  assert.equal(statsB.couponsGenerated, 0);
});

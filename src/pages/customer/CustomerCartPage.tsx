import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Minus,
  Phone,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  Utensils,
} from 'lucide-react';
import { type CustomerQrLookupState, useTadkaStore } from '../../context/TadkaStoreContext';
import type { OrderType, PaymentMethod } from '../../types/domain';
import { formatCurrency } from '../../utils/formatters';
import { CafeDelightLogo } from '../../components/brand/CafeDelightLogo';
import {
  TableQrValidationView,
  validateTableQr,
} from '../../components/customer/TableQrValidationView';

const PAYMENT_OPTIONS: PaymentMethod[] = ['UPI', 'Card', 'Apple Pay', 'Cash'];

export const CustomerCartPage: React.FC = () => {
  const { tableToken = '' } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    db,
    isLiveBackend,
    resolveAndLoadCustomerQr,
    getCartForTable,
    updateCartQuantity,
    removeCartItem,
    placeOrder,
    getLoyaltySessionForTable,
    sendLoyaltyOtp,
    verifyLoyaltyOtp,
    checkLoyaltyCoupons,
    clearLoyaltyVerification,
    pushToast,
  } = useTadkaStore();

  const [qrState, setQrState] = useState<CustomerQrLookupState>(() =>
    isLiveBackend ? { status: 'loading' } : validateTableQr(db, tableToken, searchParams),
  );
  const existingLoyalty = getLoyaltySessionForTable(tableToken);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState(() => existingLoyalty?.phone ?? '');
  const [otpInput, setOtpInput] = useState('');
  const [otpChallengeActive, setOtpChallengeActive] = useState(false);
  const [otpPreviewCode, setOtpPreviewCode] = useState<string | null>(null);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [orderType, setOrderType] = useState<OrderType>('Dine-In');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [kitchenNotes, setKitchenNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Stable idempotency key per checkout attempt to prevent duplicate orders on double-tap
  const idempotencyKeyRef = useRef('');

  const queryR = searchParams.get('r');
  const queryT = searchParams.get('t');

  useEffect(() => {
    let cancelled = false;
    if (!isLiveBackend) {
      setQrState(validateTableQr(db, tableToken, searchParams));
      return;
    }
    setQrState({ status: 'loading' });
    void resolveAndLoadCustomerQr(tableToken, queryR, queryT).then((res) => {
      if (!cancelled) setQrState(res);
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveBackend, tableToken, queryR, queryT, resolveAndLoadCustomerQr]);

  const cart = getCartForTable(tableToken);

  const subtotal = cart.reduce(
    (sum, line) =>
      sum +
      (line.basePrice + line.selectedCustomizations.reduce((s, c) => s + c.priceDelta, 0)) *
        line.quantity,
    0,
  );

  const loyaltySession = getLoyaltySessionForTable(tableToken);
  const isPhoneVerified = Boolean(loyaltySession?.verificationToken);
  const bestCoupon = loyaltySession?.loyalty?.bestCoupon ?? null;
  const activeCoupons = loyaltySession?.loyalty?.activeCoupons ?? [];
  const discountAmount = bestCoupon
    ? Math.min(subtotal, Math.round(subtotal * bestCoupon.discountPercent) / 100)
    : 0;
  const taxAmount = Math.round((subtotal * db.settings.taxRatePercent) / 100);
  const serviceChargePercent = db.settings.serviceChargePercent ?? 0;
  const serviceChargeAmount = Math.round((subtotal * serviceChargePercent) / 100);
  const total = Math.max(0, subtotal - discountAmount) + taxAmount + serviceChargeAmount;

  // Keep server-validated coupon eligibility synced whenever cart food subtotal changes
  useEffect(() => {
    if (qrState.status !== 'valid') return;
    if (!loyaltySession?.verificationToken || !loyaltySession.phone) return;
    let cancelled = false;
    void checkLoyaltyCoupons(
      tableToken,
      loyaltySession.phone,
      loyaltySession.verificationToken,
      subtotal,
    ).catch(() => {
      if (!cancelled) {
        clearLoyaltyVerification(tableToken);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    checkLoyaltyCoupons,
    clearLoyaltyVerification,
    loyaltySession?.phone,
    loyaltySession?.verificationToken,
    qrState.status,
    subtotal,
    tableToken,
  ]);

  if (qrState.status === 'loading') {
    return (
      <div className="min-h-screen bg-cream-50 flex flex-col items-center justify-center p-6">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-forest-800 border-t-transparent" />
        <p className="mt-3 text-xs font-semibold text-stone-500">Loading your table cart...</p>
      </div>
    );
  }

  if (qrState.status === 'error') {
    return (
      <div className="min-h-screen bg-cream-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-2xl font-bold text-espresso-950">Unable to Load Cart</h1>
          <p className="mt-2 text-sm text-stone-500">{qrState.message}</p>
          <button
            type="button"
            onClick={() => {
              setQrState({ status: 'loading' });
              void resolveAndLoadCustomerQr(tableToken, queryR, queryT).then(setQrState);
            }}
            className="mt-6 rounded-xl bg-forest-900 px-5 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800 transition"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (qrState.status === 'invalid') {
    return <TableQrValidationView reason="invalid" restaurantName={db.settings.name} />;
  }

  if (qrState.status === 'inactive') {
    return (
      <TableQrValidationView
        reason="inactive"
        restaurantName={db.settings.name}
        tableLabel={qrState.table?.label}
      />
    );
  }

  const tableNumber = qrState.table.number;
  const formattedTableNum = String(tableNumber).padStart(2, '0');

  const handleSendOtp = async () => {
    const clean = customerPhone.trim();
    if (!clean) {
      pushToast({ title: 'Enter mobile number first', variant: 'warning' });
      return;
    }
    setIsSendingOtp(true);
    try {
      const res = await sendLoyaltyOtp(tableToken, clean);
      setCustomerPhone(res.normalizedPhone);
      setOtpChallengeActive(true);
      setOtpPreviewCode(res.otpPreview ?? null);
      pushToast({
        title: 'Verification code sent',
        description:
          res.deliveryChannel === 'sms'
            ? `OTP sent to ${res.normalizedPhone}`
            : `Enter code for ${res.normalizedPhone}`,
        variant: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Could not send OTP',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleVerifyOtp = async () => {
    const cleanOtp = otpInput.trim();
    if (cleanOtp.length < 6) {
      pushToast({ title: 'Enter 6-digit OTP', variant: 'warning' });
      return;
    }
    setIsVerifyingOtp(true);
    try {
      const res = await verifyLoyaltyOtp(tableToken, customerPhone, cleanOtp, subtotal);
      setCustomerPhone(res.normalizedPhone);
      setOtpChallengeActive(false);
      setOtpPreviewCode(null);
      setOtpInput('');
      if (res.loyalty?.bestCoupon) {
        pushToast({
          title: `${res.loyalty.bestCoupon.discountPercent}% Loyalty Discount Applied!`,
          description: `Saved ${formatCurrency(res.loyalty.discountAmount, db.settings.currencySymbol)} on this order.`,
          variant: 'success',
        });
      } else {
        pushToast({
          title: 'Mobile number verified',
          variant: 'success',
        });
      }
    } catch (err) {
      pushToast({
        title: 'OTP verification failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleChangePhone = () => {
    clearLoyaltyVerification(tableToken);
    setOtpChallengeActive(false);
    setOtpPreviewCode(null);
    setOtpInput('');
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || cart.length === 0) return;

    if (customerPhone.trim().length > 0 && !isPhoneVerified) {
      pushToast({
        title: 'Verify mobile number first',
        description: 'Verify your mobile number via OTP to link loyalty coupons, or clear the field.',
        variant: 'warning',
      });
      return;
    }

    const unavailableItem = cart.find((line) => {
      const liveItem = db.menuItems.find((m) => m.id === line.menuItemId);
      return liveItem ? !liveItem.available : false;
    });
    if (unavailableItem) {
      pushToast({
        title: `${unavailableItem.name} is sold out`,
        description: 'Please remove the unavailable item from your cart to continue.',
        variant: 'warning',
      });
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = `qr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    setIsSubmitting(true);
    try {
      const order = await placeOrder({
        tableToken,
        customerName,
        orderType,
        paymentMethod,
        notes: kitchenNotes,
        idempotencyKey: idempotencyKeyRef.current,
        customerPhone: isPhoneVerified ? loyaltySession?.phone : undefined,
        loyaltyVerificationToken: isPhoneVerified ? loyaltySession?.verificationToken : undefined,
        expectedCouponId: bestCoupon?.id,
      });
      if (order) {
        idempotencyKeyRef.current = '';
        navigate(`/menu/${tableToken}/orders${location.search}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-cream-50 text-charcoal-950 pb-16">
      <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-cream-50/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link
            to={`/menu/${tableToken}${location.search}`}
            className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-bold text-charcoal-900 hover:border-forest-800"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Menu
          </Link>
          <CafeDelightLogo variant="dark" compact name={db.settings.name} />
          <span className="rounded-full bg-forest-900 px-3 py-1 text-xs font-bold text-amber-300">
            Table {formattedTableNum}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-8 sm:px-6">
        <h1 className="font-display text-3xl font-bold text-espresso-950">Your Table Cart</h1>
        <p className="mt-1 text-sm text-stone-500">
          Review items below — prices and taxes are verified directly with our kitchen system.
        </p>

        {cart.length === 0 ? (
          <div className="mt-10 rounded-3xl border border-dashed border-stone-300 bg-white p-12 text-center shadow-sm">
            <ShoppingBag className="mx-auto h-12 w-12 text-stone-300" />
            <h2 className="mt-4 font-display text-2xl font-bold text-espresso-950">
              Your cart is empty
            </h2>
            <p className="mt-1.5 text-sm text-stone-500">
              Explore our wood-fired pizzas, truffle brioche burgers, and signature cold brews.
            </p>
            <Link
              to={`/menu/${tableToken}${location.search}`}
              className="mt-6 inline-flex items-center gap-2 rounded-full bg-forest-900 px-6 py-3 text-sm font-bold text-cream-50 hover:bg-forest-800"
            >
              Browse {db.settings.name} Menu
            </Link>
          </div>
        ) : (
          <form onSubmit={handleCheckout} className="mt-7 grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Cart Lines */}
            <div className="space-y-4 lg:col-span-7">
              {cart.map((line) => {
                const custTotal = line.selectedCustomizations.reduce((s, c) => s + c.priceDelta, 0);
                const unitPrice = line.basePrice + custTotal;
                return (
                  <div
                    key={line.cartLineId}
                    className="flex gap-4 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
                  >
                    <img
                      src={line.image}
                      alt={line.name}
                      className="h-20 w-20 shrink-0 rounded-xl object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-charcoal-950">{line.name}</h3>
                        <button
                          type="button"
                          onClick={() => removeCartItem(tableToken, line.cartLineId)}
                          className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                          aria-label={`Remove ${line.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      {line.selectedCustomizations.length > 0 && (
                        <p className="mt-1 text-xs text-forest-800">
                          + {line.selectedCustomizations.map((c) => c.label).join(', ')}
                        </p>
                      )}
                      {line.specialInstructions && (
                        <p className="mt-1 text-xs italic text-stone-500">
                          Note: &ldquo;{line.specialInstructions}&rdquo;
                        </p>
                      )}

                      <div className="mt-3 flex items-center justify-between">
                        <div className="inline-flex items-center rounded-lg border border-stone-200 bg-cream-50 p-0.5">
                          <button
                            type="button"
                            onClick={() => updateCartQuantity(tableToken, line.cartLineId, -1)}
                            className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-white"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-7 text-center text-xs font-bold">{line.quantity}</span>
                          <button
                            type="button"
                            onClick={() => updateCartQuantity(tableToken, line.cartLineId, 1)}
                            className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-white"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <span className="font-bold text-charcoal-950">
                          {formatCurrency(unitPrice * line.quantity, db.settings.currencySymbol)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Order Details Card */}
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-stone-500">
                  Dining Preferences
                </h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-stone-600">
                      Your Name (optional)
                    </label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder={`Table ${formattedTableNum} Guest`}
                      className="w-full rounded-xl border border-stone-200 bg-cream-50/50 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-stone-600">
                      Service Mode
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['Dine-In', 'Takeaway'] as OrderType[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setOrderType(mode)}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-bold transition ${
                            orderType === mode
                              ? 'border-forest-900 bg-forest-900 text-cream-50'
                              : 'border-stone-200 bg-white text-charcoal-800'
                          }`}
                        >
                          <Utensils className="h-3.5 w-3.5" />
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-stone-600">
                    Mobile Number (for Loyalty Rewards)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                      <input
                        type="tel"
                        value={customerPhone}
                        disabled={isPhoneVerified}
                        onChange={(e) => {
                          setCustomerPhone(e.target.value);
                          setOtpChallengeActive(false);
                          setOtpPreviewCode(null);
                        }}
                        placeholder="10-digit mobile number"
                        className="w-full rounded-xl border border-stone-200 bg-cream-50/50 pl-9 pr-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none disabled:bg-stone-100 disabled:text-stone-600"
                      />
                    </div>
                    {isPhoneVerified ? (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Verified
                        </span>
                        <button
                          type="button"
                          onClick={handleChangePhone}
                          className="text-xs font-semibold text-stone-500 hover:text-charcoal-950 underline"
                        >
                          Change
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isSendingOtp || customerPhone.trim().length < 10}
                        onClick={() => void handleSendOtp()}
                        className="rounded-xl bg-forest-900 px-3.5 py-2.5 text-xs font-bold text-cream-50 transition hover:bg-forest-800 disabled:opacity-45"
                      >
                        {isSendingOtp ? 'Sending...' : otpChallengeActive ? 'Resend OTP' : 'Verify'}
                      </button>
                    )}
                  </div>

                  {otpChallengeActive && !isPhoneVerified && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otpInput}
                        onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="6-digit OTP"
                        className="w-32 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm font-mono tracking-widest focus:border-forest-800 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isVerifyingOtp || otpInput.trim().length < 6}
                        onClick={() => void handleVerifyOtp()}
                        className="rounded-lg bg-espresso-950 px-3 py-1.5 text-xs font-bold text-cream-50 hover:bg-forest-900 disabled:opacity-45"
                      >
                        {isVerifyingOtp ? 'Verifying...' : 'Confirm OTP'}
                      </button>
                      {otpPreviewCode && (
                        <span className="ml-auto rounded-md bg-white px-2 py-1 text-[11px] font-mono font-bold text-espresso-950 border border-amber-200">
                          OTP: {otpPreviewCode}
                        </span>
                      )}
                    </div>
                  )}

                  {isPhoneVerified && !bestCoupon && activeCoupons.length > 0 && (
                    <p className="mt-1.5 text-xs font-semibold text-amber-700">
                      Add{' '}
                      {formatCurrency(
                        Math.max(0, activeCoupons[0].minOrderAmount - subtotal),
                        db.settings.currencySymbol,
                      )}{' '}
                      more in food items to unlock your {activeCoupons[0].discountPercent}% OFF coupon.
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-stone-600">
                    Overall Kitchen Instructions
                  </label>
                  <input
                    type="text"
                    value={kitchenNotes}
                    onChange={(e) => setKitchenNotes(e.target.value)}
                    placeholder="e.g., Bring beverages first, birthday candle on dessert..."
                    className="w-full rounded-xl border border-stone-200 bg-cream-50/50 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Summary & Checkout */}
            <div className="lg:col-span-5">
              <div className="sticky top-24 rounded-3xl border border-stone-200 bg-white p-6 shadow-lg">
                <h2 className="font-display text-xl font-bold text-espresso-950">Order Summary</h2>

                {bestCoupon && discountAmount > 0 && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {bestCoupon.discountPercent}% OFF loyalty coupon applied automatically!
                    </span>
                  </div>
                )}

                <div className="mt-4 space-y-2.5 border-b border-stone-100 pb-4 text-sm">
                  <div className="flex justify-between text-stone-600">
                    <span>Subtotal</span>
                    <span className="font-semibold text-charcoal-950">
                      {formatCurrency(subtotal, db.settings.currencySymbol)}
                    </span>
                  </div>
                  {discountAmount > 0 && bestCoupon && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Loyalty Discount ({bestCoupon.discountPercent}% OFF)</span>
                      <span>-{formatCurrency(discountAmount, db.settings.currencySymbol)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-stone-600">
                    <span>GST &amp; Taxes ({db.settings.taxRatePercent}%)</span>
                    <span className="font-semibold text-charcoal-950">
                      {formatCurrency(taxAmount, db.settings.currencySymbol)}
                    </span>
                  </div>
                  {serviceChargeAmount > 0 && (
                    <div className="flex justify-between text-stone-600">
                      <span>Service Charge ({serviceChargePercent}%)</span>
                      <span className="font-semibold text-charcoal-950">
                        {formatCurrency(serviceChargeAmount, db.settings.currencySymbol)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between text-lg font-extrabold text-espresso-950">
                  <span>Final Total</span>
                  <span>{formatCurrency(total, db.settings.currencySymbol)}</span>
                </div>

                <div className="mt-6">
                  <label className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-500">
                    <CreditCard className="h-3.5 w-3.5" /> Payment Method
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PAYMENT_OPTIONS.map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setPaymentMethod(method)}
                        className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                          paymentMethod === method
                            ? 'border-amber-500 bg-amber-50 text-espresso-950 ring-1 ring-amber-500'
                            : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                        }`}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-forest-900 py-4 text-sm font-bold text-cream-50 shadow-xl shadow-forest-950/20 transition hover:bg-forest-800 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4 text-amber-300" />
                  {isSubmitting
                    ? 'Sending to Kitchen...'
                    : `Place Order • ${formatCurrency(total, db.settings.currencySymbol)}`}
                </button>
              </div>
            </div>
          </form>
        )}
      </main>
    </div>
  );
};

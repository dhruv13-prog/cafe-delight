import { z } from 'zod';

export const LoginSchema = z.object({
  email: z.string().trim().min(1, 'Login ID or email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  portal: z.enum(['owner', 'manager']).optional(),
});

export const PlaceQrOrderSchema = z.object({
  qrToken: z.string().min(4).max(128),
  restaurantSlug: z.string().optional(),
  tableId: z.string().uuid().optional(),
  customerName: z.string().max(80).optional().default(''),
  orderType: z.enum(['Dine-In', 'Takeaway']).default('Dine-In'),
  paymentMethod: z.enum(['UPI', 'Card', 'Cash', 'Apple Pay']).default('UPI'),
  kitchenNote: z.string().max(300).optional().default(''),
  idempotencyKey: z.string().min(6).max(128).optional(),
  gpsAuthToken: z.string().min(8).max(128).optional(),
  customerLat: z.number().finite().min(-90).max(90).optional(),
  customerLng: z.number().finite().min(-180).max(180).optional(),
  customerPhone: z.string().trim().min(10).max(20).optional(),
  loyaltyVerificationToken: z.string().trim().min(16).max(128).optional(),
  expectedCouponId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
        customizationIds: z.array(z.string()).default([]),
        specialInstructions: z.string().max(250).optional().default(''),
      }),
    )
    .min(1, 'Order must contain at least one item'),
});

export const WaiterRequestSchema = z.object({
  qrToken: z.string().min(4).max(128),
  requestType: z.enum(['waiter', 'bill', 'water', 'cutlery', 'other']).default('waiter'),
  reason: z.string().min(2).max(250),
});

export const OrderStatusValues = [
  'new',
  'accepted',
  'preparing',
  'ready',
  'served',
  'completed',
  'cancelled',
] as const;

export const UpdateOrderStatusSchema = z.object({
  status: z.enum(OrderStatusValues),
  note: z.string().max(300).optional(),
});

export const UpdateOrderPrioritySchema = z.object({
  priority: z.enum(['normal', 'rush']),
});

export const UpdateOrderEtaSchema = z.object({
  estimatedMinutes: z.number().int().min(5).max(120),
});

export const UpdateOrderPaymentSchema = z.object({
  paymentStatus: z.enum(['Paid', 'Pending', 'Refunded', 'Failed']),
});

export const UpdateWaiterRequestSchema = z.object({
  status: z.enum(['pending', 'acknowledged', 'resolved']),
});

export const ToggleAvailabilitySchema = z.object({
  available: z.boolean(),
});

export const CategorySchema = z.object({
  name: z.string().min(2).max(60),
  sortOrder: z.number().int().min(0).max(500).default(0),
  isActive: z.boolean().default(true),
});

export const MenuItemSchema = z.object({
  name: z.string().min(2).max(120),
  category: z.string().min(2).max(60),
  description: z.string().min(2).max(600),
  price: z.number().min(0).max(100000),
  image: z.string().min(1).max(1000),
  isBestseller: z.boolean().optional().default(false),
  isRecommended: z.boolean().optional().default(false),
  isSpecialOffer: z.boolean().optional().default(false),
  offerLabel: z.string().max(60).nullable().optional(),
  isVeg: z.boolean().default(true),
  prepTimeMinutes: z.number().int().min(1).max(180).default(12),
  available: z.boolean().default(true),
  calories: z.number().int().min(0).max(5000).nullable().optional(),
  customizations: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1).max(80),
        priceDelta: z.number().min(0).max(10000),
      }),
    )
    .default([]),
});

export const TableCreateSchema = z.object({
  number: z.number().int().min(1).max(999),
  label: z.string().min(1).max(40),
  capacity: z.number().int().min(1).max(50),
  zone: z.enum(['Main Dining', 'Window Booth', 'Garden Patio', 'Chef Counter']),
  status: z.enum(['available', 'occupied', 'reserved']).default('available'),
  isActive: z.boolean().default(true),
});

export const TableUpdateSchema = TableCreateSchema.partial();

export const RestaurantSettingsUpdateSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  brandSubtitle: z.string().max(160).optional(),
  tagline: z.string().max(240).optional(),
  address: z.string().max(240).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().email().optional(),
  openingHours: z.string().max(120).optional(),
  taxRatePercent: z.number().min(0).max(35).optional(),
  serviceChargePercent: z.number().min(0).max(25).optional(),
  currencySymbol: z.string().min(1).max(4).optional(),
  gstNumber: z.string().max(40).optional(),
  wifiPassword: z.string().max(80).optional(),
  qrBaseUrl: z.string().url().nullable().or(z.literal('')).optional(),
});

export const CreateStaffSchema = z.object({
  fullName: z.string().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8).max(72),
  role: z.enum(['manager', 'owner']).default('manager'),
});

export const UpdateStaffSchema = z.object({
  role: z.enum(['manager', 'owner']).optional(),
  isActive: z.boolean().optional(),
});

export const GpsSettingsUpdateSchema = z
  .object({
    gpsEnabled: z.boolean(),
    gpsRadiusMetres: z
      .number()
      .int('Radius must be a whole number in metres')
      .min(10, 'Minimum radius is 10 metres')
      .max(2000, 'Maximum radius is 2000 metres'),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
  })
  .refine(
    (d) => (d.latitude === undefined && d.longitude === undefined) || (d.latitude !== undefined && d.longitude !== undefined),
    { message: 'Both latitude and longitude must be provided together.' },
  );

export const VerifyGpsLocationSchema = z.object({
  qrToken: z.string().min(4).max(128),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
});

export const LoyaltyConfirmPhoneSchema = z.object({
  qrToken: z.string().min(4).max(128),
  phone: z.string().trim().min(10).max(20),
  subtotal: z.number().nonnegative().max(10_000_000).optional().default(0),
});

export const LoyaltySendOtpSchema = z.object({
  qrToken: z.string().min(4).max(128),
  phone: z.string().trim().min(10).max(20),
});

export const LoyaltyVerifyOtpSchema = z.object({
  qrToken: z.string().min(4).max(128),
  phone: z.string().trim().min(10).max(20),
  otp: z.string().trim().min(6).max(8),
  subtotal: z.number().nonnegative().max(10_000_000).optional().default(0),
});

export const LoyaltyCheckCouponsSchema = z.object({
  qrToken: z.string().min(4).max(128),
  phone: z.string().trim().min(10).max(20),
  verificationToken: z.string().trim().min(16).max(128),
  subtotal: z.number().nonnegative().max(10_000_000).optional().default(0),
});

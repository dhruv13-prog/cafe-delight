import { Router } from 'express';
import { z } from 'zod';
import { createAuthClient, supabaseAdmin } from '../config/supabase.js';
import { requireStaffAuth, type StaffRole } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { authLimiter } from '../middleware/rateLimiter.js';
import { LoginSchema } from '../validators/schemas.js';

export const authRouter = Router();

function normalizeLoginEmail(idOrEmail: string): string {
  const raw = idOrEmail.trim().toLowerCase();
  if (raw === 'owner' || raw === 'cd-owner') return 'owner@cafedelight.in';
  if (raw === 'kitchen' || raw === 'cd-kitchen') return 'kitchen@cafedelight.in';
  return raw;
}

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const body = LoginSchema.parse(req.body);
    const email = normalizeLoginEmail(body.email);
    if (!z.string().email().safeParse(email).success) {
      throw new HttpError(400, 'Please enter a valid login ID or email address.');
    }

    const authClient = createAuthClient();

    const { data, error } = await authClient.auth.signInWithPassword({
      email,
      password: body.password,
    });

    if (error || !data.user || !data.session) {
      throw new HttpError(401, 'Invalid email or password.');
    }

    const { data: memberships, error: staffErr } = await supabaseAdmin
      .from('restaurant_staff')
      .select(
        `
        role,
        is_active,
        restaurant_id,
        restaurants!inner (
          id,
          slug,
          name,
          is_active
        )
      `,
      )
      .eq('user_id', data.user.id)
      .eq('is_active', true)
      .limit(1);

    if (staffErr || !memberships || memberships.length === 0) {
      throw new HttpError(403, 'Account is not assigned to an active restaurant.');
    }

    const membership = memberships[0] as unknown as {
      role: StaffRole;
      restaurant_id: string;
      restaurants: { id: string; slug: string; name: string; is_active: boolean };
    };

    if (!membership.restaurants.is_active) {
      throw new HttpError(403, 'This restaurant account is currently inactive.');
    }

    if (body.portal === 'owner' && membership.role !== 'owner') {
      throw new HttpError(
        403,
        'Manager accounts cannot access the Owner Console. Please use the Kitchen / Manager login.',
      );
    }

    if (body.portal === 'manager' && membership.role !== 'manager') {
      throw new HttpError(
        403,
        'Owner accounts cannot sign in to the Kitchen Manager portal. Please use the Owner Console login.',
      );
    }

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('full_name, email')
      .eq('id', data.user.id)
      .maybeSingle();

    try {
      await supabaseAdmin.from('audit_logs').insert({
        restaurant_id: membership.restaurant_id,
        actor_user_id: data.user.id,
        actor_role: membership.role,
        action: 'auth.login',
        entity_type: 'staff',
        entity_id: data.user.id,
        metadata: { portal: body.portal ?? membership.role },
      });
    } catch {
      // Non-fatal if audit logging fails
    }

    res.json({
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
      user: {
        userId: data.user.id,
        email: profile?.email ?? data.user.email ?? '',
        fullName: profile?.full_name ?? data.user.email ?? 'Staff',
        role: membership.role,
        restaurantId: membership.restaurant_id,
        restaurantSlug: membership.restaurants.slug,
        restaurantName: membership.restaurants.name,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    const authClient = createAuthClient();
    const { data, error } = await authClient.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session) {
      throw new HttpError(401, 'Session refresh failed. Please log in again.');
    }
    res.json({
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresAt: data.session.expires_at,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireStaffAuth, async (req, res) => {
  if (req.staff) {
    try {
      await supabaseAdmin.from('audit_logs').insert({
        restaurant_id: req.staff.restaurantId,
        actor_user_id: req.staff.userId,
        actor_role: req.staff.role,
        action: 'auth.logout',
        entity_type: 'staff',
        entity_id: req.staff.userId,
      });
    } catch {
      // Non-fatal if audit logging fails
    }
  }
  res.json({ ok: true });
});

authRouter.get('/me', requireStaffAuth, (req, res) => {
  res.json({ user: req.staff });
});

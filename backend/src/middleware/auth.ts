import type { NextFunction, Request, Response } from 'express';
import { supabaseAdmin } from '../config/supabase.js';

export type StaffRole = 'owner' | 'manager';

export interface AuthenticatedStaff {
  userId: string;
  email: string;
  fullName: string;
  restaurantId: string;
  restaurantSlug: string;
  restaurantName: string;
  role: StaffRole;
}

declare global {
  namespace Express {
    interface Request {
      staff?: AuthenticatedStaff;
      accessToken?: string;
    }
  }
}

export async function requireStaffAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid bearer token.' });
      return;
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData.user) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const user = userData.user;

    // Fetch active restaurant_staff membership for this user
    const { data: memberships, error: staffErr } = await supabaseAdmin
      .from('restaurant_staff')
      .select(
        `
        id,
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
      .eq('user_id', user.id)
      .eq('is_active', true)
      .limit(1);

    if (staffErr || !memberships || memberships.length === 0) {
      res.status(403).json({
        error: 'No active restaurant staff assignment found for this account.',
      });
      return;
    }

    const membership = memberships[0] as unknown as {
      role: StaffRole;
      is_active: boolean;
      restaurant_id: string;
      restaurants: { id: string; slug: string; name: string; is_active: boolean };
    };

    if (!membership.restaurants.is_active) {
      res.status(403).json({ error: 'Assigned restaurant is currently inactive.' });
      return;
    }

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('full_name, email')
      .eq('id', user.id)
      .maybeSingle();

    req.accessToken = token;
    req.staff = {
      userId: user.id,
      email: profile?.email ?? user.email ?? '',
      fullName: profile?.full_name ?? user.email ?? 'Staff User',
      restaurantId: membership.restaurant_id,
      restaurantSlug: membership.restaurants.slug,
      restaurantName: membership.restaurants.name,
      role: membership.role,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: StaffRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.staff) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.staff.role)) {
      res.status(403).json({
        error: 'Access denied. Insufficient permissions for this operation.',
      });
      return;
    }
    next();
  };
}

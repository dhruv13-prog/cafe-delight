import dotenv from 'dotenv';
import { supabaseAdmin } from '../config/supabase.js';

dotenv.config();

async function ensureStaffAccount(params: {
  restaurantId: string;
  email: string;
  password: string;
  fullName: string;
  role: 'owner' | 'manager';
}) {
  const email = params.email.trim().toLowerCase();

  const { data: existingList } = await supabaseAdmin.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });

  let userId = existingList?.users.find((u) => u.email?.toLowerCase() === email)?.id;

  if (!userId) {
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: params.password,
      email_confirm: true,
      user_metadata: { full_name: params.fullName },
    });
    if (error || !created.user) {
      throw new Error(`Failed creating ${params.role} (${email}): ${error?.message}`);
    }
    userId = created.user.id;
    console.log(`Created Supabase Auth user for ${params.role}: ${email}`);
  } else {
    console.log(`Found existing Supabase Auth user for ${params.role}: ${email}`);
  }

  await supabaseAdmin.from('profiles').upsert({
    id: userId,
    full_name: params.fullName,
    email,
  });

  const { error: staffErr } = await supabaseAdmin.from('restaurant_staff').upsert(
    {
      restaurant_id: params.restaurantId,
      user_id: userId,
      role: params.role,
      is_active: true,
    },
    { onConflict: 'restaurant_id,user_id' },
  );

  if (staffErr) {
    throw new Error(`Failed assigning ${params.role} in restaurant_staff: ${staffErr.message}`);
  }
}

async function run() {
  const slug = process.env.SEED_RESTAURANT_SLUG || 'cafe-delight';
  const { data: restaurant, error } = await supabaseAdmin
    .from('restaurants')
    .select('id, name')
    .eq('slug', slug)
    .single();

  if (error || !restaurant) {
    throw new Error(`Restaurant '${slug}' not found. Run SQL migrations 001–004 first.`);
  }

  await ensureStaffAccount({
    restaurantId: restaurant.id,
    email: process.env.SEED_OWNER_EMAIL || 'owner@cafedelight.in',
    password: process.env.SEED_OWNER_PASSWORD || 'Owner@Cafe2026!',
    fullName: process.env.SEED_OWNER_NAME || 'Cafe Delight Owner',
    role: 'owner',
  });

  await ensureStaffAccount({
    restaurantId: restaurant.id,
    email: process.env.SEED_MANAGER_EMAIL || 'manager@cafedelight.in',
    password: process.env.SEED_MANAGER_PASSWORD || 'Manager@Cafe2026!',
    fullName: process.env.SEED_MANAGER_NAME || 'Kitchen Manager',
    role: 'manager',
  });

  console.log(`Staff provisioning complete for ${restaurant.name}.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

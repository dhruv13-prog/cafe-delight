import { Router } from 'express';
import { supabaseAdmin } from '../config/supabase.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const { error } = await supabaseAdmin.from('restaurants').select('id').limit(1);
  res.status(error ? 503 : 200).json({
    ok: !error,
    service: 'tadka-table-api',
    database: error ? 'unreachable' : 'connected',
    timestamp: new Date().toISOString(),
  });
});

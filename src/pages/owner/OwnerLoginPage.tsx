import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, BarChart3, Lock, Sparkles } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { TadkaLogo } from '../../components/brand/TadkaLogo';

export const OwnerLoginPage: React.FC = () => {
  const { db, isLiveBackend, loginOwner } = useTadkaStore();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo =
    (location.state as { from?: string } | null)?.from || '/owner';

  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (db.auth.ownerAuthenticated) {
      navigate(redirectTo, { replace: true });
    }
  }, [db.auth.ownerAuthenticated, navigate, redirectTo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await loginOwner(id, password);
      if (res.ok) {
        navigate(redirectTo, { replace: true });
      } else {
        setError(res.error || 'Invalid credentials.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 text-charcoal-950 flex flex-col justify-between p-6">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-charcoal-800 hover:border-forest-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Demo Hub
        </Link>
        <TadkaLogo variant="dark" size="sm" />
      </div>

      <div className="mx-auto w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 shadow-xl">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-900 text-amber-300">
          <BarChart3 className="h-7 w-7" />
        </div>

        <h1 className="mt-5 font-display text-3xl font-bold text-espresso-950">
          Owner Console Login
        </h1>
        <p className="mt-1.5 text-sm text-stone-500">
          Sign in to manage <strong>{db.settings.name}</strong> menus, tables, QR codes, staff, billing, and analytics.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              {isLiveBackend ? 'Owner Email' : 'Owner ID'}
            </label>
            <input
              type={isLiveBackend ? 'email' : 'text'}
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder={isLiveBackend ? 'owner@cafedelight.in' : 'owner'}
              required
              className="w-full rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm focus:border-forest-800 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-500">
              Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="w-full rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm focus:border-forest-800 focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-forest-900 py-3.5 text-sm font-bold text-cream-50 shadow-lg shadow-forest-950/15 hover:bg-forest-800 transition disabled:opacity-60"
          >
            <Lock className="h-4 w-4 text-amber-300" />
            {submitting ? 'Signing In...' : 'Access Owner Dashboard'}
          </button>
        </form>

        {!isLiveBackend && (
          <div className="mt-6 rounded-2xl border border-forest-800/15 bg-forest-900/5 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-bold text-forest-900 flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" /> Demo Credentials
                </p>
                <p className="mt-1 font-mono text-stone-600">
                  ID: <span className="font-bold text-charcoal-950">owner</span> • Pass:{' '}
                  <span className="font-bold text-charcoal-950">owner123</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setId('owner');
                  setPassword('owner123');
                }}
                className="shrink-0 rounded-lg bg-forest-900 px-3 py-1.5 text-xs font-bold text-cream-50 hover:bg-forest-800"
              >
                Auto-Fill
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-center text-xs text-stone-400">
        Tadka Table Commercial SaaS Suite
      </p>
    </div>
  );
};

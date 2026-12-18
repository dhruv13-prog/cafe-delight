import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChefHat, Lock, Sparkles } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';
import { TadkaLogo } from '../../components/brand/TadkaLogo';

export const KitchenLoginPage: React.FC = () => {
  const { db, isLiveBackend, loginKitchen } = useTadkaStore();
  const navigate = useNavigate();

  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (db.auth.kitchenAuthenticated) {
      navigate('/kitchen', { replace: true });
    }
  }, [db.auth.kitchenAuthenticated, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await loginKitchen(id, password);
      if (res.ok) {
        navigate('/kitchen');
      } else {
        setError(res.error || 'Invalid credentials.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-charcoal-950 text-cream-50 flex flex-col justify-between p-6">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-cream-100 hover:bg-white/10"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Demo Hub
        </Link>
        <TadkaLogo variant="light" size="sm" />
      </div>

      <div className="mx-auto w-full max-w-md rounded-3xl border border-white/10 bg-charcoal-900 p-8 shadow-2xl">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-400">
          <ChefHat className="h-7 w-7" />
        </div>

        <h1 className="mt-5 font-display text-3xl font-bold text-cream-50">
          Kitchen &amp; Manager Login
        </h1>
        <p className="mt-1.5 text-sm text-stone-400">
          {isLiveBackend
            ? `Sign in with your ${db.settings.name} staff email and password.`
            : `Station #1 — ${db.settings.name}. Kitchen staff have access strictly to live order preparation controls.`}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-400">
              {isLiveBackend ? 'Manager Email' : 'Kitchen Staff ID'}
            </label>
            <input
              type={isLiveBackend ? 'email' : 'text'}
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder={isLiveBackend ? 'manager@cafedelight.in' : 'kitchen'}
              required
              className="w-full rounded-xl border border-white/15 bg-charcoal-950 px-4 py-3 text-sm text-white placeholder:text-stone-600 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-stone-400">
              Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="w-full rounded-xl border border-white/15 bg-charcoal-950 px-4 py-3 text-sm text-white placeholder:text-stone-600 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs font-semibold text-rose-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-gold py-3.5 text-sm font-extrabold text-espresso-950 shadow-lg hover:bg-amber-warm transition disabled:opacity-60"
          >
            <Lock className="h-4 w-4" />
            {submitting ? 'Signing In...' : 'Enter Kitchen Station'}
          </button>
        </form>

        {!isLiveBackend && (
          <div className="mt-6 rounded-2xl border border-white/10 bg-charcoal-950/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-bold text-amber-300 flex items-center gap-1">
                  <Sparkles className="h-3.5 w-3.5" /> Demo Credentials
                </p>
                <p className="mt-1 font-mono text-stone-300">
                  ID: <span className="text-white">kitchen</span> • Pass:{' '}
                  <span className="text-white">kitchen123</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setId('kitchen');
                  setPassword('kitchen123');
                }}
                className="shrink-0 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25"
              >
                Auto-Fill
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-center text-xs text-stone-500">
        Tadka Table Kitchen Display System • Role-Isolated Access
      </p>
    </div>
  );
};

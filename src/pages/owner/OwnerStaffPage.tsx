


import React, { useState } from 'react';
import { Plus, Shield, Trash2, UserCheck, UserX } from 'lucide-react';
import { useTadkaStore } from '../../context/TadkaStoreContext';

export const OwnerStaffPage: React.FC = () => {
  const { db, createStaffMember, updateStaffMember, deleteStaffMember } = useTadkaStore();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'manager' | 'owner'>('manager');
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const staffList = db.staff ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || password.length < 8) return;
    setSubmitting(true);
    try {
      const ok = await createStaffMember({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
        role,
      });
      if (ok) {
        setFullName('');
        setEmail('');
        setPassword('');
        setRole('manager');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-bold text-espresso-950">
          Staff &amp; Manager Accounts
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          Provision Supabase-authenticated manager and co-owner accounts scoped exclusively to{' '}
          {db.settings.name}.
        </p>
      </div>

      {/* Add Staff Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs space-y-4"
      >
        <h2 className="text-sm font-bold uppercase tracking-wider text-forest-900">
          Create New Staff Account
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Full Name"
            className="rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="manager@cafedelight.in"
            className="rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (min 8 chars)"
            className="rounded-xl border border-stone-200 px-3.5 py-2.5 text-sm focus:border-forest-800 focus:outline-none"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as 'manager' | 'owner')}
            className="rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-sm font-semibold"
          >
            <option value="manager">Kitchen Manager</option>
            <option value="owner">Owner (Full Admin)</option>
          </select>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-forest-900 px-4 py-2.5 text-xs font-bold text-cream-50 hover:bg-forest-800 disabled:opacity-60"
          >
            <Plus className="h-4 w-4" />
            {submitting ? 'Creating...' : 'Add Staff'}
          </button>
        </div>
      </form>

      {/* Staff List */}
      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
        {staffList.length === 0 ? (
          <div className="p-10 text-center text-sm text-stone-500">
            No staff records loaded yet. Create a manager account above to grant Kitchen Dashboard access.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
                <tr>
                  <th className="px-5 py-3.5 font-semibold">Staff Member</th>
                  <th className="px-4 py-3.5 font-semibold">Email</th>
                  <th className="px-4 py-3.5 font-semibold">Role</th>
                  <th className="px-4 py-3.5 font-semibold">Status</th>
                  <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {staffList.map((member) => (
                  <tr key={member.id} className="hover:bg-stone-50/70">
                    <td className="px-5 py-4 font-bold text-charcoal-950">
                      {member.fullName}
                    </td>
                    <td className="px-4 py-4 font-mono text-xs text-stone-600">
                      {member.email}
                    </td>
                    <td className="px-4 py-4">
                      <select
                        value={member.role}
                        onChange={(e) =>
                          void updateStaffMember(member.id, {
                            role: e.target.value as 'manager' | 'owner',
                          })
                        }
                        className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-bold capitalize"
                      >
                        <option value="manager">Manager</option>
                        <option value="owner">Owner</option>
                      </select>
                    </td>
                    <td className="px-4 py-4">
                      <button
                        type="button"
                        onClick={() =>
                          void updateStaffMember(member.id, { isActive: !member.isActive })
                        }
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          member.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {member.isActive ? (
                          <UserCheck className="h-3 w-3" />
                        ) : (
                          <UserX className="h-3 w-3" />
                        )}
                        {member.isActive ? 'Active' : 'Disabled'}
                      </button>
                    </td>
                    <td className="px-5 py-4 text-right">
                      {member.userId === db.auth.currentUser?.userId ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-forest-800">
                          <Shield className="h-3.5 w-3.5" /> Current User
                        </span>
                      ) : confirmDeleteId === member.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void deleteStaffMember(member.id);
                            }}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-700"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-stone-200 px-2 py-1 text-xs font-semibold text-stone-600 hover:bg-stone-100"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(member.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, UserCheck, UserX, Search } from 'lucide-react';
import { getHighestRole, getRoleDisplayLabel, supabase } from '../lib/supabase';
import type { AccountStatus, AppRole, Profile, ReportRecord } from '../types/database';
import { Avatar } from './Avatar';

interface AdminDashboardProps {
  currentUser: Profile;
  globalRole: AppRole;
  onRefreshProfiles: () => void;
}

interface UserWithRoles extends Profile {
  roles: AppRole[];
}

interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  created_at: string;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentUser,
  globalRole,
  onRefreshProfiles,
}) => {
  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [search, setSearch] = useState('');
  const [stats, setStats] = useState({ totalUsers: 0, pending: 0, groups: 0, docs: 0, openReports: 0 });
  const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const isSuperAdmin = globalRole === 'super_admin';

  const loadAdminData = useCallback(async () => {
    const [
      { data: profileRows },
      { data: roleRows },
      { count: activeGroupCount },
      { count: docCount },
      { data: reportRows },
      { data: settingRow },
      { data: logs },
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('groups').select('id', { count: 'exact', head: true }).eq('is_active', true),
      supabase.from('documents').select('id', { count: 'exact', head: true }),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(30),
      supabase.from('app_settings').select('*').eq('setting_key', 'registration').maybeSingle(),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(20),
    ]);

    const roleMap = new Map<string, AppRole[]>();
    for (const r of roleRows || []) {
      const list = roleMap.get(r.user_id) || [];
      list.push(r.role as AppRole);
      roleMap.set(r.user_id, list);
    }

    const combined: UserWithRoles[] = ((profileRows || []) as Profile[]).map((p) => ({
      ...p,
      roles: roleMap.get(p.id) || ['user'],
    }));

    setUsers(combined);
    setReports((reportRows || []) as ReportRecord[]);
    setAuditLogs((logs || []) as AuditLogRow[]);
    setRequireApproval(Boolean(settingRow?.setting_value?.require_admin_approval));

    setStats({
      totalUsers: combined.length,
      pending: combined.filter((u) => u.account_status === 'pending').length,
      groups: activeGroupCount ?? 0,
      docs: docCount ?? 0,
      openReports: (reportRows || []).filter((r) => r.report_status === 'open').length,
    });
  }, []);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const setAccountStatus = async (userId: string, status: AccountStatus) => {
    const { error } = await supabase.from('profiles').update({ account_status: status }).eq('id', userId);
    if (error) {
      setFeedback(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: `account_status_${status}`,
      target_type: 'profile',
      target_id: userId,
    });
    setFeedback(`Updated user account status to ${status}.`);
    await loadAdminData();
    onRefreshProfiles();
  };

  const toggleAdminRole = async (target: UserWithRoles) => {
    if (!isSuperAdmin) return;
    const currentlyAdmin = target.roles.includes('admin');
    const { error } = currentlyAdmin
      ? await supabase.from('user_roles').delete().eq('user_id', target.id).eq('role', 'admin')
      : await supabase
          .from('user_roles')
          .upsert({ user_id: target.id, role: 'admin', granted_by: currentUser.id }, { onConflict: 'user_id,role' });
    if (error) {
      setFeedback(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: currentlyAdmin ? 'revoke_admin' : 'grant_admin',
      target_type: 'user_role',
      target_id: target.id,
    });
    setFeedback(currentlyAdmin ? `Revoked Admin from ${target.full_name}.` : `Granted Admin to ${target.full_name}.`);
    await loadAdminData();
  };

  const toggleApprovalSetting = async () => {
    const next = !requireApproval;
    const { error } = await supabase.from('app_settings').upsert({
      setting_key: 'registration',
      setting_value: { require_admin_approval: next, allow_new_registrations: true },
      updated_by: currentUser.id,
    });
    if (error) {
      setFeedback(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: next ? 'enabled_registration_approval' : 'disabled_registration_approval',
      target_type: 'app_settings',
      target_id: 'registration',
    });
    setRequireApproval(next);
  };

  const resolveReport = async (reportId: string, status: 'resolved' | 'dismissed') => {
    const { error } = await supabase
      .from('reports')
      .update({ report_status: status, reviewed_by: currentUser.id, reviewed_at: new Date().toISOString() })
      .eq('id', reportId);
    if (error) {
      setFeedback(error.message);
      return;
    }
    await loadAdminData();
  };

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return u.full_name.toLowerCase().includes(q) || u.admission_number.toLowerCase().includes(q);
  });

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B111A] p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">Admin Dashboard</h2>
            <p className="text-xs text-slate-500">
              Manage users, roles, approvals, reports, and department settings
            </p>
          </div>
          <label className="max-w-full min-w-0 flex items-center gap-2 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 py-2 rounded-xl cursor-pointer">
            <input type="checkbox" className="shrink-0" checked={requireApproval} onChange={() => void toggleApprovalSetting()} />
            <span className="leading-snug">Require admin approval for new signups</span>
          </label>
        </div>

        {feedback && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs text-[#087A45] dark:text-emerald-300">
            {feedback}
          </div>
        )}

        {/* KPI Overview */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <p className="text-xs text-slate-500">Total Members</p>
            <p className="text-2xl font-bold text-[#0B2348] dark:text-white mt-1 tabular-nums">{stats.totalUsers}</p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <p className="text-xs text-slate-500">Pending Approvals</p>
            <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">{stats.pending}</p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <p className="text-xs text-slate-500">Active Groups</p>
            <p className="text-2xl font-bold text-[#087A45] mt-1 tabular-nums">{stats.groups}</p>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <p className="text-xs text-slate-500">Open Reports</p>
            <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">{stats.openReports}</p>
          </div>
        </div>

        {/* Users & Role Management */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Members &amp; Roles</h3>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or admission..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
            {filteredUsers.map((u) => {
              const highest = getHighestRole(u.roles);
              return (
                <div key={u.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={u.avatar_url} name={u.full_name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{u.full_name}</p>
                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        {u.admission_number} · {getRoleDisplayLabel(highest)} · Status: {u.account_status}
                      </p>
                    </div>
                  </div>
                  {u.id !== currentUser.id && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {u.account_status !== 'active' && (
                        <button
                          type="button"
                          onClick={() => void setAccountStatus(u.id, 'active')}
                          className="px-2.5 py-1.5 rounded-lg bg-[#087A45] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" /> Approve
                        </button>
                      )}
                      {u.account_status !== 'suspended' && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              label: `Suspend ${u.full_name}?`,
                              run: () => setAccountStatus(u.id, 'suspended'),
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" /> Suspend
                        </button>
                      )}
                      {isSuperAdmin && highest !== 'super_admin' && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              label: u.roles.includes('admin')
                                ? `Revoke Admin role from ${u.full_name}?`
                                : `Grant Admin role to ${u.full_name}?`,
                              run: () => toggleAdminRole(u),
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#087A45]" />
                          {u.roles.includes('admin') ? 'Revoke Admin' : 'Make Admin'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Reports & Audit Trail */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600" /> Moderation Reports
            </h3>
            {reports.length === 0 ? (
              <p className="text-xs text-slate-500">No reports submitted.</p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {reports.map((r) => (
                  <div key={r.id} className="p-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="font-bold">{r.reason}</span>
                      <span className="capitalize text-slate-500">{r.report_status}</span>
                    </div>
                    {r.report_status === 'open' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void resolveReport(r.id, 'resolved')}
                          className="px-2.5 py-1 rounded-lg bg-[#087A45] text-white font-semibold cursor-pointer"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => void resolveReport(r.id, 'dismissed')}
                          className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 font-semibold cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#087A45]" /> Admin Audit Trail
            </h3>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-slate-500">No administrative actions logged yet.</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                {auditLogs.map((l) => (
                  <div key={l.id} className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="font-mono text-[#0B2348] dark:text-slate-200">{l.action}</span>
                    <span className="text-slate-500">{new Date(l.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4">
            <h4 className="text-sm font-bold text-[#0B2348] dark:text-white">Confirm Action</h4>
            <p className="text-xs text-slate-600 dark:text-slate-300">{confirmAction.label}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmAction.run;
                  setConfirmAction(null);
                  await fn();
                }}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import { useEffect, useState } from 'react';
import { KriContext } from '../../../types/kri';

export type GemsRole = 'superadmin' | 'admin' | 'manager' | 'contributor' | 'readonly';
export type GemsViewMode = 'admin' | 'user';

const SUPERADMIN_EMAILS = ['mbello@konstructum.com'];
const ADMIN_EMAILS = [
  'mbello@konstructum.com',
  'onechief011@gmail.com',
  'kbot@interkonstruct.com',
  'jadeosun@pmt7integrated.com',
];

const ENTITY_JURISDICTIONS: Array<{
  entity: 'INTERKONSTRUCT' | 'PMT7' | 'KCC' | 'NGNEERED PROJECTS';
  domains: string[];
  admins: string[];
}> = [
  { entity: 'INTERKONSTRUCT', domains: ['interkonstruct.com'], admins: ['kbot@interkonstruct.com'] },
  { entity: 'PMT7', domains: ['pmt7integrated.com'], admins: ['jadeosun@pmt7integrated.com'] },
  { entity: 'KCC', domains: ['kcc.com'], admins: [] },
  { entity: 'NGNEERED PROJECTS', domains: ['ngneeredprojects.com'], admins: [] },
];

const INTERIM_FALLBACK_ADMIN_EMAILS = [
  'mbello@konstructum.com',
  'kbot@interkonstruct.com',
];
const VIEW_MODE_STORAGE_KEY = 'gems.workspaceViewMode';
const VIEW_MODE_EVENT = 'gems:view-mode-changed';

let cachedRole: GemsRole | null = null;
let cachedEmail = '';

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

export function isActualGemsSuperAdmin(context: KriContext | null | undefined): boolean {
  if (!context) return false;
  const email = normalizeEmail(
    context?.session?.email || context?.pageContext?.user?.email || context?.pageContext?.user?.loginName || '',
  );
  return Boolean(
    context?.session?.isSuperAdmin
    || (context?.pageContext?.user as any)?.isSuperAdmin
    || SUPERADMIN_EMAILS.includes(email),
  );
}

export function isActualGemsAdmin(context: KriContext | null | undefined): boolean {
  if (!context) return false;
  if (isActualGemsSuperAdmin(context)) return true;
  const email = normalizeEmail(
    context?.session?.email || context?.pageContext?.user?.email || context?.pageContext?.user?.loginName || '',
  );
  return Boolean(
    context?.session?.isAdmin || (context?.pageContext?.user as any)?.isAdmin || ADMIN_EMAILS.includes(email),
  );
}

export function canAdminManageInteraction(
  context: KriContext | null | undefined,
  interaction: { LoggedByEmail?: string; LoggedBy?: string; BusinessArm?: string } | null | undefined,
): boolean {
  if (!context || !interaction) return false;
  if (isActualGemsSuperAdmin(context)) return true;
  if (!isActualGemsAdmin(context)) return false;

  // Redacted foreign interactions omit LoggedBy and LoggedByEmail.
  if (!String(interaction.LoggedBy || '').trim() && !String(interaction.LoggedByEmail || '').trim()) {
    return false;
  }

  const adminEmail = normalizeEmail(
    context?.session?.email || context?.pageContext?.user?.email || context?.pageContext?.user?.loginName || '',
  );
  if (!adminEmail) return false;

  const submitterEmail = normalizeEmail(interaction.LoggedByEmail || '');
  const at = submitterEmail.lastIndexOf('@');
  const domain = at === -1 ? '' : submitterEmail.slice(at + 1).trim();
  const arm = String(interaction.BusinessArm || '').trim().toUpperCase();

  const rule =
    (domain ? ENTITY_JURISDICTIONS.find((r) => r.domains.includes(domain)) : undefined)
    || (arm ? ENTITY_JURISDICTIONS.find((r) => r.entity === arm) : undefined);

  const allowedAdmins = rule && rule.admins.length > 0
    ? rule.admins
    : INTERIM_FALLBACK_ADMIN_EMAILS;

  return allowedAdmins.includes(adminEmail) || SUPERADMIN_EMAILS.includes(adminEmail);
}

export function getAdminJurisdictionLabel(context: KriContext | null | undefined): string {
  if (!context) return '';
  if (isActualGemsSuperAdmin(context)) return 'All Entities (Superadmin)';
  const email = normalizeEmail(
    context?.session?.email || context?.pageContext?.user?.email || context?.pageContext?.user?.loginName || '',
  );
  const owned = ENTITY_JURISDICTIONS.filter((r) => r.admins.includes(email)).map((r) => r.entity);
  const coversFallback = INTERIM_FALLBACK_ADMIN_EMAILS.includes(email);
  if (owned.length > 0 && coversFallback) {
    return `${owned.join(', ')} + Unassigned Entities`;
  }
  if (owned.length > 0) return owned.join(', ');
  if (coversFallback) return 'Unassigned Entities';
  return 'Assigned Scope';
}

export function getStoredGemsViewMode(defaultMode: GemsViewMode = 'admin'): GemsViewMode {
  if (typeof window === 'undefined') return defaultMode;
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (raw === 'user' || raw === 'admin') return raw;
  } catch {
    // ignore storage errors
  }
  return defaultMode;
}

export function setStoredGemsViewMode(mode: GemsViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    window.dispatchEvent(new CustomEvent(VIEW_MODE_EVENT, { detail: mode }));
  } catch {
    // ignore storage errors
  }
}

export function useGemsViewMode(context: KriContext): {
  isAccountAdmin: boolean;
  isAccountSuperAdmin: boolean;
  viewMode: GemsViewMode;
  effectiveIsAdmin: boolean;
  effectiveIsSuperAdmin: boolean;
  setViewMode: (mode: GemsViewMode) => void;
} {
  const isAccountSuperAdmin = isActualGemsSuperAdmin(context);
  const isAccountAdmin = isActualGemsAdmin(context);
  const [viewMode, setViewModeState] = useState<GemsViewMode>(() =>
    isAccountAdmin ? getStoredGemsViewMode('admin') : 'user',
  );

  useEffect(() => {
    if (!isAccountAdmin) {
      setViewModeState('user');
      return;
    }
    setViewModeState(getStoredGemsViewMode('admin'));
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<GemsViewMode>).detail;
      if (detail === 'admin' || detail === 'user') {
        setViewModeState(detail);
      } else {
        setViewModeState(getStoredGemsViewMode('admin'));
      }
    };
    window.addEventListener(VIEW_MODE_EVENT, handler);
    window.addEventListener('storage', handler);
    return () => {
      window.removeEventListener(VIEW_MODE_EVENT, handler);
      window.removeEventListener('storage', handler);
    };
  }, [isAccountAdmin]);

  const setViewMode = (mode: GemsViewMode) => {
    const next = isAccountAdmin ? mode : 'user';
    setStoredGemsViewMode(next);
    setViewModeState(next);
  };

  return {
    isAccountAdmin,
    isAccountSuperAdmin,
    viewMode: isAccountAdmin ? viewMode : 'user',
    effectiveIsAdmin: isAccountAdmin && viewMode === 'admin',
    effectiveIsSuperAdmin: isAccountSuperAdmin,
    setViewMode,
  };
}

export async function getCurrentUserRole(context: KriContext): Promise<GemsRole> {
  const email = normalizeEmail(
    context?.session?.email || context?.pageContext?.user?.email || context?.pageContext?.user?.loginName || '',
  );
  if (isActualGemsSuperAdmin(context)) {
    cachedRole = 'superadmin';
    cachedEmail = email;
    return 'superadmin';
  }
  if (isActualGemsAdmin(context)) {
    cachedRole = 'admin';
    cachedEmail = email;
    return 'admin';
  }
  if (cachedRole && cachedEmail === email) return cachedRole;
  cachedRole = 'contributor';
  cachedEmail = email;
  return cachedRole;
}

export function canEdit(role: GemsRole): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'manager' || role === 'contributor';
}

export function canManage(role: GemsRole): boolean {
  return role === 'superadmin' || role === 'admin' || role === 'manager';
}

export function canAdmin(role: GemsRole): boolean {
  return role === 'superadmin' || role === 'admin';
}

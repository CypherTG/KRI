import { superAdminEmails, isPinnedSuperAdmin, type SessionUser } from './auth.js';
import { raw } from './db.js';

export interface EntityJurisdictionRule {
  entity: 'INTERKONSTRUCT' | 'PMT7' | 'KCC' | 'NGNEERED PROJECTS';
  domains: string[];
  admins: string[];
}

/**
 * Entity / domain admin jurisdiction registry.
 * Entities with an empty `admins` array route to INTERIM_FALLBACK_ADMIN_EMAILS
 * until a dedicated entity admin is assigned.
 */
export const ENTITY_JURISDICTIONS: EntityJurisdictionRule[] = [
  {
    entity: 'INTERKONSTRUCT',
    domains: ['interkonstruct.com'],
    admins: ['kbot@interkonstruct.com'],
  },
  {
    entity: 'PMT7',
    domains: ['pmt7integrated.com'],
    admins: ['jadeosun@pmt7integrated.com'],
  },
  {
    entity: 'KCC',
    domains: ['kcc.com'],
    admins: [],
  },
  {
    entity: 'NGNEERED PROJECTS',
    domains: ['ngneeredprojects.com'],
    admins: [],
  },
];

export const INTERIM_FALLBACK_ADMIN_EMAILS = [
  'mbello@konstructum.com',
  'kbot@interkonstruct.com',
];

function norm(val: unknown): string {
  return String(val || '').trim().toLowerCase();
}

function extractDomain(email: unknown): string {
  const s = norm(email);
  const at = s.lastIndexOf('@');
  return at === -1 ? '' : s.slice(at + 1).trim();
}

export function resolveJurisdictionRule(
  submitterEmail?: unknown,
  businessArm?: unknown,
): EntityJurisdictionRule | null {
  const domain = extractDomain(submitterEmail);
  if (domain) {
    const byDomain = ENTITY_JURISDICTIONS.find((r) => r.domains.includes(domain));
    if (byDomain) return byDomain;
  }

  const arm = normalizeReviewEntity(businessArm);
  if (arm) {
    const byArm = ENTITY_JURISDICTIONS.find((r) => r.entity === arm);
    if (byArm) return byArm;
  }

  return domain === 'konstructum.com'
    ? ENTITY_JURISDICTIONS.find((rule) => rule.entity === 'KCC') ?? null
    : null;
}

export function normalizeReviewEntity(value: unknown): EntityJurisdictionRule['entity'] | undefined {
  const arm = norm(value) === 'konstructum' ? 'KCC' : norm(value).toUpperCase();
  return ENTITY_JURISDICTIONS.find((rule) => rule.entity === arm)?.entity;
}

export async function loadReviewerAssignments() {
  const rows = await raw<{ email: string; gems_review_entity: string; is_admin: boolean; is_active: boolean }>(
    'SELECT email, gems_review_entity, is_admin, is_active FROM users WHERE gems_review_entity IS NOT NULL',
  );
  return new Map(rows.map((row) => [norm(row.email), row]));
}

/**
 * Returns the exact admin + superadmin email addresses with jurisdiction over
 * a submission from `submitterEmail` / `businessArm`.
 */
export function resolveJurisdictionAdminEmails(
  assignments: Awaited<ReturnType<typeof loadReviewerAssignments>>,
  submitterEmail?: unknown,
  businessArm?: unknown,
): string[] {
  const rule = resolveJurisdictionRule(submitterEmail, businessArm);
  const entityAdmins = (rule?.admins ?? []).filter((email) => !assignments.has(email));
  for (const [email, assignment] of assignments) {
    if (rule && assignment.is_admin && assignment.is_active && assignment.gems_review_entity === rule.entity) {
      entityAdmins.push(email);
    }
  }
  const recipients = entityAdmins.length
    ? entityAdmins
    : INTERIM_FALLBACK_ADMIN_EMAILS.filter((email) => !assignments.has(email));

  return Array.from(
    new Set<string>([
      ...superAdminEmails(),
      ...recipients,
    ]),
  ).filter((e) => e.includes('@'));
}

export function canAdminManageSubmission(
  user: Pick<SessionUser, 'email' | 'isAdmin' | 'isSuperAdmin'>,
  assignments: Awaited<ReturnType<typeof loadReviewerAssignments>>,
  submitterEmail?: unknown,
  businessArm?: unknown,
): boolean {
  if (user.isSuperAdmin || isPinnedSuperAdmin(user.email)) return true;
  if (!user.isAdmin) return false;
  const email = norm(user.email);
  if (!email) return false;
  return resolveJurisdictionAdminEmails(assignments, submitterEmail, businessArm).includes(email);
}

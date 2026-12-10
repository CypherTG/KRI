import crypto from 'node:crypto';
import { jwtVerify } from 'jose';
import {
  getLibccDomains,
  hashPassword,
  invalidateSessionCache,
  isPinnedAdmin,
  isPinnedSuperAdmin,
  issueSessionToken,
  requireAllowedEmailAsync,
  setSessionCookie,
  toSessionUser,
  USER_PUBLIC_COLUMNS,
} from '../../_lib/auth.js';
import { HttpError, isValidEmail, methodGuard, readJson, sendJson } from '../../_lib/http.js';
import { raw, rawOne } from '../../_lib/db.js';
import { normalizeKccLabel } from '../../_lib/entityLabels.js';

async function departmentFromEmail(email: string, explicit?: string): Promise<string> {
  const cleanExplicit = String(explicit || '').trim();
  if (cleanExplicit && !cleanExplicit.includes('{')) return normalizeKccLabel(cleanExplicit);
  const domain = email.split('@')[1]?.toLowerCase() || '';
  if (domain === 'pmt7integrated.com') return 'PMT7';
  if (domain === 'interkonstruct.com') return 'INTERKONSTRUCT';
  if (domain === 'ngneeredprojects.com') return 'NGNEERED PROJECTS';
  if ((await getLibccDomains()).includes(domain)) return 'LIBCC';
  return 'KCC';
}

function humanizeName(email: string, rawName?: string): string {
  const cleaned = String(rawName || '').trim();
  if (cleaned && !cleaned.includes('{') && !cleaned.includes('}')) {
    return cleaned.slice(0, 120);
  }
  const local = (email.split('@')[0] || 'User').replace(/[._-]+/g, ' ').trim();
  return local
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function sanitizeRedirect(rawRedirect: unknown, fallbackPath: string): string {
  const val = String(rawRedirect || '').trim();
  if (!val || !val.startsWith('/') || val.startsWith('//') || val.includes('\\')) {
    return fallbackPath;
  }
  return val;
}

export async function verifyIncomingSsoJwt(token: string): Promise<{
  userId?: string;
  email?: string;
  name?: string;
  jobTitle?: string;
  department?: string;
}> {
  const secrets = [
    process.env.KCC_CONNECT_SSO_SECRET,
    process.env.SSO_SECRET,
    process.env.SESSION_SECRET,
  ]
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 16);

  for (const sec of secrets) {
    try {
      const { payload } = await jwtVerify(token, new TextEncoder().encode(sec));
      const emailCandidate =
        (typeof payload.email === 'string' && payload.email) ||
        (typeof payload.upn === 'string' && payload.upn) ||
        (typeof payload.preferred_username === 'string' && payload.preferred_username) ||
        (typeof payload.sub === 'string' && payload.sub.includes('@') ? payload.sub : '');
      const userIdCandidate =
        typeof payload.sub === 'string' && payload.sub && !payload.sub.includes('@') ? payload.sub : undefined;
      return {
        userId: userIdCandidate,
        email: emailCandidate ? emailCandidate.trim().toLowerCase() : undefined,
        name: typeof payload.name === 'string' ? payload.name : typeof payload.displayName === 'string' ? payload.displayName : undefined,
        jobTitle: typeof payload.jobTitle === 'string' ? payload.jobTitle : typeof payload.job_title === 'string' ? payload.job_title : undefined,
        department: typeof payload.department === 'string' ? payload.department : undefined,
      };
    } catch {
      // Try next configured secret
    }
  }
  throw new HttpError(401, 'KCC Connect SSO token has expired or is invalid.');
}

export async function resolveOrProvisionSsoUser(input: {
  userId?: string;
  email?: string;
  name?: string;
  jobTitle?: string;
  department?: string;
  hasSignedToken?: boolean;
}) {
  let ssoEnabled = true;
  let ssoMode = 'trusted_corporate_sso';
  try {
    const settings = await raw<any>(
      `SELECT key, value FROM platform_settings WHERE key IN ('intranet_sso_enabled', 'intranet_sso_mode')`,
    );
    for (const s of settings || []) {
      if (s.key === 'intranet_sso_enabled') ssoEnabled = s.value !== 'false';
      if (s.key === 'intranet_sso_mode' && s.value) ssoMode = String(s.value);
    }
  } catch {
    // defaults apply
  }

  if (!ssoEnabled) {
    throw new HttpError(403, 'KCC Connect SSO is currently disabled by the Super Administrator.');
  }
  if (ssoMode === 'signed_token_only' && !input.hasSignedToken) {
    throw new HttpError(403, 'Strict Signed Token SSO mode is active. Launch with a signed KCC Connect sso_token.');
  }

  let row: any = null;
  if (input.userId) {
    row = await rawOne<any>(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = $1`, [input.userId]);
  }

  const normalizedEmail = String(input.email || row?.email || '').trim().toLowerCase();
  if (!normalizedEmail || normalizedEmail.includes('{') || !isValidEmail(normalizedEmail)) {
    throw new HttpError(
      400,
      'Valid corporate email is required for KCC Connect SSO (replace any {{user.email}} placeholder with the signed-in employee email).',
    );
  }

  await requireAllowedEmailAsync(normalizedEmail);

  if (!row) {
    row = await rawOne<any>(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE lower(email) = $1`, [normalizedEmail]);
  }

  if (row) {
    if (row.is_active === false) {
      throw new HttpError(403, 'Your account has been deactivated. Contact the Super Administrator.');
    }
    const nextName = input.name && !input.name.includes('{') ? input.name.trim().slice(0, 120) : '';
    const nextTitle = input.jobTitle && !input.jobTitle.includes('{') ? input.jobTitle.trim().slice(0, 160) : '';
    await raw(
      `UPDATE users
          SET email_verified_at = COALESCE(email_verified_at, now()),
              display_name = CASE WHEN COALESCE(display_name, '') = '' AND $2 <> '' THEN $2 ELSE display_name END,
              title = CASE WHEN COALESCE(title, '') = '' AND $2 <> '' THEN $2 ELSE title END,
              job_title = CASE WHEN COALESCE(job_title, '') = '' AND $3 <> '' THEN $3 ELSE job_title END,
              updated_at = now()
        WHERE id = $1`,
      [row.id, nextName, nextTitle],
    );
    invalidateSessionCache(String(row.id));
    const refreshed = await rawOne<any>(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = $1`, [row.id]);
    return refreshed || { ...row, email_verified_at: row.email_verified_at || new Date().toISOString() };
  }

  // Just-In-Time (JIT) provision corporate employee from KCC Connect so no password setup is ever needed
  const randomPasswordHash = await hashPassword(crypto.randomBytes(32).toString('hex'));
  const displayName = humanizeName(normalizedEmail, input.name);
  const jobTitle = input.jobTitle && !input.jobTitle.includes('{') ? input.jobTitle.trim().slice(0, 160) : '';
  const department = await departmentFromEmail(normalizedEmail, input.department);
  const adminFlag = isPinnedAdmin(normalizedEmail) || isPinnedSuperAdmin(normalizedEmail);

  const created = await rawOne<any>(
    `INSERT INTO users (
        email, password_hash, display_name, title, job_title, department,
        is_admin, is_active, email_verified_at, join_date
     ) VALUES ($1, $2, $3, $3, $4, $5, $6, TRUE, now(), CURRENT_DATE)
     RETURNING id`,
    [normalizedEmail, randomPasswordHash, displayName, jobTitle, department, adminFlag],
  );

  invalidateSessionCache(String(created.id));
  return rawOne<any>(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = $1`, [created.id]);
}

/**
 * GET  /api/auth/sso — KCC Connect App Hub browser redirect SSO launch
 * POST /api/auth/sso — KCC Connect server-to-server / SPA SSO session exchange
 */
export default methodGuard(['GET', 'POST'], async (req, res) => {
  const defaultPath = '/gems';

  if (req.method === 'GET') {
    const q = req.query || {};
    const rawToken = String(q.sso_token || q.ssoToken || q.token || q.id_token || '').trim();
    const rawEmail = String(
      q.email || q.intranet_email || q.sso_email || q.upn || q.user_email || q.preferred_username || '',
    ).trim();
    const rawName = String(q.name || q.display_name || q.displayName || q.full_name || '').trim();
    const rawJobTitle = String(q.job_title || q.jobTitle || '').trim();
    const rawDepartment = String(q.department || '').trim();
    const redirectPath = sanitizeRedirect(q.redirect || q.returnTo || q.next, defaultPath);

    let tokenClaims: Awaited<ReturnType<typeof verifyIncomingSsoJwt>> = {};
    if (rawToken && !rawToken.includes('{')) {
      tokenClaims = await verifyIncomingSsoJwt(rawToken);
    }

    const userRow = await resolveOrProvisionSsoUser({
      userId: tokenClaims.userId,
      email: tokenClaims.email || rawEmail,
      name: tokenClaims.name || rawName,
      jobTitle: tokenClaims.jobTitle || rawJobTitle,
      department: tokenClaims.department || rawDepartment,
      hasSignedToken: Boolean(rawToken && !rawToken.includes('{')),
    });

    const sessionToken = await issueSessionToken(String(userRow.id), String(userRow.email));
    setSessionCookie(res, sessionToken);

    res.statusCode = 302;
    res.setHeader('Location', `${redirectPath}#sso_session=${encodeURIComponent(sessionToken)}`);
    res.setHeader('Cache-Control', 'no-store');
    res.end();
    return;
  }

  const body = await readJson(req);
  const rawToken = String(body.ssoToken || body.sso_token || body.token || '').trim();
  const rawEmail = String(
    body.email || body.intranet_email || body.sso_email || body.upn || body.preferred_username || '',
  ).trim();
  const rawName = String(body.name || body.displayName || body.display_name || '').trim();
  const rawJobTitle = String(body.jobTitle || body.job_title || '').trim();
  const rawDepartment = String(body.department || '').trim();
  const redirectPath = sanitizeRedirect(body.redirect || body.returnTo || body.next, defaultPath);

  const sharedHeader = String(req.headers['x-sso-secret'] || req.headers['x-kcc-connect-secret'] || '').trim();
  const expectedShared = String(process.env.KCC_CONNECT_SSO_SECRET || process.env.SSO_SECRET || '').trim();
  const hasSharedSecret = Boolean(expectedShared && sharedHeader && sharedHeader === expectedShared);

  let tokenClaims: Awaited<ReturnType<typeof verifyIncomingSsoJwt>> = {};
  if (rawToken && !rawToken.includes('{')) {
    tokenClaims = await verifyIncomingSsoJwt(rawToken);
  }

  const userRow = await resolveOrProvisionSsoUser({
    userId: tokenClaims.userId,
    email: tokenClaims.email || rawEmail,
    name: tokenClaims.name || rawName,
    jobTitle: tokenClaims.jobTitle || rawJobTitle,
    department: tokenClaims.department || rawDepartment,
    hasSignedToken: Boolean((rawToken && !rawToken.includes('{')) || hasSharedSecret),
  });

  const sessionToken = await issueSessionToken(String(userRow.id), String(userRow.email));
  setSessionCookie(res, sessionToken);
  const session = toSessionUser(userRow);

  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'gems.konstructumgroup.com').split(',')[0].trim();
  const redirectUrl = `${proto}://${host}${redirectPath}#sso_session=${encodeURIComponent(sessionToken)}`;

  return sendJson(res, 200, {
    ok: true,
    token: sessionToken,
    redirectUrl,
    user: session,
    isAdmin: session.isAdmin,
    isSuperAdmin: session.isSuperAdmin,
  });
});

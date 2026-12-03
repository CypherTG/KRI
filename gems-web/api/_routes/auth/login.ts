import {
  issueSessionToken,
  setSessionCookie,
  toSessionUser,
  verifyPassword,
  requireAllowedEmailAsync,
  getAllowedDomainsList,
  invalidateSessionCache,
  USER_PUBLIC_COLUMNS,
} from '../../_lib/auth.js';
import { methodGuard, readJson, sendJson, requireString, HttpError } from '../../_lib/http.js';
import { raw, rawOne } from '../../_lib/db.js';
import { resolveOrProvisionSsoUser, verifyIncomingSsoJwt } from './sso.js';

const DUMMY_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

/**
 * GET  /api/auth/login — public auth metadata (allowed corporate domains + SSO config)
 * POST /api/auth/login — exchange credentials or Group Intranet SSO for a session
 */
export default methodGuard(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') {
    const domains = await getAllowedDomainsList();
    let ssoEnabled = true;
    let intranetPortalUrl = 'https://intranet.konstructum.com';
    try {
      const settings = await raw<any>(
        `SELECT key, value FROM platform_settings WHERE key IN ('intranet_sso_enabled', 'intranet_portal_url')`,
      );
      for (const s of settings || []) {
        if (s.key === 'intranet_sso_enabled') ssoEnabled = s.value !== 'false';
        if (s.key === 'intranet_portal_url' && s.value) intranetPortalUrl = s.value;
      }
    } catch {
      // default values
    }
    return sendJson(res, 200, {
      allowedDomains: domains.filter((d) => d.is_active),
      ssoEnabled,
      intranetPortalUrl,
    });
  }

  const body = await readJson(req);
  const mode = String(body.mode || 'password').trim().toLowerCase();
  const ssoToken = typeof body.ssoToken === 'string' ? body.ssoToken.trim() : '';

  // 1. Cross-app / KCC Connect Intranet SSO handoff (signed token or corporate email)
  if (ssoToken || mode === 'sso') {
    let tokenClaims: Awaited<ReturnType<typeof verifyIncomingSsoJwt>> = {};
    if (ssoToken && !ssoToken.includes('{')) {
      tokenClaims = await verifyIncomingSsoJwt(ssoToken);
    }
    const ssoRow = await resolveOrProvisionSsoUser({
      userId: tokenClaims.userId,
      email: tokenClaims.email || (typeof body.email === 'string' ? body.email : ''),
      name: tokenClaims.name || (typeof body.name === 'string' ? body.name : typeof body.displayName === 'string' ? body.displayName : undefined),
      jobTitle: tokenClaims.jobTitle || (typeof body.jobTitle === 'string' ? body.jobTitle : undefined),
      department: tokenClaims.department || (typeof body.department === 'string' ? body.department : undefined),
      hasSignedToken: Boolean(ssoToken && !ssoToken.includes('{')),
    });

    const sessionToken = await issueSessionToken(String(ssoRow.id), String(ssoRow.email));
    setSessionCookie(res, sessionToken);
    const session = toSessionUser(ssoRow);
    return sendJson(res, 200, {
      token: sessionToken,
      user: session,
      isAdmin: session.isAdmin,
      isSuperAdmin: session.isSuperAdmin,
    });
  }

  const email = requireString(body.email, 'email', { max: 200 }).toLowerCase().trim();
  await requireAllowedEmailAsync(email);

  const row = await rawOne<any>(
    `SELECT ${USER_PUBLIC_COLUMNS}, password_hash FROM users WHERE lower(email) = $1`,
    [email],
  );

  // 3. Standard Corporate Password Sign-In
  const password = requireString(body.password, 'password', { max: 200 });
  const ok = await verifyPassword(password, row?.password_hash || DUMMY_HASH);
  if (!row || !ok) {
    throw new HttpError(401, 'Email or password is incorrect.');
  }

  if (row.is_active === false) {
    throw new HttpError(403, 'Your account has been deactivated. Contact an administrator.');
  }

  // Ensure verified timestamp is set on successful login so all subsequent API calls succeed
  if (!row.email_verified_at) {
    await raw(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [row.id]);
    row.email_verified_at = new Date().toISOString();
  }
  invalidateSessionCache(String(row.id));

  const sessionToken = await issueSessionToken(String(row.id), email);
  setSessionCookie(res, sessionToken);

  const session = toSessionUser(row);
  return sendJson(res, 200, {
    token: sessionToken,
    user: session,
    isAdmin: session.isAdmin,
    isSuperAdmin: session.isSuperAdmin,
  });
});

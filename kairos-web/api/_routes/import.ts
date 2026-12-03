import * as XLSX from 'xlsx';
import { requireSession } from '../_lib/auth.js';
import { methodGuard, readJson, sendJson, toPgArray, HttpError } from '../_lib/http.js';
import { raw, rawOne } from '../_lib/db.js';
import { canSeeEverything } from '../_lib/scope.js';

/**
 * Normalised header → clients column. Carried over from EXCEL_COLUMN_MAP in
 * the SPFx app, extended with KCC Contact Person / Created By / Date Registered
 * so SharePoint list exports, Past Registry workbooks, and KAIROS Dashboard
 * exports all preserve contact ownership.
 */
const COLUMN_MAP: Record<string, string> = {
  'first name': 'first_name', firstname: 'first_name', first_name: 'first_name',
  'last name': 'last_name', lastname: 'last_name', last_name: 'last_name',
  'full name': '_title', fullname: '_title', name: '_title', contact: '_title', 'contact name': '_title',
  email: 'email', 'email address': 'email', emailaddress: 'email',
  phone: 'phone', 'phone number': 'phone', phonenumber: 'phone', mobile: 'phone', tel: 'phone',
  company: 'company_name', 'company name': 'company_name', companyname: 'company_name', company_name: 'company_name',
  organisation: 'company_name', organization: 'company_name', firm: 'company_name',
  'job title': 'job_title', jobtitle: 'job_title', job_title: 'job_title',
  position: 'job_title', role: 'job_title', designation: 'job_title',
  kri: 'kri_stage', stage: 'kri_stage', kristage: 'kri_stage', kri_stage: 'kri_stage',
  'relationship stage': 'kri_stage', relationshipstage: 'kri_stage',
  project: 'project_name', 'project name': 'project_name', projectname: 'project_name', project_name: 'project_name',
  linkedin: 'linkedin_url', 'linkedin url': 'linkedin_url', linkedinurl: 'linkedin_url',
  linkedin_url: 'linkedin_url', 'linkedin profile': 'linkedin_url', linkedinprofile: 'linkedin_url',
  instagram: 'instagram_handle', 'instagram account': 'instagram_handle',
  instagramhandle: 'instagram_handle', 'instagram handle': 'instagram_handle', instagramaccount: 'instagram_handle',
  gender: 'gender', sex: 'gender',
  industry: 'industry', sector: 'industry',
  notes: 'notes', note: 'notes', comments: 'notes', remarks: 'notes',
  birthday: 'birthday_date', birthdate: 'birthday_date', birth_date: 'birthday_date',
  dob: 'birthday_date', 'date of birth': 'birthday_date',
  'date registered': 'date_registered', dateregistered: 'date_registered', date_registered: 'date_registered',
  'registration date': 'date_registered', created: 'date_registered',
  'business arm': 'business_arms', 'business arms': 'business_arms', businessarm: 'business_arms',
  'kcc contact person': '_primary_contact', kcccontactperson: '_primary_contact', kcc_contact_person: '_primary_contact',
  'kcc contact': '_primary_contact', 'kri primary contact': '_primary_contact', kriprimarycontact: '_primary_contact',
  'primary contact': '_primary_contact', primarycontact: '_primary_contact',
  'contact person': '_primary_contact', contactperson: '_primary_contact',
  'contact owner': '_primary_contact', owner: '_primary_contact', 'assigned to': '_primary_contact',
  'kri secondary contact': '_secondary_contact', krisecondarycontact: '_secondary_contact',
  'secondary contact': '_secondary_contact', secondarycontact: '_secondary_contact',
  'created by': '_created_by', createdby: '_created_by', created_by: '_created_by',
  'submitted by': '_created_by', submittedby: '_created_by', submitter: '_created_by', author: '_created_by',
};

const SKIP = new Set(['record id', 'recordid', 'record_id', 'id', 'title']);
const VALID_STAGES = ['Knowledge', 'Rapport', 'Intimacy'];
const TRAILING_SECTION_MARKERS = new Set(['monthly activity', 'dashboard summary']);

/**
 * Canonical spellings for the group's four companies, used to tidy whatever
 * casing a spreadsheet happened to use ("ngneered projects",
 * "NGNEERED PROJECTS") into the exact value the UI filters on.
 *
 * Kept separate from the browser's list in ClientForm because api/ is deployed
 * file by file and cannot import from src/. The test suite asserts the two
 * agree, so one cannot drift without failing the build.
 *
 * Anything unrecognised is passed through untouched rather than dropped — a
 * future company should not be silently lost on import.
 */
const ARMS = ['INTERKONSTRUCT', 'KCC', 'PMT7', 'NGneered Projects'];

/** Historical initials / nicknames from KRI Past Registry & SharePoint → email local-part. */
const KNOWN_USER_ALIASES: Record<string, string> = {
  aa: 'aawobokun',
  ym: 'aawobokun',
  yomi: 'aawobokun',
  abayomi: 'aawobokun',
  fm: 'fmaalouly',
  firas: 'fmaalouly',
  ja: 'jadeosun',
  jad: 'jadeosun',
  juliana: 'jadeosun',
  kb: 'kbot',
  keziah: 'kbot',
  ao: 'apopoola',
  ap: 'apopoola',
  ayomide: 'apopoola',
  mb: 'mbello',
  muyis: 'mbello',
  oo: 'oorigbo',
  ovie: 'oorigbo',
  origbo: 'oorigbo',
  to: 'tonasanya',
  tomiwa: 'tonasanya',
  ta: 'tanizoba',
  tracey: 'tanizoba',
  ab: 'abalogun',
  adeola: 'abalogun',
  oj: 'ojaiyeoba',
  pelumi: 'ojaiyeoba',
  tosin: 'oonaolapo',
  tobi: 'oademola-tayo',
};

function normaliseHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9 _]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchKey(email: unknown, first: unknown, last: unknown, company: unknown): string {
  const mail = String(email ?? '').trim().toLowerCase();
  if (mail.includes('@')) return `email:${mail}`;
  const fn = String(first ?? '').trim().toLowerCase();
  const ln = String(last ?? '').trim().toLowerCase();
  const co = String(company ?? '').trim().toLowerCase();
  if (!fn && !ln && !co) return '';
  return `name:${fn}|${ln}|${co}`;
}

const dateOnly = (value: unknown): string | null => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const numeric = Number(text);
  if (Number.isFinite(numeric) && numeric > 20000 && numeric < 80000) {
    const ms = Date.UTC(1899, 11, 30) + numeric * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
};

/**
 * Extracts tabular contact rows from a worksheet, automatically skipping any
 * Dashboard Summary preamble rows and stopping before trailing chart sections
 * (e.g. "Monthly Activity").
 */
function extractWorksheetRows(sheet: XLSX.WorkSheet): {
  headers: string[];
  rows: Record<string, any>[];
  headerRowNumber: number;
} {
  const grid = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
  if (!grid.length) return { headers: [], rows: [], headerRowNumber: 1 };

  let headerIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(grid.length, 35);

  for (let r = 0; r < scanLimit; r += 1) {
    const cells = Array.isArray(grid[r]) ? grid[r] : [];
    let score = 0;
    for (const cell of cells) {
      const norm = normaliseHeader(cell);
      if (norm && !SKIP.has(norm) && COLUMN_MAP[norm]) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      headerIdx = r;
      if (score >= 3) break;
    }
  }

  const rawHeaders = (Array.isArray(grid[headerIdx]) ? grid[headerIdx] : []).map((cell, idx) => {
    const clean = String(cell ?? '').replace(/^\uFEFF/, '').trim();
    return clean || `__col_${idx}`;
  });

  const rows: Record<string, any>[] = [];
  for (let r = headerIdx + 1; r < grid.length; r += 1) {
    const cells = Array.isArray(grid[r]) ? grid[r] : [];
    const firstNorm = normaliseHeader(cells[0]);
    const restEmpty = cells.slice(1).every((c) => String(c ?? '').trim() === '');
    if (firstNorm && restEmpty && TRAILING_SECTION_MARKERS.has(firstNorm)) {
      break;
    }
    const obj: Record<string, any> = {};
    let hasAny = false;
    for (let c = 0; c < rawHeaders.length; c += 1) {
      const val = cells[c] ?? '';
      if (String(val).trim() !== '') hasAny = true;
      obj[rawHeaders[c]] = val;
    }
    if (hasAny) {
      obj.__rowNum = r + 1;
      rows.push(obj);
    }
  }

  return { headers: rawHeaders, rows, headerRowNumber: headerIdx + 1 };
}

function buildUserResolver(users: Array<{ id: string; email: string | null; display_name: string | null }>) {
  const byId = new Map<string, string>();
  const byEmail = new Map<string, string>();
  const byLocal = new Map<string, string | null>();
  const byName = new Map<string, string>();
  const byToken = new Map<string, string | null>();
  const byInitials = new Map<string, string | null>();

  const registerUnique = (map: Map<string, string | null>, key: string, id: string) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, id);
    else if (map.get(key) !== id) map.set(key, null);
  };

  for (const u of users) {
    if (!u.id) continue;
    byId.set(u.id.toLowerCase(), u.id);

    const email = String(u.email ?? '').trim().toLowerCase();
    if (email) {
      byEmail.set(email, u.id);
      const local = email.split('@')[0];
      if (local) registerUnique(byLocal, local, u.id);
    }

    const name = String(u.display_name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (name) {
      byName.set(name, u.id);
      const parts = name.split(/[\s-]+/).filter(Boolean);
      for (const part of parts) {
        if (part.length >= 3) registerUnique(byToken, part, u.id);
      }
      if (parts.length >= 2) {
        const initials = parts.map((p) => p[0]).join('');
        registerUnique(byInitials, initials, u.id);
      }
    }
  }

  const resolveSingle = (rawEntry: string): string | null => {
    let cleaned = rawEntry
      .replace(/^\d+;#/, '') // SharePoint lookup "12;#Name"
      .replace(/^i:0#\.[^|]+\|[^|]+\|/i, '') // SharePoint claims login
      .trim();
    if (!cleaned) return null;

    // Extract angle-bracket email if present: "Name <user@domain.com>"
    const bracketMail = cleaned.match(/<([^>\s]+@[^>\s]+)>/);
    if (bracketMail) {
      const m = bracketMail[1].toLowerCase();
      if (byEmail.has(m)) return byEmail.get(m)!;
      const local = m.split('@')[0];
      if (local && byLocal.get(local)) return byLocal.get(local)!;
    }

    // Strip trailing (#id) or (email) annotations
    const parenMail = cleaned.match(/\(([^)\s]+@[^)\s]+)\)/);
    if (parenMail) {
      const m = parenMail[1].toLowerCase();
      if (byEmail.has(m)) return byEmail.get(m)!;
      const local = m.split('@')[0];
      if (local && byLocal.get(local)) return byLocal.get(local)!;
    }

    cleaned = cleaned.replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, '').trim();
    const key = cleaned.toLowerCase().replace(/\s+/g, ' ');
    if (!key) return null;

    if (byId.has(key)) return byId.get(key)!;
    if (byEmail.has(key)) return byEmail.get(key)!;
    if (key.includes('@')) {
      const local = key.split('@')[0];
      if (local && byLocal.get(local)) return byLocal.get(local)!;
    }
    if (byName.has(key)) return byName.get(key)!;

    const aliasLocal = KNOWN_USER_ALIASES[key];
    if (aliasLocal && byLocal.get(aliasLocal)) return byLocal.get(aliasLocal)!;

    if (byLocal.get(key)) return byLocal.get(key)!;
    if (byInitials.get(key)) return byInitials.get(key)!;
    if (byToken.get(key)) return byToken.get(key)!;

    return null;
  };

  return (value: unknown): string[] => {
    const text = String(value ?? '').trim();
    if (!text) return [];
    const tokens = text.split(/[;,/]+/).map((s) => s.trim()).filter(Boolean);
    const out: string[] = [];
    for (const tok of tokens) {
      const id = resolveSingle(tok);
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  };
}

/**
 * POST /api/import — upsert contacts from a KRI Past Registry, SharePoint
 * KRI_Clients export, or KAIROS Dashboard export (.xlsx, .xls, or .csv).
 */
export default methodGuard(['POST'], async (req, res) => {
  const user = await requireSession(req);
  const body = await readJson(req);

  const base64 = String(body.base64 ?? '');
  if (!base64) throw new HttpError(400, 'No file was supplied.');
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length > 25 * 1024 * 1024) throw new HttpError(400, 'That workbook is larger than 25 MB.');

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer' });
  } catch {
    throw new HttpError(400, 'That file could not be read as a workbook (.xlsx, .xls, or .csv).');
  }

  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new HttpError(400, 'The workbook has no sheets.');
  const { headers, rows } = extractWorksheetRows(workbook.Sheets[sheetName]);
  if (!rows.length) throw new HttpError(400, 'The worksheet has no data rows.');

  const fieldMap = new Map<string, string>();
  for (const header of headers) {
    const normalised = normaliseHeader(header);
    if (SKIP.has(normalised)) continue;
    const mapped = COLUMN_MAP[normalised];
    if (mapped) fieldMap.set(header, mapped);
  }
  if (!fieldMap.size) {
    throw new HttpError(
      400,
      'None of the columns could be recognised. Expected headers such as First Name, Last Name, Email, Phone, Company, KCC Contact Person.',
    );
  }

  const allUsers = await raw<{ id: string; email: string | null; display_name: string | null }>(
    `SELECT id, email, display_name FROM users`,
  );
  const resolveUsers = buildUserResolver(allUsers);

  // Existing rows, for dedupe.
  const existing = await raw<any>(
    `SELECT id, email, first_name, last_name, company_name,
            gender, phone, job_title, project_name, kri_stage, linkedin_url,
            instagram_handle, birthday_date, date_registered, industry, notes,
            primary_contact_id, secondary_contact_id, created_by_id
       FROM clients`,
  );
  const byKey = new Map<string, any>();
  for (const row of existing) {
    const key = matchKey(row.email, row.first_name, row.last_name, row.company_name);
    if (key) byKey.set(key, row);
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const rowNum = Number(row.__rowNum || index + 2);
    const record: Record<string, any> = {};
    for (const [header, field] of fieldMap.entries()) {
      const value = String(row[header] ?? '').trim();
      if (value && value !== '0') record[field] = value;
    }

    if (record._title && !record.first_name && !record.last_name) {
      const parts = String(record._title ?? '').split(/\s+/).filter(Boolean);
      if (parts.length) {
        record.first_name = parts[0];
        record.last_name = parts.slice(1).join(' ');
      }
    }
    delete record._title;

    const primaryMatches = resolveUsers(record._primary_contact);
    const secondaryMatches = resolveUsers(record._secondary_contact);
    const creatorMatches = resolveUsers(record._created_by);
    delete record._primary_contact;
    delete record._secondary_contact;
    delete record._created_by;

    const resolvedPrimaryId = primaryMatches[0] || creatorMatches[0] || null;
    const resolvedSecondaryId = secondaryMatches[0] || primaryMatches[1] || null;
    const resolvedCreatorId = creatorMatches[0] || primaryMatches[0] || null;

    if (record.kri_stage) {
      const matched = VALID_STAGES.find((stage) => stage.toLowerCase() === String(record.kri_stage).toLowerCase());
      record.kri_stage = matched || 'Knowledge';
    }
    if (record.phone && /^[\d.]+e\+?\d+$/i.test(String(record.phone))) {
      record.phone = String(Math.round(Number(record.phone)));
    }
    if (record.birthday_date) {
      record.birthday_date = dateOnly(record.birthday_date);
    }
    if (record.date_registered) {
      record.date_registered = dateOnly(record.date_registered);
    }
    if (record.business_arms) {
      record.business_arms = String(record.business_arms)
        .split(/[;,]/)
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const found = ARMS.find((arm) => arm.toLowerCase() === entry.toLowerCase());
          return found || entry;
        });
    }

    if (!record.first_name && !record.last_name && !record.email && !record.company_name) {
      skipped += 1;
      continue;
    }

    const key = matchKey(record.email, record.first_name, record.last_name, record.company_name);
    const target = key ? byKey.get(key) : undefined;

    try {
      if (target) {
        const assignments: string[] = [];
        const values: any[] = [];
        for (const [field, value] of Object.entries(record)) {
          const current = target[field];
          const empty =
            current === null ||
            current === undefined ||
            current === '' ||
            current === 'Required Info' ||
            (Array.isArray(current) && current.length === 0);
          if (value && empty) {
            if (field === 'business_arms') {
              values.push(toPgArray(value));
              assignments.push(`${field} = $${values.length}::text[]`);
            } else {
              values.push(value);
              assignments.push(`${field} = $${values.length}`);
            }
          }
        }
        if (resolvedPrimaryId && (!target.primary_contact_id || target.primary_contact_id === user.id)) {
          values.push(resolvedPrimaryId);
          assignments.push(`primary_contact_id = $${values.length}`);
        }
        if (resolvedSecondaryId && !target.secondary_contact_id) {
          values.push(resolvedSecondaryId);
          assignments.push(`secondary_contact_id = $${values.length}`);
        }
        if (resolvedCreatorId && (!target.created_by_id || target.created_by_id === user.id)) {
          values.push(resolvedCreatorId);
          assignments.push(`created_by_id = $${values.length}`);
        }
        if (assignments.length) {
          values.push(target.id);
          await raw(`UPDATE clients SET ${assignments.join(', ')}, updated_at = now() WHERE id = $${values.length}`, values);
        }
        updated += 1;
      } else {
        const regDate = record.date_registered || new Date().toISOString().slice(0, 10);
        const values: any[] = [
          String(record.first_name ?? '').trim(),
          String(record.last_name ?? '').trim(),
          record.gender ?? null,
          record.email ?? null,
          record.phone ?? null,
          record.company_name ?? null,
          toPgArray(record.business_arms),
          record.job_title ?? null,
          record.project_name ?? null,
          record.kri_stage ?? 'Knowledge',
          record.linkedin_url ?? null,
          record.instagram_handle ?? null,
          record.birthday_date ?? null,
          regDate,
          record.industry ?? null,
          record.notes ?? null,
          resolvedPrimaryId || user.id,
          resolvedSecondaryId || null,
          resolvedCreatorId || user.id,
        ];
        const inserted = await rawOne<any>(
          `INSERT INTO clients (
              first_name, last_name, gender, email, phone, company_name, business_arms,
              job_title, project_name, kri_stage, linkedin_url, instagram_handle,
              birthday_date, date_registered, industry, notes,
              primary_contact_id, secondary_contact_id, created_by_id
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           RETURNING *`,
          values,
        );
        if (key) byKey.set(key, inserted);
        created += 1;
      }
    } catch (error) {
      errors.push(`Row ${rowNum}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Refresh canonical registries from whatever was imported.
  await raw(
    `INSERT INTO companies (company_key, company_name, canonical_name, status)
     SELECT DISTINCT lower(company_name), company_name, company_name, 'Active'
       FROM clients
      WHERE COALESCE(company_name,'') <> ''
     ON CONFLICT (company_key) DO NOTHING`,
  );
  await raw(
    `UPDATE companies co SET contact_count = COALESCE(
        (SELECT count(*) FROM clients c WHERE lower(c.company_name) = co.company_key), 0)`,
  );
  try {
    await raw(
      `INSERT INTO projects (project_key, project_name, status)
       SELECT DISTINCT lower(project_name), project_name, 'Active'
         FROM clients
        WHERE COALESCE(project_name,'') <> ''
       ON CONFLICT (project_key) DO NOTHING`,
    );
    await raw(
      `INSERT INTO job_titles (job_title_key, job_title_name, status)
       SELECT DISTINCT lower(job_title), job_title, 'Active'
         FROM clients
        WHERE COALESCE(job_title,'') <> ''
       ON CONFLICT (job_title_key) DO NOTHING`,
    );
  } catch {
    // Optional lookup tables; safe to skip if absent.
  }

  return sendJson(res, 200, {
    created,
    updated,
    skipped,
    errors: errors.slice(0, 100),
    totalErrors: errors.length,
    adminMode: canSeeEverything(user),
  });
});

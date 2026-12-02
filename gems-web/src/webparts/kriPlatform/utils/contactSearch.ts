import { IClient } from '../services/graphApi';
import { GemsInteractionRecord } from '../services/gemsApi';
import { normalizeGemsAgency } from './gemsScope';
import { normalizeLookupText } from './lookupHelpers';

export interface ContactOptionItem {
  client: IClient;
  id: string;
  label: string;
  companyDisplay: string;
  agencyCode: string;
  groupLabel: string;
  isRecent: boolean;
  lastCategory?: string;
  lastInteractionDays?: number | null;
  searchText: string;
}

export function getContactDisplayName(client: Partial<IClient> | null | undefined): string {
  if (!client) return '';
  const full = `${client.FirstName || ''} ${client.LastName || ''}`.trim();
  return full || client.Title || client.CompanyName || `Contact ${client.ID || ''}`.trim();
}

export function getContactCompanyGroup(client: Partial<IClient> | null | undefined): string {
  const company = normalizeLookupText(client?.CompanyName);
  const agency = normalizeGemsAgency(company);
  if (agency && company && agency.toLowerCase() !== company.toLowerCase()) {
    return `${agency} — ${company}`;
  }
  return company || agency || 'Other / Unassigned';
}

export function buildStakeholderSearchBlob(
  client: Partial<IClient>,
  extraTerms: string[] = [],
): string {
  const company = normalizeLookupText(client.CompanyName);
  const agency = normalizeGemsAgency(company);
  return [
    client.FirstName,
    client.LastName,
    client.Title,
    company,
    agency,
    client.JobTitle,
    client.Email,
    client.Phone,
    client.ProjectName,
    client.KRIStage,
    ...extraTerms,
  ]
    .map((v) => normalizeLookupText(v).toLowerCase())
    .filter(Boolean)
    .join(' ');
}

/**
 * Multi-token order-independent search: every whitespace-separated word in `query`
 * must appear somewhere across the contact's name, company, canonical agency, title, or email.
 */
export function matchesStakeholderQuery(
  client: Partial<IClient>,
  query: string,
  extraTerms: string[] = [],
): boolean {
  const normalized = normalizeLookupText(query).toLowerCase();
  if (!normalized) return true;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const blob = buildStakeholderSearchBlob(client, extraTerms);
  return tokens.every((token) => blob.includes(token));
}

export function formatRelativeDays(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days)) return '';
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? '1mo ago' : `${months}mo ago`;
}

/**
 * Builds enriched, grouped contact options for the Log Interaction picker:
 * - Up to `maxRecent` contacts recently logged by the signed-in user appear first
 *   under "Recent (Logged by you)" when browsing without a search query.
 * - All contacts are grouped alphabetically by Company / Agency, then Name A-Z.
 */
export function buildContactPickerOptions(params: {
  clients: IClient[];
  userInteractions: GemsInteractionRecord[];
  allInteractions?: GemsInteractionRecord[];
  isSearching: boolean;
  maxRecent?: number;
}): ContactOptionItem[] {
  const {
    clients,
    userInteractions,
    allInteractions = userInteractions,
    isSearching,
    maxRecent = 5,
  } = params;

  // Latest interaction metadata per client (across visible/all interactions for category badge)
  const latestByClient = new Map<string, { category: string; loggedAtMs: number }>();
  allInteractions.forEach((item) => {
    const cid = String(item.ClientID || '').trim();
    if (!cid) return;
    const ms = item.LoggedAt ? new Date(item.LoggedAt).getTime() : 0;
    const prev = latestByClient.get(cid);
    if (!prev || ms > prev.loggedAtMs) {
      latestByClient.set(cid, {
        category: item.FinalClassification || item.Category || '',
        loggedAtMs: Number.isFinite(ms) ? ms : 0,
      });
    }
  });

  // Recent client IDs strictly from the signed-in user's own interactions
  const sortedUserInteractions = [...userInteractions].sort((a, b) => {
    const ta = a.LoggedAt ? new Date(a.LoggedAt).getTime() : 0;
    const tb = b.LoggedAt ? new Date(b.LoggedAt).getTime() : 0;
    return tb - ta;
  });

  const recentRank = new Map<string, number>();
  for (const item of sortedUserInteractions) {
    const cid = String(item.ClientID || '').trim();
    if (!cid || recentRank.has(cid)) continue;
    recentRank.set(cid, recentRank.size);
    if (recentRank.size >= maxRecent) break;
  }

  const now = Date.now();
  const baseItems: ContactOptionItem[] = clients.map((client) => {
    const id = String(client.ID);
    const label = getContactDisplayName(client);
    const companyDisplay = normalizeLookupText(client.CompanyName) || 'Unassigned';
    const agencyCode = normalizeGemsAgency(companyDisplay);
    const companyGroup = getContactCompanyGroup(client);
    const latest = latestByClient.get(id);
    const lastInteractionDays =
      latest && latest.loggedAtMs > 0
        ? Math.max(0, Math.round((now - latest.loggedAtMs) / 86400000))
        : null;
    const isRecent = !isSearching && recentRank.has(id);

    return {
      client,
      id,
      label,
      companyDisplay,
      agencyCode,
      groupLabel: isRecent ? 'Recent (Logged by you)' : companyGroup,
      isRecent,
      lastCategory: latest?.category || undefined,
      lastInteractionDays,
      searchText: buildStakeholderSearchBlob(client, latest?.category ? [latest.category] : []),
    };
  });

  baseItems.sort((a, b) => {
    if (a.isRecent !== b.isRecent) return a.isRecent ? -1 : 1;
    if (a.isRecent && b.isRecent) {
      return (recentRank.get(a.id) ?? 99) - (recentRank.get(b.id) ?? 99);
    }
    const groupCmp = a.groupLabel.localeCompare(b.groupLabel, undefined, { sensitivity: 'base' });
    if (groupCmp !== 0) return groupCmp;
    return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
  });

  return baseItems;
}

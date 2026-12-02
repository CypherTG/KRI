import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  InputAdornment,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { KriContext } from '../../../../types/kri';
import {
  getAutomations,
  getClients,
  getComms,
  getKRIUsers,
  IAutomation,
  IClient,
  IKRIUser,
} from '../../services/graphApi';
import {
  GEMS_CATEGORY_POINTS,
  GemsActionRecord,
  GemsInteractionRecord,
  getActionRecords,
  getGemsInteractions,
  getGemsInteractionsByClient,
  getGemsInteractionsByCompany,
  logGemsInteraction,
} from '../../services/gemsApi';
import { getDaysUntilLocal, parseLocalDate } from '../../utils/gemsSchedule';
import { normalizeLookupKey, normalizeLookupText, userDisplayName } from '../../utils/lookupHelpers';
import {
  agencyMatchesTarget,
  filterGemsEligibleClients,
  GEMS_AGENCY_OPTIONS,
  getUserUpdatedClientIds,
  isContactUpdatedByCurrentUser,
  isGemsEligibleInteraction,
  isInteractionUploadedByCurrentUser,
  normalizeGemsAgency,
} from '../../utils/gemsScope';
import { useGemsViewMode } from '../../utils/gemsRbac';
import { useStore } from '../../store/useStore';
import { useNavigate } from 'react-router-dom';
import SearchIcon from '@mui/icons-material/Search';
import OperationalQueue from '../shared/OperationalQueue';
import { buildAutomationOperationalItems, OperationalItem } from '../../utils/operations';
import {
  buildContactPickerOptions,
  ContactOptionItem,
  formatRelativeDays,
} from '../../utils/contactSearch';

type Category = keyof typeof GEMS_CATEGORY_POINTS;
type BusinessArm = 'INTERKONSTRUCT' | 'KCC' | 'PMT7' | 'NGNEERED PROJECTS';

const CATEGORY_COPY: Array<{ value: Category; label: string; role: string; influence: number; headline: string; description: string }> = [
  { value: 'Crown Jewel', label: 'Crown Jewel', role: 'Approver', influence: 90, headline: 'Final Authority / High Influence', description: 'Final decision-makers responsible for approvals, permits, and authorizations. They hold the ultimate authority to approve or reject proposals and initiatives.' },
  { value: 'Pearl', label: 'Pearl', role: 'Recommender', influence: 75, headline: 'Technical Input / Medium-High Influence', description: 'Provide technical input and shape decisions before final approval. They influence the direction and quality of proposals through expert recommendations.' },
  { value: 'Coral', label: 'Coral', role: 'Connector', influence: 60, headline: 'Network Access / Medium Influence', description: 'Facilitate introductions and provide access to key stakeholders. They bridge gaps between diverse groups and enable communication channels. They also aid with Certifications and Permits.' },
  { value: 'Ruby', label: 'Ruby', role: 'Informant', influence: 45, headline: 'Intelligence / Low-Medium Influence', description: 'Provide insights, updates, and early information on processes and requirements. They are valuable sources of intelligence and market knowledge.' },
];

const INTERACTION_TYPES = ['Physical Meeting', 'Virtual Meeting', 'Email'] as const;
const BUSINESS_ARMS: BusinessArm[] = ['INTERKONSTRUCT', 'KCC', 'PMT7', 'NGNEERED PROJECTS'];
const AGENCIES = GEMS_AGENCY_OPTIONS;
const REVIEW_STATUSES = ['Submitted', 'Pending Review', 'Validated', 'Rejected'];
const MONTHLY_TARGET = 100;

const AGENCY_TARGETS: Record<BusinessArm, Array<{ agency: string; target: number }>> = {
  INTERKONSTRUCT: [
    { agency: 'NUPRC', target: 15 },
    { agency: 'NUIMS', target: 25 },
    { agency: 'NCDMB', target: 20 },
    { agency: 'NEPL/NNPC', target: 15 },
    { agency: 'NIMASA', target: 25 },
  ],
  KCC: [
    { agency: 'NUPRC', target: 15 },
    { agency: 'NUIMS', target: 40 },
    { agency: 'NCDMB', target: 20 },
    { agency: 'NEPL/NNPC', target: 15 },
    { agency: 'NMDPRA', target: 10 },
  ],
  PMT7: [
    { agency: 'NUPRC', target: 20 },
    { agency: 'NUIMS', target: 30 },
    { agency: 'NCDMB', target: 20 },
    { agency: 'NEPL/NNPC', target: 15 },
    { agency: 'ENSERV', target: 15 },
  ],
  'NGNEERED PROJECTS': [
    { agency: 'NUPRC', target: 20 },
    { agency: 'NUIMS', target: 30 },
    { agency: 'NCDMB', target: 20 },
    { agency: 'NEPL/NNPC', target: 15 },
    { agency: 'NMDPRA', target: 15 },
  ],
};

const ROADMAP = [
  {
    step: '01',
    phase: 'Phase 1 · Foundation',
    period: 'May 2026',
    status: 'Active',
    pathway: 'KRI: Knowledge → Ruby (45% Influence)',
    accent: '#0F7B6C',
    bgTint: '#F0FDF9',
    borderTint: '#99F6E4',
    title: 'Stakeholder Identification',
    summary: 'Build the government stakeholder baseline in KAIROS and launch initial agency outreach.',
    milestones: [
      'Complete verified agency stakeholder registry in KAIROS',
      'Assign a dedicated KCC relationship owner per contact',
      'Initiate first-wave introductory meetings across agencies',
    ],
  },
  {
    step: '02',
    phase: 'Phase 2 · Expansion',
    period: 'June 2026',
    status: 'Planned',
    pathway: 'KRI: Rapport → Coral & Pearl (60%–75% Influence)',
    accent: '#2563EB',
    bgTint: '#F8FAFC',
    borderTint: '#DBEAFE',
    title: 'Pearl Advocates',
    summary: 'Convert initial contacts into active Connectors (Coral, 3 pts) and Recommenders (Pearl, 5 pts).',
    milestones: [
      'Secure at least 3 Pearl advocates per monitored agency',
      'Generate +10 warm stakeholder introductions via Corals',
      'Achieve 100 monthly points (+20 points per agency)',
    ],
  },
  {
    step: '03',
    phase: 'Phase 3 · Decision Access',
    period: 'Q3 2026',
    status: 'Planned',
    pathway: 'KRI: Rapport/Intimacy → Crown Jewel (90% Influence)',
    accent: '#7C3AED',
    bgTint: '#F8FAFC',
    borderTint: '#EDE9FE',
    title: 'Crown Jewel Access',
    summary: 'Reach final decision-makers and permit/contract approvers across priority regulators.',
    milestones: [
      'Confirm direct Crown Jewel access in at least 3 of 5 agencies',
      'Establish 3 new strategic institutional partnerships',
      'Sustain 100-point Relationship Influence Index (RII) target',
    ],
  },
  {
    step: '04',
    phase: 'Phase 4 · Institutionalisation',
    period: 'Q4 2026',
    status: 'Planned',
    pathway: 'KRI: Intimacy → Full Target Conversion',
    accent: '#D97706',
    bgTint: '#F8FAFC',
    borderTint: '#FEF3C7',
    title: 'Full Conversion',
    summary: 'Lock in long-term strategic relationships, close priority approvals, and complete annual review.',
    milestones: [
      'Advance 10+ key stakeholders into the Intimacy (I) stage',
      'Achieve 100% of annual entity & agency point allocations',
      'Complete executive BAM annual performance & bonus review',
    ],
  },
];

type CompanyScope = {
  key: string;
  name: string;
};

type Props = {
  context: KriContext;
  title: string;
  description: string;
  fixedClient?: IClient | null;
  companyScope?: CompanyScope | null;
  availableClients?: IClient[];
  initialInteractions?: GemsInteractionRecord[];
  initialActions?: GemsActionRecord[];
  initialAutomations?: IAutomation[];
  initialUsers?: IKRIUser[];
  showLeaderboard?: boolean;
  hideLogForm?: boolean;
  showEntityDashboards?: boolean;
};

function clientLabel(client: Partial<IClient> | null | undefined): string {
  if (!client) return '';
  const name = `${client.FirstName || ''} ${client.LastName || ''}`.trim();
  return name || client.Title || client.CompanyName || `Contact ${client.ID || ''}`.trim();
}

function formatDate(value: string): string {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function reportingMonth(value = new Date()): string {
  return value.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function weekStartIso(value = new Date()): string {
  const date = new Date(value);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

function currentMonthMatches(value: string): boolean {
  if (!value) return false;
  const parsed = new Date(value);
  const now = new Date();
  return parsed.getMonth() === now.getMonth() && parsed.getFullYear() === now.getFullYear();
}

function getCategoryMeta(category: string) {
  return CATEGORY_COPY.find((item) => item.value === category) || CATEGORY_COPY[CATEGORY_COPY.length - 1];
}

function dashboardRows(interactions: GemsInteractionRecord[], arm: BusinessArm) {
  const targets = AGENCY_TARGETS[arm];
  const monthRows = interactions.filter(
    (item) => item.BusinessArm === arm && currentMonthMatches(item.LoggedAt),
  );

  const byOrg = new Map<
    string,
    { agency: string; target: number; points: number; clientIds: Set<string> }
  >();

  // Seed configured target agencies so baseline targets remain visible when 0 logged
  targets.forEach((t) => {
    byOrg.set(t.agency.toLowerCase(), {
      agency: t.agency,
      target: t.target,
      points: 0,
      clientIds: new Set<string>(),
    });
  });

  // Aggregate ALL interactions for this entity & month by company/agency
  monthRows.forEach((item) => {
    const rawOrg = String(item.Agency || item.CompanyName || '').trim() || 'General';
    const matchedTarget = targets.find((t) => agencyMatchesTarget(rawOrg, t.agency));
    const displayOrg = matchedTarget
      ? matchedTarget.agency
      : normalizeGemsAgency(rawOrg) || rawOrg;
    const key = displayOrg.toLowerCase();

    const existing = byOrg.get(key) || {
      agency: displayOrg,
      target: matchedTarget?.target ?? 20,
      points: 0,
      clientIds: new Set<string>(),
    };
    existing.points += Number(item.Points || 0);
    if (item.ClientID) existing.clientIds.add(String(item.ClientID));
    byOrg.set(key, existing);
  });

  return Array.from(byOrg.values())
    .map((entry) => ({
      agency: entry.agency,
      target: entry.target,
      points: entry.points,
      contacts: entry.clientIds.size,
      pct: entry.target > 0 ? Math.min((entry.points / entry.target) * 100, 100) : 0,
    }))
    .sort(
      (a, b) =>
        b.points - a.points
        || b.contacts - a.contacts
        || b.target - a.target
        || a.agency.localeCompare(b.agency),
    )
    .slice(0, 5);
}

function currentUserMatches(context: KriContext, user: IKRIUser): boolean {
  const haystack = [
    user.Title,
    user.UserAccount?.Email,
    user.UserAccount?.LoginName,
    user.UserAccount?.Title,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const tokens = [
    context.pageContext.user.displayName,
    context.pageContext.user.email,
    context.pageContext.user.loginName,
    context.pageContext.user.email?.split('@')[0],
  ]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  return tokens.some((token) => haystack.includes(token));
}

function scoreByUser(interactions: GemsInteractionRecord[]) {
  const byUser = new Map<string, { points: number; count: number; latest: GemsInteractionRecord | null }>();
  interactions.forEach((interaction) => {
    const key = interaction.TargetUser || interaction.TargetUserId || 'Unassigned';
    const current = byUser.get(key) || { points: 0, count: 0, latest: null };
    current.points += Number(interaction.Points || 0);
    current.count += 1;
    if (!current.latest || new Date(interaction.LoggedAt).getTime() > new Date(current.latest.LoggedAt).getTime()) {
      current.latest = interaction;
    }
    byUser.set(key, current);
  });
  return Array.from(byUser.entries())
    .map(([name, value]) => ({ name, ...value }))
    .sort((left, right) => right.points - left.points || right.count - left.count || left.name.localeCompare(right.name));
}

function categoryTotals(interactions: GemsInteractionRecord[]) {
  return CATEGORY_COPY.map((category) => ({
    ...category,
    count: interactions.filter((interaction) => interaction.Category === category.value).length,
    points: interactions
      .filter((interaction) => interaction.Category === category.value)
      .reduce((sum, interaction) => sum + Number(interaction.Points || 0), 0),
  }));
}

export default function GemsInteractionWorkspace({
  context,
  title,
  description,
  fixedClient = null,
  companyScope = null,
  availableClients,
  initialInteractions,
  initialActions,
  initialAutomations,
  initialUsers,
  showLeaderboard = true,
  hideLogForm = false,
  showEntityDashboards = true,
}: Props) {
  const navigate = useNavigate();
  const { effectiveIsAdmin } = useGemsViewMode(context);
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const [clients, setClients] = useState<IClient[]>([]);
  const [users, setUsers] = useState<IKRIUser[]>([]);
  const [interactions, setInteractions] = useState<GemsInteractionRecord[]>([]);
  const [actions, setActions] = useState<GemsActionRecord[]>(initialActions || []);
  const [comms, setComms] = useState<any[]>([]);
  const [automations, setAutomations] = useState<IAutomation[]>([]);
  const currentUserName =
    context.pageContext.user.displayName
    || context.pageContext.user.email
    || context.pageContext.user.loginName
    || 'Current User';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [contactQuery, setContactQuery] = useState('');
  const [form, setForm] = useState({
    clientId: fixedClient?.ID || '',
    targetUserId: currentUserName,
    businessArm: 'KCC' as BusinessArm,
    agency: '',
    interactionType: 'Physical Meeting',
    category: 'Ruby' as Category,
    reviewStatus: 'Pending Review',
    notes: '',
    executiveInvolvementRequested: false,
    followUpRequired: false,
    followUpDate: '',
  });

  const scopedClients = useMemo(() => {
    const source = availableClients && availableClients.length > 0 ? availableClients : clients;
    if (fixedClient) return [fixedClient];
    const eligible = filterGemsEligibleClients(source);
    if (!companyScope) return eligible;
    return eligible.filter((client) => normalizeLookupKey(client.CompanyName) === normalizeLookupKey(companyScope.name || companyScope.key));
  }, [availableClients, clients, fixedClient, companyScope]);

  const selectedClient = useMemo(
    () => scopedClients.find((client) => String(client.ID) === String(form.clientId)) || fixedClient || null,
    [fixedClient, form.clientId, scopedClients],
  );

  const agencyOptions = useMemo(() => {
    const set = new Set<string>(AGENCIES);
    scopedClients.forEach((c) => {
      const resolved = normalizeGemsAgency(c.CompanyName || '');
      if (resolved) set.add(resolved);
      if (c.CompanyName?.trim()) set.add(c.CompanyName.trim());
    });
    return Array.from(set);
  }, [scopedClients]);

  useEffect(() => {
    const agency = normalizeGemsAgency(selectedClient?.CompanyName || '') || selectedClient?.CompanyName || '';
    if (!agency) return;
    setForm((current) => ({ ...current, agency }));
  }, [selectedClient?.ID, selectedClient?.CompanyName]);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      // The people directory is the shared `users` table. The original fell back
      // to harvesting the SharePoint site-user directory when this came back
      // empty; here that fallback is removed, because the accounts already exist
      // and re-harvesting them would only reintroduce a second source of truth.
      const [resolvedClients, resolvedUsers, resolvedInteractions, resolvedActions, resolvedAutomations, resolvedComms] = await Promise.all([
        availableClients !== undefined
          ? Promise.resolve(filterGemsEligibleClients(availableClients))
          : getClients(context).then(filterGemsEligibleClients).catch(() => [] as IClient[]),
        initialUsers !== undefined
          ? Promise.resolve(initialUsers)
          : getKRIUsers(context).catch(() => [] as IKRIUser[]),
        initialInteractions !== undefined
          ? Promise.resolve(initialInteractions)
          : fixedClient
            ? getGemsInteractionsByClient(context, fixedClient.ID)
            : companyScope
              ? getGemsInteractionsByCompany(context, companyScope.key)
              : getGemsInteractions(context),
        initialActions !== undefined
          ? Promise.resolve(initialActions)
          : getActionRecords(context).catch(() => [] as GemsActionRecord[]),
        initialAutomations !== undefined
          ? Promise.resolve(initialAutomations)
          : effectiveIsAdmin
            ? getAutomations(context).catch(() => [] as IAutomation[])
            : Promise.resolve([] as IAutomation[]),
        effectiveIsAdmin
          ? Promise.resolve([] as any[])
          : getComms(context).catch(() => [] as any[]),
      ]);

      setClients(resolvedClients);
      setUsers(resolvedUsers);
      setInteractions(resolvedInteractions.filter(isGemsEligibleInteraction));
      setActions(resolvedActions);
      setAutomations(resolvedAutomations);
      setComms(resolvedComms);
      setForm((current) => ({
        ...current,
        clientId: fixedClient?.ID || current.clientId || '',
        targetUserId: current.targetUserId || currentUserName,
      }));
    } catch (err: any) {
      setError(err?.message || 'Failed to load the GEMS workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [availableClients, companyScope?.key, context, fixedClient?.ID]);

  const leaderboard = useMemo(() => scoreByUser(interactions), [interactions]);
  const totals = useMemo(() => categoryTotals(interactions), [interactions]);
  const totalPoints = interactions.reduce((sum, item) => sum + Number(item.Points || 0), 0);
  const uniqueContacts = new Set(interactions.map((item) => item.ClientID).filter(Boolean)).size;
  const uniqueUsers = new Set(interactions.map((item) => item.TargetUserId || item.TargetUser).filter(Boolean)).size;
  const hundredPointUsers = leaderboard.filter((row) => row.points >= 100).length;
  const monthInteractions = interactions.filter((item) => currentMonthMatches(item.LoggedAt));
  const monthPoints = monthInteractions.reduce((sum, item) => sum + Number(item.Points || 0), 0);
  const monthProgress = Math.min((monthPoints / MONTHLY_TARGET) * 100, 100);
  const selectedMeta = getCategoryMeta(form.category);
  const selectedCompanyMonthPoints = selectedClient
    ? monthInteractions
      .filter((item) => normalizeLookupKey(item.CompanyName || item.CompanyKey) === normalizeLookupKey(selectedClient.CompanyName))
      .reduce((sum, item) => sum + Number(item.Points || 0), 0)
    : 0;
  const executiveThresholdMet = selectedCompanyMonthPoints >= 20;
  const personalInteractions = useMemo(
    () => interactions.filter((item) => isInteractionUploadedByCurrentUser(item, context, currentUserProfile)),
    [interactions, context, currentUserProfile],
  );

  const contactOptions = useMemo(
    () =>
      buildContactPickerOptions({
        clients: scopedClients,
        userInteractions: personalInteractions,
        allInteractions: interactions,
        isSearching: Boolean(contactQuery.trim()),
        maxRecent: 5,
      }),
    [scopedClients, personalInteractions, interactions, contactQuery],
  );

  const selectedContactOption = useMemo(
    () => contactOptions.find((opt) => opt.id === String(form.clientId)) || null,
    [contactOptions, form.clientId],
  );

  const visibleInteractions = useMemo(
    () =>
      effectiveIsAdmin
        ? interactions
        : interactions.filter((item) => isInteractionUploadedByCurrentUser(item, context, currentUserProfile)),
    [effectiveIsAdmin, interactions, context, currentUserProfile],
  );

  const userUpdatedClientIds = useMemo(
    () => (effectiveIsAdmin ? new Set<string>() : getUserUpdatedClientIds(interactions, comms, context, currentUserProfile)),
    [effectiveIsAdmin, interactions, comms, context, currentUserProfile],
  );

  const operationalItems = useMemo(() => {
    const closedInteractionFollowUpIds = new Set(
      actions
        .filter((a) => a.Source === 'Interaction' && a.SourceId && (a.Status === 'Completed' || a.Status === 'Cancelled'))
        .map((a) => String(a.SourceId)),
    );

    const interactionItems = visibleInteractions
      .filter((item) => Boolean(item.FollowUpRequired || item.FollowUpDate))
      .filter((item) => !closedInteractionFollowUpIds.has(String(item.ID)))
      .map((item) => {
        const due = parseLocalDate(item.FollowUpDate);
        const days = getDaysUntilLocal(item.FollowUpDate);
        const priority: OperationalItem['priority'] = days !== null && days < 0 ? 'high' : days !== null && days <= 7 ? 'medium' : 'low';
        const accent = priority === 'high' ? '#F44336' : priority === 'medium' ? '#FF9800' : '#477BFF';
        const client = clients.find((entry) => String(entry.ID) === String(item.ClientID));
        return {
          id: `interaction-${item.ID}`,
          source: 'interaction' as const,
          title: item.ClientName || item.Title || 'Follow-up',
          subtitle: [client ? `${client.FirstName || ''} ${client.LastName || ''}`.trim() || client.CompanyName : item.CompanyName || 'Stakeholder', item.Agency || item.BusinessArm || '', item.Notes || item.Justification || ''].filter(Boolean).join(' - '),
          dueDate: due ? due.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '',
          clientId: String(item.ClientID || ''),
          clientName: item.ClientName || '',
          companyName: item.CompanyName || client?.CompanyName || '',
          priority,
          statusLabel: days === null ? 'No due date' : days < 0 ? `Overdue by ${Math.abs(days)}d` : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days}d`,
          route: item.ClientID ? `/gems/stakeholders/${item.ClientID}` : undefined,
          accent,
        };
      });

    const autoItems = effectiveIsAdmin
      ? buildAutomationOperationalItems(automations, scopedClients)
          .filter((item) => !item.clientId || scopedClients.some((sc) => String(sc.ID) === item.clientId))
          .filter((item) => item.priority === 'high' || item.priority === 'medium')
      : [];

    return [...interactionItems, ...autoItems]
      .sort((left, right) => {
        const order = { high: 0, medium: 1, low: 2 };
        return (order[left.priority] ?? 2) - (order[right.priority] ?? 2);
      })
      .slice(0, 6);
  }, [visibleInteractions, actions, clients, automations, scopedClients, effectiveIsAdmin]);

  const entityDashboards = BUSINESS_ARMS.map((arm) => {
    const rows = dashboardRows(interactions, arm);
    const armMonthInteractions = interactions.filter(
      (item) => item.BusinessArm === arm && currentMonthMatches(item.LoggedAt),
    );
    const current = armMonthInteractions.reduce((sum, row) => sum + Number(row.Points || 0), 0);
    const contacts = new Set(armMonthInteractions.map((row) => row.ClientID).filter(Boolean)).size;
    return {
      arm,
      rows,
      current,
      contacts,
      pct: monthPoints > 0 ? Math.min((current / monthPoints) * 100, 100) : 0,
    };
  });

  const handleSave = async () => {
    const resolvedClient = selectedClient || scopedClients.find((client) => String(client.ID) === String(form.clientId)) || clients.find((client) => String(client.ID) === String(form.clientId)) || fixedClient || null;
    if (!resolvedClient) {
      setError('Select a synced stakeholder from the registry.');
      return;
    }
    if (!form.businessArm) {
      setError('Select the entity whose 100-point monthly target should receive this submission.');
      return;
    }
    if (!form.agency.trim()) {
      setError('Select or enter the agency for reporting.');
      return;
    }
    if (!form.notes.trim()) {
      setError('Meeting notes are required because they justify the category.');
      return;
    }

    const matchedUser = users.find((entry) => currentUserMatches(context, entry));

    const resolvedTargetUserName = matchedUser
      ? userDisplayName(matchedUser)
      : currentUserName;
    const resolvedTargetUserId = matchedUser
      ? String(matchedUser.ID)
      : String(context.pageContext.user.id || '');

    setSaving(true);
    setError('');
    try {
      const saved = await logGemsInteraction(context, {
        clientId: resolvedClient.ID,
        clientName: clientLabel(resolvedClient),
        companyKey: normalizeLookupKey(resolvedClient.CompanyName),
        companyName: normalizeLookupText(resolvedClient.CompanyName),
        agency: normalizeGemsAgency(form.agency.trim()) || form.agency.trim(),
        businessArm: form.businessArm,
        targetUser: resolvedTargetUserName,
        targetUserId: resolvedTargetUserId,
        interactionType: form.interactionType,
        category: form.category,
        finalClassification: form.category,
        influencePercent: selectedMeta.influence,
        notes: form.notes.trim(),
        justification: form.notes.trim(),
        reviewStatus: 'Pending Review',
        weekStart: weekStartIso(),
        reportingMonth: reportingMonth(),
        loggedBy: context.pageContext.user.displayName || context.pageContext.user.email || context.pageContext.user.loginName || '',
        kriClassification: resolvedClient.KRIStage || '',
        executiveInvolvementRequested: form.executiveInvolvementRequested,
        executiveMonthlyPointsAtLog: selectedCompanyMonthPoints,
        followUpRequired: form.followUpRequired,
        followUpDate: form.followUpDate,
      });

      setInteractions((current) => [saved, ...current]);
      setSuccessMessage(`Interaction logged for ${clientLabel(resolvedClient)} (${form.category}).`);
      setForm((current) => ({
        ...current,
        clientId: fixedClient?.ID || current.clientId,
        agency: '',
        interactionType: 'Physical Meeting',
        category: 'Ruby',
        reviewStatus: 'Pending Review',
        notes: '',
        executiveInvolvementRequested: false,
        followUpRequired: false,
        followUpDate: '',
      }));
    } catch (err: any) {
      setError(err?.message || 'Failed to save the GEMS interaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
        <Stack spacing={1.5}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: '1.15rem', color: '#1A1D23' }}>{title}</Typography>
              <Typography sx={{ color: '#6B7280', mt: 0.5, maxWidth: 760 }}>{description}</Typography>
            </Box>
            <Stack direction="row" spacing={1} flexWrap="wrap">
              <Chip label={`${totalPoints} total points`} sx={{ background: 'rgba(71,123,255,0.10)', color: '#477BFF', fontWeight: 700 }} />
              <Chip label={`${monthPoints}/100 this month (${Math.round(monthProgress)}%)`} sx={{ background: 'rgba(15,123,108,0.10)', color: '#0F7B6C', fontWeight: 700 }} />
              <Chip label={`${interactions.length} interactions`} sx={{ background: 'rgba(0,191,165,0.10)', color: '#00BFA5', fontWeight: 700 }} />
              <Chip label={`${uniqueContacts} contacts`} sx={{ background: 'rgba(255,112,67,0.10)', color: '#FF7043', fontWeight: 700 }} />
              <Chip label={`${showLeaderboard ? hundredPointUsers : uniqueUsers} ${showLeaderboard ? 'users at 100+' : 'users credited'}`} sx={{ background: 'rgba(123,143,166,0.10)', color: '#7B8FA6', fontWeight: 700 }} />
            </Stack>
          </Box>

          <Stack direction="row" spacing={1} flexWrap="wrap">
            {totals.map((item) => (
              <Chip
                key={item.value}
                label={`${item.label}: ${item.count} interaction${item.count === 1 ? '' : 's'} / ${item.points} point${item.points === 1 ? '' : 's'}`}
                variant="outlined"
                sx={{ fontWeight: 700 }}
              />
            ))}
          </Stack>

          <Alert severity="info" sx={{ borderRadius: 2 }}>
            Each submission must use a synced stakeholder, include stakeholder justification, and contributes to the monthly 100-point target, compliance reporting, and bonus eligibility when performance exceeds 100 points.
          </Alert>
        </Stack>
      </Paper>

      {showEntityDashboards && (
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
        {entityDashboards.map((dashboard) => (
          <Paper key={dashboard.arm} sx={{ p: 2.5, borderRadius: 3, border: '1px solid #E8ECF0' }}>
            <Stack spacing={1.5}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'flex-start' }}>
                <Box>
                  <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, color: '#0F7B6C', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                    Executive Dashboard - {reportingMonth()}
                  </Typography>
                  <Typography sx={{ fontWeight: 900, color: '#1A1D23', mt: 0.35 }}>{dashboard.arm}</Typography>
                </Box>
                <Chip label={`${dashboard.current} pts`} size="small" sx={{ fontWeight: 800, background: '#E8F5F2', color: '#0F7B6C' }} />
              </Box>
              <LinearProgress
                variant="determinate"
                value={dashboard.pct}
                sx={{ height: 10, borderRadius: 999, background: '#EEF2F7', '& .MuiLinearProgress-bar': { borderRadius: 999, background: '#0F7B6C' } }}
              />
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
                <Box><Typography sx={{ fontSize: '0.68rem', color: '#7B8FA6' }}>Achieved</Typography><Typography sx={{ fontWeight: 900 }}>{dashboard.current}</Typography></Box>
                <Box><Typography sx={{ fontSize: '0.68rem', color: '#7B8FA6' }}>Contacts</Typography><Typography sx={{ fontWeight: 900 }}>{dashboard.contacts}</Typography></Box>
                <Box><Typography sx={{ fontSize: '0.68rem', color: '#7B8FA6' }}>Share</Typography><Typography sx={{ fontWeight: 900 }}>{Math.round(dashboard.pct)}%</Typography></Box>
              </Box>
              {dashboard.rows.length === 0 ? (
                <Alert severity="info" sx={{ borderRadius: 2 }}>
                  No agency allocation rows are configured for this entity.
                </Alert>
              ) : (
                <Stack spacing={1}>
                  {dashboard.rows.map((row) => (
                    <Box key={row.agency} sx={{ p: 1, borderRadius: 2, background: '#FAFBFC', border: '1px solid #EEF2F7' }}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                        <Typography sx={{ fontWeight: 800, fontSize: '0.78rem' }}>{row.agency}</Typography>
                        <Typography sx={{ fontSize: '0.78rem', color: '#7B8FA6' }}>{row.points}/{row.target} pts - {row.contacts} contacts</Typography>
                      </Box>
                    </Box>
                  ))}
                </Stack>
              )}
            </Stack>
          </Paper>
        ))}
      </Box>
      )}

      <Paper sx={{ p: 2.5, borderRadius: 3, border: '1px solid #E8ECF0' }}>
        <Typography sx={{ fontWeight: 900, color: '#1A1D23', mb: 1.5 }}>GEMS Framework</Typography>
        <Alert severity="success" sx={{ borderRadius: 2, mb: 2 }}>
          Stakeholder progression pathway: Unclassified/Ruby informants advance to Coral connectors, then Pearl recommenders, and finally Crown Jewel approvers based on engagement quality, strategic relevance, and influence.
        </Alert>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
          {CATEGORY_COPY.map((category) => (
            <Box key={category.value} sx={{ p: 1.5, borderRadius: 2, background: '#FAFBFC', border: '1px solid #EEF2F7' }}>
              <Typography sx={{ fontWeight: 900, color: '#1A1D23' }}>{category.label}</Typography>
              <Typography sx={{ fontSize: '0.75rem', color: '#0F7B6C', fontWeight: 800 }}>{category.role} - {category.influence}% influence</Typography>
              <Typography sx={{ fontSize: '0.72rem', color: '#1A1D23', fontWeight: 800, mt: 0.35 }}>{category.headline}</Typography>
              <Typography sx={{ fontSize: '0.78rem', color: '#6B7280', mt: 0.75, lineHeight: 1.55 }}>{category.description}</Typography>
            </Box>
          ))}
        </Box>
      </Paper>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: !hideLogForm && showLeaderboard ? '1.15fr 0.85fr' : '1fr' }, gap: 3 }}>
        {!hideLogForm && (
        <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
          <Typography sx={{ fontWeight: 800, fontSize: '1rem', mb: 2 }}>Log a stakeholder interaction</Typography>
          <Stack spacing={2}>
            {scopedClients.length === 0 && !fixedClient && (
              <Alert
                severity="warning"
                sx={{ borderRadius: 2 }}
                action={
                  <Stack direction="row" spacing={0.5}>
                    <Button
                      color="warning"
                      size="small"
                      variant="outlined"
                      sx={{ fontWeight: 700, borderRadius: 2, whiteSpace: 'nowrap' }}
                      onClick={() => {
                        const envUrl = (import.meta as any).env?.VITE_KAIROS_URL;
                        const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
                        const kairosUrl = envUrl ? String(envUrl).replace(/\/$/, '') : isLocal ? `${window.location.protocol}//${window.location.hostname}:4321` : 'https://konstructum-kairos-one.vercel.app';
                        window.open(`${kairosUrl}/add-contact`, '_blank', 'noopener,noreferrer');

                      }}
                    >
                      Open KAIROS
                    </Button>
                    <Button
                      color="warning"
                      size="small"
                      variant="text"
                      sx={{ fontWeight: 700, borderRadius: 2, whiteSpace: 'nowrap' }}
                      onClick={() => refresh()}
                    >
                      Check Again
                    </Button>
                  </Stack>
                }
              >
                No stakeholders found in KAIROS for this scope. Open KAIROS to register the stakeholder, then click "Check Again" when done.
              </Alert>
            )}
            {!fixedClient && scopedClients.length > 0 && (
              <Autocomplete<ContactOptionItem>
                size="small"
                fullWidth
                options={contactOptions}
                value={selectedContactOption}
                groupBy={(option) => option.groupLabel}
                getOptionLabel={(option) =>
                  option.companyDisplay && option.companyDisplay !== 'Unassigned'
                    ? `${option.label} — ${option.companyDisplay}`
                    : option.label
                }
                isOptionEqualToValue={(option, value) => option.id === value.id}
                onInputChange={(_, newInputValue, reason) => {
                  if (reason === 'input' || reason === 'clear') {
                    setContactQuery(newInputValue);
                  } else if (reason === 'reset') {
                    setContactQuery('');
                  }
                }}
                onChange={(_, newValue) => {
                  setForm((current) => ({
                    ...current,
                    clientId: newValue ? newValue.id : '',
                  }));
                }}
                filterOptions={(options, state) => {
                  const raw = state.inputValue.trim().toLowerCase();
                  if (!raw) return options;
                  const tokens = raw.split(/\s+/).filter(Boolean);
                  return options.filter((opt) => tokens.every((tok) => opt.searchText.includes(tok)));
                }}
                noOptionsText={
                  <Stack spacing={1} sx={{ py: 0.5 }}>
                    <Typography sx={{ fontSize: '0.82rem', color: '#64748B' }}>
                      No matching stakeholder found for &ldquo;{contactQuery.trim()}&rdquo;.
                    </Typography>
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        variant="outlined"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          const envUrl = (import.meta as any).env?.VITE_KAIROS_URL;
                          const isLocal = typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
                          const kairosUrl = envUrl ? String(envUrl).replace(/\/$/, '') : isLocal ? `${window.location.protocol}//${window.location.hostname}:4321` : 'https://konstructum-kairos-one.vercel.app';
                          window.open(`${kairosUrl}/add-contact`, '_blank', 'noopener,noreferrer');
                        }}
                        sx={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: 1.5 }}
                      >
                        Add in KAIROS
                      </Button>
                      <Button
                        size="small"
                        variant="text"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          void refresh();
                        }}
                        sx={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: 1.5 }}
                      >
                        Check Again
                      </Button>
                    </Stack>
                  </Stack>
                }
                renderGroup={(params) => (
                  <li key={params.key}>
                    <Box
                      sx={{
                        position: 'sticky',
                        top: -8,
                        zIndex: 1,
                        px: 1.75,
                        py: 0.65,
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                        color: params.group.startsWith('Recent') ? '#0F766E' : '#475569',
                        backgroundColor: params.group.startsWith('Recent') ? '#F0FDFA' : '#F8FAFC',
                        borderBottom: '1px solid #E2E8F0',
                        borderTop: '1px solid #F1F5F9',
                      }}
                    >
                      {params.group}
                    </Box>
                    <ul style={{ padding: 0, margin: 0 }}>{params.children}</ul>
                  </li>
                )}
                renderOption={(props, option) => {
                  const catPalette: Record<string, { bg: string; color: string }> = {
                    'Crown Jewel': { bg: '#FFFBEB', color: '#B45309' },
                    Pearl: { bg: '#F0FDFA', color: '#0F766E' },
                    Coral: { bg: '#FFF7ED', color: '#C2410C' },
                    Ruby: { bg: '#EEF2FF', color: '#4338CA' },
                  };
                  const badge = option.lastCategory ? catPalette[option.lastCategory] : null;
                  const relTime = formatRelativeDays(option.lastInteractionDays);
                  const subParts = [
                    option.client.JobTitle,
                    option.companyDisplay !== 'Unassigned' ? option.companyDisplay : '',
                  ].filter(Boolean);

                  return (
                    <li {...props} key={`${option.isRecent ? 'recent' : 'all'}-${option.id}`}>
                      <Box sx={{ width: '100%', py: 0.35 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                          <Typography sx={{ fontWeight: 700, fontSize: '0.86rem', color: '#0F172A' }}>
                            {option.label}
                          </Typography>
                          <Stack direction="row" spacing={0.6} alignItems="center" sx={{ flexShrink: 0 }}>
                            {option.lastCategory && badge && (
                              <Chip
                                label={option.lastCategory}
                                size="small"
                                sx={{
                                  height: 19,
                                  fontSize: '0.65rem',
                                  fontWeight: 700,
                                  backgroundColor: badge.bg,
                                  color: badge.color,
                                }}
                              />
                            )}
                            {relTime && (
                              <Typography sx={{ fontSize: '0.68rem', fontWeight: 600, color: '#64748B' }}>
                                {relTime}
                              </Typography>
                            )}
                          </Stack>
                        </Stack>
                        <Typography sx={{ fontSize: '0.75rem', color: '#64748B', mt: 0.15 }}>
                          {subParts.length > 0 ? subParts.join(' · ') : option.client.Email || 'Synced contact'}
                        </Typography>
                      </Box>
                    </li>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Synced contact"
                    placeholder="Type name, company, agency (e.g. NUPRC), or job title..."
                    helperText="Recent contacts appear first; type a company or agency name to browse its contacts."
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: (
                        <>
                          <InputAdornment position="start" sx={{ pl: 0.5 }}>
                            <SearchIcon sx={{ fontSize: 18, color: '#94A3B8' }} />
                          </InputAdornment>
                          {params.InputProps.startAdornment}
                        </>
                      ),
                    }}
                  />
                )}
              />
            )}

            {fixedClient && (
              <Box sx={{ p: 2, borderRadius: 2, background: '#FAFBFC', border: '1px solid #E8ECF0' }}>
                <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Synced contact
                </Typography>
                <Typography sx={{ fontWeight: 800, color: '#1A1D23', mt: 0.35 }}>{clientLabel(fixedClient)}</Typography>
                <Typography sx={{ fontSize: '0.82rem', color: '#7B8FA6', mt: 0.35 }}>
                  {fixedClient.CompanyName || 'No company'} - KRI stage: {fixedClient.KRIStage || 'Unknown'}
                </Typography>
              </Box>
            )}

            <TextField
              fullWidth
              size="small"
              label="Logged by"
              value={currentUserName}
              disabled
              InputProps={{ readOnly: true }}
              InputLabelProps={{ shrink: true }}
              helperText="Automatically recorded from your signed-in account."
            />

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
              <FormControl fullWidth size="small">
                <InputLabel id="gems-workspace-arm-label">Entity</InputLabel>
                <Select
                  labelId="gems-workspace-arm-label"
                  label="Entity"
                  value={form.businessArm}
                  onChange={(event) => setForm((current) => ({ ...current, businessArm: String(event.target.value) as BusinessArm }))}
                >
                  {BUSINESS_ARMS.map((arm) => (
                    <MenuItem key={arm} value={arm}>
                      {arm}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <Autocomplete
                freeSolo
                options={agencyOptions}
                value={form.agency || null}
                inputValue={form.agency}
                onChange={(_, newValue) => setForm((current) => ({ ...current, agency: typeof newValue === 'string' ? newValue : newValue || '' }))}
                onInputChange={(_, newInputValue, reason) => {
                  if (reason === 'input' || reason === 'clear' || reason === 'reset') {
                    setForm((current) => ({ ...current, agency: newInputValue }));
                  }
                }}
                renderInput={(params) => (
                  <TextField {...params} label="Agency" size="small" placeholder="Select or type agency" />
                )}
              />
            </Box>

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
              <FormControl fullWidth size="small">
                <InputLabel id="gems-workspace-type-label">Interaction type</InputLabel>
                <Select
                  labelId="gems-workspace-type-label"
                  label="Interaction type"
                  value={form.interactionType}
                  onChange={(event) => setForm((current) => ({ ...current, interactionType: String(event.target.value) }))}
                >
                  {INTERACTION_TYPES.map((type) => (
                    <MenuItem key={type} value={type}>
                      {type}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControl fullWidth size="small">
                <InputLabel id="gems-workspace-category-label">Category</InputLabel>
                <Select
                  labelId="gems-workspace-category-label"
                  label="Category"
                  value={form.category}
                  onChange={(event) => setForm((current) => ({ ...current, category: String(event.target.value) as Category }))}
                >
                  {CATEGORY_COPY.map((category) => (
                    <MenuItem key={category.value} value={category.value}>
                      {category.label} - {GEMS_CATEGORY_POINTS[category.value]} point{GEMS_CATEGORY_POINTS[category.value] === 1 ? '' : 's'}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>

            <Alert severity="info" sx={{ borderRadius: 2 }}>
              {selectedMeta.role}: {selectedMeta.description} Influence level: {selectedMeta.influence}%.
            </Alert>

            <Alert severity="info" sx={{ borderRadius: 2 }}>
              This interaction will be submitted as <strong>Pending Review</strong>. An Administrator will review
              the suggested classification and either accept it or apply the correct classification.
            </Alert>

            <TextField
              fullWidth
              size="small"
              multiline
              minRows={4}
              label="Meeting notes / justification"
              value={form.notes}
              onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            />

            {/* Executive Support request temporarily commented out
            <Box
              sx={{
                p: 1.75,
                borderRadius: 2,
                background: executiveThresholdMet ? '#F0FDF4' : '#F8FAFC',
                border: `1px solid ${executiveThresholdMet ? '#BBF7D0' : '#E2E8F0'}`,
              }}
            >
              <FormControlLabel
                sx={{ m: 0, alignItems: 'flex-start' }}
                control={(
                  <Checkbox
                    size="small"
                    disabled={!executiveThresholdMet}
                    checked={executiveThresholdMet && form.executiveInvolvementRequested}
                    onChange={(event) => setForm((current) => ({ ...current, executiveInvolvementRequested: event.target.checked }))}
                    sx={{ pt: 0, mr: 1 }}
                  />
                )}
                label={(
                  <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: '0.84rem', color: '#0F172A' }}>
                      Request Executive Support ({selectedCompanyMonthPoints}/20 monthly company pts)
                    </Typography>
                    <Typography sx={{ fontSize: '0.76rem', color: '#475569', mt: 0.25, lineHeight: 1.5 }}>
                      {executiveThresholdMet
                        ? `Qualified for ${selectedClient?.CompanyName || 'this company'}. Check this box if you need Executive Management (CEO / Directors) to step in and help advance or close this relationship.`
                        : `Unlocks once your team reaches 20 monthly points with ${selectedClient?.CompanyName || 'this company'} (currently ${selectedCompanyMonthPoints}/20 pts).`}
                    </Typography>
                  </Box>
                )}
              />
            </Box>
            */}

            <FormControlLabel
              control={(
                <Checkbox
                  checked={form.followUpRequired}
                  onChange={(event) => setForm((current) => ({ ...current, followUpRequired: event.target.checked }))}
                />
              )}
              label="Follow-up required"
            />

            {form.followUpRequired && (
              <TextField
                fullWidth
                size="small"
                type="date"
                label="Follow-up date"
                value={form.followUpDate}
                onChange={(event) => setForm((current) => ({ ...current, followUpDate: event.target.value }))}
                InputLabelProps={{ shrink: true }}
              />
            )}

            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Score applied
                </Typography>
                <Typography sx={{ fontWeight: 900, fontSize: '1.05rem', color: '#477BFF', mt: 0.3 }}>
                  {GEMS_CATEGORY_POINTS[form.category]} point{GEMS_CATEGORY_POINTS[form.category] === 1 ? '' : 's'}
                </Typography>
              </Box>
              <Button
                variant="contained"
                onClick={handleSave}
                disabled={saving || loading}
                sx={{ minWidth: 180, borderRadius: 2, background: '#477BFF', '&:hover': { background: '#3568f5' } }}
              >
                {saving ? <CircularProgress size={20} sx={{ color: 'white' }} /> : 'Save interaction'}
              </Button>
            </Box>

            {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
          </Stack>
        </Paper>
        )}

        {showLeaderboard && (
          <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
            <Typography sx={{ fontWeight: 800, fontSize: '1rem', mb: 2 }}>100-point leaderboard</Typography>
            {loading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                <CircularProgress />
              </Box>
            ) : leaderboard.length === 0 ? (
              <Typography sx={{ color: '#7B8FA6' }}>No classified interactions yet.</Typography>
            ) : (
              <Stack spacing={2}>
                {leaderboard.map((row) => {
                  const progress = Math.min((row.points / 100) * 100, 100);
                  return (
                    <Box key={row.name}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, mb: 0.75, flexWrap: 'wrap' }}>
                        <Box>
                          <Typography sx={{ fontWeight: 700 }}>{row.name}</Typography>
                          <Typography sx={{ fontSize: '0.82rem', color: '#7B8FA6' }}>
                            {row.count} interaction{row.count === 1 ? '' : 's'} - {row.points} point{row.points === 1 ? '' : 's'}
                          </Typography>
                        </Box>
                        <Chip
                          label={`${Math.min(row.points, 100)}/100`}
                          size="small"
                          sx={{
                            background: row.points >= 100 ? 'rgba(0,191,165,0.12)' : 'rgba(71,123,255,0.12)',
                            color: row.points >= 100 ? '#00BFA5' : '#477BFF',
                            fontWeight: 700,
                          }}
                        />
                      </Box>
                      <LinearProgress
                        variant="determinate"
                        value={progress}
                        sx={{
                          height: 10,
                          borderRadius: 999,
                          backgroundColor: '#EEF2F7',
                          '& .MuiLinearProgress-bar': {
                            borderRadius: 999,
                            backgroundColor: row.points >= 100 ? '#00BFA5' : '#477BFF',
                          },
                        }}
                      />
                    </Box>
                  );
                })}
              </Stack>
            )}
          </Paper>
        )}
      </Box>

      <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
        <Typography sx={{ fontWeight: 800, fontSize: '1rem', mb: 2 }}>
          Recent GEMS interactions{!effectiveIsAdmin ? ' (Uploaded by you)' : ''}
        </Typography>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
            <CircularProgress />
          </Box>
        ) : visibleInteractions.length === 0 ? (
          <Typography sx={{ color: '#7B8FA6' }}>
            {effectiveIsAdmin ? 'Nothing logged yet.' : 'You have not uploaded any GEMS interactions yet.'}
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {visibleInteractions.slice(0, 12).map((interaction) => (
              <Box key={interaction.ID} sx={{ p: 1.75, borderRadius: 2, background: '#FAFBFC', border: '1px solid #EEF2F7' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: '0.92rem' }}>{interaction.ClientName || interaction.Title}</Typography>
                    <Typography sx={{ fontSize: '0.8rem', color: '#7B8FA6' }}>
                      {interaction.CompanyName || companyScope?.name || 'No company'} - {interaction.TargetUser || 'Unassigned'}
                    </Typography>
                  </Box>
                  <Chip label={`${interaction.Category} - ${interaction.Points}`} size="small" sx={{ fontWeight: 700 }} />
                </Box>
                <Divider sx={{ my: 1 }} />
                <Typography sx={{ fontSize: '0.82rem', color: '#4A5568' }}>{interaction.Notes || interaction.Justification}</Typography>
                <Typography sx={{ fontSize: '0.74rem', color: '#7B8FA6', mt: 1 }}>
                  {interaction.BusinessArm || 'No entity'} - {interaction.Agency || 'No agency'} - {interaction.ReviewStatus || 'Submitted'} - {interaction.InteractionType} - {interaction.KRIClassification || 'No KRI stage'} - {formatDate(interaction.LoggedAt)}
                </Typography>
              </Box>
            ))}
          </Stack>
        )}
      </Paper>

      <OperationalQueue
        title="Open GEMS follow-ups"
        subtitle="Pending actions, due dates, and executive reminders tied to live interaction records."
        items={operationalItems}
        emptyLabel="No open follow-ups are currently logged for this workspace."
      />

      <Snackbar
        open={Boolean(successMessage)}
        autoHideDuration={5000}
        onClose={() => setSuccessMessage('')}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setSuccessMessage('')}
          severity="success"
          sx={{ borderRadius: 2, fontWeight: 600 }}
        >
          {successMessage}
        </Alert>
      </Snackbar>
    </Stack>
  );
}

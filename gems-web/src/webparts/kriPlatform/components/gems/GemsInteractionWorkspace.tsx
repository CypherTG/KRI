import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Divider,
  LinearProgress,
  Paper,
  Snackbar,
  Stack,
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
  GemsActionRecord,
  GemsInteractionRecord,
  getActionRecords,
  getGemsInteractions,
  getGemsInteractionsByClient,
  getGemsInteractionsByCompany,
} from '../../services/gemsApi';
import { getDaysUntilLocal, parseLocalDate } from '../../utils/gemsSchedule';
import { normalizeLookupKey } from '../../utils/lookupHelpers';
import {
  agencyMatchesTarget,
  filterGemsEligibleClients,
  isGemsEligibleInteraction,
  isInteractionUploadedByCurrentUser,
  normalizeGemsAgency,
} from '../../utils/gemsScope';
import { useGemsViewMode } from '../../utils/gemsRbac';
import { useStore } from '../../store/useStore';
import OperationalQueue from '../shared/OperationalQueue';
import { buildAutomationOperationalItems, OperationalItem } from '../../utils/operations';
import GemsInteractionLogForm, {
  GEMS_BUSINESS_ARMS,
  GEMS_CATEGORY_COPY,
  GemsBusinessArm,
  gemsReportingMonth,
  isCurrentCalendarMonth,
} from './GemsInteractionLogForm';

const MONTHLY_TARGET = 100;

const AGENCY_TARGETS: Record<GemsBusinessArm, Array<{ agency: string; target: number }>> = {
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
  LIBCC: [],
  'NGNEERED PROJECTS': [
    { agency: 'NUPRC', target: 20 },
    { agency: 'NUIMS', target: 30 },
    { agency: 'NCDMB', target: 20 },
    { agency: 'NEPL/NNPC', target: 15 },
    { agency: 'NMDPRA', target: 15 },
  ],
};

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

function dashboardRows(interactions: GemsInteractionRecord[], arm: GemsBusinessArm) {
  const targets = AGENCY_TARGETS[arm];
  const monthRows = interactions.filter(
    (item) => item.BusinessArm === arm && isCurrentCalendarMonth(item.LoggedAt),
  );

  const byOrg = new Map<
    string,
    { agency: string; target: number; points: number; clientIds: Set<string> }
  >();

  targets.forEach((t) => {
    byOrg.set(t.agency.toLowerCase(), {
      agency: t.agency,
      target: t.target,
      points: 0,
      clientIds: new Set<string>(),
    });
  });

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
  return GEMS_CATEGORY_COPY.map((category) => ({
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
  const { effectiveIsAdmin } = useGemsViewMode(context);
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const [clients, setClients] = useState<IClient[]>([]);
  const [users, setUsers] = useState<IKRIUser[]>([]);
  const [interactions, setInteractions] = useState<GemsInteractionRecord[]>([]);
  const [actions, setActions] = useState<GemsActionRecord[]>(initialActions || []);
  const [comms, setComms] = useState<any[]>([]);
  const [automations, setAutomations] = useState<IAutomation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const scopedClients = useMemo(() => {
    const source = availableClients && availableClients.length > 0 ? availableClients : clients;
    if (fixedClient) return [fixedClient];
    const eligible = filterGemsEligibleClients(source);
    if (!companyScope) return eligible;
    return eligible.filter(
      (client) =>
        normalizeLookupKey(client.CompanyName) === normalizeLookupKey(companyScope.name || companyScope.key),
    );
  }, [availableClients, clients, fixedClient, companyScope]);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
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
    } catch (err: any) {
      setError(err?.message || 'Failed to load the GEMS workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [availableClients, companyScope?.key, context, fixedClient?.ID]);

  const monthInteractions = useMemo(
    () => interactions.filter((item) => isCurrentCalendarMonth(item.LoggedAt)),
    [interactions],
  );
  const leaderboard = useMemo(() => scoreByUser(monthInteractions), [monthInteractions]);
  const totals = useMemo(() => categoryTotals(monthInteractions), [monthInteractions]);
  const totalPoints = interactions.reduce((sum, item) => sum + Number(item.Points || 0), 0);
  const uniqueContacts = new Set(interactions.map((item) => item.ClientID).filter(Boolean)).size;
  const uniqueUsers = new Set(monthInteractions.map((item) => item.TargetUserId || item.TargetUser).filter(Boolean)).size;
  const hundredPointUsers = leaderboard.filter((row) => row.points >= 100).length;
  const monthPoints = monthInteractions.reduce((sum, item) => sum + Number(item.Points || 0), 0);
  const monthProgress = Math.min((monthPoints / MONTHLY_TARGET) * 100, 100);

  const visibleInteractions = useMemo(
    () =>
      effectiveIsAdmin
        ? interactions
        : interactions.filter((item) => isInteractionUploadedByCurrentUser(item, context, currentUserProfile)),
    [effectiveIsAdmin, interactions, context, currentUserProfile],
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

  const entityDashboards = GEMS_BUSINESS_ARMS.map((arm) => {
    const rows = dashboardRows(interactions, arm);
    const armMonthInteractions = interactions.filter(
      (item) => item.BusinessArm === arm && isCurrentCalendarMonth(item.LoggedAt),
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

  return (
    <Stack spacing={3}>
      {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}

      <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
        <Stack spacing={1.5}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: '1.15rem', color: '#1A1D23' }}>{title}</Typography>
              <Typography sx={{ color: '#6B7280', mt: 0.5, maxWidth: 760 }}>{description}</Typography>
            </Box>
            <Stack direction="row" spacing={1} flexWrap="wrap">
              <Chip label={`${monthPoints}/100 this month (${Math.round(monthProgress)}%)`} sx={{ background: 'rgba(15,123,108,0.10)', color: '#0F7B6C', fontWeight: 700 }} />
              <Chip label={`${totalPoints} cumulative pts`} sx={{ background: 'rgba(71,123,255,0.10)', color: '#477BFF', fontWeight: 700 }} />
              <Chip label={`${interactions.length} interactions`} sx={{ background: 'rgba(0,191,165,0.10)', color: '#00BFA5', fontWeight: 700 }} />
              <Chip label={`${uniqueContacts} contacts`} sx={{ background: 'rgba(255,112,67,0.10)', color: '#FF7043', fontWeight: 700 }} />
              <Chip label={`${showLeaderboard ? hundredPointUsers : uniqueUsers} ${showLeaderboard ? 'users at 100+ this month' : 'users credited'}`} sx={{ background: 'rgba(123,143,166,0.10)', color: '#7B8FA6', fontWeight: 700 }} />
            </Stack>
          </Box>

          <Stack direction="row" spacing={1} flexWrap="wrap">
            {totals.map((item) => (
              <Chip
                key={item.value}
                label={`${gemsReportingMonth()} · ${item.label}: ${item.count} interaction${item.count === 1 ? '' : 's'} / ${item.points} point${item.points === 1 ? '' : 's'}`}
                variant="outlined"
                sx={{ fontWeight: 700 }}
              />
            ))}
          </Stack>

          <Alert severity="info" sx={{ borderRadius: 2 }}>
            GEMS points are calculated per calendar month against each user&apos;s 100-point monthly target and restart at 0 on the 1st of the next month. Pearl and Crown Jewel submissions must specify the attached project.
          </Alert>
        </Stack>
      </Paper>

      {/* Moved Up: GEMS Framework */}
      <Paper sx={{ p: 2.5, borderRadius: 3, border: '1px solid #E8ECF0' }}>
        <Typography sx={{ fontWeight: 900, color: '#1A1D23', mb: 1.5 }}>GEMS Framework</Typography>
        <Alert severity="success" sx={{ borderRadius: 2, mb: 2 }}>
          Stakeholder progression pathway: Unclassified/Ruby informants advance to Coral connectors, then Pearl recommenders, and finally Crown Jewel approvers based on engagement quality, strategic relevance, and influence.
        </Alert>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
          {GEMS_CATEGORY_COPY.map((category) => (
            <Box key={category.value} sx={{ p: 1.5, borderRadius: 2, background: '#FAFBFC', border: '1px solid #EEF2F7' }}>
              <Typography sx={{ fontWeight: 900, color: '#1A1D23' }}>{category.label}</Typography>
              <Typography sx={{ fontSize: '0.75rem', color: '#0F7B6C', fontWeight: 800 }}>{category.role} - {category.influence}% influence</Typography>
              <Typography sx={{ fontSize: '0.72rem', color: '#1A1D23', fontWeight: 800, mt: 0.35 }}>{category.headline}</Typography>
              <Typography sx={{ fontSize: '0.78rem', color: '#6B7280', mt: 0.75, lineHeight: 1.55 }}>{category.description}</Typography>
            </Box>
          ))}
        </Box>
      </Paper>

      {/* Moved Up: Interaction Classification / Logging + Monthly 100-Point Leaderboard */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', xl: !hideLogForm && showLeaderboard ? '1.15fr 0.85fr' : '1fr' }, gap: 3 }}>
        {!hideLogForm && (
          <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
            <GemsInteractionLogForm
              context={context}
              scopedClients={scopedClients}
              users={users}
              interactions={interactions}
              fixedClient={fixedClient}
              loading={loading}
              onRefresh={refresh}
              onSaved={(saved) => {
                setInteractions((current) => [saved, ...current]);
                setSuccessMessage(`Interaction logged for ${saved.ClientName || 'stakeholder'} (${saved.Category}).`);
              }}
            />
          </Paper>
        )}

        {showLeaderboard && (
          <Paper sx={{ p: 3, borderRadius: 3, border: '1px solid #E8ECF0' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Typography sx={{ fontWeight: 800, fontSize: '1rem' }}>
                  Monthly 100-point leaderboard
                </Typography>
                <Typography sx={{ fontSize: '0.76rem', color: '#7B8FA6' }}>
                  {gemsReportingMonth()} · resets to 0 on the 1st of next month
                </Typography>
              </Box>
            </Stack>
            {loading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                <CircularProgress />
              </Box>
            ) : leaderboard.length === 0 ? (
              <Typography sx={{ color: '#7B8FA6' }}>
                No classified interactions logged yet for {gemsReportingMonth()}.
              </Typography>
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

      {showEntityDashboards && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))', xl: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
          {entityDashboards.map((dashboard) => (
            <Paper key={dashboard.arm} sx={{ p: 2.5, borderRadius: 3, border: '1px solid #E8ECF0' }}>
              <Stack spacing={1.5}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'flex-start' }}>
                  <Box>
                    <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, color: '#0F7B6C', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                      Executive Dashboard - {gemsReportingMonth()}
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
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                    {interaction.ProjectName && (
                      <Chip
                        label={`Project: ${interaction.ProjectName}`}
                        size="small"
                        sx={{ fontWeight: 700, background: '#EFF6FF', color: '#1D4ED8' }}
                      />
                    )}
                    <Chip label={`${interaction.Category} - ${interaction.Points}`} size="small" sx={{ fontWeight: 700 }} />
                  </Stack>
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

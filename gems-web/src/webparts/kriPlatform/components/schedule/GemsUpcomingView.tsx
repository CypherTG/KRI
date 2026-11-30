import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import EventIcon from '@mui/icons-material/Event';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { KriContext } from '../../../../types/kri';
import {
  completeActionRecord,
  GemsActionRecord,
  GemsComplianceRecord,
  GemsInteractionRecord,
  getActionRecords,
  getComplianceRecords,
  getGemsInteractions,
} from '../../services/gemsApi';
import { useGemsViewMode } from '../../utils/gemsRbac';
import { useStore } from '../../store/useStore';
import {
  buildUnifiedScheduleEntries,
  formatScheduleDate,
  ScheduleEntry,
  ScheduleEntryType,
} from '../../utils/gemsSchedule';

interface Props {
  context: KriContext;
  limit?: number;
  initialInteractions?: GemsInteractionRecord[];
  initialCompliance?: GemsComplianceRecord[];
  initialActions?: GemsActionRecord[];
  onUpdated?: () => void;
}

type FilterTab = 'all' | 'overdue' | 'soon';

const TYPE_STYLE: Record<ScheduleEntryType, { label: string; color: string; bg: string }> = {
  action_overdue: { label: 'Overdue', color: '#DC2626', bg: '#FEF2F2' },
  follow_up: { label: 'Follow-up', color: '#6D28D9', bg: '#F5F3FF' },
  meeting: { label: 'Meeting', color: '#4338CA', bg: '#EEF2FF' },
  action_due: { label: 'Action', color: '#0F766E', bg: '#F0FDFA' },
  compliance_expiry: { label: 'Compliance', color: '#C2410C', bg: '#FFF7ED' },
  compliance_renewal: { label: 'Renewal', color: '#C2410C', bg: '#FFF7ED' },
};

export default function GemsUpcomingView({
  context,
  limit = 20,
  initialInteractions,
  initialCompliance,
  initialActions,
  onUpdated,
}: Props) {
  const navigate = useNavigate();
  const { effectiveIsAdmin } = useGemsViewMode(context);
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const [interactions, setInteractions] = useState<GemsInteractionRecord[]>(initialInteractions || []);
  const [compliance, setCompliance] = useState<GemsComplianceRecord[]>(initialCompliance || []);
  const [actions, setActions] = useState<GemsActionRecord[]>(initialActions || []);
  const [loading, setLoading] = useState(
    initialInteractions === undefined || initialCompliance === undefined || initialActions === undefined,
  );
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [busyId, setBusyId] = useState<string>('');
  const [actionError, setActionError] = useState<string>('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [i, c, a] = await Promise.all([
        getGemsInteractions(context).catch(() => [] as GemsInteractionRecord[]),
        effectiveIsAdmin
          ? getComplianceRecords(context).catch(() => [] as GemsComplianceRecord[])
          : Promise.resolve([] as GemsComplianceRecord[]),
        getActionRecords(context).catch(() => [] as GemsActionRecord[]),
      ]);
      setInteractions(i);
      setCompliance(c);
      setActions(a);
    } finally {
      setLoading(false);
    }
  }, [context, effectiveIsAdmin]);

  useEffect(() => {
    if (
      initialInteractions !== undefined
      && initialCompliance !== undefined
      && initialActions !== undefined
    ) {
      setInteractions(initialInteractions);
      setCompliance(initialCompliance);
      setActions(initialActions);
      setLoading(false);
      return;
    }
    void loadData();
  }, [initialInteractions, initialCompliance, initialActions, loadData]);

  const allEvents = useMemo(
    () =>
      buildUnifiedScheduleEntries({
        interactions,
        compliance,
        actions,
        effectiveIsAdmin,
        context,
        currentUserProfile,
        horizonDays: 90,
        pendingOnly: true,
      }),
    [interactions, compliance, actions, effectiveIsAdmin, context, currentUserProfile],
  );

  const overdueCount = useMemo(
    () => allEvents.filter((e) => e.isOverdue).length,
    [allEvents],
  );

  const soonCount = useMemo(
    () => allEvents.filter((e) => !e.isOverdue && e.daysUntil !== null && e.daysUntil >= 0 && e.daysUntil <= 7).length,
    [allEvents],
  );

  const visibleEvents = useMemo(() => {
    let list = allEvents;
    if (filterTab === 'overdue') {
      list = allEvents.filter((e) => e.isOverdue);
    } else if (filterTab === 'soon') {
      list = allEvents.filter((e) => !e.isOverdue && e.daysUntil !== null && e.daysUntil >= 0 && e.daysUntil <= 7);
    }
    return list.slice(0, limit);
  }, [allEvents, filterTab, limit]);

  const handleComplete = async (entry: ScheduleEntry) => {
    if (!entry.actionRecord || !entry.canEditStatus) return;
    setBusyId(entry.id);
    setActionError('');
    try {
      const updated = await completeActionRecord(context, entry.actionRecord.ID);
      setActions((prev) => prev.map((a) => (a.ID === updated.ID ? updated : a)));
      onUpdated?.();
    } catch (err: any) {
      setActionError(String(err?.message || err || 'Unable to update item status.'));
    } finally {
      setBusyId('');
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  return (
    <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid #E2E8F0' }}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        spacing={1.5}
        sx={{ mb: 2 }}
      >
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
            <Typography sx={{ fontWeight: 700, fontSize: '0.96rem', color: '#0F172A' }}>
              Upcoming & Overdue
            </Typography>
            <Chip
              label={effectiveIsAdmin ? 'Team Calendar' : 'My Calendar'}
              size="small"
              sx={{
                height: 22,
                fontSize: '0.68rem',
                fontWeight: 700,
                backgroundColor: effectiveIsAdmin ? '#EEF2FF' : '#F0FDFA',
                color: effectiveIsAdmin ? '#4338CA' : '#0F766E',
              }}
            />
            {overdueCount > 0 && (
              <Chip
                icon={<WarningAmberIcon sx={{ fontSize: '14px !important', color: '#DC2626 !important' }} />}
                label={`${overdueCount} overdue`}
                size="small"
                sx={{
                  height: 22,
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                }}
              />
            )}
          </Stack>
          <Typography sx={{ fontSize: '0.76rem', color: '#64748B', mt: 0.35 }}>
            {effectiveIsAdmin
              ? 'Synchronized across all team pending contacts, follow-ups, actions, and compliance deadlines (next 90 days).'
              : 'Your personal pending contacts, follow-ups, and open actions (next 90 days).'}
          </Typography>
        </Box>

        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
          {(
            [
              { key: 'all', label: `All (${allEvents.length})` },
              { key: 'overdue', label: `Overdue (${overdueCount})` },
              { key: 'soon', label: `Next 7d (${soonCount})` },
            ] as const
          ).map((tab) => {
            const active = filterTab === tab.key;
            return (
              <Chip
                key={tab.key}
                label={tab.label}
                size="small"
                clickable
                onClick={() => setFilterTab(tab.key)}
                sx={{
                  fontWeight: 700,
                  fontSize: '0.72rem',
                  backgroundColor: active ? '#0F172A' : '#F1F5F9',
                  color: active ? '#FFFFFF' : '#475569',
                  '&:hover': { backgroundColor: active ? '#1E293B' : '#E2E8F0' },
                }}
              />
            );
          })}
          <Button
            component={RouterLink}
            to="/gems/schedule"
            size="small"
            variant="outlined"
            startIcon={<CalendarMonthIcon sx={{ fontSize: 15 }} />}
            sx={{ fontWeight: 600, fontSize: '0.74rem', borderRadius: 2, ml: 0.5 }}
          >
            Open Calendar
          </Button>
        </Stack>
      </Stack>

      {actionError && (
        <Typography sx={{ fontSize: '0.78rem', color: '#DC2626', mb: 1.5, fontWeight: 600 }}>
          {actionError}
        </Typography>
      )}

      {visibleEvents.length === 0 ? (
        <Box sx={{ py: 4, textAlign: 'center', borderRadius: 2, background: '#F8FAFC', border: '1px dashed #CBD5E1' }}>
          <EventIcon sx={{ fontSize: 32, color: '#94A3B8', mb: 0.75 }} />
          <Typography sx={{ fontSize: '0.84rem', fontWeight: 600, color: '#475569' }}>
            {filterTab === 'overdue'
              ? 'No overdue items in your calendar view.'
              : filterTab === 'soon'
                ? 'Nothing scheduled in the next 7 days.'
                : 'No upcoming meetings, follow-ups, or due dates in the next 90 days.'}
          </Typography>
        </Box>
      ) : (
        <Stack spacing={1}>
          {visibleEvents.map((event) => {
            const typeMeta = TYPE_STYLE[event.type] || TYPE_STYLE.action_due;
            const days = event.daysUntil;
            const isSoon = !event.isOverdue && days !== null && days >= 0 && days <= 7;
            const timingLabel = days === null
              ? formatScheduleDate(event.date)
              : event.isOverdue
                ? `Overdue ${Math.abs(days)}d`
                : days === 0
                  ? 'Today'
                  : days === 1
                    ? 'Tomorrow'
                    : `In ${days}d`;

            return (
              <Box
                key={event.id}
                sx={{
                  p: 1.5,
                  borderRadius: 2,
                  border: '1px solid',
                  borderColor: event.isOverdue ? '#FECACA' : isSoon ? '#FDE68A' : '#E2E8F0',
                  borderLeft: `4px solid ${typeMeta.color}`,
                  background: event.isOverdue ? '#FEF2F2' : '#FFFFFF',
                  transition: 'border-color 0.15s, box-shadow 0.15s',
                  '&:hover': {
                    borderColor: '#4F46E5',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
                  },
                }}
              >
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  justifyContent="space-between"
                  alignItems={{ xs: 'flex-start', sm: 'center' }}
                  spacing={1.25}
                >
                  <Box
                    onClick={() => navigate(event.route)}
                    sx={{ minWidth: 0, cursor: 'pointer', flex: 1 }}
                  >
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" sx={{ mb: 0.35 }}>
                      <Chip
                        label={typeMeta.label}
                        size="small"
                        sx={{
                          height: 20,
                          fontSize: '0.66rem',
                          fontWeight: 700,
                          backgroundColor: typeMeta.bg,
                          color: typeMeta.color,
                        }}
                      />
                      <Typography sx={{ fontWeight: 700, fontSize: '0.86rem', color: '#0F172A' }}>
                        {event.title}
                      </Typography>
                    </Stack>
                    <Typography sx={{ fontSize: '0.75rem', color: '#64748B' }}>
                      {event.subtitle} · {formatScheduleDate(event.date)}
                    </Typography>
                  </Box>

                  <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
                    <Chip
                      label={timingLabel}
                      size="small"
                      sx={{
                        height: 22,
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        backgroundColor: event.isOverdue ? '#FEE2E2' : isSoon ? '#FEF3C7' : '#F1F5F9',
                        color: event.isOverdue ? '#DC2626' : isSoon ? '#B45309' : '#334155',
                      }}
                    />

                    {event.actionRecord && event.canEditStatus && (
                      <Tooltip title="Mark action completed">
                        <span>
                          <IconButton
                            size="small"
                            disabled={busyId === event.id}
                            onClick={() => void handleComplete(event)}
                            sx={{
                              color: '#0D9488',
                              border: '1px solid #99F6E4',
                              backgroundColor: '#F0FDFA',
                              '&:hover': { backgroundColor: '#CCFBF1' },
                            }}
                          >
                            {busyId === event.id ? (
                              <CircularProgress size={14} />
                            ) : (
                              <CheckCircleOutlineIcon sx={{ fontSize: 16 }} />
                            )}
                          </IconButton>
                        </span>
                      </Tooltip>
                    )}

                    {event.actionRecord && !event.canEditStatus && (
                      <Tooltip title={`Read-only: only ${event.ownerName} or a Super Admin can change status`}>
                        <Box sx={{ display: 'inline-flex', alignItems: 'center', color: '#94A3B8', px: 0.5 }}>
                          <LockOutlinedIcon sx={{ fontSize: 15 }} />
                        </Box>
                      </Tooltip>
                    )}

                    <Tooltip title="Open item">
                      <IconButton
                        size="small"
                        onClick={() => navigate(event.route)}
                        sx={{ color: '#4F46E5', border: '1px solid #E2E8F0' }}
                      >
                        <ArrowForwardIcon sx={{ fontSize: 15 }} />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}
    </Paper>
  );
}

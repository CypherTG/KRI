import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewWeekIcon from '@mui/icons-material/ViewWeek';
import TodayIcon from '@mui/icons-material/Today';
import ViewAgendaIcon from '@mui/icons-material/ViewAgenda';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import AddTaskIcon from '@mui/icons-material/AddTask';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ScheduleIcon from '@mui/icons-material/Schedule';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { KriContext } from '../../../../types/kri';
import {
  GemsActionRecord,
  GemsComplianceRecord,
  GemsInteractionRecord,
  getActionRecords,
  getComplianceRecords,
  getGemsInteractions,
  updateActionRecord,
} from '../../services/gemsApi';
import { useGemsViewMode } from '../../utils/gemsRbac';
import { useStore } from '../../store/useStore';
import {
  buildUnifiedScheduleEntries,
  formatScheduleDate,
  formatScheduleDateKey,
  ScheduleEntry,
  ScheduleEntryType,
  startOfLocalDay,
} from '../../utils/gemsSchedule';

type CalendarMode = 'month' | 'week' | 'day' | 'agenda';

function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}
function startOfWeek(d: Date): Date {
  const r = new Date(d);
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7));
  return new Date(r.getFullYear(), r.getMonth(), r.getDate());
}
function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function sameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const ENTRY_STYLE: Record<ScheduleEntryType, { bg: string; text: string; dot: string; label: string }> = {
  meeting: { bg: '#EEF2FF', text: '#4338CA', dot: '#4F46E5', label: 'Meeting' },
  compliance_expiry: { bg: '#FFF7ED', text: '#C2410C', dot: '#EA580C', label: 'Compliance Expiry' },
  compliance_renewal: { bg: '#FFF7ED', text: '#C2410C', dot: '#EA580C', label: 'Compliance Renewal' },
  action_due: { bg: '#F0FDFA', text: '#0F766E', dot: '#0D9488', label: 'Action Due' },
  action_overdue: { bg: '#FEF2F2', text: '#DC2626', dot: '#DC2626', label: 'Overdue' },
  follow_up: { bg: '#F5F3FF', text: '#6D28D9', dot: '#7C3AED', label: 'Follow-up' },
};

const EDITABLE_STATUSES: Array<{ value: string; label: string }> = [
  { value: 'Open', label: 'Open' },
  { value: 'InProgress', label: 'In Progress' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Deferred', label: 'Deferred' },
];

interface Props {
  context: KriContext;
}

export default function GemsCalendarView({ context }: Props) {
  const navigateTo = useNavigate();
  const { effectiveIsAdmin, isAccountSuperAdmin } = useGemsViewMode(context);
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const [interactions, setInteractions] = useState<GemsInteractionRecord[]>([]);
  const [compliance, setCompliance] = useState<GemsComplianceRecord[]>([]);
  const [actions, setActions] = useState<GemsActionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<CalendarMode>('month');
  const [today] = useState(() => startOfLocalDay());
  const [currentDate, setCurrentDate] = useState(() => startOfMonth(new Date()));
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [selectedEntry, setSelectedEntry] = useState<ScheduleEntry | null>(null);
  const [dayOverflow, setDayOverflow] = useState<{ date: Date; items: ScheduleEntry[] } | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusError, setStatusError] = useState('');

  const loadSchedule = useCallback(async () => {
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
    void loadSchedule();
  }, [loadSchedule]);

  const allEntries = useMemo(
    () =>
      buildUnifiedScheduleEntries({
        interactions,
        compliance,
        actions,
        effectiveIsAdmin,
        context,
        currentUserProfile,
      }),
    [interactions, compliance, actions, effectiveIsAdmin, context, currentUserProfile],
  );

  const entries = useMemo(() => {
    if (typeFilter === 'all') return allEntries;
    if (typeFilter === 'compliance_expiry') {
      return allEntries.filter((e) => e.type === 'compliance_expiry' || e.type === 'compliance_renewal');
    }
    return allEntries.filter((e) => e.type === typeFilter);
  }, [allEntries, typeFilter]);

  const navigatePeriod = (direction: -1 | 1) => {
    if (mode === 'month') setCurrentDate((prev) => addMonths(prev, direction));
    else if (mode === 'week') setCurrentDate((prev) => addDays(prev, direction * 7));
    else if (mode === 'day') setCurrentDate((prev) => addDays(prev, direction));
    else setCurrentDate((prev) => addMonths(prev, direction));
  };

  const goToToday = () => {
    const now = startOfLocalDay();
    setCurrentDate(mode === 'month' || mode === 'agenda' ? startOfMonth(now) : now);
  };

  const headerLabel = useMemo(() => {
    if (mode === 'month' || mode === 'agenda') {
      return `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`;
    }
    if (mode === 'week') {
      const weekStart = startOfWeek(currentDate);
      const weekEnd = addDays(weekStart, 6);
      return `${weekStart.getDate()} ${MONTH_NAMES[weekStart.getMonth()]} - ${weekEnd.getDate()} ${MONTH_NAMES[weekEnd.getMonth()]} ${weekEnd.getFullYear()}`;
    }
    return `${currentDate.getDate()} ${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`;
  }, [currentDate, mode]);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, ScheduleEntry[]>();
    entries.forEach((e) => {
      if (!e.dateKey) return;
      if (!map.has(e.dateKey)) map.set(e.dateKey, []);
      map.get(e.dateKey)!.push(e);
    });
    return map;
  }, [entries]);

  const handleStatusChange = async (entry: ScheduleEntry, nextStatus: string) => {
    if (!entry.actionRecord || !entry.canEditStatus) return;
    setUpdatingStatus(true);
    setStatusError('');
    try {
      const updated = await updateActionRecord(context, entry.actionRecord.ID, { status: nextStatus });
      setActions((prev) => prev.map((a) => (a.ID === updated.ID ? updated : a)));
      if (nextStatus === 'Completed' || nextStatus === 'Cancelled') {
        setSelectedEntry(null);
      } else {
        setSelectedEntry({
          ...entry,
          status: updated.Status,
          actionRecord: updated,
        });
      }
    } catch (err: any) {
      setStatusError(String(err?.message || err || 'Failed to update status'));
    } finally {
      setUpdatingStatus(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress size={28} />
      </Box>
    );
  }

  const openEntry = (entry: ScheduleEntry) => {
    setStatusError('');
    setSelectedEntry(entry);
  };

  const renderEventPill = (entry: ScheduleEntry) => {
    const colors = ENTRY_STYLE[entry.type] || ENTRY_STYLE.action_due;
    return (
      <Box
        key={entry.id}
        onClick={() => openEntry(entry)}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          px: 0.7,
          py: 0.25,
          borderRadius: 1,
          mb: 0.35,
          cursor: 'pointer',
          background: colors.bg,
          color: colors.text,
          borderLeft: `2.5px solid ${colors.dot}`,
          transition: 'transform 0.1s, box-shadow 0.1s',
          '&:hover': {
            boxShadow: '0 1px 4px rgba(15, 23, 42, 0.1)',
            transform: 'translateY(-0.5px)',
          },
        }}
      >
        <Typography
          noWrap
          sx={{ fontSize: '0.69rem', fontWeight: 700, lineHeight: 1.35, flex: 1 }}
        >
          {entry.title}
        </Typography>
      </Box>
    );
  };

  const renderDayCell = (day: Date, isOutsideMonth: boolean) => {
    const key = formatScheduleDateKey(day);
    const dayEntries = entriesByDate.get(key) || [];
    const isToday = sameDay(day, today);
    const isPast = day < today;

    return (
      <Box
        key={key}
        sx={{
          minHeight: mode === 'month' ? 112 : mode === 'week' ? 150 : 80,
          p: 0.75,
          border: '1px solid #E2E8F0',
          background: isToday ? '#F5F7FF' : isOutsideMonth ? '#F8FAFC' : '#FFFFFF',
          opacity: isOutsideMonth ? 0.55 : 1,
          position: 'relative',
          overflow: 'hidden',
          transition: 'background-color 0.15s',
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: mode === 'day' ? 'flex-start' : 'space-between', alignItems: 'center', mb: 0.5 }}>
          <Typography
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: mode === 'day' ? 'auto' : 24,
              height: 24,
              px: mode === 'day' ? 1 : 0.5,
              borderRadius: 999,
              fontSize: mode === 'day' ? '0.96rem' : '0.76rem',
              fontWeight: isToday ? 800 : 600,
              backgroundColor: isToday ? '#4F46E5' : 'transparent',
              color: isToday ? '#FFFFFF' : isPast ? '#94A3B8' : '#0F172A',
            }}
          >
            {mode === 'day'
              ? day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
              : day.getDate()}
          </Typography>
          {mode !== 'day' && dayEntries.length > 0 && (
            <Typography sx={{ fontSize: '0.64rem', fontWeight: 700, color: '#94A3B8' }}>
              {dayEntries.length}
            </Typography>
          )}
        </Box>

        {mode !== 'day' && dayEntries.slice(0, 3).map(renderEventPill)}

        {mode !== 'day' && dayEntries.length > 3 && (
          <Button
            size="small"
            onClick={() => setDayOverflow({ date: day, items: dayEntries })}
            sx={{
              p: 0,
              px: 0.5,
              minWidth: 0,
              minHeight: 0,
              fontSize: '0.66rem',
              fontWeight: 700,
              color: '#4F46E5',
              textTransform: 'none',
            }}
          >
            +{dayEntries.length - 3} more
          </Button>
        )}

        {mode === 'day' && (
          <Stack spacing={1} sx={{ mt: 1.5 }}>
            {dayEntries.length === 0 && (
              <Box sx={{ py: 5, textAlign: 'center', borderRadius: 2, background: '#F8FAFC', border: '1px dashed #CBD5E1' }}>
                <Typography sx={{ fontSize: '0.86rem', fontWeight: 600, color: '#64748B' }}>
                  No events scheduled for this day.
                </Typography>
              </Box>
            )}
            {dayEntries.map((entry) => {
              const colors = ENTRY_STYLE[entry.type] || ENTRY_STYLE.action_due;
              return (
                <Paper
                  key={entry.id}
                  elevation={0}
                  onClick={() => openEntry(entry)}
                  sx={{
                    p: 1.75,
                    borderRadius: 2,
                    cursor: 'pointer',
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderLeft: `4px solid ${colors.dot}`,
                    '&:hover': { borderColor: '#4F46E5', boxShadow: '0 2px 10px rgba(15,23,42,0.06)' },
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1.5}>
                    <Box sx={{ minWidth: 0 }}>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.35 }}>
                        <Chip
                          label={colors.label}
                          size="small"
                          sx={{ height: 20, fontSize: '0.66rem', fontWeight: 700, background: colors.bg, color: colors.text }}
                        />
                        <Typography sx={{ fontWeight: 700, fontSize: '0.92rem', color: '#0F172A' }}>
                          {entry.title}
                        </Typography>
                      </Stack>
                      <Typography sx={{ fontSize: '0.78rem', color: '#64748B' }}>
                        {entry.subtitle}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      {entry.actionRecord && !entry.canEditStatus && (
                        <Tooltip title={`Read-only: only ${entry.ownerName} or a Super Admin can change status`}>
                          <LockOutlinedIcon sx={{ fontSize: 15, color: '#94A3B8' }} />
                        </Tooltip>
                      )}
                      <Chip
                        label={entry.status}
                        size="small"
                        sx={{ fontWeight: 700, fontSize: '0.7rem', background: colors.bg, color: colors.text }}
                      />
                    </Stack>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        )}
      </Box>
    );
  };

  const renderMonthView = () => {
    const startOfMonthD = startOfMonth(currentDate);
    const endOfMonthD = endOfMonth(currentDate);
    const startDay = startOfWeek(startOfMonthD);
    const weeks: Date[][] = [];
    let current = startDay;
    while (current <= endOfMonthD || weeks.length === 0 || weeks[weeks.length - 1].length < 7) {
      const week: Date[] = [];
      for (let i = 0; i < 7; i++) {
        week.push(current);
        current = addDays(current, 1);
      }
      weeks.push(week);
      if (current > endOfMonthD && weeks.length >= 4) break;
    }

    return (
      <Box sx={{ borderRadius: 2, overflow: 'hidden', border: '1px solid #E2E8F0' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', background: '#F8FAFC' }}>
          {DAY_NAMES.map((name) => (
            <Box
              key={name}
              sx={{
                p: 1,
                textAlign: 'center',
                fontWeight: 700,
                fontSize: '0.72rem',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: '#64748B',
                borderBottom: '1px solid #E2E8F0',
              }}
            >
              {name}
            </Box>
          ))}
        </Box>
        {weeks.map((week, wi) => (
          <Box key={wi} sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
            {week.map((day) => renderDayCell(day, !sameMonth(day, currentDate)))}
          </Box>
        ))}
      </Box>
    );
  };

  const renderWeekView = () => {
    const weekStart = startOfWeek(currentDate);
    const days: Date[] = [];
    for (let i = 0; i < 7; i++) days.push(addDays(weekStart, i));

    return (
      <Box sx={{ borderRadius: 2, overflow: 'hidden', border: '1px solid #E2E8F0' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', background: '#F8FAFC' }}>
          {DAY_NAMES.map((name, i) => {
            const day = days[i];
            const isToday = sameDay(day, today);
            return (
              <Box
                key={name}
                sx={{
                  p: 1,
                  textAlign: 'center',
                  fontWeight: 700,
                  fontSize: '0.74rem',
                  color: isToday ? '#4F46E5' : '#64748B',
                  borderBottom: '2px solid',
                  borderColor: isToday ? '#4F46E5' : '#E2E8F0',
                }}
              >
                {name} {day.getDate()}
              </Box>
            );
          })}
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
          {days.map((day) => renderDayCell(day, false))}
        </Box>
      </Box>
    );
  };

  const renderAgendaView = () => {
    if (entries.length === 0) {
      return (
        <Box sx={{ p: 5, textAlign: 'center', borderRadius: 2, background: '#F8FAFC', border: '1px dashed #CBD5E1' }}>
          <EventBusyIcon sx={{ fontSize: 40, color: '#94A3B8', mb: 1 }} />
          <Typography sx={{ fontWeight: 700, color: '#475569' }}>No scheduled items match this filter</Typography>
        </Box>
      );
    }

    const grouped = new Map<string, ScheduleEntry[]>();
    entries.forEach((entry) => {
      const key = entry.dateKey || formatScheduleDate(entry.date);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(entry);
    });

    return (
      <Stack spacing={2}>
        {Array.from(grouped.entries()).map(([key, items]) => (
          <Box key={key}>
            <Typography sx={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B', mb: 0.75 }}>
              {formatScheduleDate(key)}
            </Typography>
            <Stack spacing={0.85}>
              {items.map((entry) => {
                const colors = ENTRY_STYLE[entry.type] || ENTRY_STYLE.action_due;
                return (
                  <Paper
                    key={entry.id}
                    elevation={0}
                    onClick={() => openEntry(entry)}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      cursor: 'pointer',
                      border: '1px solid #E2E8F0',
                      borderLeft: `4px solid ${colors.dot}`,
                      '&:hover': { borderColor: '#4F46E5' },
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.25 }}>
                          <Chip label={colors.label} size="small" sx={{ height: 20, fontSize: '0.66rem', fontWeight: 700, background: colors.bg, color: colors.text }} />
                          <Typography sx={{ fontWeight: 700, fontSize: '0.88rem', color: '#0F172A' }}>{entry.title}</Typography>
                        </Stack>
                        <Typography sx={{ fontSize: '0.76rem', color: '#64748B' }}>{entry.subtitle}</Typography>
                      </Box>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        {entry.actionRecord && !entry.canEditStatus && (
                          <Tooltip title={`Read-only: only ${entry.ownerName} or a Super Admin can change status`}>
                            <LockOutlinedIcon sx={{ fontSize: 15, color: '#94A3B8' }} />
                          </Tooltip>
                        )}
                        <Chip label={entry.status} size="small" sx={{ fontWeight: 700, fontSize: '0.7rem', background: colors.bg, color: colors.text }} />
                      </Stack>
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          </Box>
        ))}
      </Stack>
    );
  };

  const filterChips = [
    { key: 'all', label: 'All Events', color: '#0F172A', count: allEntries.length },
    { key: 'follow_up', label: 'Follow-ups', color: '#6D28D9', count: allEntries.filter((e) => e.type === 'follow_up').length },
    { key: 'meeting', label: 'Meetings', color: '#4338CA', count: allEntries.filter((e) => e.type === 'meeting').length },
    ...(effectiveIsAdmin
      ? [{
          key: 'compliance_expiry',
          label: 'Compliance',
          color: '#C2410C',
          count: allEntries.filter((e) => e.type === 'compliance_expiry' || e.type === 'compliance_renewal').length,
        }]
      : []),
    { key: 'action_due', label: 'Due Items', color: '#0F766E', count: allEntries.filter((e) => e.type === 'action_due').length },
    { key: 'action_overdue', label: 'Overdue', color: '#DC2626', count: allEntries.filter((e) => e.type === 'action_overdue').length },
  ];

  return (
    <Box sx={{ px: { xs: 2, md: 3.5 }, pb: 4 }}>
      <Paper elevation={0} sx={{ borderRadius: 3, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
        <Box sx={{ p: 2.5, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', md: 'center' }} spacing={1.5}>
            <Box>
              <Stack direction="row" alignItems="center" spacing={1}>
                <CalendarMonthIcon sx={{ color: '#4F46E5' }} />
                <Typography sx={{ fontWeight: 800, fontSize: '1.15rem', color: '#0F172A', letterSpacing: '-0.02em' }}>
                  {headerLabel}
                </Typography>
                <Chip
                  label={effectiveIsAdmin ? 'All Team Calendar' : 'My Calendar'}
                  size="small"
                  sx={{
                    height: 22,
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    backgroundColor: effectiveIsAdmin ? '#EEF2FF' : '#F0FDFA',
                    color: effectiveIsAdmin ? '#4338CA' : '#0F766E',
                  }}
                />
              </Stack>
              <Typography sx={{ fontSize: '0.78rem', color: '#64748B', mt: 0.35 }}>
                Click any scheduled event to view full notes or update action status
                {effectiveIsAdmin && !isAccountSuperAdmin ? ' (Admins view all team events; only owners or Super Admins edit other statuses).' : '.'}
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <ToggleButtonGroup
                value={mode}
                exclusive
                onChange={(_, v) => v && setMode(v)}
                size="small"
              >
                <ToggleButton value="month" sx={{ fontWeight: 700, fontSize: '0.74rem', px: 1.25 }}>
                  <CalendarMonthIcon sx={{ fontSize: 15, mr: 0.5 }} /> Month
                </ToggleButton>
                <ToggleButton value="week" sx={{ fontWeight: 700, fontSize: '0.74rem', px: 1.25 }}>
                  <ViewWeekIcon sx={{ fontSize: 15, mr: 0.5 }} /> Week
                </ToggleButton>
                <ToggleButton value="day" sx={{ fontWeight: 700, fontSize: '0.74rem', px: 1.25 }}>
                  <TodayIcon sx={{ fontSize: 15, mr: 0.5 }} /> Day
                </ToggleButton>
                <ToggleButton value="agenda" sx={{ fontWeight: 700, fontSize: '0.74rem', px: 1.25 }}>
                  <ViewAgendaIcon sx={{ fontSize: 15, mr: 0.5 }} /> Agenda
                </ToggleButton>
              </ToggleButtonGroup>

              <Divider orientation="vertical" flexItem />

              <Button
                size="small"
                variant="outlined"
                onClick={goToToday}
                sx={{ fontWeight: 700, fontSize: '0.74rem', borderRadius: 2, borderColor: '#E2E8F0', color: '#0F172A' }}
              >
                Today
              </Button>
              <IconButton size="small" onClick={() => navigatePeriod(-1)} sx={{ border: '1px solid #E2E8F0', borderRadius: 2 }}>
                <ChevronLeftIcon fontSize="small" />
              </IconButton>
              <IconButton size="small" onClick={() => navigatePeriod(1)} sx={{ border: '1px solid #E2E8F0', borderRadius: 2 }}>
                <ChevronRightIcon fontSize="small" />
              </IconButton>
              <Tooltip title="Refresh schedule">
                <IconButton size="small" onClick={() => void loadSchedule()} sx={{ border: '1px solid #E2E8F0', borderRadius: 2 }}>
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Button
                component={RouterLink}
                to="/gems/actions"
                size="small"
                variant="contained"
                startIcon={<AddTaskIcon sx={{ fontSize: 15 }} />}
                sx={{ fontWeight: 700, fontSize: '0.74rem', borderRadius: 2 }}
              >
                Manage Actions
              </Button>
            </Stack>
          </Stack>

          <Stack direction="row" spacing={1} sx={{ mt: 1.75, flexWrap: 'wrap', rowGap: 1 }}>
            {filterChips.map(({ key, label, color, count }) => {
              const active = typeFilter === key;
              return (
                <Chip
                  key={key}
                  label={`${label} (${count})`}
                  size="small"
                  clickable
                  onClick={() => setTypeFilter(key)}
                  sx={{
                    fontWeight: 700,
                    fontSize: '0.72rem',
                    background: active ? color : `${color}12`,
                    color: active ? '#FFFFFF' : color,
                    borderRadius: 1.5,
                    '&:hover': { background: active ? color : `${color}22` },
                  }}
                />
              );
            })}
          </Stack>
        </Box>

        <Box sx={{ p: 2 }}>
          {mode === 'month' && renderMonthView()}
          {mode === 'week' && renderWeekView()}
          {mode === 'day' && renderDayCell(currentDate, false)}
          {mode === 'agenda' && renderAgendaView()}
        </Box>

        {allEntries.length === 0 && (
          <Box sx={{ px: 4, pb: 5, textAlign: 'center' }}>
            <EventBusyIcon sx={{ fontSize: 44, color: '#94A3B8', mb: 1 }} />
            <Typography sx={{ fontWeight: 700, color: '#475569' }}>No scheduled events found</Typography>
            <Typography sx={{ fontSize: '0.84rem', color: '#94A3B8' }}>
              Log interaction follow-ups, schedule meetings, or create action items to populate your calendar.
            </Typography>
          </Box>
        )}
      </Paper>

      {/* Event Details & Action Controls Modal */}
      <Dialog
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        maxWidth="sm"
        fullWidth
      >
        {selectedEntry && (() => {
          const colors = ENTRY_STYLE[selectedEntry.type] || ENTRY_STYLE.action_due;
          return (
            <>
              <DialogTitle sx={{ pb: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{ mb: 0.75 }}>
                  <Chip
                    label={colors.label}
                    size="small"
                    sx={{ fontWeight: 700, fontSize: '0.7rem', background: colors.bg, color: colors.text }}
                  />
                  <Chip
                    label={selectedEntry.status}
                    size="small"
                    variant="outlined"
                    sx={{ fontWeight: 700, fontSize: '0.7rem' }}
                  />
                </Stack>
                <Typography sx={{ fontWeight: 800, fontSize: '1.08rem', color: '#0F172A' }}>
                  {selectedEntry.title}
                </Typography>
              </DialogTitle>
              <DialogContent dividers>
                <Stack spacing={1.75}>
                  <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <ScheduleIcon sx={{ fontSize: 16, color: '#64748B' }} />
                      <Typography sx={{ fontSize: '0.84rem', fontWeight: 600, color: '#0F172A' }}>
                        {formatScheduleDate(selectedEntry.date)}
                      </Typography>
                    </Stack>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <PersonOutlineIcon sx={{ fontSize: 16, color: '#64748B' }} />
                      <Typography sx={{ fontSize: '0.84rem', fontWeight: 600, color: '#0F172A' }}>
                        {selectedEntry.ownerName}
                      </Typography>
                    </Stack>
                  </Stack>

                  <Typography sx={{ fontSize: '0.84rem', color: '#475569' }}>
                    {selectedEntry.subtitle}
                  </Typography>

                  {selectedEntry.description && (
                    <Box sx={{ p: 1.5, borderRadius: 2, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                      <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B', mb: 0.5 }}>
                        Details & Context
                      </Typography>
                      <Typography sx={{ fontSize: '0.84rem', color: '#1E293B', whiteSpace: 'pre-wrap' }}>
                        {selectedEntry.description}
                      </Typography>
                    </Box>
                  )}

                  {selectedEntry.actionRecord && (
                    <Box sx={{ p: 1.5, borderRadius: 2, background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                      <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B', mb: 1 }}>
                        Calendar Action Status
                      </Typography>

                      {statusError && (
                        <Alert severity="error" sx={{ mb: 1.25, borderRadius: 2 }}>
                          {statusError}
                        </Alert>
                      )}

                      {selectedEntry.canEditStatus ? (
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          {EDITABLE_STATUSES.map((opt) => {
                            const isCurrent = selectedEntry.actionRecord?.Status === opt.value;
                            return (
                              <Button
                                key={opt.value}
                                size="small"
                                variant={isCurrent ? 'contained' : 'outlined'}
                                disabled={updatingStatus || isCurrent}
                                startIcon={opt.value === 'Completed' ? <CheckCircleOutlineIcon sx={{ fontSize: 15 }} /> : undefined}
                                onClick={() => void handleStatusChange(selectedEntry, opt.value)}
                                sx={{
                                  fontWeight: 700,
                                  fontSize: '0.76rem',
                                  borderRadius: 2,
                                }}
                              >
                                {opt.label}
                              </Button>
                            );
                          })}
                        </Stack>
                      ) : (
                        <Alert severity="info" icon={<LockOutlinedIcon fontSize="small" />} sx={{ borderRadius: 2 }}>
                          Read-only for Administrators: only <strong>{selectedEntry.ownerName}</strong> or a Super Administrator can update this action&apos;s status.
                        </Alert>
                      )}
                    </Box>
                  )}
                </Stack>
              </DialogContent>
              <DialogActions sx={{ px: 3, py: 1.75 }}>
                <Button onClick={() => setSelectedEntry(null)}>Close</Button>
                <Button
                  variant="contained"
                  endIcon={<OpenInNewIcon sx={{ fontSize: 15 }} />}
                  onClick={() => {
                    const target = selectedEntry.route;
                    setSelectedEntry(null);
                    navigateTo(target);
                  }}
                >
                  Open Record
                </Button>
              </DialogActions>
            </>
          );
        })()}
      </Dialog>

      {/* Overflow Day List Modal */}
      <Dialog
        open={Boolean(dayOverflow)}
        onClose={() => setDayOverflow(null)}
        maxWidth="xs"
        fullWidth
      >
        {dayOverflow && (
          <>
            <DialogTitle sx={{ fontWeight: 800, fontSize: '1rem' }}>
              {dayOverflow.date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} ({dayOverflow.items.length})
            </DialogTitle>
            <DialogContent dividers>
              <Stack spacing={1}>
                {dayOverflow.items.map((entry) => {
                  const colors = ENTRY_STYLE[entry.type] || ENTRY_STYLE.action_due;
                  return (
                    <Box
                      key={entry.id}
                      onClick={() => {
                        setDayOverflow(null);
                        openEntry(entry);
                      }}
                      sx={{
                        p: 1.25,
                        borderRadius: 2,
                        cursor: 'pointer',
                        border: '1px solid #E2E8F0',
                        borderLeft: `4px solid ${colors.dot}`,
                        '&:hover': { borderColor: '#4F46E5', background: '#F8FAFC' },
                      }}
                    >
                      <Typography sx={{ fontWeight: 700, fontSize: '0.84rem', color: '#0F172A' }}>{entry.title}</Typography>
                      <Typography sx={{ fontSize: '0.74rem', color: '#64748B' }}>{entry.subtitle}</Typography>
                    </Box>
                  );
                })}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setDayOverflow(null)}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}

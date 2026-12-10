import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  Avatar,
  Chip,
  IconButton,
  InputAdornment,
  TextField,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Select,
  MenuItem,
  FormControl,
  Grid,
  Stack,
  Button,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import GridViewIcon from '@mui/icons-material/GridView';
import TableRowsIcon from '@mui/icons-material/TableRows';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import BusinessIcon from '@mui/icons-material/Business';
import EventIcon from '@mui/icons-material/Event';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { openKairosAddContact } from '../gems/GemsInteractionLogForm';
import { useNavigate } from 'react-router-dom';
import { downloadCsv, escapeCsv } from '../../utils/exportCsv';
import { useGemsViewMode } from '../../utils/gemsRbac';
import { KriContext } from '../../../../types/kri';
import { getClients } from '../../services/graphApi';
import { getGemsInteractions, GemsInteractionRecord, loadGemsStakeholders } from '../../services/gemsApi';
import { filterGemsEligibleClients, isInteractionUploadedByCurrentUser } from '../../utils/gemsScope';
import { useStore } from '../../store/useStore';
import {
  getContactCompanyGroup,
  matchesStakeholderQuery,
} from '../../utils/contactSearch';
import KriStageBadge from '../shared/KriStageBadge';
import ClientCard from '../clients/ClientCard';
import { TableSkeleton, CardSkeleton } from '../shared/LoadingState';
import EmptyState from '../shared/EmptyState';
import GemsScheduleMeetingDialog from '../meetings/GemsScheduleMeetingDialog';

const ROW_COLORS = ['#6757EF', '#2196F3', '#00BFA5', '#FF7043', '#FFB300', '#E91E63', '#9C27B0', '#0097A7'];
const SORT_OPTIONS = ['Company / Agency', 'Recent (Yours)', 'Newest', 'Oldest', 'Name A-Z', 'Stage'] as const;

interface Props {
  context: KriContext;
}

export default function GemsStakeholderList({ context }: Props) {
  const { effectiveIsAdmin } = useGemsViewMode(context);
  const navigate = useNavigate();
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const [clients, setClients] = useState<any[]>([]);
  const [interactions, setInteractions] = useState<GemsInteractionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [companyFilter, setCompanyFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('Company / Agency');
  const [view, setView] = useState<'grid' | 'table'>('table');
  const [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      loadGemsStakeholders(context).catch(() => getClients(context).then(filterGemsEligibleClients)),
      getGemsInteractions(context).catch(() => [] as GemsInteractionRecord[]),
    ])
      .then(([data, inters]) => {
        if (cancelled) return;
        setClients(data);
        setInteractions(inters);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [context]);

  const gemsClients = useMemo(() => filterGemsEligibleClients(clients), [clients]);

  const personalLastLoggedMs = useMemo(() => {
    const map = new Map<string, number>();
    interactions
      .filter((item) => isInteractionUploadedByCurrentUser(item, context, currentUserProfile))
      .forEach((item) => {
        const cid = String(item.ClientID || '').trim();
        if (!cid) return;
        const ms = item.LoggedAt ? new Date(item.LoggedAt).getTime() : 0;
        if (ms > (map.get(cid) ?? 0)) map.set(cid, ms);
      });
    return map;
  }, [interactions, context, currentUserProfile]);

  const companyOptions = useMemo(() => {
    const counts = new Map<string, number>();
    gemsClients.forEach((c) => {
      const group = getContactCompanyGroup(c);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [gemsClients]);

  const filtered = useMemo(() => {
    return gemsClients.filter((c) => {
      if (companyFilter !== 'all' && getContactCompanyGroup(c) !== companyFilter) {
        return false;
      }
      return matchesStakeholderQuery(c, search);
    });
  }, [gemsClients, search, companyFilter]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    return list.sort((a, b) => {
      const aName = `${a.FirstName || ''} ${a.LastName || ''}`.trim().toLowerCase();
      const bName = `${b.FirstName || ''} ${b.LastName || ''}`.trim().toLowerCase();
      switch (sortBy) {
        case 'Company / Agency': {
          const groupCmp = getContactCompanyGroup(a).localeCompare(getContactCompanyGroup(b), undefined, { sensitivity: 'base' });
          return groupCmp !== 0 ? groupCmp : aName.localeCompare(bName, undefined, { sensitivity: 'base' });
        }
        case 'Recent (Yours)': {
          const aRecent = personalLastLoggedMs.get(String(a.ID)) ?? 0;
          const bRecent = personalLastLoggedMs.get(String(b.ID)) ?? 0;
          if (aRecent !== bRecent) return bRecent - aRecent;
          const groupCmp = getContactCompanyGroup(a).localeCompare(getContactCompanyGroup(b), undefined, { sensitivity: 'base' });
          return groupCmp !== 0 ? groupCmp : aName.localeCompare(bName, undefined, { sensitivity: 'base' });
        }
        case 'Oldest':
          return new Date(a.DateRegistered || 0).getTime() - new Date(b.DateRegistered || 0).getTime();
        case 'Name A-Z':
          return aName.localeCompare(bName, undefined, { sensitivity: 'base' });
        case 'Stage':
          return `${a.KRIStage || ''}`.localeCompare(`${b.KRIStage || ''}`) || aName.localeCompare(bName);
        default:
          return new Date(b.DateRegistered || 0).getTime() - new Date(a.DateRegistered || 0).getTime();
      }
    });
  }, [filtered, sortBy, personalLastLoggedMs]);

  const groupedSections = useMemo(() => {
    if (sortBy !== 'Company / Agency' && sortBy !== 'Recent (Yours)') {
      return null;
    }
    const map = new Map<string, any[]>();
    sorted.forEach((client) => {
      const isRecent = sortBy === 'Recent (Yours)' && (personalLastLoggedMs.get(String(client.ID)) ?? 0) > 0;
      const group = isRecent ? 'Recent (Logged by you)' : getContactCompanyGroup(client);
      if (!map.has(group)) map.set(group, []);
      map.get(group)!.push(client);
    });
    return Array.from(map.entries());
  }, [sorted, sortBy, personalLastLoggedMs]);

  const handleExport = () => {
    const headers = ['Name', 'Agency', 'JobTitle', 'Email', 'Phone', 'KRIStage', 'ProjectName'];
    const rows = filtered.map((c) => [
      escapeCsv(`${c.FirstName || ''} ${c.LastName || ''}`.trim()),
      escapeCsv(c.CompanyName || ''),
      escapeCsv(c.JobTitle || ''),
      escapeCsv(c.Email || ''),
      escapeCsv(c.Phone || ''),
      escapeCsv(c.KRIStage || ''),
      escapeCsv(c.ProjectName || ''),
    ].join(','));
    downloadCsv(`gems-stakeholders-${new Date().toISOString().slice(0, 10)}.csv`, [headers.join(','), ...rows]);
  };

  const renderClientRow = (client: any, index: number) => (
    <TableRow
      key={client.ID}
      hover
      onClick={() => navigate(`/gems/stakeholders/${client.ID}`)}
      sx={{ cursor: 'pointer' }}
    >
      <TableCell>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Avatar
            src={client.PhotoUrl || undefined}
            sx={{
              width: 36,
              height: 36,
              fontSize: '0.8rem',
              fontWeight: 700,
              background: ROW_COLORS[index % ROW_COLORS.length],
              flexShrink: 0,
            }}
          >
            {String(client.FirstName || 'C')[0]}
            {String(client.LastName || '')[0] || ''}
          </Avatar>
          <Box>
            <Typography sx={{ fontWeight: 600, fontSize: '0.88rem', color: '#1A1D23' }}>
              {client.FirstName} {client.LastName}
            </Typography>
            <Typography sx={{ fontSize: '0.72rem', color: '#7B8FA6' }}>
              {client.CompanyName}
            </Typography>
          </Box>
        </Box>
      </TableCell>
      <TableCell>
        <Typography sx={{ fontSize: '0.88rem', color: '#4A5568' }}>
          {client.CompanyName || '-'}
        </Typography>
      </TableCell>
      <TableCell>
        <Typography sx={{ fontSize: '0.88rem', color: '#4A5568' }}>
          {client.JobTitle || '-'}
        </Typography>
      </TableCell>
      <TableCell>
        <Typography sx={{ fontSize: '0.88rem', color: '#4A5568' }}>
          {client.Email}
        </Typography>
      </TableCell>
      <TableCell>
        <Typography sx={{ fontSize: '0.88rem', color: '#4A5568' }}>
          {client.Phone || '-'}
        </Typography>
      </TableCell>
      <TableCell>
        <KriStageBadge stage={client.KRIStage} />
      </TableCell>
    </TableRow>
  );

  return (
    <Box sx={{ p: 3.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 3, gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800, color: '#1A1D23', mb: 0.25 }}>
            Global Stakeholder Registry
          </Typography>
          <Typography sx={{ fontSize: '0.83rem', color: '#7B8FA6', fontWeight: 500 }}>
            {filtered.length !== gemsClients.length
              ? `Showing ${filtered.length} of ${gemsClients.length} stakeholders`
              : `${gemsClients.length} synced stakeholders across ${companyOptions.length} agencies & organisations`}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap">
          <Button
            size="small"
            variant="contained"
            startIcon={<PersonAddAlt1Icon />}
            endIcon={<OpenInNewIcon sx={{ fontSize: '14px !important' }} />}
            onClick={() => openKairosAddContact(context)}
            sx={{
              fontWeight: 700,
              borderRadius: 2,
              textTransform: 'none',
              background: '#4F46E5',
              '&:hover': { background: '#4338CA' },
            }}
          >
            Add Contact in KAIROS
          </Button>
          <Button size="small" variant="outlined" startIcon={<EventIcon />} onClick={() => setScheduleOpen(true)} sx={{ fontWeight: 700, borderRadius: 2 }}>
            Schedule Meeting
          </Button>
          {effectiveIsAdmin && (
            <Button size="small" variant="outlined" startIcon={<FileDownloadIcon />} onClick={handleExport} sx={{ fontWeight: 700, borderRadius: 2 }}>
              Export (CSV + PDF)
            </Button>
          )}
        </Stack>
      </Box>

      <Paper sx={{ borderRadius: 3, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: 'calc(100vh - 290px)', minHeight: 640 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2.5, py: 2, borderBottom: '1px solid #F0F2F5', flexWrap: 'wrap' }}>
          <Typography sx={{ fontWeight: 700, fontSize: '1rem', color: '#1A1D23', mr: 0.5 }}>
            Contacts
          </Typography>

          <Box sx={{ flex: 1 }} />

          <TextField
            placeholder="Search name, company, agency (e.g. NUPRC), title..."
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ minWidth: { xs: '100%', sm: 290 } }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 18, color: '#94A3B8' }} />
                </InputAdornment>
              ),
              endAdornment: search ? (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setSearch('')} edge="end">
                    <ClearIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />

          <FormControl size="small">
            <Select
              value={companyFilter}
              onChange={(e) => setCompanyFilter(String(e.target.value))}
              sx={{ fontSize: '0.82rem', minWidth: 185, borderRadius: 2 }}
              renderValue={(value) =>
                value === 'all' ? 'Company / Agency: All' : `Company: ${value}`
              }
            >
              <MenuItem value="all">All Companies & Agencies ({gemsClients.length})</MenuItem>
              {companyOptions.map((opt) => (
                <MenuItem key={opt.name} value={opt.name}>
                  {opt.name} ({opt.count})
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small">
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(String(e.target.value))}
              sx={{ fontSize: '0.82rem', minWidth: 165, borderRadius: 2 }}
              renderValue={(value) => `Group / Sort: ${value}`}
            >
              {SORT_OPTIONS.map((o) => (
                <MenuItem key={o} value={o}>
                  {o}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <Box sx={{ display: 'flex', border: '1px solid #E8ECF0', borderRadius: 2, overflow: 'hidden' }}>
            {([{ val: 'table', Icon: TableRowsIcon }, { val: 'grid', Icon: GridViewIcon }] as const).map(({ val, Icon }) => (
              <Box
                key={val}
                onClick={() => setView(val)}
                sx={{
                  px: 1.25,
                  py: 0.75,
                  cursor: 'pointer',
                  background: view === val ? '#6757EF' : 'transparent',
                  display: 'flex',
                  alignItems: 'center',
                  '&:hover': { background: view === val ? '#5A4ADF' : '#F5F6FA' },
                }}
              >
                <Icon sx={{ fontSize: 18, color: view === val ? '#FFFFFF' : '#7B8FA6' }} />
              </Box>
            ))}
          </Box>
        </Box>

        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {loading ? (
            view === 'grid' ? (
              <Box sx={{ p: 2.5 }}>
                <Grid container spacing={2.5}>
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Grid key={i} item xs={12} sm={6} md={4} lg={3}>
                      <CardSkeleton />
                    </Grid>
                  ))}
                </Grid>
              </Box>
            ) : (
              <TableSkeleton />
            )
          ) : sorted.length === 0 ? (
            <Box sx={{ p: 4, textAlign: 'center' }}>
              <EmptyState type={search || companyFilter !== 'all' ? 'search' : 'clients'} />
              <Button
                variant="contained"
                size="small"
                startIcon={<PersonAddAlt1Icon />}
                endIcon={<OpenInNewIcon sx={{ fontSize: '14px !important' }} />}
                onClick={() => openKairosAddContact(context)}
                sx={{
                  mt: 2,
                  fontWeight: 700,
                  borderRadius: 2,
                  textTransform: 'none',
                  background: '#4F46E5',
                  '&:hover': { background: '#4338CA' },
                }}
              >
                Add Missing Contact in KAIROS
              </Button>
            </Box>
          ) : view === 'grid' ? (
            <Box sx={{ p: 2.5 }}>
              {groupedSections ? (
                <Stack spacing={3}>
                  {groupedSections.map(([groupName, groupClients]) => (
                    <Box key={groupName}>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
                        <BusinessIcon sx={{ fontSize: 16, color: groupName.startsWith('Recent') ? '#0F766E' : '#4F46E5' }} />
                        <Typography sx={{ fontWeight: 800, fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: groupName.startsWith('Recent') ? '#0F766E' : '#334155' }}>
                          {groupName}
                        </Typography>
                        <Chip label={groupClients.length} size="small" sx={{ height: 20, fontSize: '0.68rem', fontWeight: 700 }} />
                      </Stack>
                      <Grid container spacing={2.5}>
                        {groupClients.map((client: any) => (
                          <Grid key={client.ID} item xs={12} sm={6} md={4} lg={3}>
                            <ClientCard client={client} />
                          </Grid>
                        ))}
                      </Grid>
                    </Box>
                  ))}
                </Stack>
              ) : (
                <Grid container spacing={2.5}>
                  {sorted.map((client) => (
                    <Grid key={client.ID} item xs={12} sm={6} md={4} lg={3}>
                      <ClientCard client={client} />
                    </Grid>
                  ))}
                </Grid>
              )}
            </Box>
          ) : (
            <Box>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Stakeholder</TableCell>
                    <TableCell>Agency / Company</TableCell>
                    <TableCell>Job Title</TableCell>
                    <TableCell>Email</TableCell>
                    <TableCell>Phone</TableCell>
                    <TableCell>Stage</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {groupedSections
                    ? groupedSections.map(([groupName, groupClients]) => (
                        <React.Fragment key={groupName}>
                          <TableRow sx={{ backgroundColor: groupName.startsWith('Recent') ? '#F0FDFA' : '#F8FAFC' }}>
                            <TableCell colSpan={6} sx={{ py: 1, px: 2.5 }}>
                              <Stack direction="row" spacing={1} alignItems="center">
                                <BusinessIcon sx={{ fontSize: 15, color: groupName.startsWith('Recent') ? '#0F766E' : '#475569' }} />
                                <Typography
                                  sx={{
                                    fontSize: '0.74rem',
                                    fontWeight: 800,
                                    letterSpacing: '0.06em',
                                    textTransform: 'uppercase',
                                    color: groupName.startsWith('Recent') ? '#0F766E' : '#334155',
                                  }}
                                >
                                  {groupName}
                                </Typography>
                                <Chip
                                  label={`${groupClients.length} contact${groupClients.length === 1 ? '' : 's'}`}
                                  size="small"
                                  sx={{
                                    height: 19,
                                    fontSize: '0.66rem',
                                    fontWeight: 700,
                                    backgroundColor: groupName.startsWith('Recent') ? '#CCFBF1' : '#E2E8F0',
                                    color: groupName.startsWith('Recent') ? '#0F766E' : '#334155',
                                  }}
                                />
                              </Stack>
                            </TableCell>
                          </TableRow>
                          {groupClients.map((client: any, idx: number) => renderClientRow(client, idx))}
                        </React.Fragment>
                      ))
                    : sorted.map((client, index) => renderClientRow(client, index))}
                </TableBody>
              </Table>
            </Box>
          )}
        </Box>
      </Paper>

      <GemsScheduleMeetingDialog
        context={context}
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        onSaved={() => {}}
      />
    </Box>
  );
}

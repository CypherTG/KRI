import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import FolderSpecialOutlinedIcon from '@mui/icons-material/FolderSpecialOutlined';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import { KriContext } from '../../../../types/kri';
import { IClient, IKRIUser } from '../../services/graphApi';
import {
  GEMS_CATEGORY_POINTS,
  GemsInteractionRecord,
  logGemsInteraction,
} from '../../services/gemsApi';
import { getProjectLookupOptions } from '../../services/sharepointProvisioning';
import {
  GEMS_AGENCY_OPTIONS,
  isInteractionUploadedByCurrentUser,
  normalizeGemsAgency,
} from '../../utils/gemsScope';
import { normalizeLookupKey, normalizeLookupText, userDisplayName } from '../../utils/lookupHelpers';
import {
  buildContactPickerOptions,
  ContactOptionItem,
  formatRelativeDays,
} from '../../utils/contactSearch';
import { useStore } from '../../store/useStore';

export type GemsCategory = keyof typeof GEMS_CATEGORY_POINTS;
export type GemsBusinessArm = 'INTERKONSTRUCT' | 'KCC' | 'PMT7' | 'NGNEERED PROJECTS' | 'LIBCC';

export const GEMS_CATEGORY_COPY: Array<{
  value: GemsCategory;
  label: string;
  role: string;
  influence: number;
  headline: string;
  description: string;
}> = [
  {
    value: 'Crown Jewel',
    label: 'Crown Jewel',
    role: 'Approver',
    influence: 90,
    headline: 'Final Authority / High Influence',
    description:
      'Final decision-makers responsible for approvals, permits, and authorizations. They hold the ultimate authority to approve or reject proposals and initiatives.',
  },
  {
    value: 'Pearl',
    label: 'Pearl',
    role: 'Recommender',
    influence: 75,
    headline: 'Technical Input / Medium-High Influence',
    description:
      'Provide technical input and shape decisions before final approval. They influence the direction and quality of proposals through expert recommendations.',
  },
  {
    value: 'Coral',
    label: 'Coral',
    role: 'Connector',
    influence: 60,
    headline: 'Network Access / Medium Influence',
    description:
      'Facilitate introductions and provide access to key stakeholders. They bridge gaps between diverse groups and enable communication channels. They also aid with Certifications and Permits.',
  },
  {
    value: 'Ruby',
    label: 'Ruby',
    role: 'Informant',
    influence: 45,
    headline: 'Intelligence / Low-Medium Influence',
    description:
      'Provide insights, updates, and early information on processes and requirements. They are valuable sources of intelligence and market knowledge.',
  },
];

export const GEMS_INTERACTION_TYPES = ['Physical Meeting', 'Virtual Meeting', 'Email'] as const;
export const GEMS_BUSINESS_ARMS: GemsBusinessArm[] = ['INTERKONSTRUCT', 'KCC', 'PMT7', 'NGNEERED PROJECTS', 'LIBCC'];

export function gemsClientLabel(client: Partial<IClient> | null | undefined): string {
  if (!client) return '';
  const name = `${client.FirstName || ''} ${client.LastName || ''}`.trim();
  return name || client.Title || client.CompanyName || `Contact ${client.ID || ''}`.trim();
}

export function gemsReportingMonth(value = new Date()): string {
  return value.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function gemsWeekStartIso(value = new Date()): string {
  const date = new Date(value);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

export function isCurrentCalendarMonth(value: string): boolean {
  if (!value) return false;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  const now = new Date();
  return parsed.getMonth() === now.getMonth() && parsed.getFullYear() === now.getFullYear();
}

export function isProjectRequiredForCategory(category: string): boolean {
  return category === 'Pearl' || category === 'Crown Jewel';
}

function getCategoryMeta(category: string) {
  return (
    GEMS_CATEGORY_COPY.find((item) => item.value === category) ||
    GEMS_CATEGORY_COPY[GEMS_CATEGORY_COPY.length - 1]
  );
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

export function openKairosAddContact(context?: KriContext): void {
  const envUrl = (import.meta as any).env?.VITE_KAIROS_URL;
  const isLocal =
    typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);
  const kairosUrl = envUrl
    ? String(envUrl).replace(/\/$/, '')
    : isLocal
      ? `${window.location.protocol}//${window.location.hostname}:4321`
      : 'https://konstructum-kairos-one.vercel.app';
  const email = String(context?.pageContext?.user?.email || context?.session?.email || '').trim();
  const target = email
    ? `${kairosUrl}/add-contact?intranet_email=${encodeURIComponent(email)}`
    : `${kairosUrl}/add-contact`;
  window.open(target, '_blank', 'noopener,noreferrer');
}

interface GemsInteractionLogFormProps {
  context: KriContext;
  scopedClients: IClient[];
  users: IKRIUser[];
  interactions: GemsInteractionRecord[];
  fixedClient?: IClient | null;
  loading?: boolean;
  hideTitle?: boolean;
  onRefresh?: () => Promise<void> | void;
  onSaved: (saved: GemsInteractionRecord) => void;
}

export default function GemsInteractionLogForm({
  context,
  scopedClients,
  users,
  interactions,
  fixedClient = null,
  loading = false,
  hideTitle = false,
  onRefresh,
  onSaved,
}: GemsInteractionLogFormProps) {
  const currentUserProfile = useStore((state) => state.currentUserProfile);
  const currentUserName =
    context.pageContext.user.displayName ||
    context.pageContext.user.email ||
    context.pageContext.user.loginName ||
    'Current User';

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [contactQuery, setContactQuery] = useState('');
  const [lookupProjects, setLookupProjects] = useState<string[]>([]);
  const [form, setForm] = useState({
    clientId: fixedClient?.ID || '',
    targetUserId: currentUserName,
    businessArm: 'KCC' as GemsBusinessArm,
    agency: '',
    interactionType: 'Physical Meeting',
    category: 'Ruby' as GemsCategory,
    projectName: '',
    reviewStatus: 'Pending Review',
    notes: '',
    executiveInvolvementRequested: false,
    followUpRequired: false,
    followUpDate: '',
  });

  useEffect(() => {
    let cancelled = false;
    void getProjectLookupOptions(context)
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setLookupProjects(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [context]);

  useEffect(() => {
    if (fixedClient?.ID) {
      setForm((current) => ({ ...current, clientId: fixedClient.ID }));
    }
  }, [fixedClient?.ID]);

  const selectedClient = useMemo(
    () =>
      scopedClients.find((client) => String(client.ID) === String(form.clientId)) ||
      fixedClient ||
      null,
    [fixedClient, form.clientId, scopedClients],
  );

  useEffect(() => {
    const agency =
      normalizeGemsAgency(selectedClient?.CompanyName || '') || selectedClient?.CompanyName || '';
    if (!agency) return;
    setForm((current) => ({ ...current, agency }));
  }, [selectedClient?.ID, selectedClient?.CompanyName]);

  const agencyOptions = useMemo(() => {
    const set = new Set<string>(GEMS_AGENCY_OPTIONS);
    scopedClients.forEach((c) => {
      const resolved = normalizeGemsAgency(c.CompanyName || '');
      if (resolved) set.add(resolved);
      if (c.CompanyName?.trim()) set.add(c.CompanyName.trim());
    });
    return Array.from(set);
  }, [scopedClients]);

  const projectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    const addValue = (raw: unknown) => {
      const clean = String(raw || '').trim();
      if (!clean) return;
      clean
        .split(/[;,]+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach((part) => {
          const key = part.toLowerCase();
          if (!seen.has(key)) seen.set(key, part);
        });
    };
    lookupProjects.forEach(addValue);
    scopedClients.forEach((c) => addValue(c.ProjectName));
    interactions.forEach((i) => addValue(i.ProjectName));
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [lookupProjects, scopedClients, interactions]);

  const personalInteractions = useMemo(
    () =>
      interactions.filter((item) =>
        isInteractionUploadedByCurrentUser(item, context, currentUserProfile),
      ),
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

  const monthInteractions = useMemo(
    () => interactions.filter((item) => isCurrentCalendarMonth(item.LoggedAt)),
    [interactions],
  );

  const selectedCompanyMonthPoints = selectedClient
    ? monthInteractions
        .filter(
          (item) =>
            normalizeLookupKey(item.CompanyName || item.CompanyKey) ===
            normalizeLookupKey(selectedClient.CompanyName),
        )
        .reduce((sum, item) => sum + Number(item.Points || 0), 0)
    : 0;

  const selectedMeta = getCategoryMeta(form.category);
  const projectRequired = isProjectRequiredForCategory(form.category);
  const missingRequiredProject = projectRequired && !form.projectName.trim();

  const handleSave = async () => {
    const resolvedClient =
      selectedClient ||
      scopedClients.find((client) => String(client.ID) === String(form.clientId)) ||
      fixedClient ||
      null;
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
    if (projectRequired && !form.projectName.trim()) {
      setError(
        `Project is mandatory for ${form.category} interactions. Select or type the project attached to this interaction.`,
      );
      return;
    }
    if (!form.notes.trim()) {
      setError('Meeting notes are required because they justify the category.');
      return;
    }

    const matchedUser = users.find((entry) => currentUserMatches(context, entry));
    const resolvedTargetUserName = matchedUser ? userDisplayName(matchedUser) : currentUserName;
    const resolvedTargetUserId = matchedUser
      ? String(matchedUser.ID)
      : String(context.pageContext.user.id || '');

    setSaving(true);
    setError('');
    try {
      const saved = await logGemsInteraction(context, {
        clientId: resolvedClient.ID,
        clientName: gemsClientLabel(resolvedClient),
        companyKey: normalizeLookupKey(resolvedClient.CompanyName),
        companyName: normalizeLookupText(resolvedClient.CompanyName),
        agency: normalizeGemsAgency(form.agency.trim()) || form.agency.trim(),
        businessArm: form.businessArm,
        projectName: form.projectName.trim() || undefined,
        targetUser: resolvedTargetUserName,
        targetUserId: resolvedTargetUserId,
        interactionType: form.interactionType,
        category: form.category,
        finalClassification: form.category,
        influencePercent: selectedMeta.influence,
        notes: form.notes.trim(),
        justification: form.notes.trim(),
        reviewStatus: 'Pending Review',
        weekStart: gemsWeekStartIso(),
        reportingMonth: gemsReportingMonth(),
        loggedBy:
          context.pageContext.user.displayName ||
          context.pageContext.user.email ||
          context.pageContext.user.loginName ||
          '',
        kriClassification: resolvedClient.KRIStage || '',
        executiveInvolvementRequested: form.executiveInvolvementRequested,
        executiveMonthlyPointsAtLog: selectedCompanyMonthPoints,
        followUpRequired: form.followUpRequired,
        followUpDate: form.followUpDate,
      });

      setForm((current) => ({
        ...current,
        clientId: fixedClient?.ID || '',
        agency: fixedClient
          ? normalizeGemsAgency(fixedClient.CompanyName || '') || fixedClient.CompanyName || ''
          : '',
        interactionType: 'Physical Meeting',
        category: 'Ruby',
        projectName: '',
        reviewStatus: 'Pending Review',
        notes: '',
        executiveInvolvementRequested: false,
        followUpRequired: false,
        followUpDate: '',
      }));
      setContactQuery('');
      onSaved(saved);
    } catch (err: any) {
      setError(err?.message || 'Failed to save the GEMS interaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      {!hideTitle && (
        <Typography sx={{ fontWeight: 800, fontSize: '1.02rem', mb: 2.5 }}>
          Log &amp; Classify Stakeholder Interaction
        </Typography>
      )}
      <Stack spacing={2.5} sx={{ pt: 0.25 }}>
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
                  onClick={() => openKairosAddContact(context)}
                >
                  Open KAIROS
                </Button>
                {onRefresh && (
                  <Button
                    color="warning"
                    size="small"
                    variant="text"
                    sx={{ fontWeight: 700, borderRadius: 2, whiteSpace: 'nowrap' }}
                    onClick={() => void onRefresh()}
                  >
                    Check Again
                  </Button>
                )}
              </Stack>
            }
          >
            No stakeholders found in KAIROS for this scope. Open KAIROS to register the stakeholder, then click &ldquo;Check Again&rdquo; when done.
          </Alert>
        )}

        {!fixedClient && scopedClients.length > 0 && (
          <Box>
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
                      openKairosAddContact(context);
                    }}
                    sx={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: 1.5 }}
                  >
                    Add in KAIROS
                  </Button>
                  {onRefresh && (
                    <Button
                      size="small"
                      variant="text"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void onRefresh();
                      }}
                      sx={{ fontSize: '0.75rem', fontWeight: 700, borderRadius: 1.5 }}
                    >
                      Check Again
                    </Button>
                  )}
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
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            gap={1}
            sx={{ mt: 1, px: 0.5 }}
          >
            <Typography sx={{ fontSize: '0.75rem', color: '#64748B' }}>
              Contact not on GEMS yet?
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Button
                size="small"
                variant="outlined"
                startIcon={<PersonAddAlt1Icon sx={{ fontSize: '15px !important' }} />}
                endIcon={<OpenInNewIcon sx={{ fontSize: '13px !important' }} />}
                onClick={() => openKairosAddContact(context)}
                sx={{
                  textTransform: 'none',
                  fontWeight: 700,
                  fontSize: '0.75rem',
                  borderRadius: 1.75,
                  py: 0.35,
                  borderColor: '#C7D2FE',
                  color: '#4338CA',
                  background: '#EEF2FF',
                  '&:hover': { borderColor: '#818CF8', background: '#E0E7FF' },
                }}
              >
                Add Contact in KAIROS
              </Button>
              {onRefresh && (
                <Button
                  size="small"
                  variant="text"
                  startIcon={<RefreshIcon sx={{ fontSize: '15px !important' }} />}
                  onClick={() => void onRefresh()}
                  sx={{
                    textTransform: 'none',
                    fontWeight: 700,
                    fontSize: '0.75rem',
                    borderRadius: 1.75,
                    color: '#0F766E',
                  }}
                >
                  Refresh
                </Button>
              )}
            </Stack>
          </Stack>
          </Box>
        )}

        {fixedClient && (
          <Box sx={{ p: 2, borderRadius: 2, background: '#FAFBFC', border: '1px solid #E8ECF0' }}>
            <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              Synced contact
            </Typography>
            <Typography sx={{ fontWeight: 800, color: '#1A1D23', mt: 0.35 }}>{gemsClientLabel(fixedClient)}</Typography>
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

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.25 }}>
          <FormControl fullWidth size="small">
            <InputLabel id="gems-workspace-arm-label">Entity</InputLabel>
            <Select
              labelId="gems-workspace-arm-label"
              label="Entity"
              value={form.businessArm}
              onChange={(event) =>
                setForm((current) => ({ ...current, businessArm: String(event.target.value) as GemsBusinessArm }))
              }
            >
              {GEMS_BUSINESS_ARMS.map((arm) => (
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
            onChange={(_, newValue) =>
              setForm((current) => ({ ...current, agency: typeof newValue === 'string' ? newValue : newValue || '' }))
            }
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

        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2.25 }}>
          <FormControl fullWidth size="small">
            <InputLabel id="gems-workspace-type-label">Interaction type</InputLabel>
            <Select
              labelId="gems-workspace-type-label"
              label="Interaction type"
              value={form.interactionType}
              onChange={(event) =>
                setForm((current) => ({ ...current, interactionType: String(event.target.value) }))
              }
            >
              {GEMS_INTERACTION_TYPES.map((type) => (
                <MenuItem key={type} value={type}>
                  {type}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl fullWidth size="small">
            <InputLabel id="gems-workspace-category-label">Classification Category</InputLabel>
            <Select
              labelId="gems-workspace-category-label"
              label="Classification Category"
              value={form.category}
              onChange={(event) => {
                setError('');
                setForm((current) => ({ ...current, category: String(event.target.value) as GemsCategory }));
              }}
            >
              {GEMS_CATEGORY_COPY.map((category) => (
                <MenuItem key={category.value} value={category.value}>
                  {category.label} - {GEMS_CATEGORY_POINTS[category.value]} point
                  {GEMS_CATEGORY_POINTS[category.value] === 1 ? '' : 's'}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Box>

        {/* Project Attachment — mandatory for Pearl and Crown Jewel */}
        <Box
          sx={{
            p: projectRequired ? 2 : 0.25,
            borderRadius: 2.5,
            background: projectRequired ? (missingRequiredProject ? '#FFFBEB' : '#F0FDF9') : 'transparent',
            border: projectRequired
              ? `1px solid ${missingRequiredProject ? '#FCD34D' : '#99F6E4'}`
              : 'none',
          }}
        >
          <Autocomplete
            freeSolo
            options={projectOptions}
            value={form.projectName || null}
            inputValue={form.projectName}
            onChange={(_, newValue) => {
              setError('');
              setForm((current) => ({
                ...current,
                projectName: typeof newValue === 'string' ? newValue : newValue || '',
              }));
            }}
            onInputChange={(_, newInputValue, reason) => {
              if (reason === 'input' || reason === 'clear' || reason === 'reset') {
                setError('');
                setForm((current) => ({ ...current, projectName: newInputValue }));
              }
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                required={projectRequired}
                error={missingRequiredProject}
                size="small"
                fullWidth
                label={
                  projectRequired
                    ? `Project attached (${form.category} — Mandatory)`
                    : 'Project attached (Optional for Ruby / Coral)'
                }
                placeholder="Select or type the project name (e.g. Project 1500, Project Purple 4)"
                helperText={
                  projectRequired
                    ? `Mandatory: specify which project this ${form.category} interaction supports before saving.`
                    : 'Optional: link this interaction to a specific project if applicable.'
                }
                sx={{ background: projectRequired ? '#FFFFFF' : undefined }}
                InputProps={{
                  ...params.InputProps,
                  startAdornment: (
                    <>
                      <InputAdornment position="start" sx={{ pl: 0.5 }}>
                        <FolderSpecialOutlinedIcon
                          sx={{ fontSize: 18, color: missingRequiredProject ? '#D97706' : '#0F7B6C' }}
                        />
                      </InputAdornment>
                      {params.InputProps.startAdornment}
                    </>
                  ),
                }}
              />
            )}
          />
          {selectedClient?.ProjectName && form.projectName.trim() !== selectedClient.ProjectName.trim() && (
            <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography sx={{ fontSize: '0.74rem', color: '#64748B' }}>
                Stakeholder&apos;s project on file:
              </Typography>
              <Chip
                size="small"
                clickable
                label={`Use "${selectedClient.ProjectName}"`}
                onClick={() =>
                  setForm((current) => ({ ...current, projectName: String(selectedClient.ProjectName || '').trim() }))
                }
                sx={{
                  height: 22,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  background: '#E0F2FE',
                  color: '#0369A1',
                }}
              />
            </Box>
          )}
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

        <FormControlLabel
          control={
            <Checkbox
              checked={form.followUpRequired}
              onChange={(event) =>
                setForm((current) => ({ ...current, followUpRequired: event.target.checked }))
              }
            />
          }
          label="Follow-up required"
        />

        {form.followUpRequired && (
          <TextField
            fullWidth
            size="small"
            type="date"
            label="Follow-up date"
            value={form.followUpDate}
            onChange={(event) =>
              setForm((current) => ({ ...current, followUpDate: event.target.value }))
            }
            InputLabelProps={{ shrink: true }}
          />
        )}

        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: 2,
            flexWrap: 'wrap',
            alignItems: 'center',
            pt: 2,
            mt: 0.5,
            borderTop: '1px solid #EEF2F7',
          }}
        >
          <Box>
            <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              Score applied
            </Typography>
            <Typography sx={{ fontWeight: 900, fontSize: '1.05rem', color: '#477BFF', mt: 0.3 }}>
              {GEMS_CATEGORY_POINTS[form.category]} point{GEMS_CATEGORY_POINTS[form.category] === 1 ? '' : 's'}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1.5} alignItems="center">
            {missingRequiredProject && (
              <Typography sx={{ fontSize: '0.76rem', fontWeight: 700, color: '#B45309' }}>
                Select a project to save
              </Typography>
            )}
            <Button
              variant="contained"
              onClick={handleSave}
              disabled={saving || loading || missingRequiredProject}
              sx={{ minWidth: 180, borderRadius: 2, background: '#477BFF', '&:hover': { background: '#3568f5' } }}
            >
              {saving ? <CircularProgress size={20} sx={{ color: 'white' }} /> : 'Save interaction'}
            </Button>
          </Stack>
        </Box>

        {error && <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>}
      </Stack>
    </Box>
  );
}

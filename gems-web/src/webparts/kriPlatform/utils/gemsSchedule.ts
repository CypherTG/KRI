import { KriContext } from '../../../types/kri';
import { IKRIUser } from '../services/graphApi';
import {
  GemsActionRecord,
  GemsComplianceRecord,
  GemsInteractionRecord,
} from '../services/gemsApi';
import { isActualGemsSuperAdmin } from './gemsRbac';
import { isActionForCurrentUser, isInteractionUploadedByCurrentUser } from './gemsScope';

export type ScheduleEntryType =
  | 'meeting'
  | 'compliance_expiry'
  | 'compliance_renewal'
  | 'action_due'
  | 'action_overdue'
  | 'follow_up';

export interface ScheduleEntry {
  id: string;
  date: string;
  dateKey: string;
  title: string;
  subtitle: string;
  description?: string;
  type: ScheduleEntryType;
  status: string;
  ownerName: string;
  priority?: string;
  route: string;
  isOverdue: boolean;
  daysUntil: number | null;
  actionRecord?: GemsActionRecord;
  canEditStatus: boolean;
}

export function startOfLocalDay(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function parseLocalDate(dateStr: string | null | undefined): Date | null {
  const raw = String(dateStr || '').trim();
  if (!raw) return null;
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

export function formatScheduleDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatScheduleDate(dateStr: string | null | undefined): string {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return String(dateStr || '');
  return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function getDaysUntilLocal(dateStr: string | null | undefined): number | null {
  const target = parseLocalDate(dateStr);
  if (!target) return null;
  const today = startOfLocalDay();
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

/**
 * Only the assigned owner/creator of an action OR a Super Administrator can edit its status.
 * Regular Admins can view all team calendar items without editing others' statuses.
 */
export function canEditScheduleAction(
  action: GemsActionRecord | undefined | null,
  context: KriContext,
  currentUserProfile?: Partial<IKRIUser> | null,
): boolean {
  if (!action) return false;
  if (isActualGemsSuperAdmin(context)) return true;
  return isActionForCurrentUser(action, context, currentUserProfile);
}

function parseInteractionMeetingDate(interaction: GemsInteractionRecord): string | null {
  if (interaction.ScheduledDate) return interaction.ScheduledDate;
  const notes = interaction.Notes || '';
  const match = notes.match(/Date:\s*(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  if (interaction.InteractionType === 'Meeting' && !interaction.FollowUpDate && interaction.LoggedAt) {
    return interaction.LoggedAt;
  }
  return null;
}

export function buildUnifiedScheduleEntries(params: {
  interactions: GemsInteractionRecord[];
  compliance: GemsComplianceRecord[];
  actions: GemsActionRecord[];
  effectiveIsAdmin: boolean;
  context: KriContext;
  currentUserProfile?: Partial<IKRIUser> | null;
  horizonDays?: number;
  pendingOnly?: boolean;
}): ScheduleEntry[] {
  const {
    interactions,
    compliance,
    actions,
    effectiveIsAdmin,
    context,
    currentUserProfile,
    horizonDays,
    pendingOnly = false,
  } = params;

  const today = startOfLocalDay();
  const maxDate = typeof horizonDays === 'number'
    ? new Date(today.getTime() + horizonDays * 86400000)
    : null;

  const scopedInteractions = effectiveIsAdmin
    ? interactions
    : interactions.filter((item) => isInteractionUploadedByCurrentUser(item, context, currentUserProfile));
  const scopedCompliance = effectiveIsAdmin ? compliance : [];
  const scopedActions = effectiveIsAdmin
    ? actions
    : actions.filter((act) => isActionForCurrentUser(act, context, currentUserProfile));

  // Map linked interaction follow-up actions by SourceId so follow-ups carry status + edit controls
  const actionByInteractionId = new Map<string, GemsActionRecord>();
  scopedActions.forEach((act) => {
    if (act.Source === 'Interaction' && act.SourceId) {
      actionByInteractionId.set(String(act.SourceId), act);
    }
  });

  const result: ScheduleEntry[] = [];
  const handledInteractionIds = new Set<string>();

  const withinHorizon = (d: Date) => !maxDate || d <= maxDate;

  scopedInteractions.forEach((item) => {
    const meetingRaw = parseInteractionMeetingDate(item);
    const followUpRaw = item.FollowUpDate || null;
    const ownerName = item.LoggedBy || item.TargetUser || 'Team Member';

    if (meetingRaw && meetingRaw !== followUpRaw) {
      const parsed = parseLocalDate(meetingRaw);
      const diff = getDaysUntilLocal(meetingRaw);
      const includeMeeting = !pendingOnly || (diff !== null && diff >= 0);
      if (parsed && withinHorizon(parsed) && includeMeeting) {
        result.push({
          id: `meeting-${item.ID}`,
          date: meetingRaw,
          dateKey: formatScheduleDateKey(parsed),
          title: `${item.ClientName || item.Title}`,
          subtitle: [
            item.InteractionType || 'Meeting',
            ownerName,
            item.Agency || item.BusinessArm || '',
          ].filter(Boolean).join(' · '),
          description: item.Notes || item.Justification || '',
          type: 'meeting',
          status: 'Meeting',
          ownerName,
          route: item.ClientID ? `/gems/stakeholders/${item.ClientID}` : '/gems/dashboard',
          isOverdue: false,
          daysUntil: diff,
          canEditStatus: false,
        });
      }
    }

    if (followUpRaw) {
      const parsed = parseLocalDate(followUpRaw);
      const linkedAction = actionByInteractionId.get(String(item.ID));
      const isDone = linkedAction && (linkedAction.Status === 'Completed' || linkedAction.Status === 'Cancelled');
      if (parsed && withinHorizon(parsed) && !isDone) {
        handledInteractionIds.add(String(item.ID));
        const diff = getDaysUntilLocal(followUpRaw);
        const isOverdue = diff !== null && diff < 0;
        const canEdit = canEditScheduleAction(linkedAction, context, currentUserProfile);
        result.push({
          id: linkedAction ? `action-${linkedAction.ID}` : `followup-${item.ID}`,
          date: followUpRaw,
          dateKey: formatScheduleDateKey(parsed),
          title: `Follow-up: ${item.ClientName || item.Title}`,
          subtitle: [
            item.InteractionType,
            item.FinalClassification || item.Category,
            item.Agency || item.BusinessArm || '',
            linkedAction?.AssignedTo || ownerName,
          ].filter(Boolean).join(' · '),
          description: linkedAction?.Description || item.Notes || item.Justification || '',
          type: isOverdue ? 'action_overdue' : 'follow_up',
          status: isOverdue ? 'Overdue' : (linkedAction?.Status || (item.ReviewStatus === 'Validated' ? 'Validated' : 'Follow-up')),
          ownerName: linkedAction?.AssignedTo || ownerName,
          priority: linkedAction?.Priority || (isOverdue ? 'High' : 'Medium'),
          route: item.ClientID ? `/gems/stakeholders/${item.ClientID}` : '/gems/actions',
          isOverdue,
          daysUntil: diff,
          actionRecord: linkedAction,
          canEditStatus: canEdit,
        });
      } else if (isDone) {
        handledInteractionIds.add(String(item.ID));
      }
    }
  });

  scopedCompliance.forEach((r) => {
    if (r.ExpiryDate) {
      const expiry = parseLocalDate(r.ExpiryDate);
      if (expiry && withinHorizon(expiry)) {
        const diff = getDaysUntilLocal(r.ExpiryDate);
        const overdue = diff !== null && diff < 0;
        result.push({
          id: `comp-exp-${r.ID}`,
          date: r.ExpiryDate,
          dateKey: formatScheduleDateKey(expiry),
          title: `${r.ComplianceType}: ${r.Title}`,
          subtitle: `${r.GoverningBody || r.EntityName} · ${overdue ? 'OVERDUE' : `Expires ${formatScheduleDate(r.ExpiryDate)}`}`,
          description: r.Description || r.Notes || '',
          type: overdue ? 'action_overdue' : 'compliance_expiry',
          status: overdue ? 'Overdue' : 'Expiring',
          ownerName: r.AssignedTo || 'Compliance Admin',
          route: '/gems/compliance',
          isOverdue: overdue,
          daysUntil: diff,
          canEditStatus: false,
        });
      }
    }
    if (r.RenewalDate) {
      const renewal = parseLocalDate(r.RenewalDate);
      if (renewal && withinHorizon(renewal)) {
        const diff = getDaysUntilLocal(r.RenewalDate);
        const overdue = diff !== null && diff < 0;
        result.push({
          id: `comp-renew-${r.ID}`,
          date: r.RenewalDate,
          dateKey: formatScheduleDateKey(renewal),
          title: `Renewal: ${r.ComplianceType} - ${r.Title}`,
          subtitle: `${r.GoverningBody || r.EntityName} · Due ${formatScheduleDate(r.RenewalDate)}`,
          description: r.Description || r.Notes || '',
          type: overdue ? 'action_overdue' : 'compliance_renewal',
          status: overdue ? 'Overdue' : 'Due',
          ownerName: r.AssignedTo || 'Compliance Admin',
          route: '/gems/compliance',
          isOverdue: overdue,
          daysUntil: diff,
          canEditStatus: false,
        });
      }
    }
  });

  scopedActions.forEach((a) => {
    if (a.Source === 'Interaction' && a.SourceId && handledInteractionIds.has(String(a.SourceId))) {
      return;
    }
    if (!a.DueDate || a.Status === 'Completed' || a.Status === 'Cancelled') return;
    const due = parseLocalDate(a.DueDate);
    if (!due || !withinHorizon(due)) return;

    const diff = getDaysUntilLocal(a.DueDate);
    const overdue = diff !== null && diff < 0;
    const isFollowUp = a.ActionType === 'FollowUp';
    result.push({
      id: `action-${a.ID}`,
      date: a.DueDate,
      dateKey: formatScheduleDateKey(due),
      title: a.Title || a.EntityName || 'Action Item',
      subtitle: `${a.EntityName || a.EntityType}${a.AssignedTo ? ` · ${a.AssignedTo}` : ''}${overdue ? ' · OVERDUE' : ''}`,
      description: a.Description || '',
      type: overdue ? 'action_overdue' : isFollowUp ? 'follow_up' : 'action_due',
      status: overdue ? 'Overdue' : a.Status,
      ownerName: a.AssignedTo || a.CreatedBy || 'Unassigned',
      priority: a.Priority,
      route: '/gems/actions',
      isOverdue: overdue,
      daysUntil: diff,
      actionRecord: a,
      canEditStatus: canEditScheduleAction(a, context, currentUserProfile),
    });
  });

  result.sort((a, b) => {
    const timeA = parseLocalDate(a.date)?.getTime() ?? 0;
    const timeB = parseLocalDate(b.date)?.getTime() ?? 0;
    return timeA - timeB;
  });

  return result;
}

export type AdminRole = 'staff' | 'manager' | 'super_admin';

export const ADMIN_ROLE_RANK: Record<AdminRole, number> = {
  staff: 1,
  manager: 2,
  super_admin: 3,
};

export function normalizeAdminRole(value: unknown): AdminRole | null {
  return value === 'staff' || value === 'manager' || value === 'super_admin'
    ? value
    : null;
}

export function hasAdminRole(
  actual: AdminRole | null | undefined,
  minimum: AdminRole
): boolean {
  return Boolean(actual && ADMIN_ROLE_RANK[actual] >= ADMIN_ROLE_RANK[minimum]);
}

/**
 * Role changes are deliberately restricted to the root account and
 * super_admins. A super_admin may not change their own role, and only the
 * root account may create another super_admin. This prevents a delegated
 * administrator from silently minting a peer with full control.
 */
export function canAssignAdminRole(params: {
  actorRole: AdminRole | null;
  actorIsRoot: boolean;
  actorUid: string;
  targetUid: string;
  targetRole: AdminRole;
  targetActive: boolean;
}): { allowed: true } | { allowed: false; reason: string } {
  const { actorRole, actorIsRoot, actorUid, targetUid, targetRole, targetActive } = params;

  if (!actorIsRoot && actorRole !== 'super_admin') {
    return {
      allowed: false,
      reason: 'إدارة صلاحيات المشرفين متاحة للمدير الأعلى فقط.',
    };
  }

  if (!actorIsRoot && actorUid === targetUid) {
    return {
      allowed: false,
      reason: 'لا يمكنك تعديل صلاحية حسابك بنفسك.',
    };
  }

  if (!actorIsRoot && targetRole === 'super_admin' && targetActive) {
    return {
      allowed: false,
      reason: 'منح صلاحية المدير الأعلى متاح لحساب المالك فقط.',
    };
  }

  return { allowed: true };
}

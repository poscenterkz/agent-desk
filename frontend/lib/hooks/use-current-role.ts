'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { TeamRole } from '@/lib/types';

let cachedRole: TeamRole | null = null;
let roleFetchPromise: Promise<TeamRole | null> | null = null;

export function clearRoleCache(): void {
  cachedRole = null;
  roleFetchPromise = null;
}

export function useCurrentRole() {
  const [role, setRole] = useState<TeamRole | null>(cachedRole);
  const [loading, setLoading] = useState(cachedRole === null);

  useEffect(() => {
    if (cachedRole !== null) {
      setRole(cachedRole);
      setLoading(false);
      return;
    }

    if (!roleFetchPromise) {
      roleFetchPromise = api
        .me()
        .then(user => {
          const orgId =
            user.currentOrganizationId || user.organizations?.[0]?.id;
          const currentOrg = user.organizations?.find(
            o => o.id === orgId,
          );
          const userRole = currentOrg?.role || 'OPERATOR';
          cachedRole = userRole;
          return userRole;
        })
        .catch(() => {
          cachedRole = 'OPERATOR';
          return 'OPERATOR' as TeamRole;
        });
    }

    let isMounted = true;
    roleFetchPromise.then(r => {
      if (isMounted) {
        setRole(r);
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
    };
  }, []);

  const isOwner = role === 'OWNER';
  const isAdmin = role === 'ADMIN';
  const isOperator = role === 'OPERATOR';
  const canManageTeam = isOwner || isAdmin;
  const canManageAgents = isOwner || isAdmin;
  const canManageCampaigns = isOwner || isAdmin;

  return {
    role,
    loading,
    isOwner,
    isAdmin,
    isOperator,
    canManageTeam,
    canManageAgents,
    canManageCampaigns,
  };
}

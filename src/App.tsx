/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type { UserAccount, UserRole } from './shared/types';
import { apiRequest, logoutSession } from './lib/api';
import { getRoleDisplayLabel } from './lib/format';
import { PortalLogin } from './components/auth/PortalLogin';
import { DewanPengasuhPortal } from './portals/DewanPengasuhPortal';
import { WaliSantriPortal } from './portals/WaliSantriPortal';
import { SantriPortal } from './portals/SantriPortal';
import { PengurusPortal } from './portals/PengurusPortal';
import { AsatidzPortal } from './portals/AsatidzPortal';

const ROLE_SLUGS: Record<UserRole, string> = {
  dewan_pengasuh: 'dewan-pengasuh',
  pengurus: 'pengurus',
  asatidz: 'asatidz',
  santri: 'santri',
  wali_santri: 'wali-santri',
};

function isUnauthorizedUrlForRole(role: UserRole): boolean {
  const expectedPath = `/portal/${ROLE_SLUGS[role]}`;
  const currentPath = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const queryRole = params.get('role') || params.get('portal') || params.get('akses');

  if (queryRole && queryRole.toLowerCase() !== role && queryRole.toLowerCase() !== ROLE_SLUGS[role]) {
    return true;
  }

  if (currentPath !== '/' && currentPath !== expectedPath && !currentPath.startsWith(`${expectedPath}/`)) {
    return true;
  }

  return false;
}

function enforceCanonicalPortalUrl(role: UserRole): boolean {
  const expectedPath = `/portal/${ROLE_SLUGS[role]}`;
  const blocked = isUnauthorizedUrlForRole(role);
  if (window.location.pathname !== expectedPath || window.location.search) {
    window.history.replaceState(null, '', expectedPath);
  }
  return blocked;
}

export default function App() {
  const [user, setUser] = useState<UserAccount | null>(null);
  const [accessWarning, setAccessWarning] = useState<string | null>(null);

  // Enforce strict role-bound URL guard & block cross-portal URL/parameter tampering
  useEffect(() => {
    if (!user) {
      if (window.location.pathname !== '/' || window.location.search) {
        const hadPortalAttempt =
          window.location.pathname.includes('/portal/') ||
          new URLSearchParams(window.location.search).has('role') ||
          new URLSearchParams(window.location.search).has('portal');
        window.history.replaceState(null, '', '/');
        if (hadPortalAttempt) {
          setAccessWarning(
            'Akses langsung melalui URL portal ditolak. Silakan login menggunakan akun resmi Anda.'
          );
        }
      }
      return;
    }

    const syncAndVerify = () => {
      const blocked = enforceCanonicalPortalUrl(user.role);
      if (blocked) {
        setAccessWarning(
          `Akses ke portal lain ditolak. Akun Anda hanya berwenang membuka Portal ${getRoleDisplayLabel(
            user.role
          )}.`
        );
      }
    };

    syncAndVerify();
    window.addEventListener('popstate', syncAndVerify);
    return () => window.removeEventListener('popstate', syncAndVerify);
  }, [user]);

  // Periodically verify session validity against server (handles admin password reset / deactivation)
  useEffect(() => {
    if (!user) return;
    let active = true;
    const verifySession = async () => {
      try {
        const res = await apiRequest<{ user: UserAccount }>('/api/auth/me');
        if (active && res.user.role !== user.role) {
          setUser(res.user);
        }
      } catch {
        if (active) {
          await logoutSession();
          setUser(null);
          setAccessWarning(
            'Sesi Anda telah berakhir atau dicabut oleh administrator. Silakan login kembali.'
          );
        }
      }
    };
    const timer = window.setInterval(() => {
      void verifySession();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [user]);

  const handleAuthenticated = (authenticatedUser: UserAccount) => {
    setAccessWarning(null);
    enforceCanonicalPortalUrl(authenticatedUser.role);
    setUser(authenticatedUser);
  };

  const handleLogout = async () => {
    await logoutSession();
    setUser(null);
    setAccessWarning(null);
    window.history.replaceState(null, '', '/');
  };

  if (!user) {
    return (
      <PortalLogin
        onAuthenticated={handleAuthenticated}
        externalNotice={accessWarning}
        onClearNotice={() => setAccessWarning(null)}
      />
    );
  }

  const portalProps = {
    user,
    onLogout: handleLogout,
    accessWarning,
    onDismissWarning: () => setAccessWarning(null),
  };

  switch (user.role) {
    case 'dewan_pengasuh':
      return <DewanPengasuhPortal {...portalProps} />;
    case 'wali_santri':
      return <WaliSantriPortal {...portalProps} />;
    case 'santri':
      return <SantriPortal {...portalProps} />;
    case 'pengurus':
      return <PengurusPortal {...portalProps} />;
    case 'asatidz':
      return <AsatidzPortal {...portalProps} />;
  }
}

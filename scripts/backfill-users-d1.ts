/**
 * Skrip Backfill Satu Kali: `portal_collections` (key: `users`) -> tabel `users` penuh di Cloudflare D1.
 *
 * Penggunaan:
 *   # 1. Dry-run aman dari live D1 proxy (default, tidak menulis apa pun)
 *   D1_PROXY_URL="https://..." D1_PROXY_KEY="..." npx tsx scripts/backfill-users-d1.ts
 *
 *   # 2. Buat file SQL backfill non-destructive untuk `wrangler d1 execute`
 *   D1_PROXY_URL="https://..." D1_PROXY_KEY="..." npx tsx scripts/backfill-users-d1.ts --sql-out=db/d1/migrations/001_backfill_users.local.sql
 *   npx wrangler d1 execute alhikam-portal-db --remote --file=db/d1/migrations/001_backfill_users.local.sql
 *
 *   # 3. Dari file JSON export lokal (array users atau objek { data: [...] })
 *   npx tsx scripts/backfill-users-d1.ts --input=users-export.json --sql-out=db/d1/migrations/001_backfill_users.local.sql
 *
 *   # 4. Kirim ke endpoint Worker `/api/users/backfill` (jika Worker eksternal sudah menyediakannya)
 *   D1_PROXY_URL="https://..." D1_PROXY_KEY="..." npx tsx scripts/backfill-users-d1.ts --apply
 *
 * KEAMANAN:
 * - TIDAK pernah mencetak `password_hash`, `activation_code`, `resetCodeHash`, atau `claimedPasscodeHash`.
 * - TIDAK pernah menulis atau menghapus `system_meta` maupun `portal_collections`.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  buildUsersBackfillPlan,
  renderUsersBackfillSql,
  type SantriNisLookupItem,
  type UsersBackfillSummary,
} from '../src/lib/backend/usersMigration.ts';

function parseArg(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : null;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function extractArrayPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) return obj.data;
    if (typeof obj.data === 'string') {
      try {
        const parsed = JSON.parse(obj.data);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        return [];
      }
    }
    if (Array.isArray(obj.results)) return obj.results;
    if (Array.isArray(obj.users)) return obj.users;
  }
  return [];
}

function hasClaimedPasscodeMeta(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const obj = payload as Record<string, unknown>;
  const data =
    obj.data && typeof obj.data === 'object'
      ? (obj.data as Record<string, unknown>)
      : typeof obj.data === 'string'
        ? (() => {
            try {
              const p = JSON.parse(obj.data);
              return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
            } catch {
              return null;
            }
          })()
        : obj;
  return Boolean(data && typeof data.claimedPasscodeHash === 'string' && data.claimedPasscodeHash.trim());
}

async function fetchD1Collection(baseUrl: string, proxyKey: string, key: string): Promise<unknown | null> {
  const url = `${baseUrl.replace(/\/+$/, '')}/api/collections/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'x-proxy-key': proxyKey,
    },
  });
  if (!res.ok) {
    throw new Error(`GET /api/collections/${key} gagal (HTTP ${res.status}).`);
  }
  return res.json();
}

async function main(): Promise<void> {
  const inputPath = parseArg('input');
  const sqlOutPath = parseArg('sql-out');
  const shouldApply = hasFlag('apply');

  const d1ProxyUrl = (process.env.D1_PROXY_URL || process.env.VITE_D1_PROXY_URL || '').trim().replace(/\/+$/, '');
  const d1ProxyKey = (process.env.D1_PROXY_KEY || process.env.VITE_PROXY_KEY || '').trim();

  let rawUsers: unknown[] = [];
  let santriList: SantriNisLookupItem[] = [];
  let systemMetaPresent = false;

  if (inputPath) {
    const resolved = path.resolve(process.cwd(), inputPath);
    const content = await fs.readFile(resolved, 'utf8');
    const parsed = JSON.parse(content);
    rawUsers = extractArrayPayload(parsed);
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.santri)) {
        santriList = obj.santri as SantriNisLookupItem[];
      }
      if (obj.system_meta || obj.systemMeta) {
        systemMetaPresent = hasClaimedPasscodeMeta(obj.system_meta ?? obj.systemMeta);
      }
    }
  } else {
    if (!d1ProxyUrl || !d1ProxyKey) {
      throw new Error(
        'Set env D1_PROXY_URL dan D1_PROXY_KEY, atau gunakan --input=<path-export-users.json>.'
      );
    }

    const usersPayload = await fetchD1Collection(d1ProxyUrl, d1ProxyKey, 'users');
    rawUsers = extractArrayPayload(usersPayload);

    try {
      const santriPayload = await fetchD1Collection(d1ProxyUrl, d1ProxyKey, 'santri');
      santriList = extractArrayPayload(santriPayload) as SantriNisLookupItem[];
    } catch {
      // Opsional: dipakai hanya untuk fallback leading zero NIS bila field nis user kosong.
    }

    try {
      // Baca status keberadaan system_meta saja (read-only), tidak pernah diubah atau dicetak nilainya.
      const metaPayload = await fetchD1Collection(d1ProxyUrl, d1ProxyKey, 'system_meta');
      systemMetaPresent = hasClaimedPasscodeMeta(metaPayload);
    } catch {
      systemMetaPresent = false;
    }
  }

  const plan = buildUsersBackfillPlan(rawUsers, { santriList });
  let upsertedCount = 0;
  let failedCount = 0;
  let mode: 'dry-run' | 'sql-out' | 'apply' = 'dry-run';

  if (sqlOutPath) {
    mode = 'sql-out';
    const resolvedOut = path.resolve(process.cwd(), sqlOutPath);
    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, renderUsersBackfillSql(plan.rows), 'utf8');
    console.warn(
      `[PERINGATAN KEAMANAN] File SQL berisi password_hash telah ditulis ke ${sqlOutPath}. JANGAN commit file ini ke Git dan hapus setelah dijalankan.`
    );
  }

  if (shouldApply) {
    mode = 'apply';
    if (!d1ProxyUrl || !d1ProxyKey) {
      throw new Error('Flag --apply membutuhkan env D1_PROXY_URL dan D1_PROXY_KEY.');
    }
    const res = await fetch(`${d1ProxyUrl}/api/users/backfill`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-proxy-key': d1ProxyKey,
      },
      body: JSON.stringify({ rows: plan.rows }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `POST /api/users/backfill gagal (HTTP ${res.status}). Pastikan worker alhikam-d1-proxy sudah memasang endpoint backfill atau gunakan --sql-out untuk eksekusi via wrangler. Detail: ${errText.slice(0, 180)}`
      );
    }
    const result = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    upsertedCount =
      typeof result.upsertedCount === 'number'
        ? result.upsertedCount
        : typeof result.count === 'number'
          ? result.count
          : plan.preparedCount;
    failedCount = typeof result.failedCount === 'number' ? result.failedCount : 0;
  }

  const summary: UsersBackfillSummary & { mode: string } = {
    mode,
    sourceCount: plan.sourceCount,
    preparedCount: plan.preparedCount,
    upsertedCount,
    skippedCount: plan.skippedCount,
    failedCount,
    migratedAdminPutriCount: plan.migratedAdminPutriCount,
    duplicateUsernames: plan.duplicateUsernames,
    issues: plan.issues,
    systemMetaPresent,
    systemMetaPreserved: true,
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('[backfill-users-d1] Gagal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});

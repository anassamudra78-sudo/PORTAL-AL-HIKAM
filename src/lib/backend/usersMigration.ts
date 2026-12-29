/**
 * PORTAL AL-HIKAM — Helper Migrasi & Backfill Tabel `users` Penuh (Cloudflare D1: alhikam-portal-db)
 *
 * Tahap 1 (Non-Destructive / Additive):
 * - Memetakan akun dari `portal_collections` key `users` ke skema tabel `users` penuh.
 * - Mempertahankan leading zero pada `nis` dan `kode_akun` (selalu string TEXT, bukan angka).
 * - Memigrasikan role lama `admin_putri` -> `pengurus` dengan `komplek: 'Putri'`.
 * - Tidak pernah menyentuh `system_meta` (`claimedPasscodeHash`).
 * - Tidak pernah mencetak atau mengembalikan `password_hash`, `activation_code`, atau `resetCodeHash` di ringkasan.
 */

export interface UsersFullD1Row {
  id: string;
  username: string | null;
  kode_akun: string | null;
  nis: string | null;
  nama: string | null;
  role: string;
  roles_json: string;
  password_hash: string | null;
  activation_code: string | null;
  is_activated: 0 | 1;
  is_active: 0 | 1;
  must_change_password: 0 | 1;
  santri_id: string | null;
  linked_santri_ids_json: string;
  komplek: string | null;
  password_reset_json: string | null;
  meta_json: string;
  last_login_at: string | null;
  updated_at: string;
}

export interface UsersBackfillIssue {
  id: string | null;
  username: string | null;
  reason: string;
}

export interface UsersBackfillPlan {
  sourceCount: number;
  preparedCount: number;
  skippedCount: number;
  migratedAdminPutriCount: number;
  duplicateUsernames: string[];
  issues: UsersBackfillIssue[];
  rows: UsersFullD1Row[];
}

export interface UsersBackfillSummary {
  sourceCount: number;
  preparedCount: number;
  upsertedCount: number;
  skippedCount: number;
  failedCount: number;
  migratedAdminPutriCount: number;
  duplicateUsernames: string[];
  issues: UsersBackfillIssue[];
  systemMetaPresent: boolean;
  systemMetaPreserved: true;
}

export interface SantriNisLookupItem {
  id?: string | null;
  nis?: string | null;
}

export interface BuildUsersBackfillOptions {
  santriList?: SantriNisLookupItem[];
  nowIso?: string;
}

/**
 * Parameterized SQL upsert non-destructive untuk tabel `users` penuh di Cloudflare D1 (SQLite).
 * Urutan placeholder `?` cocok dengan `toUsersUpsertBindValues(row)`.
 */
export const SQL_UPSERT_USER_FULL = `INSERT INTO users (
  id,
  username,
  kode_akun,
  nis,
  nama,
  role,
  roles_json,
  password_hash,
  activation_code,
  is_activated,
  is_active,
  must_change_password,
  santri_id,
  linked_santri_ids_json,
  komplek,
  password_reset_json,
  meta_json,
  last_login_at,
  updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  username = excluded.username,
  kode_akun = excluded.kode_akun,
  nis = excluded.nis,
  nama = excluded.nama,
  role = excluded.role,
  roles_json = excluded.roles_json,
  password_hash = COALESCE(NULLIF(excluded.password_hash, ''), users.password_hash),
  activation_code = COALESCE(NULLIF(excluded.activation_code, ''), users.activation_code),
  is_activated = excluded.is_activated,
  is_active = excluded.is_active,
  must_change_password = excluded.must_change_password,
  santri_id = excluded.santri_id,
  linked_santri_ids_json = excluded.linked_santri_ids_json,
  komplek = excluded.komplek,
  password_reset_json = excluded.password_reset_json,
  meta_json = excluded.meta_json,
  last_login_at = COALESCE(excluded.last_login_at, users.last_login_at),
  updated_at = excluded.updated_at`;

export function toUsersUpsertBindValues(row: UsersFullD1Row): Array<string | number | null> {
  return [
    row.id,
    row.username,
    row.kode_akun,
    row.nis,
    row.nama,
    row.role,
    row.roles_json,
    row.password_hash,
    row.activation_code,
    row.is_activated,
    row.is_active,
    row.must_change_password,
    row.santri_id,
    row.linked_santri_ids_json,
    row.komplek,
    row.password_reset_json,
    row.meta_json,
    row.last_login_at,
    row.updated_at,
  ];
}

const LEGACY_ADMIN_PUTRI_ROLE = 'admin_putri';

function toCleanText(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/\0/g, '').trim();
    return cleaned.length > 0 ? cleaned : null;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val).trim() || null;
  }
  return null;
}

function toBoolInt(val: unknown, fallback: 0 | 1): 0 | 1 {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val !== 0 ? 1 : 0;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === '1' || lower === 'true' || lower === 'ya' || lower === 'yes') return 1;
    if (lower === '0' || lower === 'false' || lower === 'tidak' || lower === 'no') return 0;
  }
  return fallback;
}

function normalizeStringArray(values: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (Array.isArray(item)) {
      for (const nested of item) {
        const s = toCleanText(nested);
        if (s && !seen.has(s)) {
          seen.add(s);
          out.push(s);
        }
      }
      continue;
    }
    const s = toCleanText(item);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/**
 * Normalisasi 1 akun dari `portal_collections` key `users` menjadi baris tabel `users` D1.
 * Menjaga leading zero `nis` dan `kode_akun` serta memigrasikan `admin_putri` -> `pengurus` (`komplek: 'Putri'`).
 */
export function mapStoredUserToD1Row(
  rawInput: unknown,
  santriNisById?: Map<string, string>,
  nowIso: string = new Date().toISOString()
): { row: UsersFullD1Row | null; migratedAdminPutri: boolean; skipReason?: string } {
  if (!rawInput || typeof rawInput !== 'object') {
    return { row: null, migratedAdminPutri: false, skipReason: 'Entri bukan objek JSON valid.' };
  }

  const raw = rawInput as Record<string, unknown>;
  const id = toCleanText(raw.id);
  if (!id) {
    return { row: null, migratedAdminPutri: false, skipReason: 'Kolom id kosong.' };
  }

  const rawRole = (toCleanText(raw.role) || 'santri').toLowerCase();
  let migratedAdminPutri = rawRole === LEGACY_ADMIN_PUTRI_ROLE;
  const normalizedPrimaryRole = migratedAdminPutri ? 'pengurus' : rawRole;

  const rawRolesArr = Array.isArray(raw.roles) ? raw.roles : [];
  const normalizedRoles: string[] = [];
  const seenRoles = new Set<string>();
  const pushRole = (r: string) => {
    const lower = r.replace(/\0/g, '').trim().toLowerCase();
    if (!lower) return;
    const mapped = lower === LEGACY_ADMIN_PUTRI_ROLE ? 'pengurus' : lower;
    if (lower === LEGACY_ADMIN_PUTRI_ROLE) {
      migratedAdminPutri = true;
    }
    if (!seenRoles.has(mapped)) {
      seenRoles.add(mapped);
      normalizedRoles.push(mapped);
    }
  };

  pushRole(normalizedPrimaryRole);
  for (const r of rawRolesArr) {
    if (typeof r === 'string') {
      pushRole(r);
    }
  }

  const rawKomplek = toCleanText(raw.komplek);
  const komplek = migratedAdminPutri && !rawKomplek ? 'Putri' : rawKomplek;

  const santriId = toCleanText(raw.santriId ?? raw.santri_id);
  const kodeAkun = toCleanText(raw.kodeIdentitas ?? raw.kode_akun);

  // Leading zero preservation: selalu string TEXT, jangan pernah Number()/parseInt().
  let nis = toCleanText(raw.nis);
  if (!nis && santriId && santriNisById?.has(santriId)) {
    nis = toCleanText(santriNisById.get(santriId));
  }
  if (!nis && normalizedRoles.includes('santri') && kodeAkun && /^\d+$/.test(kodeAkun)) {
    nis = kodeAkun;
  }

  const linkedSantriIds = normalizeStringArray([
    raw.linkedSantriIds,
    raw.linked_santri_ids,
    santriId,
    raw.anakIds,
    raw.santriIds,
  ]);

  const rawPasswordReset = raw.passwordResetRequest ?? raw.password_reset_request ?? null;
  const passwordResetJson =
    rawPasswordReset && typeof rawPasswordReset === 'object'
      ? JSON.stringify(rawPasswordReset)
      : null;

  // Simpan seluruh metadata tambahan di meta_json agar tidak ada atribut akun yang hilang saat migrasi.
  const meta: Record<string, unknown> = {};
  const copyMetaField = (targetKey: string, value: unknown) => {
    if (value !== undefined && value !== null && value !== '') {
      meta[targetKey] = value;
    }
  };
  copyMetaField('jabatan', raw.jabatan);
  copyMetaField('unit', raw.unit);
  copyMetaField('bidangPengurus', raw.bidangPengurus);
  copyMetaField('pengurusTasks', Array.isArray(raw.pengurusTasks) ? raw.pengurusTasks : undefined);
  copyMetaField('hubunganWali', raw.hubunganWali);
  copyMetaField('noWaWali', toCleanText(raw.noWaWali));
  copyMetaField('fotoUrl', raw.fotoUrl);
  copyMetaField('kitabDiampuIds', Array.isArray(raw.kitabDiampuIds) ? raw.kitabDiampuIds : undefined);
  copyMetaField('isAdminPembantu', typeof raw.isAdminPembantu === 'boolean' ? raw.isAdminPembantu : undefined);
  copyMetaField('adminPembantuAssignedAt', raw.adminPembantuAssignedAt);
  copyMetaField('adminPembantuAssignedBy', raw.adminPembantuAssignedBy);
  copyMetaField('anakIds', Array.isArray(raw.anakIds) ? normalizeStringArray([raw.anakIds]) : undefined);
  copyMetaField('santriIds', Array.isArray(raw.santriIds) ? normalizeStringArray([raw.santriIds]) : undefined);
  if (migratedAdminPutri) {
    meta.migratedFromRole = LEGACY_ADMIN_PUTRI_ROLE;
  }

  const username = toCleanText(raw.username);
  const passwordHash = toCleanText(raw.passwordHash ?? raw.password_hash);
  const activationCode = toCleanText(raw.activationCode ?? raw.activation_code);
  const lastLoginAt = toCleanText(raw.lastLoginAt ?? raw.last_login_at);
  const updatedAt = toCleanText(raw.updatedAt ?? raw.updated_at) || nowIso;

  return {
    migratedAdminPutri,
    row: {
      id,
      username,
      kode_akun: kodeAkun,
      nis,
      nama: toCleanText(raw.nama),
      role: normalizedPrimaryRole,
      roles_json: JSON.stringify(normalizedRoles),
      password_hash: passwordHash,
      activation_code: activationCode,
      is_activated: toBoolInt(raw.isActivated ?? raw.is_activated, passwordHash ? 1 : 0),
      is_active: toBoolInt(raw.isActive ?? raw.is_active, 1),
      must_change_password: toBoolInt(raw.mustChangePassword ?? raw.must_change_password, 0),
      santri_id: santriId,
      linked_santri_ids_json: JSON.stringify(linkedSantriIds),
      komplek,
      password_reset_json: passwordResetJson,
      meta_json: JSON.stringify(meta),
      last_login_at: lastLoginAt,
      updated_at: updatedAt,
    },
  };
}

/**
 * Membangun rencana backfill non-destructive dari array akun sumber (`portal_collections` key `users`).
 * Mendeteksi duplikasi `username` (case-insensitive) agar tidak melanggar UNIQUE constraint saat upsert.
 */
export function buildUsersBackfillPlan(
  rawUsers: unknown[],
  options: BuildUsersBackfillOptions = {}
): UsersBackfillPlan {
  const nowIso = options.nowIso || new Date().toISOString();
  const santriNisById = new Map<string, string>();
  if (Array.isArray(options.santriList)) {
    for (const s of options.santriList) {
      const sid = toCleanText(s?.id);
      const snis = toCleanText(s?.nis);
      if (sid && snis) {
        santriNisById.set(sid, snis);
      }
    }
  }

  const rows: UsersFullD1Row[] = [];
  const issues: UsersBackfillIssue[] = [];
  const seenIds = new Set<string>();
  const seenUsernames = new Set<string>();
  const duplicateUsernames: string[] = [];
  let skippedCount = 0;
  let migratedAdminPutriCount = 0;

  for (const raw of rawUsers) {
    const { row, migratedAdminPutri, skipReason } = mapStoredUserToD1Row(raw, santriNisById, nowIso);
    if (!row) {
      skippedCount += 1;
      issues.push({
        id: null,
        username: null,
        reason: skipReason || 'Baris dilewati.',
      });
      continue;
    }

    if (seenIds.has(row.id)) {
      skippedCount += 1;
      issues.push({
        id: row.id,
        username: row.username,
        reason: 'Duplikasi id pada sumber; baris kedua dilewati.',
      });
      continue;
    }
    seenIds.add(row.id);

    if (row.username) {
      const normUsername = row.username.toLowerCase();
      if (seenUsernames.has(normUsername)) {
        duplicateUsernames.push(row.username);
        issues.push({
          id: row.id,
          username: row.username,
          reason: 'Username duplikat; diset NULL pada baris ini agar upsert tetap aman (id unik).',
        });
        row.username = null;
      } else {
        seenUsernames.add(normUsername);
      }
    }

    if (migratedAdminPutri) {
      migratedAdminPutriCount += 1;
    }
    rows.push(row);
  }

  return {
    sourceCount: rawUsers.length,
    preparedCount: rows.length,
    skippedCount,
    migratedAdminPutriCount,
    duplicateUsernames,
    issues,
    rows,
  };
}

function escapeSqliteLiteral(val: string | number | null): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(Math.trunc(val)) : 'NULL';
  const safe = val.replace(/\0/g, '').replace(/'/g, "''");
  return `'${safe}'`;
}

/**
 * Menghasilkan file SQL backfill non-destructive (`INSERT ... ON CONFLICT(id) DO UPDATE`)
 * untuk dieksekusi dengan `wrangler d1 execute alhikam-portal-db --file=...`.
 * PERINGATAN: Output mengandung `password_hash` — JANGAN commit ke repository Git.
 */
export function renderUsersBackfillSql(rows: UsersFullD1Row[], generatedAt: string = new Date().toISOString()): string {
  const header = [
    '-- PORTAL AL-HIKAM — Backfill Satu Kali Tabel `users` Penuh (D1: alhikam-portal-db)',
    `-- Dibuat: ${generatedAt}`,
    `-- Total baris: ${rows.length}`,
    '-- Sifat: NON-DESTRUCTIVE (INSERT ... ON CONFLICT(id) DO UPDATE)',
    '-- TIDAK menyentuh `portal_collections` maupun `system_meta` (`claimedPasscodeHash`).',
    '-- KEAMANAN: File ini memuat hash kata sandi. JANGAN COMMIT file ini ke Git!',
    '',
  ];

  const statements = rows.map((row) => {
    const vals = toUsersUpsertBindValues(row).map(escapeSqliteLiteral).join(', ');
    return `INSERT INTO users (id, username, kode_akun, nis, nama, role, roles_json, password_hash, activation_code, is_activated, is_active, must_change_password, santri_id, linked_santri_ids_json, komplek, password_reset_json, meta_json, last_login_at, updated_at)
VALUES (${vals})
ON CONFLICT(id) DO UPDATE SET
  username = excluded.username,
  kode_akun = excluded.kode_akun,
  nis = excluded.nis,
  nama = excluded.nama,
  role = excluded.role,
  roles_json = excluded.roles_json,
  password_hash = COALESCE(NULLIF(excluded.password_hash, ''), users.password_hash),
  activation_code = COALESCE(NULLIF(excluded.activation_code, ''), users.activation_code),
  is_activated = excluded.is_activated,
  is_active = excluded.is_active,
  must_change_password = excluded.must_change_password,
  santri_id = excluded.santri_id,
  linked_santri_ids_json = excluded.linked_santri_ids_json,
  komplek = excluded.komplek,
  password_reset_json = excluded.password_reset_json,
  meta_json = excluded.meta_json,
  last_login_at = COALESCE(excluded.last_login_at, users.last_login_at),
  updated_at = excluded.updated_at;`;
  });

  return [...header, ...statements, ''].join('\n');
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

/**
 * Eksekusi backfill langsung terhadap binding Cloudflare D1 (`env.DB`) dengan parameterized query.
 */
export async function runUsersBackfillToD1Binding(
  db: D1DatabaseLike,
  plan: UsersBackfillPlan,
  options: { systemMetaPresent?: boolean; batchSize?: number } = {}
): Promise<UsersBackfillSummary> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 50, 100));
  let upsertedCount = 0;
  let failedCount = 0;
  const issues = [...plan.issues];

  for (let i = 0; i < plan.rows.length; i += batchSize) {
    const chunk = plan.rows.slice(i, i + batchSize);
    if (typeof db.batch === 'function') {
      try {
        const stmts = chunk.map((row) =>
          db.prepare(SQL_UPSERT_USER_FULL).bind(...toUsersUpsertBindValues(row))
        );
        await db.batch(stmts);
        upsertedCount += chunk.length;
        continue;
      } catch {
        // Fallback per baris agar akun valid lain tetap masuk dan error terisolasi.
      }
    }

    for (const row of chunk) {
      try {
        await db.prepare(SQL_UPSERT_USER_FULL).bind(...toUsersUpsertBindValues(row)).run();
        upsertedCount += 1;
      } catch (err) {
        failedCount += 1;
        issues.push({
          id: row.id,
          username: row.username,
          reason: err instanceof Error ? err.message : 'Gagal upsert ke tabel users.',
        });
      }
    }
  }

  return {
    sourceCount: plan.sourceCount,
    preparedCount: plan.preparedCount,
    upsertedCount,
    skippedCount: plan.skippedCount,
    failedCount,
    migratedAdminPutriCount: plan.migratedAdminPutriCount,
    duplicateUsernames: plan.duplicateUsernames,
    issues,
    systemMetaPresent: Boolean(options.systemMetaPresent),
    systemMetaPreserved: true,
  };
}

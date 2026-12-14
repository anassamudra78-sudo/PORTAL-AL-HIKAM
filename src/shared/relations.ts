import {
  getStaffRanahList,
  getUserRoles,
  type DaerahAsramaRecord,
  type JadwalPelajaranItem,
  type JenjangRecord,
  type KamarAsramaRecord,
  type KelasRecord,
  type MataPelajaranRecord,
  type SantriRecord,
  type StaffRanah,
  type StaffRecord,
  type UserAccount,
  type UserRole,
} from './types';

export function normalizeRefId(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

export function normalizeTextKey(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function kamarBelongsToDaerah(
  kamar: Pick<KamarAsramaRecord, 'daerahId' | 'namaDaerah'>,
  daerah: Pick<DaerahAsramaRecord, 'id' | 'namaDaerah'>,
  allDaerah?: Pick<DaerahAsramaRecord, 'id'>[]
): boolean {
  const kDaerahId = normalizeRefId(kamar.daerahId);
  const dId = normalizeRefId(daerah.id);
  if (kDaerahId && dId && kDaerahId === dId) {
    return true;
  }
  const hasKnownOtherDaerah =
    Boolean(kDaerahId) &&
    Array.isArray(allDaerah) &&
    allDaerah.some((d) => normalizeRefId(d.id) === kDaerahId);
  if (hasKnownOtherDaerah) {
    return false;
  }
  if (!kDaerahId || Array.isArray(allDaerah)) {
    const kNama = normalizeTextKey(kamar.namaDaerah);
    const dNama = normalizeTextKey(daerah.namaDaerah);
    return Boolean(kNama && dNama && kNama === dNama);
  }
  return false;
}

export function santriBelongsToDaerah(
  santri: Pick<SantriRecord, 'daerahId' | 'asrama'>,
  daerah: Pick<DaerahAsramaRecord, 'id' | 'namaDaerah'>,
  allDaerah?: Pick<DaerahAsramaRecord, 'id'>[]
): boolean {
  const sDaerahId = normalizeRefId(santri.daerahId);
  const dId = normalizeRefId(daerah.id);
  if (sDaerahId && dId && sDaerahId === dId) {
    return true;
  }
  const hasKnownOtherDaerah =
    Boolean(sDaerahId) &&
    Array.isArray(allDaerah) &&
    allDaerah.some((d) => normalizeRefId(d.id) === sDaerahId);
  if (hasKnownOtherDaerah) {
    return false;
  }
  const sAsrama = normalizeTextKey(santri.asrama);
  const dNama = normalizeTextKey(daerah.namaDaerah);
  return Boolean(sAsrama && dNama && sAsrama === dNama);
}

export function santriBelongsToKamar(
  santri: Pick<SantriRecord, 'kamarId' | 'daerahId' | 'asrama' | 'kamar'>,
  kamar: Pick<KamarAsramaRecord, 'id' | 'daerahId' | 'namaDaerah' | 'namaKamar'>,
  allKamar?: Pick<KamarAsramaRecord, 'id'>[]
): boolean {
  const sKamarId = normalizeRefId(santri.kamarId);
  const kId = normalizeRefId(kamar.id);
  if (sKamarId && kId && sKamarId === kId) {
    return true;
  }
  const hasKnownOtherKamar =
    Boolean(sKamarId) &&
    Array.isArray(allKamar) &&
    allKamar.some((k) => normalizeRefId(k.id) === sKamarId);
  if (hasKnownOtherKamar) {
    return false;
  }
  const sKamar = normalizeTextKey(santri.kamar);
  const kNama = normalizeTextKey(kamar.namaKamar);
  if (!sKamar || !kNama || sKamar !== kNama) {
    return false;
  }
  const sDaerahId = normalizeRefId(santri.daerahId);
  const kDaerahId = normalizeRefId(kamar.daerahId);
  if (sDaerahId && kDaerahId && sDaerahId === kDaerahId) {
    return true;
  }
  const sAsrama = normalizeTextKey(santri.asrama);
  const kDaerahNama = normalizeTextKey(kamar.namaDaerah);
  return Boolean(sAsrama && kDaerahNama && sAsrama === kDaerahNama);
}

export function santriBelongsToKelas(
  santri: Pick<SantriRecord, 'kelasId' | 'namaKelas'>,
  kelas: Pick<KelasRecord, 'id' | 'namaKelas'>,
  allKelas?: Pick<KelasRecord, 'id'>[]
): boolean {
  const sKelasId = normalizeRefId(santri.kelasId);
  const kId = normalizeRefId(kelas.id);
  if (sKelasId && kId && sKelasId === kId) {
    return true;
  }
  const hasKnownOtherKelas =
    Boolean(sKelasId) &&
    Array.isArray(allKelas) &&
    allKelas.some((k) => normalizeRefId(k.id) === sKelasId);
  if (hasKnownOtherKelas) {
    return false;
  }
  const sNama = normalizeTextKey(santri.namaKelas);
  const kNama = normalizeTextKey(kelas.namaKelas);
  return Boolean(sNama && kNama && sNama === kNama);
}

export function kelasBelongsToJenjang(
  kelas: Pick<KelasRecord, 'program'>,
  jenjang: Pick<JenjangRecord, 'namaJenjang' | 'kode'>
): boolean {
  const prog = normalizeTextKey(kelas.program);
  if (!prog) return false;
  const nama = normalizeTextKey(jenjang.namaJenjang);
  const kode = normalizeTextKey(jenjang.kode);
  return (Boolean(nama) && prog === nama) || (Boolean(kode) && prog === kode);
}

export function jadwalBelongsToKelas(
  jadwal: Pick<JadwalPelajaranItem, 'kelasId' | 'namaKelas'>,
  kelas: Pick<KelasRecord, 'id' | 'namaKelas'>,
  allKelas?: Pick<KelasRecord, 'id'>[]
): boolean {
  const jKelasId = normalizeRefId(jadwal.kelasId);
  const kId = normalizeRefId(kelas.id);
  if (jKelasId && kId && jKelasId === kId) {
    return true;
  }
  const hasKnownOtherKelas =
    Boolean(jKelasId) &&
    Array.isArray(allKelas) &&
    allKelas.some((k) => normalizeRefId(k.id) === jKelasId);
  if (hasKnownOtherKelas) {
    return false;
  }
  const jNama = normalizeTextKey(jadwal.namaKelas);
  const kNama = normalizeTextKey(kelas.namaKelas);
  return Boolean(jNama && kNama && jNama === kNama);
}

export function staffMatchesRanah(
  staff: Pick<StaffRecord, 'ranah' | 'ranahList' | 'kategori'> & {
    roles?: unknown;
    role?: unknown;
  },
  ranah: StaffRanah
): boolean {
  return getStaffRanahList(staff).includes(ranah);
}

export function accountMatchesRole(
  user: Pick<UserAccount, 'role' | 'roles'>,
  role: UserRole
): boolean {
  return getUserRoles(user).includes(role);
}

export function getMapelKelasIds(
  mapel: Pick<MataPelajaranRecord, 'kelasId' | 'kelasIds'>
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const pushId = (raw: unknown) => {
    const id = normalizeRefId(raw);
    if (!id || seen.has(id)) return;
    seen.add(id);
    result.push(id);
  };
  if (Array.isArray(mapel.kelasIds)) {
    for (const id of mapel.kelasIds) pushId(id);
  }
  pushId(mapel.kelasId);
  return result;
}

export function getMapelKelasNames(
  mapel: Pick<MataPelajaranRecord, 'kelasId' | 'kelasNama' | 'kelasIds' | 'kelasNamas'>,
  allKelas?: Pick<KelasRecord, 'id' | 'namaKelas'>[]
): string[] {
  const map = new Map<string, string>();
  const pushName = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    const key = normalizeTextKey(trimmed);
    if (!key || map.has(key)) return;
    map.set(key, trimmed);
  };
  if (Array.isArray(allKelas) && allKelas.length > 0) {
    for (const kid of getMapelKelasIds(mapel)) {
      const matched = allKelas.find((k) => normalizeRefId(k.id) === kid);
      if (matched) pushName(matched.namaKelas);
    }
  }
  if (Array.isArray(mapel.kelasNamas)) {
    for (const kn of mapel.kelasNamas) pushName(kn);
  }
  pushName(mapel.kelasNama);
  return Array.from(map.values());
}

export function hasMapelKelasScope(
  mapel: Pick<MataPelajaranRecord, 'kelasId' | 'kelasNama' | 'kelasIds' | 'kelasNamas'>
): boolean {
  return getMapelKelasIds(mapel).length > 0 || getMapelKelasNames(mapel).length > 0;
}

export function mapelBelongsToKelas(
  mapel: Pick<MataPelajaranRecord, 'kelasId' | 'kelasNama' | 'kelasIds' | 'kelasNamas'>,
  kelas: Pick<KelasRecord, 'id' | 'namaKelas'>
): boolean {
  const targetId = normalizeRefId(kelas.id);
  if (targetId && getMapelKelasIds(mapel).includes(targetId)) {
    return true;
  }
  const targetNameKey = normalizeTextKey(kelas.namaKelas);
  if (!targetNameKey) return false;
  return getMapelKelasNames(mapel).some((n) => normalizeTextKey(n) === targetNameKey);
}

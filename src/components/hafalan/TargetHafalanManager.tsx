import React, { useMemo, useState } from 'react';
import { BookOpenCheck, Check, RotateCcw, Search, Trash2, Users } from 'lucide-react';
import {
  normalizeTargetJuzValue,
  resolveSantriTargetJuz,
  type JenjangRecord,
  type KelasRecord,
  type SantriRecord,
  type TahfidzStatus,
} from '../../shared/types';
import { apiRequest } from '../../lib/api';
import { Modal } from '../ui/Primitives';

interface TargetHafalanManagerProps {
  open: boolean;
  onClose: () => void;
  santriList: SantriRecord[];
  kelasList: KelasRecord[];
  jenjangList: JenjangRecord[];
  onSaved: () => Promise<void> | void;
}

const SOURCE_LABELS: Record<'santri' | 'kelas' | 'jenjang' | 'none', string> = {
  santri: 'Khusus Santri',
  kelas: 'Target Kelas',
  jenjang: 'Target Jenjang',
  none: 'Belum Diatur',
};

function getExplicitDirectTarget(record: {
  targetJuz?: number | null;
  targetJuzExplicit?: boolean;
  tahfidzStatus?: TahfidzStatus;
}): number | null {
  if (record.tahfidzStatus === 'non_tahfidz') return null;
  const val = normalizeTargetJuzValue(record.targetJuz);
  if (val === null) return null;
  if (val === 10 && record.targetJuzExplicit !== true) return null;
  return val;
}

export function TargetHafalanManager({
  open,
  onClose,
  santriList,
  kelasList,
  jenjangList,
  onSaved,
}: TargetHafalanManagerProps) {
  const [tab, setTab] = useState<'santri' | 'massal'>('santri');
  const [search, setSearch] = useState('');
  const [kelasFilter, setKelasFilter] = useState('semua');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  // Bulk state
  const [bulkScope, setBulkScope] = useState<'kelas' | 'jenjang'>('kelas');
  const [bulkTargetId, setBulkTargetId] = useState('');
  const [bulkStatus, setBulkStatus] = useState<TahfidzStatus>('aktif');
  const [bulkJuz, setBulkJuz] = useState('');
  const [overrideSantri, setOverrideSantri] = useState(false);
  const [savingBulk, setSavingBulk] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activeSantri = useMemo(
    () =>
      santriList.filter((s) => {
        if (s.status !== 'aktif') return false;
        if (kelasFilter !== 'semua' && s.kelasId !== kelasFilter && s.namaKelas !== kelasFilter) {
          return false;
        }
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return (
          s.nama.toLowerCase().includes(q) ||
          s.nis.toLowerCase().includes(q) ||
          (s.namaKelas ?? '').toLowerCase().includes(q) ||
          (s.jenjang ?? '').toLowerCase().includes(q)
        );
      }),
    [santriList, kelasFilter, search]
  );

  const parseDraftTarget = (raw: string): { ok: true; value: number | null } | { ok: false } => {
    const trimmed = raw.trim().replace(',', '.');
    if (!trimmed) return { ok: true, value: null };
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric === 0) {
      return { ok: true, value: null };
    }
    const normalized = normalizeTargetJuzValue(trimmed);
    if (normalized === null) return { ok: false };
    return { ok: true, value: normalized };
  };

  const handleSaveSantriTarget = async (
    s: SantriRecord,
    rawValue: string,
    explicitStatus?: TahfidzStatus
  ) => {
    let finalTarget: number | null = null;
    let finalStatus: TahfidzStatus = explicitStatus ?? 'belum_diatur';

    if (explicitStatus === 'non_tahfidz' || explicitStatus === 'belum_diatur') {
      finalTarget = null;
      finalStatus = explicitStatus;
    } else {
      const parsed = parseDraftTarget(rawValue);
      if (!parsed.ok) {
        setFeedback({
          type: 'err',
          text: `Target Juz untuk ${s.nama} harus angka antara 0,5 hingga 30 (kosongkan atau isi 0 untuk menghapus target).`,
        });
        return;
      }
      finalTarget = parsed.value;
      finalStatus = parsed.value === null ? 'belum_diatur' : 'aktif';
    }

    setSavingId(s.id);
    setFeedback(null);
    try {
      await apiRequest(`/api/hafalan/target/santri/${encodeURIComponent(s.id)}`, {
        method: 'PATCH',
        body: {
          targetJuz: finalTarget,
          tahfidzStatus: finalStatus,
        },
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[s.id];
        return next;
      });
      await onSaved();
      setFeedback({
        type: 'ok',
        text:
          finalStatus === 'non_tahfidz'
            ? `${s.nama} ditandai sebagai Non-Tahfidz.`
            : finalTarget === null
            ? `Target hafalan khusus ${s.nama} dikosongkan.`
            : `Target hafalan ${s.nama} disimpan menjadi ${finalTarget} Juz.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan target hafalan santri.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const executeBulkSave = async (targetOverride?: {
    targetJuz: number | null;
    tahfidzStatus: TahfidzStatus;
  }) => {
    if (!bulkTargetId) {
      setFeedback({
        type: 'err',
        text:
          bulkScope === 'kelas'
            ? 'Pilih kelas/halaqah terlebih dahulu.'
            : 'Pilih jenjang terlebih dahulu.',
      });
      return;
    }

    let finalTarget: number | null = null;
    let finalStatus: TahfidzStatus = bulkStatus;

    if (targetOverride) {
      finalTarget = targetOverride.targetJuz;
      finalStatus = targetOverride.tahfidzStatus;
    } else if (bulkStatus === 'non_tahfidz' || bulkStatus === 'belum_diatur') {
      finalTarget = null;
      finalStatus = bulkStatus;
    } else {
      const parsed = parseDraftTarget(bulkJuz);
      if (!parsed.ok) {
        setFeedback({
          type: 'err',
          text: 'Masukkan angka target juz antara 0,5 hingga 30 (kosongkan atau isi 0 untuk menghapus target).',
        });
        return;
      }
      finalTarget = parsed.value;
      finalStatus = parsed.value === null ? 'belum_diatur' : 'aktif';
    }

    setSavingBulk(true);
    setFeedback(null);
    try {
      const payload =
        bulkScope === 'kelas'
          ? {
              scope: 'kelas',
              kelasId: bulkTargetId,
              targetJuz: finalTarget,
              tahfidzStatus: finalStatus,
              applyToSantri: overrideSantri,
            }
          : {
              scope: 'jenjang',
              jenjangId: bulkTargetId,
              targetJuz: finalTarget,
              tahfidzStatus: finalStatus,
              applyToSantri: overrideSantri,
            };

      const res = await apiRequest<{ message?: string; updatedSantriCount?: number }>(
        '/api/hafalan/target/bulk',
        {
          method: 'PUT',
          body: payload,
        }
      );

      if (finalStatus !== 'aktif') {
        setBulkJuz('');
        setBulkStatus(finalStatus);
      }

      await onSaved();
      setFeedback({
        type: 'ok',
        text:
          res?.message ||
          (finalStatus === 'non_tahfidz'
            ? `Status Non-Tahfidz berhasil diterapkan ke ${bulkScope}.`
            : finalTarget === null
            ? 'Target hafalan massal berhasil dikosongkan.'
            : `Target hafalan massal berhasil disimpan (${finalTarget} Juz).`),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan target hafalan massal.',
      });
    } finally {
      setSavingBulk(false);
    }
  };

  const handleSaveBulkTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeBulkSave();
  };

  return (
    <Modal open={open} onClose={onClose} title="Pengaturan Target Hafalan Tahfidz">
      <div className="space-y-4">
        <div className="inline-flex p-1 bg-[#EDF3F0] dark:bg-[#10261F] rounded-lg gap-1 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setTab('santri');
              setFeedback(null);
            }}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
              tab === 'santri'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            <span>Per Santri</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('massal');
              setFeedback(null);
            }}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
              tab === 'massal'
                ? 'bg-white dark:bg-[#0D201A] text-[#0C3B2E] dark:text-emerald-200 shadow-xs'
                : 'text-[#526B61] dark:text-slate-300 hover:text-[#0C3B2E] dark:hover:text-[#E8C55A]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Massal Kelas / Jenjang</span>
          </button>
        </div>

        <p className="text-[11px] text-[#597067] dark:text-slate-300 leading-relaxed">
          Prioritas target hafalan yang tampil di Portal Santri &amp; Wali:{' '}
          <span className="font-semibold text-[#0C3B2E] dark:text-[#E8C55A]">
            Status/Target khusus santri → Kelas/Halaqah → Jenjang → Belum diatur
          </span>
          . Tidak ada angka target bawaan; Anda dapat mengosongkan target atau menandai Non-Tahfidz
          kapan saja.
        </p>

        {feedback && (
          <div
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`p-3 rounded-xl border text-xs font-medium ${
              feedback.type === 'ok'
                ? 'bg-[#E5F3EC] dark:bg-[#132B23] border-[#BBDCC9] dark:border-emerald-800/70 text-[#0C3B2E] dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {tab === 'santri' ? (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#647D73] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama, NIS, kelas..."
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                />
              </div>
              <select
                value={kelasFilter}
                onChange={(e) => setKelasFilter(e.target.value)}
                className="sm:w-48 px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="semua">Semua Kelas</option>
                {kelasList.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.namaKelas}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-[#EBF1EE] dark:divide-[#19332A] rounded-xl border border-[#DCE6E0] dark:border-[#1E3B31]">
              {activeSantri.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#597067] dark:text-slate-300">
                  Tidak ada santri aktif yang sesuai filter.
                </div>
              ) : (
                activeSantri.map((s) => {
                  const resolved = resolveSantriTargetJuz(s, kelasList, jenjangList);
                  const directTarget = getExplicitDirectTarget(s);
                  const isNonTahfidzDirect = s.tahfidzStatus === 'non_tahfidz';
                  const draftVal =
                    drafts[s.id] !== undefined
                      ? drafts[s.id]
                      : directTarget !== null
                      ? String(directTarget)
                      : '';
                  const isSaving = savingId === s.id;
                  return (
                    <div
                      key={s.id}
                      className="p-3 flex flex-col gap-2 bg-white dark:bg-[#0D201A]"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0C3B2E] dark:text-emerald-200 truncate">
                            {s.nama}
                          </div>
                          <div className="text-[11px] text-[#597067] dark:text-slate-300 flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span>
                              NIS {s.nis} · {s.namaKelas || s.jenjang}
                            </span>
                            <span>· Capaian {s.capaianJuz} Juz</span>
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                resolved.status === 'non_tahfidz'
                                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                  : resolved.targetJuz !== null
                                  ? 'bg-[#EDF5F0] dark:bg-[#132B23] text-[#0C3B2E] dark:text-[#E8C55A]'
                                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {resolved.status === 'non_tahfidz'
                                ? 'Non-Tahfidz'
                                : resolved.targetJuz !== null
                                ? `${resolved.targetJuz} Juz (${SOURCE_LABELS[resolved.source]})`
                                : SOURCE_LABELS.none}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            inputMode="decimal"
                            placeholder="Juz"
                            aria-label={`Target juz ${s.nama}`}
                            value={draftVal}
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))
                            }
                            className="w-16 px-2 py-1.5 text-xs font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                          />
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => void handleSaveSantriTarget(s, draftVal)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                          >
                            <Check className="w-3 h-3" />
                            <span>{isSaving ? '...' : 'Simpan'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            title={
                              isNonTahfidzDirect
                                ? 'Kembalikan dari Non-Tahfidz ke Belum Diatur'
                                : 'Tandai sebagai Non-Tahfidz'
                            }
                            onClick={() =>
                              void handleSaveSantriTarget(
                                s,
                                '',
                                isNonTahfidzDirect ? 'belum_diatur' : 'non_tahfidz'
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer disabled:opacity-60 ${
                              isNonTahfidzDirect
                                ? 'border-slate-500 bg-slate-700 text-white dark:bg-slate-200 dark:text-slate-900'
                                : 'border-[#CBD7D1] dark:border-[#214237] text-[#384E45] dark:text-slate-200 hover:bg-[#F3FAF6] dark:hover:bg-[#132B23]'
                            }`}
                          >
                            <span>Non-Tahfidz</span>
                          </button>
                          {(directTarget !== null || isNonTahfidzDirect) && (
                            <button
                              type="button"
                              disabled={isSaving}
                              title="Kosongkan / Hapus Target"
                              aria-label={`Kosongkan target ${s.nama}`}
                              onClick={() =>
                                void handleSaveSantriTarget(s, '', 'belum_diatur')
                              }
                              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer disabled:opacity-60"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveBulkTarget} noValidate className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Cakupan Pengaturan
                </label>
                <select
                  value={bulkScope}
                  onChange={(e) => {
                    setBulkScope(e.target.value as 'kelas' | 'jenjang');
                    setBulkTargetId('');
                    setBulkStatus('aktif');
                    setBulkJuz('');
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                >
                  <option value="kelas">Per Kelas / Halaqah</option>
                  <option value="jenjang">Per Jenjang</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  {bulkScope === 'kelas' ? 'Pilih Kelas / Halaqah' : 'Pilih Jenjang'}
                </label>
                <select
                  value={bulkTargetId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setBulkTargetId(id);
                    const found =
                      bulkScope === 'kelas'
                        ? kelasList.find((k) => k.id === id)
                        : jenjangList.find((j) => j.id === id);
                    if (!found) {
                      setBulkStatus('aktif');
                      setBulkJuz('');
                      return;
                    }
                    if (found.tahfidzStatus === 'non_tahfidz') {
                      setBulkStatus('non_tahfidz');
                      setBulkJuz('');
                      return;
                    }
                    const directTarget = getExplicitDirectTarget(found);
                    if (directTarget !== null) {
                      setBulkStatus('aktif');
                      setBulkJuz(String(directTarget));
                    } else {
                      setBulkStatus('belum_diatur');
                      setBulkJuz('');
                    }
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                >
                  <option value="">
                    {bulkScope === 'kelas' ? '-- Pilih kelas --' : '-- Pilih jenjang --'}
                  </option>
                  {bulkScope === 'kelas'
                    ? kelasList.map((k) => {
                        const direct = getExplicitDirectTarget(k);
                        const suffix =
                          k.tahfidzStatus === 'non_tahfidz'
                            ? ' (Non-Tahfidz)'
                            : direct !== null
                            ? ` (Saat ini: ${direct} Juz)`
                            : ' (Belum diatur)';
                        return (
                          <option key={k.id} value={k.id}>
                            {k.namaKelas}
                            {suffix}
                          </option>
                        );
                      })
                    : jenjangList.map((j) => {
                        const direct = getExplicitDirectTarget(j);
                        const suffix =
                          j.tahfidzStatus === 'non_tahfidz'
                            ? ' (Non-Tahfidz)'
                            : direct !== null
                            ? ` (Saat ini: ${direct} Juz)`
                            : ' (Belum diatur)';
                        return (
                          <option key={j.id} value={j.id}>
                            {j.namaJenjang}
                            {suffix}
                          </option>
                        );
                      })}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                Status Kepesertaan Tahfidz
              </label>
              <select
                value={bulkStatus}
                onChange={(e) => {
                  const next = e.target.value as TahfidzStatus;
                  setBulkStatus(next);
                  if (next !== 'aktif') {
                    setBulkJuz('');
                  }
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
              >
                <option value="aktif">Aktif Tahfidz (Isi target Juz)</option>
                <option value="belum_diatur">Belum Diatur (Kosongkan / Hapus Target)</option>
                <option value="non_tahfidz">Non-Tahfidz (Tidak mengikuti program Tahfidz)</option>
              </select>
            </div>

            {bulkStatus === 'aktif' && (
              <div>
                <label className="block text-xs font-semibold text-[#1F352D] dark:text-slate-100 mb-1">
                  Target Juz (0,5 – 30, kosongkan atau isi 0 untuk menghapus target)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={bulkJuz}
                  onChange={(e) => setBulkJuz(e.target.value)}
                  placeholder="Contoh: 5 atau 30 (kosongkan untuk hapus)"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#CBD7D1] dark:border-[#214237] bg-white dark:bg-[#0B2E22] text-[#14241E] dark:text-white focus:outline-none focus:border-[#0C3B2E] dark:focus:border-[#D4AF37]"
                />
              </div>
            )}

            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#CBD7D1] dark:border-[#214237] bg-[#F7FAF8] dark:bg-[#0B1C16] cursor-pointer">
              <input
                type="checkbox"
                checked={overrideSantri}
                onChange={(e) => setOverrideSantri(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-[#0C3B2E] cursor-pointer"
              />
              <span className="text-[11px] text-[#384E45] dark:text-slate-200 leading-snug">
                Timpa juga status &amp; target khusus santri yang berada di dalam{' '}
                {bulkScope === 'kelas' ? 'kelas/halaqah' : 'jenjang'} ini.
                <span className="block text-[#597067] dark:text-slate-400 mt-0.5">
                  Jika tidak dicentang, status/target khusus per santri tetap dipertahankan dan
                  santri tanpa pengaturan khusus akan otomatis mengikuti {bulkScope}.
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                disabled={savingBulk}
                onClick={() =>
                  void executeBulkSave({
                    targetJuz: null,
                    tahfidzStatus: 'belum_diatur',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Kosongkan / Hapus Target</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-[#CBD7D1] dark:border-[#214237] text-[#384E45] dark:text-slate-200 cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={savingBulk}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0C3B2E] dark:bg-[#14533E] hover:bg-[#134E3D] text-white cursor-pointer disabled:opacity-60"
                >
                  {savingBulk ? 'Menyimpan...' : 'Terapkan Target Massal'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

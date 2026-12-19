import { useEffect, useMemo, useState } from 'react';
import {
  Users,
  ChevronRight,
  X,
  Building2,
  GraduationCap,
} from 'lucide-react';
import { isAdminPembantuActor, isTrueSuperadminAccount, type KomplekSantri, type SantriRecord, type UserAccount } from '../../shared/types';
import { useBodyScrollLock } from '../ui/Primitives';
import { useBackLayer } from '../../lib/backNavigation';

interface SantriCountDrilldownCardProps {
  user: UserAccount;
  santriList: SantriRecord[];
  activeKomplek?: KomplekSantri | 'Semua';
  onChangeKomplek?: (val: KomplekSantri | 'Semua') => void;
}

export function resolveUserKomplek(user?: Partial<UserAccount> | null): KomplekSantri | 'Semua' {
  if (!user) return 'Putra';
  if (isTrueSuperadminAccount(user) || user.role === 'dewan_pengasuh' || user.role === 'superadmin') {
    return isTrueSuperadminAccount(user) ? 'Semua' : user.komplek || 'Semua';
  }
  if (user.komplek === 'Putra' || user.komplek === 'Putri') {
    return user.komplek;
  }
  if (isAdminPembantuActor(user)) {
    return 'Putri';
  }
  const combined = `${user.unit ?? ''} ${user.jabatan ?? ''}`.toLowerCase();
  if (combined.includes('putri')) return 'Putri';
  return 'Putra';
}

export function SantriCountDrilldownCard({
  user,
  santriList,
  activeKomplek,
  onChangeKomplek,
}: SantriCountDrilldownCardProps) {
  const safeSantriList = useMemo(
    () => (Array.isArray(santriList) ? santriList : []),
    [santriList]
  );
  const canSwitchAll = user?.role === 'dewan_pengasuh' || user?.role === 'superadmin';
  const defaultKomplek = resolveUserKomplek(user);
  const [internalKomplek, setInternalKomplek] = useState<KomplekSantri | 'Semua'>(defaultKomplek);

  const selectedKomplek = activeKomplek ?? internalKomplek;
  const setSelectedKomplek = (val: KomplekSantri | 'Semua') => {
    if (!canSwitchAll && val === 'Semua') return;
    setInternalKomplek(val);
    onChangeKomplek?.(val);
  };

  const [isOpen, setIsOpen] = useState(false);
  const [selectedKelas, setSelectedKelas] = useState<string>('SEMUA');
  const [selectedKamar, setSelectedKamar] = useState<string>('SEMUA');

  const santriByKomplek = useMemo(() => {
    return safeSantriList.filter((s) => {
      if (!s || s.status === 'pendaftar_baru') return false;
      if (selectedKomplek === 'Semua') return true;
      return s.jenisKelamin === selectedKomplek;
    });
  }, [safeSantriList, selectedKomplek]);

  const pendaftarBaruCount = useMemo(() => {
    return safeSantriList.filter((s) => {
      if (!s || s.status !== 'pendaftar_baru') return false;
      if (selectedKomplek === 'Semua') return true;
      return s.jenisKelamin === selectedKomplek;
    }).length;
  }, [safeSantriList, selectedKomplek]);

  const kelasOptions = useMemo(() => {
    const set = new Set<string>();
    santriByKomplek.forEach((s) => {
      if (s.namaKelas) set.add(s.namaKelas);
    });
    return Array.from(set).sort();
  }, [santriByKomplek]);

  const kamarOptions = useMemo(() => {
    const set = new Set<string>();
    santriByKomplek.forEach((s) => {
      if (selectedKelas !== 'SEMUA' && s.namaKelas !== selectedKelas) return;
      if (s.kamar) set.add(s.kamar);
    });
    return Array.from(set).sort();
  }, [santriByKomplek, selectedKelas]);

  const filteredSantri = useMemo(() => {
    return santriByKomplek.filter((s) => {
      if (selectedKelas !== 'SEMUA' && s.namaKelas !== selectedKelas) return false;
      if (selectedKamar !== 'SEMUA' && s.kamar !== selectedKamar) return false;
      return true;
    });
  }, [santriByKomplek, selectedKelas, selectedKamar]);

  const handleOpenModal = () => {
    setSelectedKelas('SEMUA');
    setSelectedKamar('SEMUA');
    setIsOpen(true);
  };

  useBodyScrollLock(isOpen);
  useBackLayer(isOpen, () => setIsOpen(false), 'santri-drilldown');

  useEffect(() => {
    if (!isOpen) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  return (
    <>
      <button
        type="button"
        onClick={handleOpenModal}
        className="group w-full min-w-0 text-left bg-gradient-to-br from-[#0B3D2E] to-[#155742] text-white rounded-2xl border border-[#0B3D2E] dark:border-[#D4AF37]/70 p-3.5 shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] transform-gpu cursor-pointer flex flex-col justify-between gap-1.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="text-[11px] sm:text-xs font-semibold text-emerald-100/90 leading-snug">
            Santri {selectedKomplek === 'Semua' ? '(Semua)' : selectedKomplek}
          </div>
          <div
            className="w-8 h-8 rounded-full bg-white/15 text-emerald-100 flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Users className="w-4 h-4" />
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-1.5">
          <div className="font-display text-lg sm:text-2xl font-bold text-white tabular-nums tracking-tight leading-tight">
            {santriByKomplek.length}
          </div>
          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#F7DF8F] shrink-0">
            Rincian
            <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </div>

        <div className="text-[11px] text-emerald-100/80 leading-snug line-clamp-2">
          {kelasOptions.length} Kelas · {kamarOptions.length} Kamar
          {pendaftarBaruCount > 0 ? ` · +${pendaftarBaruCount} PSB` : ''}
        </div>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 dark:bg-black/65 flex items-center justify-center p-3 sm:p-4 overscroll-contain touch-pan-y animate-backdrop-fade"
          role="dialog"
          aria-modal="true"
          aria-label="Rincian Jumlah Santri"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
        >
          <div className="bg-[#FAFDFB] dark:bg-[#0D201A] w-full max-w-3xl rounded-2xl border border-[#D3E2DA] dark:border-[#1E3B31] shadow-2xl max-h-[85dvh] flex flex-col overflow-hidden animate-modal-responsive">
            <div className="shrink-0 bg-[#0B3D2E] dark:bg-[#14533E] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-base">
                  Rincian Jumlah Santri {selectedKomplek === 'Semua' ? 'Putra & Putri' : selectedKomplek}
                </h3>
                <p className="text-xs text-emerald-100/80">
                  Pilih Kelas atau Kamar pada dropdown di bawah untuk melihat jumlah dan daftar santri
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Tutup dialog"
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              <div className="p-4 bg-[#F2F7F4] dark:bg-[#0A1914] border-b border-[#D3E2DA] dark:border-[#1E3B31] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Mode Komplek Santri:</span>
                  {canSwitchAll ? (
                    <div className="inline-flex rounded-xl bg-[#FAFDFB] dark:bg-[#0D201A] border border-[#D3E2DA] dark:border-[#1E3B31] p-1">
                    {(['Semua', 'Putra', 'Putri'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setSelectedKomplek(mode);
                          setSelectedKelas('SEMUA');
                          setSelectedKamar('SEMUA');
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                          selectedKomplek === mode
                            ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B3D32]'
                        }`}
                      >
                        {mode === 'Semua' ? 'Semua (Putra & Putri)' : `Santri ${mode}`}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="px-3 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-[#0B3D2E] dark:text-emerald-200 text-xs font-bold">
                    Khusus Komplek Santri {selectedKomplek}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    <GraduationCap className="w-4 h-4 text-[#0B3D2E] dark:text-emerald-200" />
                    Filter Kelas
                  </label>
                  <select
                    value={selectedKelas}
                    onChange={(e) => {
                      setSelectedKelas(e.target.value);
                      setSelectedKamar('SEMUA');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-[#F2F7F4] dark:bg-[#0D201A] border border-[#C6D8CE] dark:border-[#214237] text-xs font-medium text-slate-800 dark:text-slate-100"
                  >
                    <option value="SEMUA">Semua Kelas ({santriByKomplek.length} santri)</option>
                    {kelasOptions.map((kls) => {
                      const count = santriByKomplek.filter((s) => s.namaKelas === kls).length;
                      return (
                        <option key={kls} value={kls}>
                          {kls} ({count} santri)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    <Building2 className="w-4 h-4 text-[#0B3D2E] dark:text-emerald-200" />
                    Filter Kamar
                  </label>
                  <select
                    value={selectedKamar}
                    onChange={(e) => setSelectedKamar(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#F2F7F4] dark:bg-[#0D201A] border border-[#C6D8CE] dark:border-[#214237] text-xs font-medium text-slate-800 dark:text-slate-100"
                  >
                    <option value="SEMUA">Semua Kamar</option>
                    {kamarOptions.map((kmr) => {
                      const count = santriByKomplek.filter(
                        (s) =>
                          (selectedKelas === 'SEMUA' || s.namaKelas === selectedKelas) &&
                          s.kamar === kmr
                      ).length;
                      return (
                        <option key={kmr} value={kmr}>
                          {kmr} ({count} santri)
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-xl px-3.5 py-2 text-xs">
                <span className="text-emerald-900 dark:text-emerald-200 font-medium">
                  Hasil Filter:{' '}
                  <strong>{selectedKelas === 'SEMUA' ? 'Semua Kelas' : selectedKelas}</strong> ·{' '}
                  <strong>{selectedKamar === 'SEMUA' ? 'Semua Kamar' : selectedKamar}</strong>
                </span>
                <span className="font-bold text-[#0B3D2E] dark:text-emerald-200 text-sm">
                  {filteredSantri.length} Santri
                </span>
              </div>
            </div>

              <div className="p-4 overflow-x-auto">
                {filteredSantri.length === 0 ? (
                  <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-8">
                    Tidak ada data santri pada kombinasi kelas dan kamar yang dipilih.
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#D3E2DA] dark:border-[#1E3B31] text-slate-500 dark:text-slate-400 bg-[#F2F7F4] dark:bg-[#0A1914]">
                        <th className="py-2 px-3 font-semibold">No</th>
                        <th className="py-2 px-3 font-semibold">NIS</th>
                        <th className="py-2 px-3 font-semibold">Nama Santri</th>
                        <th className="py-2 px-3 font-semibold">Komplek</th>
                        <th className="py-2 px-3 font-semibold">Kelas</th>
                        <th className="py-2 px-3 font-semibold">Kamar / Asrama</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                      {filteredSantri.map((s, idx) => (
                        <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-[#132B23]">
                          <td className="py-2 px-3 text-slate-500 dark:text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-200">{s.nis}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">{s.nama}</td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                s.jenisKelamin === 'Putra'
                                  ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                                  : 'bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300'
                              }`}
                            >
                              {s.jenisKelamin}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-700 dark:text-slate-200">{s.namaKelas}</td>
                          <td className="py-2 px-3 text-slate-700 dark:text-slate-200">
                            {s.kamar} <span className="text-slate-400 dark:text-slate-400">({s.asrama})</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
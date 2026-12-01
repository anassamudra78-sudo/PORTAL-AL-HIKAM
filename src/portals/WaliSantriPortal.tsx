import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BookOpenCheck,
  CalendarCheck2,
  DoorOpen,
  GraduationCap,
  Wallet,
} from 'lucide-react';
import type {
  AbsensiRecord,
  HafalanRecord,
  KedisiplinanRecord,
  NilaiRecord,
  PengumumanRecord,
  PerizinanRecord,
  SantriRecord,
  TagihanRecord,
  UserAccount,
} from '../shared/types';
import { apiRequest } from '../lib/api';
import { formatDateId, formatRupiah } from '../lib/format';
import { PortalShell, type NavItem } from '../components/layout/PortalShell';
import { PerizinanSecurityModule } from '../components/security/PerizinanSecurityModule';
import {
  DataPanel,
  EmptyState,
  HorizontalBarStat,
  LoadingSkeleton,
  MetricTile,
  PageHeader,
  StatusIndicator,
} from '../components/ui/Primitives';

export function WaliSantriPortal({
  user,
  onLogout,
  accessWarning,
  onDismissWarning,
}: {
  user: UserAccount;
  onLogout: () => Promise<void>;
  accessWarning?: string | null;
  onDismissWarning?: () => void;
}) {
  const [section, setSection] = useState('perkembangan');
  const [loading, setLoading] = useState(true);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [payNotice, setPayNotice] = useState<string | null>(null);

  const [anakList, setAnakList] = useState<SantriRecord[]>([]);
  const [absensi, setAbsensi] = useState<AbsensiRecord[]>([]);
  const [hafalan, setHafalan] = useState<HafalanRecord[]>([]);
  const [nilai, setNilai] = useState<NilaiRecord[]>([]);
  const [tagihan, setTagihan] = useState<TagihanRecord[]>([]);
  const [perizinan, setPerizinan] = useState<PerizinanRecord[]>([]);
  const [pengumuman, setPengumuman] = useState<PengumumanRecord[]>([]);
  const [kedisiplinan, setKedisiplinan] = useState<KedisiplinanRecord[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [snt, abs, hfl, nil, keu, izn, pgm, dsp] = await Promise.all([
        apiRequest<{ data: SantriRecord[] }>('/api/santri'),
        apiRequest<{ data: AbsensiRecord[] }>('/api/absensi'),
        apiRequest<{ data: HafalanRecord[] }>('/api/hafalan'),
        apiRequest<{ data: NilaiRecord[] }>('/api/nilai'),
        apiRequest<{ tagihan: TagihanRecord[] }>('/api/keuangan'),
        apiRequest<{ data: PerizinanRecord[] }>('/api/perizinan'),
        apiRequest<{ data: PengumumanRecord[] }>('/api/pengumuman'),
        apiRequest<{ data: KedisiplinanRecord[] }>('/api/kedisiplinan'),
      ]);
      setAnakList(snt.data);
      setSelectedChildId((prev) => prev || snt.data[0]?.id || '');
      setAbsensi(abs.data);
      setHafalan(hfl.data);
      setNilai(nil.data);
      setTagihan(keu.tagihan);
      setPerizinan(izn.data);
      setPengumuman(pgm.data);
      setKedisiplinan(dsp.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeChild = useMemo(
    () => anakList.find((a) => a.id === selectedChildId) ?? anakList[0] ?? null,
    [anakList, selectedChildId]
  );

  const childAbsensi = useMemo(
    () => absensi.filter((a) => !activeChild || a.santriId === activeChild.id),
    [absensi, activeChild]
  );
  const childHafalan = useMemo(
    () => hafalan.filter((h) => !activeChild || h.santriId === activeChild.id),
    [hafalan, activeChild]
  );
  const childNilai = useMemo(
    () => nilai.filter((n) => !activeChild || n.santriId === activeChild.id),
    [nilai, activeChild]
  );
  const childKedisiplinan = useMemo(
    () => kedisiplinan.filter((d) => !activeChild || d.santriId === activeChild.id),
    [kedisiplinan, activeChild]
  );

  const unpaidBills = tagihan.filter((t) => t.status === 'belum_bayar');

  const navItems: NavItem[] = [
    { id: 'perkembangan', label: 'Perkembangan Ananda', icon: GraduationCap },
    { id: 'absensi', label: 'Absensi & Kegiatan', icon: CalendarCheck2 },
    { id: 'hafalan_nilai', label: 'Hafalan & Nilai', icon: BookOpenCheck },
    {
      id: 'keuangan',
      label: 'Tagihan & Pembayaran',
      icon: Wallet,
      badgeCount: unpaidBills.length,
    },
    { id: 'perizinan', label: 'Pengajuan Izin Pulang', icon: DoorOpen },
    { id: 'pengumuman', label: 'Pengumuman Pesantren', icon: Bell },
  ];

  const handleConfirmPayment = async (tagihanId: string) => {
    setPayNotice(null);
    await apiRequest(`/api/keuangan/tagihan/${tagihanId}/pay`, {
      method: 'POST',
      body: {
        metodeBayar: 'Transfer Virtual Account BSI (Simulasi)',
        catatan: 'Konfirmasi pembayaran simulasi dari Portal Wali Santri.',
      },
    });
    await loadData();
    setPayNotice(
      'Konfirmasi pembayaran simulasi telah dikirim dan menunggu verifikasi Bendahara Pengurus.'
    );
  };

  const rataNilaiAnak =
    childNilai.length > 0
      ? Math.round(
          (childNilai.reduce((acc, n) => acc + n.nilaiAkhir, 0) / childNilai.length) * 10
        ) / 10
      : 0;

  return (
    <PortalShell
      user={user}
      navItems={navItems}
      activeSection={section}
      onSelectSection={setSection}
      onLogout={onLogout}
      accessWarning={accessWarning}
      onDismissWarning={onDismissWarning}
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <div className="space-y-6">
          {/* Child selector strip when parent has more than one child */}
          {anakList.length > 1 && section !== 'pengumuman' && section !== 'perizinan' && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#DCE5E0] rounded-lg px-4 py-3">
              <div className="text-xs font-medium text-[#526B61]">
                Menampilkan data ananda:
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {anakList.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => setSelectedChildId(child.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      activeChild?.id === child.id
                        ? 'bg-[#0C3B2E] text-white'
                        : 'bg-[#EFF5F2] text-[#0C3B2E] hover:bg-[#DFECE6]'
                    }`}
                  >
                    {child.nama} ({child.jenjang})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 1. PERKEMBANGAN ANANDA */}
          {section === 'perkembangan' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Perkembangan ${activeChild.nama}`}
                subtitle={`NIS ${activeChild.nis} · ${activeChild.asrama} Kamar ${activeChild.kamar} · ${activeChild.namaKelas}`}
                action={
                  <button
                    type="button"
                    onClick={() => setSection('perizinan')}
                    className="px-4 py-2 rounded-lg bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Ajukan Izin Pulang
                  </button>
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <MetricTile
                  label="Capaian Hafalan Al-Qur'an"
                  value={`${activeChild.capaianJuz} Juz`}
                  detail={`Target program ${activeChild.targetJuz} Juz`}
                  accent="emerald"
                />
                <MetricTile
                  label="Rata-Rata Nilai Semester"
                  value={rataNilaiAnak || '—'}
                  detail={`${childNilai.length} mata pelajaran dinilai`}
                />
                <MetricTile
                  label="Poin Kedisiplinan"
                  value={`${activeChild.poinKedisiplinan} / 100`}
                  detail="Akhlak & ketertiban asrama"
                  accent="emerald"
                />
                <MetricTile
                  label="Tagihan Belum Lunas"
                  value={unpaidBills.length}
                  detail={
                    unpaidBills.length > 0
                      ? formatRupiah(unpaidBills.reduce((a, b) => a + b.nominal, 0))
                      : 'Seluruh syahriah lunas'
                  }
                  accent={unpaidBills.length > 0 ? 'gold' : 'emerald'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-6">
                  <DataPanel
                    title="Progres Target Tahfidz & Akademik"
                    subtitle="Ringkasan capaian belajar ananda semester berjalan."
                  >
                    <div className="space-y-4">
                      <HorizontalBarStat
                        label={`Progres Hafalan (${activeChild.capaianJuz} dari ${activeChild.targetJuz} Juz)`}
                        valueLabel={`${Math.round((activeChild.capaianJuz / activeChild.targetJuz) * 100)}%`}
                        percentage={(activeChild.capaianJuz / activeChild.targetJuz) * 100}
                        tone="emerald"
                      />
                      <HorizontalBarStat
                        label="Indeks Kedisiplinan & Akhlak Asrama"
                        valueLabel={`${activeChild.poinKedisiplinan} / 100`}
                        percentage={activeChild.poinKedisiplinan}
                        tone="gold"
                      />
                    </div>
                  </DataPanel>

                  <DataPanel
                    title="Catatan Setoran Hafalan Terbaru"
                    action={
                      <button
                        type="button"
                        onClick={() => setSection('hafalan_nilai')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                      >
                        Lihat Semua →
                      </button>
                    }
                    noPadding
                  >
                    {childHafalan.length === 0 ? (
                      <EmptyState
                        title="Belum ada setoran tercatat"
                        description="Setoran hafalan ananda akan tampil setelah dicatat atau diuji musyrif."
                      />
                    ) : (
                      <div className="divide-y divide-[#EBF1EE] text-xs">
                        {childHafalan.slice(0, 3).map((h) => (
                          <div
                            key={h.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div>
                              <div className="font-semibold text-[#0C3B2E]">
                                Juz {h.juz} · QS. {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                              </div>
                              <div className="text-[#597067] mt-0.5">
                                {h.jenisSetoran} · Penguji {h.ustadzPenguji} · {formatDateId(h.tanggal)}
                              </div>
                            </div>
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </DataPanel>
                </div>

                <div className="lg:col-span-5 space-y-6">
                  <DataPanel title="Profil Resmi Ananda">
                    <div className="grid grid-cols-2 gap-y-2.5 gap-x-3 text-xs">
                      <div>
                        <div className="text-[11px] text-[#647D73]">Nomor Induk Santri</div>
                        <div className="font-mono font-semibold text-[#0C3B2E]">{activeChild.nis}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Jenjang / Kelas</div>
                        <div className="font-semibold text-[#14241E]">{activeChild.jenjang}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Asrama &amp; Kamar</div>
                        <div className="font-medium text-[#14241E]">
                          {activeChild.asrama} · Km. {activeChild.kamar}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Halaqah / Diniyah</div>
                        <div className="font-medium text-[#14241E]">{activeChild.namaKelas}</div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Kota Asal / Masuk</div>
                        <div className="font-medium text-[#14241E]">
                          {activeChild.kotaAsal} ({activeChild.tahunMasuk})
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#647D73]">Status Tautan Wali</div>
                        <div className="font-medium text-[#0C3B2E]">
                          Terverifikasi ({user.hubunganWali ?? 'Wali'})
                        </div>
                      </div>
                    </div>
                  </DataPanel>

                  <DataPanel
                    title="Pengumuman Pesantren Terbaru"
                    action={
                      <button
                        type="button"
                        onClick={() => setSection('pengumuman')}
                        className="text-xs font-semibold text-[#0C3B2E] hover:text-[#9A721A] cursor-pointer"
                      >
                        Semua →
                      </button>
                    }
                    noPadding
                  >
                    <div className="divide-y divide-[#EBF1EE]">
                      {pengumuman.slice(0, 3).map((p) => (
                        <div key={p.id} className="p-5 space-y-1.5">
                          <div className="text-[11px] text-[#597067]">
                            {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                          </div>
                          <div className="font-display text-sm font-bold text-[#0C3B2E]">
                            {p.judul}
                          </div>
                          <p className="text-xs text-[#4C635A] leading-relaxed line-clamp-3">
                            {p.isi}
                          </p>
                        </div>
                      ))}
                    </div>
                  </DataPanel>
                </div>
              </div>
            </div>
          )}

          {/* 2. ABSENSI & KEGIATAN */}
          {section === 'absensi' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Absensi & Kegiatan ${activeChild.nama}`}
                subtitle="Pantauan kehadiran halaqah, madrasah diniyah, dan catatan pembinaan kesantrian."
              />

              <DataPanel title="Riwayat Presensi Halaqah & Kelas" noPadding>
                {childAbsensi.length === 0 ? (
                  <EmptyState
                    title="Belum ada data absensi"
                    description="Presensi harian yang diinput Asatidz akan tampil di sini."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Tanggal</th>
                          <th className="py-3 px-4">Kelas & Sesi</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Keterangan & Pencatat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {childAbsensi.map((a) => (
                          <tr key={a.id}>
                            <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                              {formatDateId(a.tanggal)}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-[#0C3B2E]">{a.namaKelas}</div>
                              <div className="text-[#597067]">{a.sesi}</div>
                            </td>
                            <td className="py-3 px-4">
                              <StatusIndicator
                                label={a.status.toUpperCase()}
                                tone={
                                  a.status === 'hadir'
                                    ? 'success'
                                    : a.status === 'izin' || a.status === 'sakit'
                                    ? 'warning'
                                    : 'danger'
                                }
                              />
                            </td>
                            <td className="py-3 px-4 text-[#4C635A]">
                              <div>{a.keterangan}</div>
                              <div className="text-[11px] text-[#647D73]">
                                Oleh {a.dicatatOleh}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DataPanel>

              <DataPanel title="Catatan Kedisiplinan & Apresiasi Ananda" noPadding>
                {childKedisiplinan.length === 0 ? (
                  <EmptyState
                    title="Belum ada catatan khusus"
                    description="Apresiasi prestasi maupun catatan kedisiplinan akan ditampilkan di sini."
                  />
                ) : (
                  <div className="divide-y divide-[#EBF1EE] text-xs">
                    {childKedisiplinan.map((d) => (
                      <div
                        key={d.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="font-semibold text-[#0C3B2E]">{d.kategori}</div>
                          <div className="text-[#4C635A]">{d.keterangan}</div>
                          <div className="text-[11px] text-[#647D73]">
                            {formatDateId(d.tanggal)} · {d.petugas}
                          </div>
                        </div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            d.poin >= 0 ? 'text-[#157347]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {d.poin > 0 ? `+${d.poin}` : d.poin} poin
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* 3. HAFALAN & NILAI */}
          {section === 'hafalan_nilai' && activeChild && (
            <div className="space-y-6">
              <PageHeader
                title={`Hafalan & Nilai ${activeChild.nama}`}
                subtitle="Rincian setoran Al-Qur'an dan evaluasi nilai mata pelajaran semester berjalan."
              />

              <DataPanel title="Riwayat Setoran Hafalan Al-Qur'an" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Juz & Surah</th>
                        <th className="py-3 px-4">Jenis</th>
                        <th className="py-3 px-4">Penguji</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan Ustadz</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {childHafalan.map((h) => (
                        <tr key={h.id}>
                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(h.tanggal)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E]">
                            Juz {h.juz} · {h.surah} ({h.ayatMulai}–{h.ayatSelesai})
                          </td>
                          <td className="py-3 px-4 text-[#4C635A]">{h.jenisSetoran}</td>
                          <td className="py-3 px-4 text-[#4C635A]">{h.ustadzPenguji}</td>
                          <td className="py-3 px-4">
                            <StatusIndicator
                              label={h.predikat}
                              tone={
                                h.statusVerifikasi === 'terverifikasi' ? 'success' : 'warning'
                              }
                            />
                          </td>
                          <td className="py-3 px-4 text-[#597067]">{h.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel title="Daftar Nilai Akademik & Diniyah" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Mata Pelajaran</th>
                        <th className="py-3 px-4">Kategori</th>
                        <th className="py-3 px-4 text-right">Tugas</th>
                        <th className="py-3 px-4 text-right">Ujian</th>
                        <th className="py-3 px-4 text-right">Akhir</th>
                        <th className="py-3 px-4">Predikat</th>
                        <th className="py-3 px-4">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {childNilai.map((n) => (
                        <tr key={n.id}>
                          <td className="py-3 px-4 font-semibold text-[#0C3B2E]">
                            {n.mataPelajaran}
                          </td>
                          <td className="py-3 px-4 text-[#597067]">{n.kategori}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiTugas}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {n.nilaiUjian}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-[#0C3B2E]">
                            {n.nilaiAkhir}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#9A721A]">
                            {n.predikat}
                          </td>
                          <td className="py-3 px-4 text-[#4C635A]">{n.catatan}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>
            </div>
          )}

          {/* 4. TAGIHAN & PEMBAYARAN */}
          {section === 'keuangan' && (
            <div className="space-y-6">
              <PageHeader
                title="Tagihan & Pembayaran Syahriah"
                subtitle="Rincian kewajiban biaya pendidikan, konsumsi asrama, dan riwayat verifikasi bendahara."
              />

              {payNotice && (
                <div className="p-3.5 rounded-lg bg-[#E5F3EC] border border-[#BBDCC9] text-xs font-medium text-[#0C3B2E]">
                  {payNotice}
                </div>
              )}

              <DataPanel title="Daftar Tagihan Ananda" noPadding>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                        <th className="py-3 px-4">Kode & Santri</th>
                        <th className="py-3 px-4">Periode & Jenis</th>
                        <th className="py-3 px-4">Jatuh Tempo</th>
                        <th className="py-3 px-4 text-right">Nominal</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EBF1EE] text-xs">
                      {tagihan.map((t) => (
                        <tr key={t.id}>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#0C3B2E]">{t.namaSantri}</div>
                            <div className="font-mono text-[11px] text-[#647D73]">
                              {t.kodeTagihan}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-[#14241E]">{t.periode}</div>
                            <div className="text-[#597067]">{t.jenisTagihan}</div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-[11px] whitespace-nowrap">
                            {formatDateId(t.jatuhTempo)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-[#14241E]">
                            {formatRupiah(t.nominal)}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusIndicator
                              label={
                                t.status === 'lunas'
                                  ? 'Lunas Terverifikasi'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'Menunggu Verifikasi'
                                  : 'Belum Dibayar'
                              }
                              tone={
                                t.status === 'lunas'
                                  ? 'success'
                                  : t.status === 'menunggu_verifikasi'
                                  ? 'warning'
                                  : 'danger'
                              }
                            />
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {t.status === 'belum_bayar' ? (
                              <button
                                type="button"
                                onClick={() => handleConfirmPayment(t.id)}
                                className="px-3 py-1.5 rounded-md bg-[#0C3B2E] hover:bg-[#134E3D] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                              >
                                Konfirmasi Bayar (Simulasi)
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#647D73]">
                                {t.tanggalBayar ? formatDateId(t.tanggalBayar) : '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataPanel>

              <DataPanel
                title="Riwayat Pembayaran Terverifikasi"
                subtitle="Arsip bukti pelunasan syahriah yang telah diverifikasi bendahara pesantren."
                noPadding
              >
                {tagihan.filter((t) => t.status === 'lunas').length === 0 ? (
                  <EmptyState
                    title="Belum ada riwayat pembayaran lunas"
                    description="Pembayaran yang telah diverifikasi bendahara akan tampil pada tabel ini."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E3EAE6] bg-[#F9FBFA] text-[11px] font-semibold text-[#526B61]">
                          <th className="py-3 px-4">Tanggal Bayar</th>
                          <th className="py-3 px-4">Santri &amp; Periode</th>
                          <th className="py-3 px-4">Metode &amp; Catatan</th>
                          <th className="py-3 px-4 text-right">Nominal Lunas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EBF1EE] text-xs">
                        {tagihan
                          .filter((t) => t.status === 'lunas')
                          .map((t) => (
                            <tr key={`paid-${t.id}`}>
                              <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                                {formatDateId(t.tanggalBayar)}
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#0C3B2E]">{t.namaSantri}</div>
                                <div className="text-[11px] text-[#597067]">
                                  {t.periode} · {t.kodeTagihan}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-[#4C635A]">
                                <div>{t.metodeBayar ?? 'Transfer Bank'}</div>
                                {t.catatan && (
                                  <div className="text-[11px] text-[#647D73]">{t.catatan}</div>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-bold text-[#157347] tabular-nums whitespace-nowrap">
                                {formatRupiah(t.nominal)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DataPanel>
            </div>
          )}

          {/* 5. PENGAJUAN IZIN PULANG */}
          {section === 'perizinan' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengajuan & Pantauan Izin Pulang"
                subtitle="Ajukan izin keluar/pulang untuk ananda dan pantau bukti verifikasi keluar maupun kembali di gerbang."
              />
              <PerizinanSecurityModule
                user={user}
                perizinanList={perizinan}
                santriList={anakList}
                canVerify={false}
                onReload={loadData}
              />
            </div>
          )}

          {/* 6. PENGUMUMAN */}
          {section === 'pengumuman' && (
            <div className="space-y-6">
              <PageHeader
                title="Pengumuman Pesantren"
                subtitle="Informasi resmi dari Dewan Pengasuh, Pengurus, dan Bidang Pendidikan."
              />
              <div className="space-y-4">
                {pengumuman.map((p) => (
                  <DataPanel key={p.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#597067] mb-2">
                      <span>
                        {p.kategori} · {formatDateId(p.tanggalPublikasi)}
                      </span>
                      {p.prioritas === 'penting' && (
                        <StatusIndicator label="Prioritas Penting" tone="warning" />
                      )}
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0C3B2E]">{p.judul}</h3>
                    <p className="mt-2 text-sm text-[#384E45] leading-relaxed">{p.isi}</p>
                    <div className="mt-3 pt-3 border-t border-[#EDF3F0] text-xs text-[#647D73]">
                      {p.penulis} · {p.jabatanPenulis}
                    </div>
                  </DataPanel>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </PortalShell>
  );
}

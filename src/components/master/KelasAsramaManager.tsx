import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  ChevronDown,
  DoorOpen,
  Download,
  Edit3,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  DaerahAsramaRecord,
  JadwalPelajaranItem,
  JenjangRecord,
  KamarAsramaRecord,
  KelasRecord,
  MataPelajaranRecord,
  RaporConfig,
  SantriRecord,
  StaffRecord,
} from '../../shared/types';
import {
  downloadKelasTemplate,
  downloadMapelTemplate,
  exportKelasSpreadsheet,
  exportMapelSpreadsheet,
  parseKelasImportFile,
  parseMapelImportFile,
} from '../../lib/spreadsheet';
import {
  formatJadwalTimeRange,
  parseJadwalTimeRange,
  timeInputToMinutes,
} from '../../lib/jadwalUtils';
import {
  getMapelKelasIds,
  getMapelKelasNames,
  hasMapelKelasScope,
  mapelBelongsToKelas,
} from '../../shared/relations';

export type MasterManagerTab = 'kelas' | 'asrama' | 'jenjang' | 'mapel' | 'jadwal';

export interface BulkImportSummary {
  inserted: number;
  updated?: number;
  skipped: number;
  errors?: string[];
}

interface KelasAsramaManagerProps {
  initialTab?: MasterManagerTab;
  activeTab?: MasterManagerTab;
  onTabChange?: (tab: MasterManagerTab) => void;
  selectedAsramaId?: string;
  onSelectAsramaId?: (id: string) => void;
  kelasList: KelasRecord[];
  daerahList: DaerahAsramaRecord[];
  kamarList: KamarAsramaRecord[];
  santriList: SantriRecord[];
  staffList?: StaffRecord[];
  jenjangList?: JenjangRecord[];
  mataPelajaranList?: MataPelajaranRecord[];
  jadwalPelajaranList?: JadwalPelajaranItem[];
  raporConfig?: RaporConfig | null;
  canManage: boolean;
  lockedKomplek?: 'Putri';
  visibleTabs?: MasterManagerTab[];
  onCreateKelas: (payload: {
    namaKelas: string;
    program: string;
    kapasitas?: number;
    waliKelas?: string;
    mapelIds?: string[];
  }) => Promise<void>;
  onUpdateKelas: (
    id: string,
    payload: {
      namaKelas: string;
      program: string;
      kapasitas?: number;
      waliKelas?: string;
      mapelIds?: string[];
    }
  ) => Promise<void>;
  onDeleteKelas: (id: string) => Promise<void>;
  onImportKelas?: (
    rows: Array<{ namaKelas: string; program?: string; kapasitas?: number | string }>
  ) => Promise<BulkImportSummary>;
  onCreateDaerah: (payload: {
    namaDaerah: string;
    komplek: 'Putra' | 'Putri';
    pembinaDaerah: string;
  }) => Promise<void>;
  onUpdateDaerah: (
    id: string,
    payload: {
      namaDaerah: string;
      komplek: 'Putra' | 'Putri';
      pembinaDaerah: string;
    }
  ) => Promise<void>;
  onDeleteDaerah: (id: string) => Promise<void>;
  onCreateKamar: (payload: {
    daerahId: string;
    namaKamar: string;
    kapasitas: number;
  }) => Promise<void>;
  onUpdateKamar: (
    id: string,
    payload: {
      namaKamar: string;
      kapasitas: number;
    }
  ) => Promise<void>;
  onDeleteKamar: (id: string) => Promise<void>;
  onCreateJenjang?: (payload: {
    namaJenjang: string;
    kode: string;
    urutan: number;
    aktif: boolean;
  }) => Promise<void>;
  onUpdateJenjang?: (
    id: string,
    payload: {
      namaJenjang: string;
      kode: string;
      urutan: number;
      aktif: boolean;
    }
  ) => Promise<void>;
  onDeleteJenjang?: (id: string) => Promise<void>;
  onCreateMapel?: (payload: {
    kode?: string;
    namaPelajaran: string;
    kkm?: number;
    kategori?: MataPelajaranRecord['kategori'];
    jenjangNama?: string;
    kelasId?: string;
    kelasNama?: string;
    kelasIds?: string[];
    kelasNamas?: string[];
  }) => Promise<void>;
  onUpdateMapel?: (
    id: string,
    payload: {
      kode?: string;
      namaPelajaran: string;
      kkm?: number;
      kategori?: MataPelajaranRecord['kategori'];
      jenjangNama?: string;
      kelasId?: string;
      kelasNama?: string;
      kelasIds?: string[];
      kelasNamas?: string[];
    }
  ) => Promise<void>;
  onDeleteMapel?: (id: string) => Promise<void>;
  onImportMapel?: (
    rows: Array<{ kode?: string; namaPelajaran: string; kkm?: number | string }>
  ) => Promise<BulkImportSummary>;
  onUpdateRaporConfig?: (payload: Partial<RaporConfig>) => Promise<void>;
  onCreateJadwal?: (payload: {
    hari: JadwalPelajaranItem['hari'];
    waktu: string;
    kelasId: string;
    mataPelajaran: string;
    kitab: string;
    ustadzNama: string;
    ruang: string;
    kategori: JadwalPelajaranItem['kategori'];
  }) => Promise<void>;
  onUpdateJadwal?: (
    id: string,
    payload: {
      hari: JadwalPelajaranItem['hari'];
      waktu: string;
      kelasId: string;
      mataPelajaran: string;
      kitab: string;
      ustadzNama: string;
      ruang: string;
      kategori: JadwalPelajaranItem['kategori'];
    }
  ) => Promise<void>;
  onDeleteJadwal?: (id: string) => Promise<void>;
}

const HARI_LIST: JadwalPelajaranItem['hari'][] = [
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

const KATEGORI_MAPEL: MataPelajaranRecord['kategori'][] = [
  'Diniyah',
  'Tahfidz',
  'Kitab Kuning',
  'Umum',
];

interface MultiSelectKelasOption {
  value: string;
  id?: string;
  namaKelas: string;
}

interface MultiSelectKelasDropdownProps {
  options: MultiSelectKelasOption[];
  selectedValues: string[];
  onChange: (nextValues: string[]) => void;
  placeholder?: string;
  emptyText?: string;
  compact?: boolean;
  disabled?: boolean;
}

const MultiSelectKelasDropdown: React.FC<MultiSelectKelasDropdownProps> = ({
  options,
  selectedValues,
  onChange,
  placeholder = '-- Pilih Kelas --',
  emptyText = 'Belum ada kelas terdaftar.',
  compact = false,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  }>({
    top: 0,
    left: 0,
    width: 240,
    openUpward: false,
  });

  const safeOptions = useMemo(
    () => (Array.isArray(options) ? options : []),
    [options]
  );
  const safeSelectedValues = useMemo(
    () => (Array.isArray(selectedValues) ? selectedValues : []),
    [selectedValues]
  );
  const emitChange = useCallback(
    (next: string[]) => {
      if (typeof onChange === 'function') {
        onChange(next);
      }
    },
    [onChange]
  );

  const selectedNames = useMemo(() => {
    const selectedSet = new Set(safeSelectedValues);
    return safeOptions
      .filter((o) => selectedSet.has(o.value))
      .map((o) => o.namaKelas);
  }, [safeOptions, safeSelectedValues]);

  const summaryText = useMemo(() => {
    if (selectedNames.length === 0) return placeholder;
    if (selectedNames.length <= 2) return selectedNames.join(', ');
    return `${selectedNames.length} kelas (${selectedNames.slice(0, 2).join(', ')}...)`;
  }, [selectedNames, placeholder]);

  const updateMenuPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const desiredWidth = Math.max(rect.width, 230);
    const maxAllowedWidth = Math.max(200, viewportWidth - 24);
    const width = Math.min(desiredWidth, maxAllowedWidth);
    const left = Math.max(12, Math.min(rect.left, viewportWidth - width - 12));
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const top = openUpward ? Math.max(12, rect.top - 6) : Math.min(viewportHeight - 12, rect.bottom + 6);
    setMenuPos({ top, left, width, openUpward });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateMenuPosition();

    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    const handleReposition = () => updateMenuPosition();

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  const toggleValue = (val: string) => {
    if (safeSelectedValues.includes(val)) {
      emitChange(safeSelectedValues.filter((v) => v !== val));
    } else {
      emitChange([...safeSelectedValues, val]);
    }
  };

  const allSelected =
    safeOptions.length > 0 && safeSelectedValues.length === safeOptions.length;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        title={selectedNames.length > 0 ? selectedNames.join(', ') : placeholder}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`flex w-full items-center justify-between gap-2 text-left transition focus:outline-none disabled:opacity-60 cursor-pointer ${
          compact
            ? 'min-w-[170px] rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-xs'
            : 'rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs'
        } ${
          open
            ? 'border-[#0B3D2E] dark:border-[#D4AF37] ring-1 ring-[#0B3D2E]/20 dark:ring-[#D4AF37]/30'
            : 'hover:border-[#0B3D2E]/60 dark:hover:border-emerald-700'
        }`}
      >
        <span
          className={`truncate ${
            selectedNames.length > 0
              ? 'font-semibold text-slate-900 dark:text-slate-100'
              : 'text-slate-400 dark:text-slate-500'
          }`}
        >
          {summaryText}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {selectedNames.length > 0 && (
            <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/80 px-1.5 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-300">
              {selectedNames.length}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-slate-400 dark:text-slate-400 transition-transform ${
              open ? 'rotate-180 text-[#0B3D2E] dark:text-[#E8C55A]' : ''
            }`}
          />
        </span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-multiselectable="true"
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              transform: menuPos.openUpward ? 'translateY(-100%)' : undefined,
              zIndex: 9999,
            }}
            className="overflow-hidden rounded-xl border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0D201A] shadow-xl"
          >
            {safeOptions.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
                {emptyText}
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] px-3 py-2">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {safeSelectedValues.length} / {safeOptions.length} dipilih
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        emitChange(
                          allSelected ? [] : safeOptions.map((o) => o.value)
                        )
                      }
                      className="rounded-md border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#132B23] px-2 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200 hover:bg-emerald-50 dark:hover:bg-[#193A2F] cursor-pointer"
                    >
                      {allSelected ? 'Hapus Semua' : 'Pilih Semua'}
                    </button>
                    {safeSelectedValues.length > 0 && !allSelected && (
                      <button
                        type="button"
                        onClick={() => emitChange([])}
                        className="rounded-md border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#132B23] cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
                  {safeOptions.map((opt) => {
                    const checked = safeSelectedValues.includes(opt.value);
                    return (
                      <label
                        key={opt.value}
                        className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs transition-colors cursor-pointer select-none ${
                          checked
                            ? 'bg-emerald-50/90 dark:bg-emerald-950/60 font-bold text-[#0B3D2E] dark:text-emerald-200'
                            : 'font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleValue(opt.value)}
                          className="h-3.5 w-3.5 rounded accent-[#0B3D2E] dark:accent-emerald-400 cursor-pointer"
                        />
                        <span className="truncate">{opt.namaKelas}</span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>,
          document.body
        )}
    </>
  );
};

export const KelasAsramaManager: React.FC<KelasAsramaManagerProps> = ({
  initialTab = 'kelas',
  activeTab: controlledActiveTab,
  onTabChange,
  selectedAsramaId: controlledSelectedAsramaId,
  onSelectAsramaId,
  kelasList: rawKelasList = [],
  daerahList: rawDaerahList = [],
  kamarList: rawKamarList = [],
  santriList: rawSantriList = [],
  staffList: rawStaffList = [],
  jenjangList: rawJenjangList = [],
  mataPelajaranList: rawMataPelajaranList = [],
  jadwalPelajaranList: rawJadwalPelajaranList = [],
  raporConfig = null,
  canManage,
  lockedKomplek,
  visibleTabs,
  onCreateKelas,
  onUpdateKelas,
  onDeleteKelas,
  onImportKelas,
  onCreateDaerah,
  onUpdateDaerah,
  onDeleteDaerah,
  onCreateKamar,
  onUpdateKamar,
  onDeleteKamar,
  onCreateJenjang,
  onUpdateJenjang,
  onDeleteJenjang,
  onCreateMapel,
  onUpdateMapel,
  onDeleteMapel,
  onImportMapel,
  onUpdateRaporConfig,
  onCreateJadwal,
  onUpdateJadwal,
  onDeleteJadwal,
}) => {
  const kelasList = useMemo(
    () => (Array.isArray(rawKelasList) ? rawKelasList : []),
    [rawKelasList]
  );
  const daerahList = useMemo(() => {
    const base = Array.isArray(rawDaerahList) ? rawDaerahList : [];
    return lockedKomplek === 'Putri' ? base.filter((d) => d.komplek === 'Putri') : base;
  }, [rawDaerahList, lockedKomplek]);
  const kamarList = useMemo(() => {
    const base = Array.isArray(rawKamarList) ? rawKamarList : [];
    if (lockedKomplek !== 'Putri') return base;
    const putriDaerahIds = new Set(daerahList.map((d) => d.id));
    const putriDaerahNames = new Set(daerahList.map((d) => d.namaDaerah.toLowerCase()));
    return base.filter(
      (k) =>
        putriDaerahIds.has(k.daerahId) ||
        putriDaerahNames.has((k.namaDaerah || '').toLowerCase())
    );
  }, [rawKamarList, lockedKomplek, daerahList]);
  const santriList = useMemo(
    () => (Array.isArray(rawSantriList) ? rawSantriList : []),
    [rawSantriList]
  );
  const staffList = useMemo(
    () => (Array.isArray(rawStaffList) ? rawStaffList : []),
    [rawStaffList]
  );
  const jenjangList = useMemo(
    () => (Array.isArray(rawJenjangList) ? rawJenjangList : []),
    [rawJenjangList]
  );
  const mataPelajaranList = useMemo(
    () => (Array.isArray(rawMataPelajaranList) ? rawMataPelajaranList : []),
    [rawMataPelajaranList]
  );
  const jadwalPelajaranList = useMemo(
    () => (Array.isArray(rawJadwalPelajaranList) ? rawJadwalPelajaranList : []),
    [rawJadwalPelajaranList]
  );

  const validTabs: MasterManagerTab[] = ['kelas', 'asrama', 'jenjang', 'mapel', 'jadwal'];
  const allowedTabs: MasterManagerTab[] = useMemo(() => {
    if (!Array.isArray(visibleTabs) || visibleTabs.length === 0) return validTabs;
    const filtered = visibleTabs.filter((t) => validTabs.includes(t));
    return filtered.length > 0 ? filtered : validTabs;
  }, [visibleTabs]);
  const safeInitialTab: MasterManagerTab = allowedTabs.includes(initialTab)
    ? initialTab
    : allowedTabs[0];
  const [internalActiveTab, setInternalActiveTab] = useState<MasterManagerTab>(
    controlledActiveTab && allowedTabs.includes(controlledActiveTab)
      ? controlledActiveTab
      : safeInitialTab
  );
  const rawActiveTab = controlledActiveTab ?? internalActiveTab;
  const activeTab: MasterManagerTab = allowedTabs.includes(rawActiveTab)
    ? rawActiveTab
    : allowedTabs[0];
  const handleSelectTab = useCallback(
    (tab: MasterManagerTab) => {
      setInternalActiveTab(tab);
      if (typeof onTabChange === 'function') {
        onTabChange(tab);
      }
    },
    [onTabChange]
  );

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const kelasFileInputRef = useRef<HTMLInputElement | null>(null);
  const mapelFileInputRef = useRef<HTMLInputElement | null>(null);
  const kamarInputRef = useRef<HTMLInputElement | null>(null);

  const prevInitialTabRef = useRef(initialTab);
  useEffect(() => {
    if (initialTab && initialTab !== prevInitialTabRef.current) {
      prevInitialTabRef.current = initialTab;
      setInternalActiveTab(initialTab);
    }
  }, [initialTab]);

  // ================= STATE FORM KELAS / HALAQAH =================
  const [namaKelas, setNamaKelas] = useState('');
  const [program, setProgram] = useState('');
  const [kapasitasKelas, setKapasitasKelas] = useState('');
  const [waliKelasInput, setWaliKelasInput] = useState('');

  const [editingKelasId, setEditingKelasId] = useState<string | null>(null);
  const [editKelasData, setEditKelasData] = useState<{
    namaKelas: string;
    program: string;
    kapasitas: string;
    waliKelas: string;
    mapelIds: string[];
  }>({
    namaKelas: '',
    program: '',
    kapasitas: '',
    waliKelas: '',
    mapelIds: [],
  });
  const [mapelPickerKelasId, setMapelPickerKelasId] = useState<string | null>(null);
  const [mapelPickerIds, setMapelPickerIds] = useState<string[]>([]);

  // ================= STATE FORM DAERAH / ASRAMA =================
  const [namaDaerah, setNamaDaerah] = useState('');
  const [komplek, setKomplek] = useState<'Putra' | 'Putri'>(() =>
    lockedKomplek === 'Putri' ? 'Putri' : 'Putra'
  );
  const [pembinaDaerah, setPembinaDaerah] = useState('');
  const [internalSelectedAsramaId, setInternalSelectedAsramaId] = useState<string>('');
  const selectedAsramaId = controlledSelectedAsramaId ?? internalSelectedAsramaId;
  const setSelectedAsramaId = useCallback(
    (id: string) => {
      setInternalSelectedAsramaId(id);
      onSelectAsramaId?.(id);
    },
    [onSelectAsramaId]
  );

  useEffect(() => {
    if (lockedKomplek === 'Putri') {
      setKomplek('Putri');
    }
  }, [lockedKomplek]);

  const [editingDaerahId, setEditingDaerahId] = useState<string | null>(null);
  const [editDaerahData, setEditDaerahData] = useState({
    namaDaerah: '',
    komplek: (lockedKomplek === 'Putri' ? 'Putri' : 'Putra') as 'Putra' | 'Putri',
    pembinaDaerah: '',
  });

  // ================= STATE FORM NAMA KAMAR =================
  const [namaKamar, setNamaKamar] = useState('');
  const [kapasitasKamar, setKapasitasKamar] = useState('12');

  const [editingKamarId, setEditingKamarId] = useState<string | null>(null);
  const [editKamarData, setEditKamarData] = useState({
    namaKamar: '',
    kapasitas: '12',
  });

  useEffect(() => {
    if (daerahList.length > 0 && !daerahList.some((d) => d.id === selectedAsramaId)) {
      setSelectedAsramaId(daerahList[0].id);
    } else if (daerahList.length === 0 && selectedAsramaId !== '') {
      setSelectedAsramaId('');
    }
  }, [daerahList, selectedAsramaId, setSelectedAsramaId]);

  const selectedDaerah = useMemo(
    () => daerahList.find((d) => d.id === selectedAsramaId) ?? null,
    [daerahList, selectedAsramaId]
  );

  const kamarForSelectedDaerah = useMemo(
    () => kamarList.filter((k) => k.daerahId === selectedAsramaId),
    [kamarList, selectedAsramaId]
  );

  // ================= STATE FORM JENJANG PENDIDIKAN =================
  const [namaJenjang, setNamaJenjang] = useState('');
  const [kodeJenjang, setKodeJenjang] = useState('');
  const [urutanJenjang, setUrutanJenjang] = useState('1');
  const [aktifJenjang, setAktifJenjang] = useState(true);
  const [editingJenjangId, setEditingJenjangId] = useState<string | null>(null);
  const [editJenjangData, setEditJenjangData] = useState({
    namaJenjang: '',
    kode: '',
    urutan: '1',
    aktif: true,
  });
  const [confirmDeleteJenjangId, setConfirmDeleteJenjangId] = useState<string | null>(null);

  useEffect(() => {
    setUrutanJenjang(String(jenjangList.length + 1));
  }, [jenjangList.length]);

  const sortedJenjang = useMemo(
    () => [...jenjangList].sort((a, b) => a.urutan - b.urutan),
    [jenjangList]
  );

  // ================= STATE FORM KITAB & MATA PELAJARAN =================
  const [kodeMapel, setKodeMapel] = useState('');
  const [namaPelajaran, setNamaPelajaran] = useState('');
  const [kkmMapel, setKkmMapel] = useState('75');
  const [kategoriMapel, setKategoriMapel] = useState<MataPelajaranRecord['kategori']>('Diniyah');
  const [kelasValuesMapel, setKelasValuesMapel] = useState<string[]>([]);
  const [filterJenjangMapel, setFilterJenjangMapel] = useState('Semua');
  const [editingMapelId, setEditingMapelId] = useState<string | null>(null);
  const [editMapelData, setEditMapelData] = useState<{
    kode: string;
    namaPelajaran: string;
    kkm: string;
    kategori: MataPelajaranRecord['kategori'];
    jenjangNama: string;
    kelasValues: string[];
  }>({
    kode: '',
    namaPelajaran: '',
    kkm: '75',
    kategori: 'Diniyah',
    jenjangNama: '',
    kelasValues: [],
  });
  const [confirmDeleteMapelId, setConfirmDeleteMapelId] = useState<string | null>(null);

  // ================= STATE PENGATURAN KOP & KEPALA MADRASAH RAPOR =================
  const [kopMadrasah, setKopMadrasah] = useState(
    () => raporConfig?.namaMadrasah ?? 'MADRASAH DINIYAH AL-HIKAM'
  );
  const [kopSubjudul, setKopSubjudul] = useState(
    () => raporConfig?.subjudulKop ?? 'Pondok Pesantren Al-Hikam Kemayoran Bangkalan'
  );
  const [kopAlamat, setKopAlamat] = useState(
    () => raporConfig?.alamatKop ?? 'Jl. Kemayoran, Bangkalan, Madura, Jawa Timur'
  );
  const [kopTahunPelajaran, setKopTahunPelajaran] = useState(
    () => raporConfig?.tahunPelajaran ?? '2026/2027'
  );
  const [kopSemester, setKopSemester] = useState(() => raporConfig?.semester ?? 'Ganjil');
  const [kopKotaTtd, setKopKotaTtd] = useState(() => raporConfig?.kotaTanggalTtd ?? 'Bangkalan');
  const [kopKepalaNama, setKopKepalaNama] = useState(
    () => raporConfig?.kepalaMadrasahNama ?? 'Kepala Madrasah Diniyah'
  );
  const [kopKepalaNip, setKopKepalaNip] = useState(() => raporConfig?.kepalaMadrasahNip ?? '');

  useEffect(() => {
    if (raporConfig) {
      setKopMadrasah(raporConfig.namaMadrasah);
      setKopSubjudul(raporConfig.subjudulKop);
      setKopAlamat(raporConfig.alamatKop);
      setKopTahunPelajaran(raporConfig.tahunPelajaran);
      setKopSemester(raporConfig.semester);
      setKopKotaTtd(raporConfig.kotaTanggalTtd);
      setKopKepalaNama(raporConfig.kepalaMadrasahNama);
      setKopKepalaNip(raporConfig.kepalaMadrasahNip ?? '');
    }
  }, [raporConfig]);

  const kelasMapelOptions = useMemo(() => {
    const items: Array<{ value: string; id?: string; namaKelas: string }> = [];
    const seenNames = new Set<string>();
    const seenIds = new Set<string>();

    for (const k of kelasList) {
      const nama = (k?.namaKelas || '').trim();
      if (!nama) continue;
      const key = nama.toLowerCase();
      if ((k.id && seenIds.has(k.id)) || seenNames.has(key)) continue;
      if (k.id) seenIds.add(k.id);
      seenNames.add(key);
      items.push({ value: k.id || `__nama__:${nama}`, id: k.id, namaKelas: nama });
    }

    for (const s of santriList) {
      const nama = (s?.namaKelas || '').trim();
      if (!nama) continue;
      const key = nama.toLowerCase();
      if ((s.kelasId && seenIds.has(s.kelasId)) || seenNames.has(key)) continue;
      seenNames.add(key);
      if (s.kelasId) seenIds.add(s.kelasId);
      items.push({
        value: s.kelasId ? s.kelasId : `__nama__:${nama}`,
        id: s.kelasId || undefined,
        namaKelas: nama,
      });
    }

    return items.sort((a, b) =>
      (a.namaKelas || '').localeCompare(b.namaKelas || '', 'id', {
        numeric: true,
        sensitivity: 'base',
      })
    );
  }, [kelasList, santriList]);

  const legacyJenjangFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    const kelasNameSet = new Set(kelasMapelOptions.map((k) => k.namaKelas.toLowerCase()));
    mataPelajaranList.forEach((m) => {
      const val = (m.jenjangNama || '').trim();
      if (val && !kelasNameSet.has(val.toLowerCase()) && !map.has(val.toLowerCase())) {
        map.set(val.toLowerCase(), val);
      }
    });
    return Array.from(map.values());
  }, [mataPelajaranList, kelasMapelOptions]);

  const filteredMataPelajaran = useMemo(() => {
    if (filterJenjangMapel === 'Semua') return mataPelajaranList;
    if (filterJenjangMapel === '__UMUM__') {
      return mataPelajaranList.filter(
        (m) => !m.jenjangNama?.trim() && !hasMapelKelasScope(m)
      );
    }
    const matchedOption = kelasMapelOptions.find((k) => k.value === filterJenjangMapel);
    if (matchedOption) {
      return mataPelajaranList.filter((m) =>
        mapelBelongsToKelas(m, {
          id: matchedOption.id || '',
          namaKelas: matchedOption.namaKelas,
        })
      );
    }
    const targetKey = filterJenjangMapel.trim().toLowerCase();
    return mataPelajaranList.filter((m) => {
      const mj = (m.jenjangNama || '').trim().toLowerCase();
      const allNames = getMapelKelasNames(m, kelasList).map((n) => n.toLowerCase());
      const allIds = getMapelKelasIds(m);
      return (
        mj === targetKey ||
        allNames.includes(targetKey) ||
        allIds.includes(filterJenjangMapel)
      );
    });
  }, [mataPelajaranList, filterJenjangMapel, kelasMapelOptions, kelasList]);

  // ================= STATE FORM JADWAL PELAJARAN =================
  const [jadwalHari, setJadwalHari] = useState<JadwalPelajaranItem['hari']>('Senin');
  const [jadwalJamMulai, setJadwalJamMulai] = useState('07:30');
  const [jadwalJamSelesai, setJadwalJamSelesai] = useState('09:00');
  const [jadwalKelasId, setJadwalKelasId] = useState('');
  const [jadwalMapelId, setJadwalMapelId] = useState('');
  const [jadwalMapelNama, setJadwalMapelNama] = useState('');
  const [jadwalKitab, setJadwalKitab] = useState('');
  const [jadwalKategori, setJadwalKategori] =
    useState<JadwalPelajaranItem['kategori']>('Diniyah');
  const [jadwalUstadz, setJadwalUstadz] = useState('');
  const [jadwalRuang, setJadwalRuang] = useState('');
  const [filterHariJadwal, setFilterHariJadwal] = useState<string>('Semua');

  const [editingJadwalId, setEditingJadwalId] = useState<string | null>(null);
  const [editJadwalData, setEditJadwalData] = useState<{
    hari: JadwalPelajaranItem['hari'];
    jamMulai: string;
    jamSelesai: string;
    kelasId: string;
    mataPelajaran: string;
    kitab: string;
    ustadzNama: string;
    ruang: string;
    kategori: JadwalPelajaranItem['kategori'];
  }>({
    hari: 'Senin',
    jamMulai: '07:30',
    jamSelesai: '09:00',
    kelasId: '',
    mataPelajaran: '',
    kitab: '',
    ustadzNama: '',
    ruang: '',
    kategori: 'Diniyah',
  });
  const [confirmDeleteJadwalId, setConfirmDeleteJadwalId] = useState<string | null>(null);

  useEffect(() => {
    if (kelasList.length > 0 && !kelasList.some((k) => k.id === jadwalKelasId)) {
      const first = kelasList[0];
      setJadwalKelasId(first.id);
      if (!jadwalUstadz) setJadwalUstadz(first.ustadzNama ?? '');
      if (!jadwalRuang) setJadwalRuang(first.ruang ?? '');
    } else if (kelasList.length === 0) {
      setJadwalKelasId('');
    }
  }, [kelasList, jadwalKelasId, jadwalUstadz, jadwalRuang]);

  const filteredJadwalList = useMemo(() => {
    const base =
      filterHariJadwal === 'Semua'
        ? jadwalPelajaranList
        : jadwalPelajaranList.filter((j) => j.hari === filterHariJadwal);
    return [...base].sort((a, b) => {
      const hariDiff = HARI_LIST.indexOf(a.hari) - HARI_LIST.indexOf(b.hari);
      if (hariDiff !== 0) return hariDiff;
      const aWaktu = a.waktu || '';
      const bWaktu = b.waktu || '';
      const aMin = parseJadwalTimeRange(aWaktu)?.startMinutes ?? Number.MAX_SAFE_INTEGER;
      const bMin = parseJadwalTimeRange(bWaktu)?.startMinutes ?? Number.MAX_SAFE_INTEGER;
      if (aMin !== bMin) return aMin - bMin;
      return aWaktu.localeCompare(bWaktu);
    });
  }, [jadwalPelajaranList, filterHariJadwal]);

  // ================= HANDLER KELAS =================
  const handleAddKelas = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!namaKelas.trim()) return;
    if (typeof onCreateKelas !== 'function') {
      setErrorMsg('Handler tambah kelas belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setImportFeedback(null);
    setBusy(true);
    try {
      const parsedCap = Number(kapasitasKelas);
      await onCreateKelas({
        namaKelas: namaKelas.trim(),
        program: program.trim(),
        ...(waliKelasInput.trim() ? { waliKelas: waliKelasInput.trim() } : {}),
        ...(kapasitasKelas.trim() !== '' && Number.isFinite(parsedCap) && parsedCap > 0
          ? { kapasitas: Math.round(parsedCap) }
          : {}),
      });
      setNamaKelas('');
      setProgram('');
      setKapasitasKelas('');
      setWaliKelasInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah kelas.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditKelas = async (id: string) => {
    if (!editKelasData.namaKelas.trim()) return;
    if (typeof onUpdateKelas !== 'function') {
      setErrorMsg('Handler ubah kelas belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      const parsedCap = Number(editKelasData.kapasitas);
      await onUpdateKelas(id, {
        namaKelas: editKelasData.namaKelas.trim(),
        program: editKelasData.program.trim(),
        waliKelas: editKelasData.waliKelas.trim(),
        mapelIds: editKelasData.mapelIds,
        kapasitas:
          editKelasData.kapasitas.trim() !== '' && Number.isFinite(parsedCap) && parsedCap > 0
            ? Math.round(parsedCap)
            : undefined,
      });
      setEditingKelasId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui kelas.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMapelAcuanKelas = async (kls: KelasRecord) => {
    if (typeof onUpdateKelas !== 'function') {
      setErrorMsg('Handler simpan mapel kelas belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateKelas(kls.id, {
        namaKelas: kls.namaKelas,
        program: kls.program || '',
        kapasitas: kls.kapasitas,
        waliKelas: kls.waliKelas || '',
        mapelIds: mapelPickerIds,
      });
      setMapelPickerKelasId(null);
      setImportFeedback(
        `Daftar mapel acuan untuk kelas "${kls.namaKelas}" berhasil disimpan (${mapelPickerIds.length} mapel).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan mapel acuan kelas.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKelas = async (id: string, label: string) => {
    if (typeof onDeleteKelas !== 'function') {
      setErrorMsg('Handler hapus kelas belum tersedia.');
      return;
    }
    if (!window.confirm(`Hapus kelas / halaqah "${label}"?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteKelas(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kelas.');
    }
  };

  const handleImportKelasFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportKelas) return;
    setErrorMsg(null);
    setImportFeedback(null);
    setBusy(true);
    try {
      const rows = await parseKelasImportFile(file);
      const result = await onImportKelas(rows);
      const summary = `Impor Kelas selesai: ${result.inserted} ditambahkan${
        result.updated ? `, ${result.updated} diperbarui` : ''
      }${result.skipped ? `, ${result.skipped} dilewati` : ''}.`;
      setImportFeedback(
        result.errors && result.errors.length > 0
          ? `${summary} (${result.errors[0]})`
          : summary
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor file kelas.');
    } finally {
      setBusy(false);
    }
  };

  // ================= HANDLER DAERAH / ASRAMA =================
  const handleAddDaerah = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!namaDaerah.trim()) return;
    if (typeof onCreateDaerah !== 'function') {
      setErrorMsg('Handler tambah daerah belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateDaerah({
        namaDaerah: namaDaerah.trim(),
        komplek: lockedKomplek === 'Putri' ? 'Putri' : komplek,
        pembinaDaerah: pembinaDaerah.trim(),
      });
      setNamaDaerah('');
      setPembinaDaerah('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah daerah/asrama.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditDaerah = async (id: string) => {
    if (!editDaerahData.namaDaerah.trim()) return;
    if (typeof onUpdateDaerah !== 'function') {
      setErrorMsg('Handler ubah daerah belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateDaerah(id, {
        ...editDaerahData,
        komplek: lockedKomplek === 'Putri' ? 'Putri' : editDaerahData.komplek,
      });
      setEditingDaerahId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui daerah/asrama.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveDaerah = async (id: string, label: string) => {
    if (typeof onDeleteDaerah !== 'function') {
      setErrorMsg('Handler hapus daerah belum tersedia.');
      return;
    }
    if (!window.confirm(`Hapus Daerah/Asrama "${label}" beserta seluruh kamarnya?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteDaerah(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus daerah/asrama.');
    }
  };

  // ================= HANDLER NAMA KAMAR =================
  const handleAddKamar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsramaId || !namaKamar.trim()) return;
    if (typeof onCreateKamar !== 'function') {
      setErrorMsg('Handler tambah kamar belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateKamar({
        daerahId: selectedAsramaId,
        namaKamar: namaKamar.trim(),
        kapasitas: Math.max(1, Math.min(100, Number(kapasitasKamar) || 12)),
      });
      setNamaKamar('');
      requestAnimationFrame(() => {
        kamarInputRef.current?.focus({ preventScroll: true });
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah kamar.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditKamar = async (id: string) => {
    if (!editKamarData.namaKamar.trim()) return;
    if (typeof onUpdateKamar !== 'function') {
      setErrorMsg('Handler ubah kamar belum tersedia.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateKamar(id, {
        namaKamar: editKamarData.namaKamar.trim(),
        kapasitas: Math.max(1, Math.min(100, Number(editKamarData.kapasitas) || 12)),
      });
      setEditingKamarId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui kamar.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveKamar = async (id: string, label: string) => {
    if (typeof onDeleteKamar !== 'function') {
      setErrorMsg('Handler hapus kamar belum tersedia.');
      return;
    }
    if (!window.confirm(`Hapus kamar "${label}"?`)) return;
    setErrorMsg(null);
    try {
      await onDeleteKamar(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kamar.');
    }
  };

  // ================= HANDLER JENJANG PENDIDIKAN =================
  const handleAddJenjang = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateJenjang || !namaJenjang.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateJenjang({
        namaJenjang: namaJenjang.trim(),
        kode: kodeJenjang.trim().toUpperCase(),
        urutan: Math.max(1, Math.min(99, Number(urutanJenjang) || jenjangList.length + 1)),
        aktif: aktifJenjang,
      });
      setNamaJenjang('');
      setKodeJenjang('');
      setAktifJenjang(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditJenjang = async (id: string) => {
    if (!onUpdateJenjang || !editJenjangData.namaJenjang.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateJenjang(id, {
        ...editJenjangData,
        namaJenjang: editJenjangData.namaJenjang.trim(),
        kode: editJenjangData.kode.trim().toUpperCase(),
        urutan: Math.max(1, Number(editJenjangData.urutan) || 1),
      });
      setEditingJenjangId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveJenjang = async (id: string) => {
    if (!onDeleteJenjang) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteJenjang(id);
      setConfirmDeleteJenjangId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jenjang pendidikan.');
    } finally {
      setBusy(false);
    }
  };

  // ================= HANDLER KITAB & MATA PELAJARAN =================
  const handleAddMapel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateMapel || !namaPelajaran.trim()) return;
    const selectedOptions = kelasMapelOptions.filter((k) => kelasValuesMapel.includes(k.value));
    if (selectedOptions.length === 0) {
      setErrorMsg('Silakan centang minimal satu Kelas terlebih dahulu.');
      return;
    }
    const selectedKelasIds = selectedOptions
      .map((o) => o.id || '')
      .filter(Boolean);
    const selectedKelasNamas = selectedOptions.map((o) => o.namaKelas);
    setErrorMsg(null);
    setImportFeedback(null);
    setBusy(true);
    try {
      const kkmVal = Number(kkmMapel);
      await onCreateMapel({
        kode: kodeMapel.trim().toUpperCase() || undefined,
        namaPelajaran: namaPelajaran.trim(),
        kkm:
          kkmMapel.trim() !== '' && Number.isFinite(kkmVal)
            ? Math.max(0, Math.min(100, Math.round(kkmVal)))
            : 75,
        kategori: kategoriMapel,
        jenjangNama: undefined,
        kelasId: selectedKelasIds[0] || undefined,
        kelasNama: selectedKelasNamas[0] || undefined,
        kelasIds: selectedKelasIds,
        kelasNamas: selectedKelasNamas,
      });
      setKodeMapel('');
      setNamaPelajaran('');
      setKkmMapel('75');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah kitab / mata pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditMapel = async (id: string) => {
    if (!onUpdateMapel || !editMapelData.namaPelajaran.trim()) return;
    const selectedOptions = kelasMapelOptions.filter((k) =>
      editMapelData.kelasValues.includes(k.value)
    );
    const selectedKelasIds = selectedOptions
      .map((o) => o.id || '')
      .filter(Boolean);
    const selectedKelasNamas = selectedOptions.map((o) => o.namaKelas);
    setErrorMsg(null);
    setBusy(true);
    try {
      const kkmVal = Number(editMapelData.kkm);
      await onUpdateMapel(id, {
        kode: editMapelData.kode.trim().toUpperCase() || undefined,
        namaPelajaran: editMapelData.namaPelajaran.trim(),
        kkm:
          editMapelData.kkm.trim() !== '' && Number.isFinite(kkmVal)
            ? Math.max(0, Math.min(100, Math.round(kkmVal)))
            : 75,
        kategori: editMapelData.kategori,
        jenjangNama: selectedOptions.length > 0 ? '' : editMapelData.jenjangNama.trim(),
        kelasId: selectedKelasIds[0] || '',
        kelasNama: selectedKelasNamas[0] || '',
        kelasIds: selectedKelasIds,
        kelasNamas: selectedKelasNamas,
      });
      setEditingMapelId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperbarui kitab / mata pelajaran.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRaporKopConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateRaporConfig) return;
    setErrorMsg(null);
    setImportFeedback(null);
    setBusy(true);
    try {
      await onUpdateRaporConfig({
        namaMadrasah: kopMadrasah.trim() || 'MADRASAH DINIYAH AL-HIKAM',
        subjudulKop: kopSubjudul.trim(),
        alamatKop: kopAlamat.trim(),
        tahunPelajaran: kopTahunPelajaran.trim() || '2026/2027',
        semester: kopSemester.trim() || 'Ganjil',
        kotaTanggalTtd: kopKotaTtd.trim() || 'Bangkalan',
        kepalaMadrasahNama: kopKepalaNama.trim() || 'Kepala Madrasah Diniyah',
        kepalaMadrasahNip: kopKepalaNip.trim(),
      });
      setImportFeedback('Pengaturan Kop Madrasah, Tahun Pelajaran & Kepala Madrasah Rapor tersimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan rapor.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMapel = async (id: string) => {
    if (!onDeleteMapel) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteMapel(id);
      setConfirmDeleteMapelId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus kitab / mata pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportMapelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportMapel) return;
    setErrorMsg(null);
    setImportFeedback(null);
    setBusy(true);
    try {
      const rows = await parseMapelImportFile(file);
      const result = await onImportMapel(rows);
      const summary = `Impor Kitab / Mapel selesai: ${result.inserted} ditambahkan${
        result.updated ? `, ${result.updated} diperbarui` : ''
      }${result.skipped ? `, ${result.skipped} dilewati` : ''}.`;
      setImportFeedback(
        result.errors && result.errors.length > 0
          ? `${summary} (${result.errors[0]})`
          : summary
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor file kitab / mapel.');
    } finally {
      setBusy(false);
    }
  };

  // ================= HANDLER JADWAL PELAJARAN =================
  const handleSelectMasterMapelForJadwal = (mapelId: string) => {
    setJadwalMapelId(mapelId);
    const found = mataPelajaranList.find((m) => m.id === mapelId);
    if (found) {
      setJadwalMapelNama(found.namaPelajaran ?? '');
      setJadwalKitab(found.kitab ?? '');
      setJadwalKategori(found.kategori ?? 'Diniyah');
    }
  };

  const handleAddJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !onCreateJadwal ||
      !jadwalKelasId ||
      !jadwalJamMulai.trim() ||
      !jadwalJamSelesai.trim() ||
      !jadwalMapelNama.trim()
    ) {
      setErrorMsg('Hari, jam mulai, jam selesai, kelas/halaqah, dan mata pelajaran wajib diisi.');
      return;
    }
    const startMin = timeInputToMinutes(jadwalJamMulai);
    const endMin = timeInputToMinutes(jadwalJamSelesai);
    if (startMin === null || endMin === null || endMin <= startMin) {
      setErrorMsg('Jam selesai harus lebih akhir daripada jam mulai.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onCreateJadwal({
        hari: jadwalHari,
        waktu: formatJadwalTimeRange(jadwalJamMulai, jadwalJamSelesai),
        kelasId: jadwalKelasId,
        mataPelajaran: jadwalMapelNama.trim(),
        kitab: jadwalKitab.trim() || '-',
        ustadzNama: jadwalUstadz.trim(),
        ruang: jadwalRuang.trim(),
        kategori: jadwalKategori,
      });
      setJadwalMapelId('');
      setJadwalMapelNama('');
      setJadwalKitab('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambah jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditJadwal = async (id: string) => {
    if (
      !onUpdateJadwal ||
      !editJadwalData.kelasId ||
      !editJadwalData.jamMulai.trim() ||
      !editJadwalData.jamSelesai.trim() ||
      !editJadwalData.mataPelajaran.trim()
    ) {
      setErrorMsg('Jam mulai, jam selesai, kelas/halaqah, dan mata pelajaran wajib diisi.');
      return;
    }
    const startMin = timeInputToMinutes(editJadwalData.jamMulai);
    const endMin = timeInputToMinutes(editJadwalData.jamSelesai);
    if (startMin === null || endMin === null || endMin <= startMin) {
      setErrorMsg('Jam selesai harus lebih akhir daripada jam mulai.');
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    try {
      await onUpdateJadwal(id, {
        hari: editJadwalData.hari,
        waktu: formatJadwalTimeRange(editJadwalData.jamMulai, editJadwalData.jamSelesai),
        kelasId: editJadwalData.kelasId,
        mataPelajaran: editJadwalData.mataPelajaran.trim(),
        kitab: editJadwalData.kitab.trim() || '-',
        ustadzNama: editJadwalData.ustadzNama.trim(),
        ruang: editJadwalData.ruang.trim(),
        kategori: editJadwalData.kategori,
      });
      setEditingJadwalId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveJadwal = async (id: string) => {
    if (!onDeleteJadwal) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await onDeleteJadwal(id);
      setConfirmDeleteJadwalId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus jadwal pelajaran.');
    } finally {
      setBusy(false);
    }
  };

  const masterSubTabs: Array<{
    id: MasterManagerTab;
    label: string;
    count: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'kelas',
      label: 'Kelas & Halaqah',
      count: `${kelasList.length}`,
      icon: <GraduationCap className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'asrama',
      label: 'Daerah & Kamar',
      count: `${daerahList.length} / ${kamarList.length}`,
      icon: <Building2 className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'jenjang',
      label: 'Jenjang Pendidikan',
      count: `${jenjangList.length}`,
      icon: <Layers className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'mapel',
      label: 'Kitab & Mapel',
      count: `${mataPelajaranList.length}`,
      icon: <BookOpen className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'jadwal',
      label: 'Jadwal Pelajaran',
      count: `${jadwalPelajaranList.length}`,
      icon: <CalendarClock className="h-4 w-4 shrink-0" />,
    },
  ];

  const visibleMasterSubTabs = masterSubTabs.filter((tab) => allowedTabs.includes(tab.id));

  return (
    <div className="space-y-4">
      {/* Header & Switcher Sub-Tab Simetris */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/85 dark:bg-[#0D201A]/85 backdrop-blur-md p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#C59B27] dark:bg-[#E8C55A]" />
              <h2 className="text-sm sm:text-base font-bold text-[#0B3D2E] dark:text-slate-100">
                {lockedKomplek === 'Putri'
                  ? 'Master Daerah / Asrama & Kamar Komplek Putri'
                  : 'Master Data Akademik, Asrama & Jadwal Pesantren'}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lockedKomplek === 'Putri'
                ? 'Kelola daftar daerah/asrama khusus santri Putri beserta kapasitas kamarnya'
                : 'Kelola kelas/halaqah, daerah & kamar asrama, jenjang pendidikan, kitab/materi, dan jadwal pelajaran'}
            </p>
          </div>
        </div>

        <div className={`grid gap-2 sm:gap-2.5 ${visibleMasterSubTabs.length <= 1 ? 'grid-cols-1 sm:max-w-xs' : 'grid-cols-2 sm:grid-cols-3'}`}>
          {visibleMasterSubTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className={`flex min-h-[48px] h-full w-full items-center justify-between gap-1.5 sm:gap-2 rounded-xl border px-2.5 py-2 sm:px-3 text-left text-xs sm:text-sm leading-tight font-semibold transition-all cursor-pointer ${
                  isActive
                    ? 'border-[#C59B27]/55 dark:border-[#D4AF37]/50 bg-gradient-to-r from-[#0B3D2E] to-[#13533E] dark:from-[#14533E] dark:to-[#1B684E] text-white shadow-sm'
                    : 'border-slate-200/85 dark:border-[#1E3B31] bg-slate-50/75 dark:bg-[#0A1914]/85 text-slate-700 dark:text-slate-300 hover:border-[#0B3D2E]/35 dark:hover:border-[#D4AF37]/40 hover:bg-emerald-50/50 dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]'
                }`}
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
                  <span
                    className={`shrink-0 ${
                      isActive
                        ? 'text-[#E8C55A]'
                        : 'text-[#0B3D2E]/75 dark:text-[#D4AF37]/85'
                    }`}
                  >
                    {tab.icon}
                  </span>
                  <span className="min-w-0 break-words leading-tight">{tab.label}</span>
                </span>
                <span
                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    isActive
                      ? 'bg-white/15 text-[#F6DF90]'
                      : 'bg-white dark:bg-[#132B23] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-[#214237]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {importFeedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-xs font-medium text-emerald-800 dark:text-emerald-200">
          {importFeedback}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: KELAS & HALAQAH + WALI KELAS & MAPEL ACUAN                     */}
      {/* ===================================================================== */}
      {activeTab === 'kelas' && (
        <div className="space-y-4">
          <datalist id="wali-kelas-staff-datalist">
            {staffList.map((st) => (
              <option key={st.id} value={st.nama} />
            ))}
          </datalist>
          <datalist id="kelas-program-datalist">
            <option value="Ula" />
            <option value="Wustho" />
            <option value="Ulya" />
            <option value="Madrasah Diniyah" />
            <option value="Tahfidz" />
            <option value="SMP" />
            <option value="Kajian Kitab Kuning" />
            {sortedJenjang.map((j) => (
              <option key={j.id} value={j.namaJenjang} />
            ))}
          </datalist>

          {canManage && (
            <form
              onSubmit={handleAddKelas}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                    <Plus className="h-4 w-4" />
                    Tambah Kelas / Halaqah &amp; Tetapkan Wali Kelas
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Wali Kelas otomatis terpasang pada Rekap &amp; Cetak Rapor santri di kelas tersebut.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Kelas / Halaqah *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaKelas}
                    onChange={(e) => setNamaKelas(e.target.value)}
                    placeholder="Contoh: 1 Ula A / 2 Ulya / Tahfidz"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Jenjang / Program *
                  </label>
                  <input
                    type="text"
                    list="kelas-program-datalist"
                    value={program}
                    onChange={(e) => setProgram(e.target.value)}
                    placeholder="Ula, Ulya, Tahfidz..."
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Wali Kelas (Acuan Rapor)
                  </label>
                  <input
                    type="text"
                    list="wali-kelas-staff-datalist"
                    value={waliKelasInput}
                    onChange={(e) => setWaliKelasInput(e.target.value)}
                    placeholder="Pilih atau ketik nama ustadz..."
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kapasitas
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={kapasitasKelas}
                    onChange={(e) => setKapasitasKelas(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="25"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Kelas / Halaqah
                </button>
              </div>
            </form>
          )}

          {/* Daftar Kelas + Ekspor / Impor Excel & CSV */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-[#19332A] pb-3.5">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Daftar Kelas, Wali Kelas &amp; Mapel Acuan Rapor ({kelasList.length})
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Geser tabel ke kiri/kanan pada layar HP untuk melihat Wali Kelas dan daftar mapel acuan rapor tiap kelas.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void exportKelasSpreadsheet(kelasList, 'xlsx')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-2.5 py-1.5 text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#D4AF37]" />
                  Ekspor Excel
                </button>
                <button
                  type="button"
                  onClick={() => void exportKelasSpreadsheet(kelasList, 'csv')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Ekspor CSV
                </button>
                {canManage && onImportKelas && (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadKelasTemplate('xlsx')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-slate-50 dark:bg-[#132B23] px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                    >
                      Template Excel
                    </button>
                    <input
                      ref={kelasFileInputRef}
                      type="file"
                      accept=".xlsx,.csv"
                      onChange={handleImportKelasFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => kelasFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#082c21] disabled:opacity-60 cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#D4AF37]" />
                      Impor Excel / CSV
                    </button>
                  </>
                )}
              </div>
            </div>

            {kelasList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada kelas atau halaqah yang dibuat. Gunakan formulir di atas atau impor Excel/CSV.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3 whitespace-nowrap">Kelas / Halaqah</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Jenjang / Program</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Wali Kelas</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Mapel Acuan Rapor</th>
                      <th className="px-3.5 py-3 text-right whitespace-nowrap">Santri</th>
                      {canManage && <th className="px-3.5 py-3 text-right whitespace-nowrap">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {kelasList.map((kls) => {
                      const jumlahSantri = santriList.filter((s) => s.kelasId === kls.id).length;
                      const isEditing = editingKelasId === kls.id;
                      const isPickingMapel = mapelPickerKelasId === kls.id;
                      const progKey = (kls.program || '').trim().toLowerCase();
                      const matchedMapelCount =
                        Array.isArray(kls.mapelIds) && kls.mapelIds.length > 0
                          ? kls.mapelIds.length
                          : mataPelajaranList.filter(
                              (m) =>
                                m.aktif &&
                                (m.kelasId === kls.id ||
                                  (progKey &&
                                    (m.jenjangNama || '').trim().toLowerCase() === progKey))
                            ).length;

                      return (
                        <React.Fragment key={kls.id}>
                          <tr className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                            {isEditing ? (
                              <>
                                <td className="px-3.5 py-2.5">
                                  <input
                                    type="text"
                                    value={editKelasData.namaKelas}
                                    onChange={(e) =>
                                      setEditKelasData({ ...editKelasData, namaKelas: e.target.value })
                                    }
                                    className="w-40 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                                  />
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <input
                                    type="text"
                                    list="kelas-program-datalist"
                                    value={editKelasData.program}
                                    onChange={(e) =>
                                      setEditKelasData({ ...editKelasData, program: e.target.value })
                                    }
                                    placeholder="Ula / Ulya"
                                    className="w-32 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                  />
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <input
                                    type="text"
                                    list="wali-kelas-staff-datalist"
                                    value={editKelasData.waliKelas}
                                    onChange={(e) =>
                                      setEditKelasData({ ...editKelasData, waliKelas: e.target.value })
                                    }
                                    placeholder="Nama Wali Kelas"
                                    className="w-44 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                  />
                                </td>
                                <td className="px-3.5 py-2.5">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    value={editKelasData.kapasitas}
                                    onChange={(e) =>
                                      setEditKelasData({
                                        ...editKelasData,
                                        kapasitas: e.target.value.replace(/[^0-9]/g, ''),
                                      })
                                    }
                                    placeholder="Kapasitas"
                                    className="w-24 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                  />
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono text-slate-600 dark:text-slate-300">
                                  {jumlahSantri}
                                </td>
                                <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditingKelasId(null)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                                    >
                                      <X className="h-3 w-3" /> Batal
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveEditKelas(kls.id)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                    >
                                      <Check className="h-3 w-3" /> Simpan
                                    </button>
                                  </div>
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="px-3.5 py-3 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {kls.namaKelas}
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap">
                                  <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                    {kls.program || 'Fleksibel / Umum'}
                                  </span>
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap">
                                  {kls.waliKelas ? (
                                    <span className="font-semibold text-[#0B3D2E] dark:text-emerald-200">
                                      {kls.waliKelas}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400 dark:text-slate-500 italic">
                                      Belum diatur
                                    </span>
                                  )}
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap">
                                  <div className="flex items-center gap-2">
                                    <span className="rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 px-2 py-0.5 text-[10px] font-bold text-[#9A721A] dark:text-[#E8C55A]">
                                      {Array.isArray(kls.mapelIds) && kls.mapelIds.length > 0
                                        ? `${kls.mapelIds.length} Mapel Khusus`
                                        : matchedMapelCount > 0
                                        ? `${matchedMapelCount} Mapel (${kls.program || 'Kelas'})`
                                        : 'Semua Mapel Aktif'}
                                    </span>
                                    {canManage && mataPelajaranList.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isPickingMapel) {
                                            setMapelPickerKelasId(null);
                                          } else {
                                            setMapelPickerKelasId(kls.id);
                                            setMapelPickerIds(
                                              Array.isArray(kls.mapelIds) ? kls.mapelIds : []
                                            );
                                          }
                                        }}
                                        className="text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-300 underline hover:opacity-80 cursor-pointer"
                                      >
                                        {isPickingMapel ? 'Tutup' : 'Atur Mapel'}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3.5 py-3 text-right font-mono font-semibold text-[#0B3D2E] dark:text-emerald-200 whitespace-nowrap">
                                  {jumlahSantri}
                                  {kls.kapasitas ? ` / ${kls.kapasitas}` : ''}
                                </td>
                                {canManage && (
                                  <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingKelasId(kls.id);
                                          setEditKelasData({
                                            namaKelas: kls.namaKelas,
                                            program: kls.program || '',
                                            kapasitas: kls.kapasitas ? String(kls.kapasitas) : '',
                                            waliKelas: kls.waliKelas || '',
                                            mapelIds: Array.isArray(kls.mapelIds) ? kls.mapelIds : [],
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                                        title="Edit Kelas & Wali Kelas"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveKelas(kls.id, kls.namaKelas)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                                        title="Hapus Kelas"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                )}
                              </>
                            )}
                          </tr>
                          {isPickingMapel && (
                            <tr>
                              <td
                                colSpan={canManage ? 6 : 5}
                                className="bg-slate-50/90 dark:bg-[#0A1914] px-4 py-3.5"
                              >
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-[11px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                      Pilih Daftar Mapel Acuan Rapor untuk Kelas {kls.namaKelas} (kosongkan jika mengikuti otomatis jenjang &quot;{kls.program || 'Umum'}&quot;):
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setMapelPickerIds([])}
                                        className="rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                                      >
                                        Ikuti Otomatis Jenjang
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleSaveMapelAcuanKelas(kls)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1 text-[11px] font-bold text-white cursor-pointer disabled:opacity-60"
                                      >
                                        <Check className="h-3 w-3" /> Simpan Pilihan ({mapelPickerIds.length})
                                      </button>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                                    {mataPelajaranList.map((mp) => {
                                      const checked = mapelPickerIds.includes(mp.id);
                                      return (
                                        <label
                                          key={mp.id}
                                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer ${
                                            checked
                                              ? 'border-[#0B3D2E] dark:border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 font-semibold text-[#0B3D2E] dark:text-emerald-200'
                                              : 'border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] text-slate-700 dark:text-slate-300'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() =>
                                              setMapelPickerIds((prev) =>
                                                prev.includes(mp.id)
                                                  ? prev.filter((id) => id !== mp.id)
                                                  : [...prev, mp.id]
                                              )
                                            }
                                            className="accent-[#0B3D2E]"
                                          />
                                          <span className="truncate">
                                            {mp.namaPelajaran}
                                            {mp.jenjangNama ? ` (${mp.jenjangNama})` : ''}
                                          </span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DAERAH / ASRAMA & NAMA KAMAR                                   */}
      {/* ===================================================================== */}
      {activeTab === 'asrama' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* KOLOM KIRI: DAERAH / ASRAMA */}
          <div className="space-y-4 rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-[#19332A] pb-3">
              <Building2 className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                1. Daftar Daerah / Asrama ({daerahList.length})
              </h3>
            </div>

            {canManage && (
              <form onSubmit={handleAddDaerah} className="space-y-2.5 rounded-xl bg-slate-50 dark:bg-[#0A1914] p-3.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Nama Daerah / Asrama *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaDaerah}
                    onChange={(e) => setNamaDaerah(e.target.value)}
                    placeholder="Contoh: Daerah A / Asrama Al-Ghazali"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Komplek
                    </label>
                    <select
                      value={lockedKomplek === 'Putri' ? 'Putri' : komplek}
                      disabled={lockedKomplek === 'Putri'}
                      onChange={(e) => {
                        if (lockedKomplek !== 'Putri') {
                          setKomplek(e.target.value as 'Putra' | 'Putri');
                        }
                      }}
                      className={`w-full rounded-xl border px-3 py-2 text-xs focus:outline-none ${
                        lockedKomplek === 'Putri'
                          ? 'border-pink-200 dark:border-pink-800/60 bg-pink-50/70 dark:bg-pink-950/30 font-semibold text-pink-800 dark:text-pink-200 cursor-not-allowed'
                          : 'border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37]'
                      }`}
                    >
                      {lockedKomplek !== 'Putri' && <option value="Putra">Komplek Putra</option>}
                      <option value="Putri">Komplek Putri</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Ketua / Pembina Daerah
                    </label>
                    <input
                      type="text"
                      value={pembinaDaerah}
                      onChange={(e) => setPembinaDaerah(e.target.value)}
                      placeholder="Nama Musyrif/ah"
                      className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                  Tambah Daerah / Asrama
                </button>
              </form>
            )}

            {daerahList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada Daerah / Asrama. Tambahkan di form atas.
              </div>
            ) : (
              <div className="space-y-2">
                {daerahList.map((d) => {
                  const isSelected = d.id === selectedAsramaId;
                  const totalKamar = kamarList.filter((km) => km.daerahId === d.id).length;
                  const isEditing = editingDaerahId === d.id;

                  return (
                    <div
                      key={d.id}
                      onClick={() => !isEditing && setSelectedAsramaId(d.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        isSelected
                          ? 'border-[#0B3D2E] dark:border-[#D4AF37]/70 bg-[#0B3D2E]/5 dark:bg-emerald-950/60'
                          : 'border-slate-200 dark:border-[#1E3B31] bg-white dark:bg-[#0D201A] hover:bg-slate-50 dark:hover:bg-[#132B23]'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="text"
                            value={editDaerahData.namaDaerah}
                            onChange={(e) =>
                              setEditDaerahData({
                                ...editDaerahData,
                                namaDaerah: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1.5 text-xs font-semibold"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={lockedKomplek === 'Putri' ? 'Putri' : editDaerahData.komplek}
                              disabled={lockedKomplek === 'Putri'}
                              onChange={(e) => {
                                if (lockedKomplek !== 'Putri') {
                                  setEditDaerahData({
                                    ...editDaerahData,
                                    komplek: e.target.value as 'Putra' | 'Putri',
                                  });
                                }
                              }}
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1.5 text-xs disabled:opacity-75 disabled:cursor-not-allowed"
                            >
                              {lockedKomplek !== 'Putri' && <option value="Putra">Putra</option>}
                              <option value="Putri">Putri</option>
                            </select>
                            <input
                              type="text"
                              value={editDaerahData.pembinaDaerah}
                              onChange={(e) =>
                                setEditDaerahData({
                                  ...editDaerahData,
                                  pembinaDaerah: e.target.value,
                                })
                              }
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingDaerahId(null)}
                              className="rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 text-[11px]"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditDaerah(d.id)}
                              className="rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Simpan
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                {d.namaDaerah}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  d.komplek === 'Putri'
                                    ? 'bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300'
                                    : 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                                }`}
                              >
                                {d.komplek}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              Pembina: {d.pembinaDaerah} · {totalKamar} Kamar
                            </div>
                          </div>

                          {canManage && (
                            <div
                              className="flex items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDaerahId(d.id);
                                  setEditDaerahData({
                                    namaDaerah: d.namaDaerah,
                                    komplek: d.komplek,
                                    pembinaDaerah: d.pembinaDaerah,
                                  });
                                }}
                                className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveDaerah(d.id, d.namaDaerah)}
                                className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* KOLOM KANAN: NAMA KAMAR PADA DAERAH TERPILIH */}
          <div className="space-y-4 rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-5 shadow-sm lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#19332A] pb-3">
              <div className="flex items-center gap-2">
                <DoorOpen className="h-4 w-4 text-[#0B3D2E] dark:text-emerald-200" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Daftar Nama Kamar{' '}
                  {selectedDaerah ? `— ${selectedDaerah.namaDaerah}` : ''}
                </h3>
              </div>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {kamarForSelectedDaerah.length} Kamar
              </span>
            </div>

            {!selectedAsramaId ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                Buat dan pilih salah satu <strong>Daerah / Asrama</strong> di panel kiri untuk
                mengelola nama-nama kamarnya.
              </div>
            ) : (
              <>
                {canManage && (
                  <form
                    onSubmit={handleAddKamar}
                    className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 dark:bg-[#0A1914] p-3.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-6">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Nama / Nomor Kamar *
                      </label>
                      <input
                        ref={kamarInputRef}
                        type="text"
                        required
                        value={namaKamar}
                        onChange={(e) => setNamaKamar(e.target.value)}
                        placeholder="Contoh: Kamar 01 / Kamar Abu Bakar"
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Kapasitas Santri
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={kapasitasKamar}
                        onChange={(e) => setKapasitasKamar(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="12"
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end sm:col-span-3">
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                      >
                        <Plus className="h-3.5 w-3.5 text-[#D4AF37]" />
                        Tambah Kamar
                      </button>
                    </div>
                  </form>
                )}

                {kamarForSelectedDaerah.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    Belum ada nama kamar di daerah ini. Tambahkan kamar pertama di atas.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {kamarForSelectedDaerah.map((km) => {
                      const penghuni = santriList.filter(
                        (s) =>
                          s.kamarId === km.id ||
                          (s.asrama === km.namaDaerah && s.kamar === km.namaKamar)
                      ).length;
                      const isEditing = editingKamarId === km.id;

                      return (
                        <div
                          key={km.id}
                          className="rounded-xl border border-slate-200 dark:border-[#1E3B31] bg-slate-50/60 dark:bg-[#0A1914] p-3.5"
                        >
                          {isEditing ? (
                            <div className="space-y-2">
                              <input
                                type="text"
                                value={editKamarData.namaKamar}
                                onChange={(e) =>
                                  setEditKamarData({
                                    ...editKamarData,
                                    namaKamar: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                              />
                              <input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={editKamarData.kapasitas}
                                onChange={(e) =>
                                  setEditKamarData({
                                    ...editKamarData,
                                    kapasitas: e.target.value.replace(/[^0-9]/g, ''),
                                  })
                                }
                                placeholder="12"
                                className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingKamarId(null)}
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px]"
                                >
                                  Batal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditKamar(km.id)}
                                  className="rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                >
                                  Simpan
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {km.namaKamar}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  Terisi {penghuni} / {km.kapasitas} santri
                                </div>
                              </div>
                              {canManage && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingKamarId(km.id);
                                      setEditKamarData({
                                        namaKamar: km.namaKamar,
                                        kapasitas: String(km.kapasitas ?? 12),
                                      });
                                    }}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveKamar(km.id, km.namaKamar)}
                                    className="rounded-lg p-1 text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: JENJANG PENDIDIKAN                                             */}
      {/* ===================================================================== */}
      {activeTab === 'jenjang' && (
        <div className="space-y-4">
          {canManage && onCreateJenjang && (
            <form
              onSubmit={handleAddJenjang}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Jenjang Pendidikan
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Jenjang Pendidikan *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaJenjang}
                    onChange={(e) => setNamaJenjang(e.target.value)}
                    placeholder="Contoh: Tsanawiyah / VII atau Ma'had Aly"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kode Singkat
                  </label>
                  <input
                    type="text"
                    value={kodeJenjang}
                    onChange={(e) => setKodeJenjang(e.target.value.toUpperCase())}
                    placeholder="Contoh: MTS-7"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 font-mono text-xs uppercase text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Urutan Tampil
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={urutanJenjang}
                    onChange={(e) => setUrutanJenjang(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="1"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Status di PSB
                  </label>
                  <select
                    value={aktifJenjang ? 'aktif' : 'nonaktif'}
                    onChange={(e) => setAktifJenjang(e.target.value === 'aktif')}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="aktif">Aktif</option>
                    <option value="nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Jenjang Pendidikan
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm">
            {sortedJenjang.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada master Jenjang Pendidikan. Tambahkan melalui formulir di atas agar tampil di PSB.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3">Urutan</th>
                      <th className="px-3.5 py-3">Kode</th>
                      <th className="px-3.5 py-3">Nama Jenjang Pendidikan</th>
                      <th className="px-3.5 py-3">Status</th>
                      {canManage && <th className="px-3.5 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {sortedJenjang.map((j) => {
                      const isEditing = editingJenjangId === j.id;
                      return (
                        <tr key={j.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                          {isEditing ? (
                            <>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={editJenjangData.urutan}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      urutan: e.target.value.replace(/[^0-9]/g, ''),
                                    })
                                  }
                                  placeholder="1"
                                  className="w-16 rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 text-xs"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="text"
                                  value={editJenjangData.kode}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      kode: e.target.value.toUpperCase(),
                                    })
                                  }
                                  className="w-28 rounded-lg border border-slate-300 dark:border-[#214237] px-2 py-1 font-mono text-xs uppercase"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <input
                                  type="text"
                                  value={editJenjangData.namaJenjang}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      namaJenjang: e.target.value,
                                    })
                                  }
                                  className="w-full rounded-lg border border-slate-300 dark:border-[#214237] px-2.5 py-1 text-xs font-semibold"
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <select
                                  value={editJenjangData.aktif ? 'aktif' : 'nonaktif'}
                                  onChange={(e) =>
                                    setEditJenjangData({
                                      ...editJenjangData,
                                      aktif: e.target.value === 'aktif',
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-xs"
                                >
                                  <option value="aktif">Aktif</option>
                                  <option value="nonaktif">Nonaktif</option>
                                </select>
                              </td>
                              <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingJenjangId(null)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                  >
                                    <X className="h-3 w-3" /> Batal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEditJenjang(j.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                  >
                                    <Check className="h-3 w-3" /> Simpan
                                  </button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-3.5 py-3 font-mono font-semibold text-slate-600 dark:text-slate-300">
                                #{j.urutan}
                              </td>
                              <td className="px-3.5 py-3">
                                <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 font-mono text-[11px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                  {j.kode}
                                </span>
                              </td>
                              <td className="px-3.5 py-3 font-semibold text-slate-900 dark:text-slate-100">
                                {j.namaJenjang}
                              </td>
                              <td className="px-3.5 py-3">
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                    j.aktif
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-100 dark:bg-[#132B23] text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {j.aktif ? 'Aktif' : 'Nonaktif'}
                                </span>
                              </td>
                              {canManage && (
                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                  {confirmDeleteJenjangId === j.id ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveJenjang(j.id)}
                                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                                      >
                                        Ya, Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJenjangId(null)}
                                        className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingJenjangId(j.id);
                                          setEditJenjangData({
                                            namaJenjang: j.namaJenjang,
                                            kode: j.kode,
                                            urutan: String(j.urutan ?? 1),
                                            aktif: j.aktif,
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                        title="Edit Jenjang"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJenjangId(j.id)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-rose-600 dark:hover:text-rose-400"
                                        title="Hapus Jenjang"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: DATA KITAB / MATA PELAJARAN PER JENJANG/KELAS & KOP RAPOR      */}
      {/* ===================================================================== */}
      {activeTab === 'mapel' && (
        <div className="space-y-4">

          {canManage && onCreateMapel && (
            <form
              onSubmit={handleAddMapel}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm"
            >
              <div className="mb-4">
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                  <Plus className="h-4 w-4" />
                  Tambah Kitab / Mata Pelajaran per Kelas
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Daftar kitab / mata pelajaran yang disimpan langsung terhubung ke Kelas yang dipilih pada modul Input Nilai dan Rapor santri.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
                <div className="sm:col-span-3 lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kode (Opsional)
                  </label>
                  <input
                    type="text"
                    value={kodeMapel}
                    onChange={(e) => setKodeMapel(e.target.value.toUpperCase())}
                    placeholder="FQH-01"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 font-mono text-xs uppercase text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-5 lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Kitab / Pelajaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={namaPelajaran}
                    onChange={(e) => setNamaPelajaran(e.target.value)}
                    placeholder="Contoh: Fiqih / Fathul Qorib"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4 lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Bidang
                  </label>
                  <select
                    value={kategoriMapel}
                    onChange={(e) =>
                      setKategoriMapel(e.target.value as MataPelajaranRecord['kategori'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="Diniyah">Diniyah</option>
                    <option value="Tahfidz">Tahfidz</option>
                    <option value="Umum">Umum</option>
                  </select>
                </div>
                <div className="sm:col-span-8 lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kelas *
                  </label>
                  <MultiSelectKelasDropdown
                    options={kelasMapelOptions}
                    selectedValues={kelasValuesMapel}
                    onChange={setKelasValuesMapel}
                    placeholder="-- Pilih Kelas --"
                    emptyText="Belum ada kelas terdaftar di data kelas atau santri."
                    disabled={busy}
                  />
                </div>
                <div className="sm:col-span-4 lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    KKM
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={kkmMapel}
                    onChange={(e) => setKkmMapel(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="75"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60 cursor-pointer"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Kitab / Pelajaran
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-[#19332A] pb-3.5">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Data Kitab / Mata Pelajaran ({filteredMataPelajaran.length} / {mataPelajaranList.length})
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Menjadi acuan kurikulum pada Input Nilai, Rekap Rapor, dan Cetak Rapor per kelas.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={filterJenjangMapel}
                  onChange={(e) => setFilterJenjangMapel(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                >
                  <option value="Semua">Semua Kelas</option>
                  {kelasMapelOptions.map((k) => (
                    <option key={k.value} value={k.value}>
                      Kelas: {k.namaKelas}
                    </option>
                  ))}
                  {legacyJenjangFilterOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      Jenjang: {opt}
                    </option>
                  ))}
                  <option value="__UMUM__">Umum (Tanpa Kelas)</option>
                </select>
                <button
                  type="button"
                  onClick={() => void exportMapelSpreadsheet(mataPelajaranList, 'xlsx')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-2.5 py-1.5 text-[11px] font-semibold text-[#0B3D2E] dark:text-emerald-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#D4AF37]" />
                  Ekspor Excel
                </button>
                <button
                  type="button"
                  onClick={() => void exportMapelSpreadsheet(mataPelajaranList, 'csv')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132B23] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Ekspor CSV
                </button>
                {canManage && onImportMapel && (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadMapelTemplate('xlsx')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#214237] bg-slate-50 dark:bg-[#132B23] px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                    >
                      Template Excel
                    </button>
                    <input
                      ref={mapelFileInputRef}
                      type="file"
                      accept=".xlsx,.csv"
                      onChange={handleImportMapelFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => mapelFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#082c21] disabled:opacity-60 cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#D4AF37]" />
                      Impor Excel / CSV
                    </button>
                  </>
                )}
              </div>
            </div>

            {filteredMataPelajaran.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada master Kitab &amp; Mata Pelajaran untuk filter ini. Tambahkan melalui formulir di atas.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3 whitespace-nowrap">Kode</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Nama Kitab / Mata Pelajaran</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Bidang</th>
                      <th className="px-3.5 py-3 whitespace-nowrap">Kelas Acuan</th>
                      <th className="px-3.5 py-3 text-right whitespace-nowrap">KKM</th>
                      {canManage && <th className="px-3.5 py-3 text-right whitespace-nowrap">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {filteredMataPelajaran.map((mp) => {
                      const isEditing = editingMapelId === mp.id;
                      const linkedKelasNames = getMapelKelasNames(mp, kelasList);
                      return (
                        <tr key={mp.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                          {isEditing ? (
                            <>
                              <td className="px-3.5 py-2.5 align-top">
                                <input
                                  type="text"
                                  value={editMapelData.kode}
                                  onChange={(e) =>
                                    setEditMapelData({
                                      ...editMapelData,
                                      kode: e.target.value.toUpperCase(),
                                    })
                                  }
                                  placeholder="FQH-01"
                                  className="w-24 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 font-mono text-xs uppercase"
                                />
                              </td>
                              <td className="px-3.5 py-2.5 align-top">
                                <input
                                  type="text"
                                  value={editMapelData.namaPelajaran}
                                  onChange={(e) =>
                                    setEditMapelData({
                                      ...editMapelData,
                                      namaPelajaran: e.target.value,
                                    })
                                  }
                                  className="w-48 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-xs font-semibold"
                                />
                              </td>
                              <td className="px-3.5 py-2.5 align-top">
                                <select
                                  value={editMapelData.kategori}
                                  onChange={(e) =>
                                    setEditMapelData({
                                      ...editMapelData,
                                      kategori: e.target.value as MataPelajaranRecord['kategori'],
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-xs"
                                >
                                  <option value="Diniyah">Diniyah</option>
                                  <option value="Tahfidz">Tahfidz</option>
                                  <option value="Umum">Umum</option>
                                </select>
                              </td>
                              <td className="px-3.5 py-2.5 align-top">
                                <div className="min-w-[180px] max-w-[240px]">
                                  <MultiSelectKelasDropdown
                                    options={kelasMapelOptions}
                                    selectedValues={editMapelData.kelasValues}
                                    onChange={(nextVals) =>
                                      setEditMapelData((prev) => ({
                                        ...prev,
                                        kelasValues: nextVals,
                                        jenjangNama: nextVals.length > 0 ? '' : prev.jenjangNama,
                                      }))
                                    }
                                    placeholder="-- Pilih Kelas --"
                                    compact
                                    disabled={busy}
                                  />
                                </div>
                              </td>
                              <td className="px-3.5 py-2.5 text-right align-top">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={editMapelData.kkm}
                                  onChange={(e) =>
                                    setEditMapelData({
                                      ...editMapelData,
                                      kkm: e.target.value.replace(/[^0-9]/g, ''),
                                    })
                                  }
                                  className="w-16 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-right text-xs"
                                />
                              </td>
                              <td className="px-3.5 py-2.5 text-right whitespace-nowrap align-top">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMapelId(null)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    <X className="h-3 w-3" /> Batal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEditMapel(mp.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                  >
                                    <Check className="h-3 w-3" /> Simpan
                                  </button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-3.5 py-3 whitespace-nowrap">
                                <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                  {mp.kode || 'MAPEL'}
                                </span>
                              </td>
                              <td className="px-3.5 py-3 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {mp.namaPelajaran}
                              </td>
                              <td className="px-3.5 py-3 whitespace-nowrap">
                                <span className="rounded-full bg-slate-100 dark:bg-[#132B23] px-2.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                                  {mp.kategori === 'Kitab Kuning' ? 'Diniyah' : mp.kategori}
                                </span>
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-[160px]">
                                  {linkedKelasNames.length > 0 ? (
                                    linkedKelasNames.map((namaKls) => (
                                      <span
                                        key={namaKls}
                                        className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/40 px-2 py-0.5 text-[10px] font-bold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap"
                                      >
                                        {namaKls}
                                      </span>
                                    ))
                                  ) : mp.jenjangNama ? (
                                    <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 whitespace-nowrap">
                                      Jenjang: {mp.jenjangNama}
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                      Semua Kelas (Umum)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3.5 py-3 text-right font-mono font-bold text-[#9A721A] dark:text-[#E8C55A] whitespace-nowrap">
                                {mp.kkm ?? 75}
                              </td>
                              {canManage && (
                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                  {confirmDeleteMapelId === mp.id ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveMapel(mp.id)}
                                        className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
                                      >
                                        Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMapelId(null)}
                                        className="rounded-md border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const mpIds = getMapelKelasIds(mp);
                                          const mpNames = getMapelKelasNames(mp, kelasList).map((n) =>
                                            (n || '').toLowerCase()
                                          );
                                          const matchedValues = kelasMapelOptions
                                            .filter(
                                              (opt) =>
                                                (opt.id && mpIds.includes(opt.id)) ||
                                                mpNames.includes((opt.namaKelas || '').toLowerCase())
                                            )
                                            .map((opt) => opt.value);
                                          setEditingMapelId(mp.id);
                                          setEditMapelData({
                                            kode: mp.kode || '',
                                            namaPelajaran: mp.namaPelajaran || '',
                                            kkm: String(mp.kkm ?? 75),
                                            kategori:
                                              mp.kategori === 'Kitab Kuning'
                                                ? 'Diniyah'
                                                : mp.kategori || 'Diniyah',
                                            jenjangNama: mp.jenjangNama || '',
                                            kelasValues: matchedValues,
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#132B23] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A] cursor-pointer"
                                        title="Edit Kitab / Mapel"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteMapelId(mp.id)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#132B23] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                                        title="Hapus Kitab / Mapel"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {canManage && onUpdateRaporConfig && (
            <form
              onSubmit={handleSaveRaporKopConfig}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm space-y-4"
            >
              <div>
                <h4 className="text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                  Pengaturan Kop Madrasah, Tahun Pelajaran &amp; Kepala Madrasah Rapor
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Identitas ini tampil otomatis pada Review dan Cetak Rapor resmi santri.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-6">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Lembaga / Kop Madrasah
                  </label>
                  <input
                    type="text"
                    required
                    value={kopMadrasah}
                    onChange={(e) => setKopMadrasah(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Subjudul Kop
                  </label>
                  <input
                    type="text"
                    value={kopSubjudul}
                    onChange={(e) => setKopSubjudul(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Alamat Kop Madrasah
                  </label>
                  <input
                    type="text"
                    value={kopAlamat}
                    onChange={(e) => setKopAlamat(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Tahun Pelajaran
                  </label>
                  <input
                    type="text"
                    required
                    value={kopTahunPelajaran}
                    onChange={(e) => setKopTahunPelajaran(e.target.value)}
                    placeholder="2026/2027"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Semester / Kuartal
                  </label>
                  <input
                    type="text"
                    required
                    value={kopSemester}
                    onChange={(e) => setKopSemester(e.target.value)}
                    placeholder="Ganjil / Kuartal I"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Kepala Madrasah (Tanda Tangan Rapor)
                  </label>
                  <input
                    type="text"
                    required
                    value={kopKepalaNama}
                    onChange={(e) => setKopKepalaNama(e.target.value)}
                    placeholder="Nama Lengkap Kepala Madrasah"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    NIP / NIY Kepala Madrasah (Opsional)
                  </label>
                  <input
                    type="text"
                    value={kopKepalaNip}
                    onChange={(e) => setKopKepalaNip(e.target.value)}
                    placeholder="Opsional"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kota Tanda Tangan Rapor
                  </label>
                  <input
                    type="text"
                    value={kopKotaTtd}
                    onChange={(e) => setKopKotaTtd(e.target.value)}
                    placeholder="Bangkalan"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0A1914] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60 cursor-pointer"
                >
                  <Check className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Pengaturan Kop &amp; Kepala Madrasah
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: JADWAL PELAJARAN                                               */}
      {/* ===================================================================== */}
      {activeTab === 'jadwal' && (
        <div className="space-y-4">
          {canManage && onCreateJadwal && (
            <form
              onSubmit={handleAddJadwal}
              className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm"
            >
              <h3 className="mb-4 flex items-center gap-2 text-sm font-bold text-[#0B3D2E] dark:text-emerald-200">
                <Plus className="h-4 w-4" />
                Tambah Jadwal Pelajaran / KBM
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Hari *
                  </label>
                  <select
                    value={jadwalHari}
                    onChange={(e) =>
                      setJadwalHari(e.target.value as JadwalPelajaranItem['hari'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    {HARI_LIST.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-4">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Jam Mulai *
                      </label>
                      <input
                        type="time"
                        required
                        value={jadwalJamMulai}
                        onChange={(e) => setJadwalJamMulai(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Jam Selesai *
                      </label>
                      <input
                        type="time"
                        required
                        value={jadwalJamSelesai}
                        onChange={(e) => setJadwalJamSelesai(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kelas / Halaqah *
                  </label>
                  <select
                    required
                    value={jadwalKelasId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setJadwalKelasId(id);
                      const kRef = kelasList.find((k) => k.id === id);
                      if (kRef) {
                        setJadwalUstadz(kRef.ustadzNama ?? '');
                        setJadwalRuang(kRef.ruang ?? '');
                      }
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">-- Pilih Kelas / Halaqah --</option>
                    {kelasList.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.namaKelas} ({k.program})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Pilih dari Master Kitab & Materi
                  </label>
                  <select
                    value={jadwalMapelId}
                    onChange={(e) => handleSelectMasterMapelForJadwal(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="">-- Pilih Master Kitab / Ketik Manual --</option>
                    {mataPelajaranList
                      .filter((m) => m.aktif)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.namaPelajaran} · {m.kitab}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nama Mata Pelajaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={jadwalMapelNama}
                    onChange={(e) => setJadwalMapelNama(e.target.value)}
                    placeholder="Nama pelajaran"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kitab Rujukan
                  </label>
                  <input
                    type="text"
                    value={jadwalKitab}
                    onChange={(e) => setJadwalKitab(e.target.value)}
                    placeholder="Nama kitab"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Kategori
                  </label>
                  <select
                    value={jadwalKategori}
                    onChange={(e) =>
                      setJadwalKategori(e.target.value as JadwalPelajaranItem['kategori'])
                    }
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  >
                    {KATEGORI_MAPEL.map((kat) => (
                      <option key={kat} value={kat}>
                        {kat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ustadz Pengampu
                  </label>
                  <input
                    type="text"
                    value={jadwalUstadz}
                    onChange={(e) => setJadwalUstadz(e.target.value)}
                    placeholder="Nama Pengampu"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Ruang Belajar
                  </label>
                  <input
                    type="text"
                    value={jadwalRuang}
                    onChange={(e) => setJadwalRuang(e.target.value)}
                    placeholder="Lokasi / Ruang"
                    className="w-full rounded-xl border border-slate-300 dark:border-[#214237] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-[#0B3D2E] dark:focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={busy || kelasList.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B3D2E] dark:bg-[#14533E] px-4 py-2 text-xs font-bold text-white hover:bg-[#082c21] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4 text-[#D4AF37]" />
                  Simpan Jadwal Pelajaran
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200/80 dark:border-[#1E3B31] bg-white/90 dark:bg-[#0D201A]/90 backdrop-blur-sm p-6 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Daftar Jadwal Pelajaran Terintegrasi ({filteredJadwalList.length})
              </h3>
              <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 dark:bg-[#132B23] p-1">
                {['Semua', ...HARI_LIST].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setFilterHariJadwal(h)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      filterHariJadwal === h
                        ? 'bg-[#0B3D2E] dark:bg-[#14533E] text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-[#E8C55A]'
                    }`}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            {filteredJadwalList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-[#1E3B31] py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Belum ada jadwal pelajaran untuk filter hari ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E3B31] bg-slate-50 dark:bg-[#0A1914] text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      <th className="px-3.5 py-3">Hari & Waktu</th>
                      <th className="px-3.5 py-3">Mata Pelajaran & Kitab</th>
                      <th className="px-3.5 py-3">Kelas / Halaqah</th>
                      <th className="px-3.5 py-3">Pengampu & Ruang</th>
                      {canManage && <th className="px-3.5 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#19332A]">
                    {filteredJadwalList.map((jp) => {
                      const isEditing = editingJadwalId === jp.id;
                      return (
                        <tr key={jp.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132B23]">
                          {isEditing ? (
                            <td colSpan={canManage ? 5 : 4} className="bg-slate-50 dark:bg-[#0A1914] p-3.5">
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                                <select
                                  value={editJadwalData.hari}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      hari: e.target.value as JadwalPelajaranItem['hari'],
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {HARI_LIST.map((h) => (
                                    <option key={h} value={h}>
                                      {h}
                                    </option>
                                  ))}
                                </select>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <input
                                    type="time"
                                    aria-label="Jam Mulai"
                                    title="Jam Mulai"
                                    value={editJadwalData.jamMulai}
                                    onChange={(e) =>
                                      setEditJadwalData({
                                        ...editJadwalData,
                                        jamMulai: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1.5 font-mono text-xs"
                                  />
                                  <input
                                    type="time"
                                    aria-label="Jam Selesai"
                                    title="Jam Selesai"
                                    value={editJadwalData.jamSelesai}
                                    onChange={(e) =>
                                      setEditJadwalData({
                                        ...editJadwalData,
                                        jamSelesai: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1.5 font-mono text-xs"
                                  />
                                </div>
                                <select
                                  value={editJadwalData.kelasId}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kelasId: e.target.value,
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {kelasList.map((k) => (
                                    <option key={k.id} value={k.id}>
                                      {k.namaKelas}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  value={editJadwalData.kategori}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kategori: e.target.value as JadwalPelajaranItem['kategori'],
                                    })
                                  }
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                >
                                  {KATEGORI_MAPEL.map((kat) => (
                                    <option key={kat} value={kat}>
                                      {kat}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={editJadwalData.mataPelajaran}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      mataPelajaran: e.target.value,
                                    })
                                  }
                                  placeholder="Mata Pelajaran"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs font-semibold"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.kitab}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      kitab: e.target.value,
                                    })
                                  }
                                  placeholder="Kitab"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.ustadzNama}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      ustadzNama: e.target.value,
                                    })
                                  }
                                  placeholder="Ustadz Pengampu"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                                <input
                                  type="text"
                                  value={editJadwalData.ruang}
                                  onChange={(e) =>
                                    setEditJadwalData({
                                      ...editJadwalData,
                                      ruang: e.target.value,
                                    })
                                  }
                                  placeholder="Ruang"
                                  className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div className="mt-2.5 flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingJadwalId(null)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  <X className="h-3 w-3" /> Batal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEditJadwal(jp.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0B3D2E] dark:bg-[#14533E] px-2.5 py-1 text-[11px] font-semibold text-white"
                                >
                                  <Check className="h-3 w-3" /> Simpan Perubahan
                                </button>
                              </div>
                            </td>
                          ) : (
                            <>
                              <td className="px-3.5 py-3 whitespace-nowrap">
                                <div className="font-bold text-[#0B3D2E] dark:text-emerald-200">{jp.hari}</div>
                                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {jp.waktu}
                                </div>
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {jp.mataPelajaran}
                                  </span>
                                  <span className="rounded-md bg-[#0B3D2E]/10 dark:bg-emerald-950/60 px-1.5 py-0.5 text-[10px] font-bold text-[#0B3D2E] dark:text-emerald-200">
                                    {jp.kategori}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">Kitab: {jp.kitab}</div>
                              </td>
                              <td className="px-3.5 py-3 font-medium text-slate-800 dark:text-slate-100">
                                {jp.namaKelas}
                              </td>
                              <td className="px-3.5 py-3">
                                <div className="font-medium text-slate-800 dark:text-slate-100">{jp.ustadzNama}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">{jp.ruang}</div>
                              </td>
                              {canManage && (
                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                  {confirmDeleteJadwalId === jp.id ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveJadwal(jp.id)}
                                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                                      >
                                        Ya, Hapus
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJadwalId(null)}
                                        className="rounded-lg border border-slate-300 dark:border-[#214237] bg-white dark:bg-[#0D201A] px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300"
                                      >
                                        Batal
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const parsed = parseJadwalTimeRange(jp.waktu || '');
                                          setEditingJadwalId(jp.id);
                                          setEditJadwalData({
                                            hari: jp.hari || 'Senin',
                                            jamMulai: parsed?.startTime ?? '07:30',
                                            jamSelesai: parsed?.endTime ?? '09:00',
                                            kelasId: jp.kelasId || '',
                                            mataPelajaran: jp.mataPelajaran || '',
                                            kitab: jp.kitab || '',
                                            ustadzNama: jp.ustadzNama || '',
                                            ruang: jp.ruang || '',
                                            kategori: jp.kategori || 'Diniyah',
                                          });
                                        }}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-[#0B3D2E] dark:hover:text-[#E8C55A]"
                                        title="Edit Jadwal"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteJadwalId(jp.id)}
                                        className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B3D32] hover:text-rose-600 dark:hover:text-rose-400"
                                        title="Hapus Jadwal"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default KelasAsramaManager;
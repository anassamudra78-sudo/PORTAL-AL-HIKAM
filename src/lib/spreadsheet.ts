import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import type { KelasRecord, MataPelajaranRecord, SantriRecord } from '../shared/types';

export type ExportFormat = 'xlsx' | 'csv';

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 500;

function sanitizeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r;]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsvFile(
  fileName: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const lines = [
    headers.map((h) => sanitizeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(',')),
  ];
  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function downloadXlsxFile(
  fileName: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>,
  columnWidths?: number[]
): Promise<void> {
  const headerCells = headers.map((h) => ({
    value: h,
    fontWeight: 'bold' as const,
    backgroundColor: '#EDF5F0',
    color: '#0B3D2E',
  }));

  const bodyRows = rows.map((row) =>
    row.map((cell) => {
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        return { value: cell, type: Number };
      }
      if (typeof cell === 'boolean') {
        return { value: cell ? 'Ya' : 'Tidak', type: String };
      }
      return { value: cell === null || cell === undefined ? '' : String(cell), type: String };
    })
  );

  const normalizedName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  await writeXlsxFile([headerCells, ...bodyRows], {
    sheet: sheetName.slice(0, 31) || 'Data',
    columns: (columnWidths || headers.map(() => 22)).map((width) => ({ width })),
  }).toFile(normalizedName);
}

function detectCsvDelimiter(sample: string): ',' | ';' {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semicolons += 1;
      else if (ch === '\n') break;
    }
  }
  return semicolons > commas ? ';' : ',';
}

export function parseCsvText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c !== '')) {
    rows.push(currentRow);
  }
  return rows;
}

export async function parseSpreadsheetFile(file: File): Promise<string[][]> {
  if (!file) {
    throw new Error('Berkas belum dipilih.');
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error('Ukuran berkas maksimal 5 MB.');
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || file.type === 'text/csv') {
    const text = await file.text();
    const rows = parseCsvText(text);
    if (rows.length <= 1) {
      throw new Error('Berkas CSV kosong atau tidak memiliki baris data.');
    }
    if (rows.length - 1 > MAX_IMPORT_ROWS) {
      throw new Error(`Maksimal ${MAX_IMPORT_ROWS} baris data per sekali impor.`);
    }
    return rows;
  }

  if (lowerName.endsWith('.xlsx')) {
    const sheetRows = await readSheet(file);
    const normalized = sheetRows
      .map((row) =>
        row.map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (cell instanceof Date) return cell.toISOString().slice(0, 10);
          return String(cell).trim();
        })
      )
      .filter((row) => row.some((cell) => cell !== ''));

    if (normalized.length <= 1) {
      throw new Error('Berkas Excel kosong atau tidak memiliki baris data.');
    }
    if (normalized.length - 1 > MAX_IMPORT_ROWS) {
      throw new Error(`Maksimal ${MAX_IMPORT_ROWS} baris data per sekali impor.`);
    }
    return normalized;
  }

  throw new Error('Format berkas tidak didukung. Gunakan berkas Excel (.xlsx) atau CSV (.csv).');
}

function normalizeHeader(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedHeaders = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const idx = normalizedHeaders.findIndex((h) => h === target);
    if (idx !== -1) return idx;
  }
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const idx = normalizedHeaders.findIndex((h) => h.includes(target));
    if (idx !== -1) return idx;
  }
  return -1;
}

// =========================================================================
// 1. KELAS / HALAQAH SPREADSHEET HELPERS
// =========================================================================

export async function exportKelasSpreadsheet(
  kelasList: KelasRecord[],
  format: ExportFormat
): Promise<void> {
  const headers = ['Nama Kelas / Halaqah', 'Program / Jenjang', 'Kapasitas'];
  const rows = kelasList.map((k) => [
    k.namaKelas,
    k.program || '',
    k.kapasitas ?? '',
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    await downloadXlsxFile(`master-kelas-alhikam-${stamp}.xlsx`, 'Data Kelas', headers, rows, [
      32, 26, 14,
    ]);
  } else {
    downloadCsvFile(`master-kelas-alhikam-${stamp}.csv`, headers, rows);
  }
}

export async function downloadKelasTemplate(format: ExportFormat): Promise<void> {
  const headers = ['Nama Kelas / Halaqah', 'Program / Jenjang', 'Kapasitas'];
  const sampleRows = [
    ['Kelas VII-A', 'SMP', 28],
    ['Halaqah Tahfidz Al-Jazari', 'Tahfidz', 20],
    ['Madrasah Diniyah Ulya I', 'Ulya', 25],
  ];
  if (format === 'xlsx') {
    await downloadXlsxFile('template-impor-kelas.xlsx', 'Template Kelas', headers, sampleRows, [
      32, 24, 14,
    ]);
  } else {
    downloadCsvFile('template-impor-kelas.csv', headers, sampleRows);
  }
}

export async function parseKelasImportFile(file: File): Promise<
  Array<{ namaKelas: string; program?: string; kapasitas?: number | string }>
> {
  const matrix = await parseSpreadsheetFile(file);
  const headers = matrix[0];
  const idxNama = findColumnIndex(headers, [
    'namaKelas',
    'nama kelas / halaqah',
    'nama kelas',
    'kelas',
    'halaqah',
  ]);
  const idxProgram = findColumnIndex(headers, [
    'program',
    'program / jenjang',
    'jenjang',
  ]);
  const idxKapasitas = findColumnIndex(headers, ['kapasitas', 'kuota']);

  if (idxNama === -1) {
    throw new Error(
      'Kolom "Nama Kelas / Halaqah" tidak ditemukan. Gunakan template agar header sesuai.'
    );
  }

  return matrix.slice(1).map((row) => ({
    namaKelas: (row[idxNama] ?? '').trim(),
    program: idxProgram >= 0 ? (row[idxProgram] ?? '').trim() : '',
    kapasitas: idxKapasitas >= 0 ? (row[idxKapasitas] ?? '').trim() : '',
  }));
}

// =========================================================================
// 2. KITAB / MATA PELAJARAN SPREADSHEET HELPERS
// =========================================================================

export async function exportMapelSpreadsheet(
  mapelList: MataPelajaranRecord[],
  format: ExportFormat
): Promise<void> {
  const headers = ['Kode Kitab / Mapel', 'Nama Kitab / Pelajaran', 'KKM / Standar Nilai'];
  const rows = mapelList.map((m) => [m.kode || '', m.namaPelajaran, m.kkm ?? 75]);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    await downloadXlsxFile(
      `master-kitab-mapel-alhikam-${stamp}.xlsx`,
      'Kitab & Mapel',
      headers,
      rows,
      [22, 36, 20]
    );
  } else {
    downloadCsvFile(`master-kitab-mapel-alhikam-${stamp}.csv`, headers, rows);
  }
}

export async function downloadMapelTemplate(format: ExportFormat): Promise<void> {
  const headers = ['Kode Kitab / Mapel', 'Nama Kitab / Pelajaran', 'KKM / Standar Nilai'];
  const sampleRows = [
    ['FQH-01', 'Fathul Qorib', 75],
    ['NHW-01', 'Nahwu - Jurumiyah', 75],
    ['THF-01', "Tahfidz Al-Qur'an", 70],
  ];
  if (format === 'xlsx') {
    await downloadXlsxFile(
      'template-impor-kitab-mapel.xlsx',
      'Template Kitab Mapel',
      headers,
      sampleRows,
      [22, 36, 20]
    );
  } else {
    downloadCsvFile('template-impor-kitab-mapel.csv', headers, sampleRows);
  }
}

export async function parseMapelImportFile(file: File): Promise<
  Array<{ kode?: string; namaPelajaran: string; kkm?: number | string }>
> {
  const matrix = await parseSpreadsheetFile(file);
  const headers = matrix[0];
  const idxKode = findColumnIndex(headers, ['kode', 'kode kitab / mapel', 'kode kitab', 'kode mapel']);
  const idxNama = findColumnIndex(headers, [
    'namaPelajaran',
    'nama kitab / pelajaran',
    'nama kitab',
    'nama pelajaran',
    'mata pelajaran',
    'kitab',
    'mapel',
  ]);
  const idxKkm = findColumnIndex(headers, ['kkm', 'kkm / standar nilai', 'standar nilai']);

  if (idxNama === -1) {
    throw new Error(
      'Kolom "Nama Kitab / Pelajaran" tidak ditemukan. Gunakan template agar header sesuai.'
    );
  }

  return matrix.slice(1).map((row) => ({
    kode: idxKode >= 0 ? (row[idxKode] ?? '').trim() : '',
    namaPelajaran: (row[idxNama] ?? '').trim(),
    kkm: idxKkm >= 0 ? (row[idxKkm] ?? '').trim() : 75,
  }));
}

// =========================================================================
// 3. SANTRI SPREADSHEET HELPERS
// =========================================================================

export async function exportSantriSpreadsheet(
  santriList: SantriRecord[],
  format: ExportFormat
): Promise<void> {
  const headers = [
    'NIS',
    'Nama Lengkap',
    'Jenis Kelamin',
    'Kelas / Halaqah',
    'Jenjang',
    'Asrama',
    'Kamar',
    'Nama Wali',
    'Kontak Wali',
    'Kota Asal',
    'Status',
  ];
  const rows = santriList.map((s) => [
    s.nis,
    s.nama,
    s.jenisKelamin,
    s.namaKelas,
    s.jenjang,
    s.asrama,
    s.kamar,
    s.namaWali,
    s.kontakWali,
    s.kotaAsal,
    s.status,
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    await downloadXlsxFile(`data-santri-alhikam-${stamp}.xlsx`, 'Data Santri', headers, rows, [
      16, 30, 14, 24, 20, 22, 12, 26, 18, 18, 14,
    ]);
  } else {
    downloadCsvFile(`data-santri-alhikam-${stamp}.csv`, headers, rows);
  }
}

export async function downloadSantriTemplate(format: ExportFormat): Promise<void> {
  const headers = [
    'NIS',
    'Nama Lengkap',
    'Jenis Kelamin',
    'Kelas / Halaqah',
    'Jenjang',
    'Asrama',
    'Kamar',
    'Nama Wali',
    'Kontak Wali',
    'Kota Asal',
    'Status',
  ];
  const sampleRows = [
    [
      '202601099',
      'Abdullah Azzam Al-Hakim',
      'Putra',
      'Halaqah Tahfidz XI-A',
      'Aliyah / XI',
      'Asrama Al-Farabi',
      '204',
      'Bapak H. Hendra Kusuma',
      '0812-9900-1122',
      'Jakarta Pusat',
      'aktif',
    ],
  ];
  if (format === 'xlsx') {
    await downloadXlsxFile(
      'template-impor-santri.xlsx',
      'Template Santri',
      headers,
      sampleRows,
      [16, 30, 14, 24, 20, 22, 12, 26, 18, 18, 14]
    );
  } else {
    downloadCsvFile('template-impor-santri.csv', headers, sampleRows);
  }
}

export async function parseSantriImportFile(file: File): Promise<
  Array<{
    nis?: string;
    nama: string;
    jenisKelamin?: string;
    kelas?: string;
    jenjang?: string;
    asrama?: string;
    kamar?: string;
    namaWali?: string;
    kontakWali?: string;
    kotaAsal?: string;
    status?: string;
  }>
> {
  const matrix = await parseSpreadsheetFile(file);
  const headers = matrix[0];
  const idxNis = findColumnIndex(headers, ['nis', 'nomor induk']);
  const idxNama = findColumnIndex(headers, ['nama lengkap', 'nama santri', 'nama']);
  const idxJk = findColumnIndex(headers, ['jenis kelamin', 'jk', 'kelamin', 'putra/putri']);
  const idxKelas = findColumnIndex(headers, ['kelas / halaqah', 'namaKelas', 'kelas', 'halaqah']);
  const idxJenjang = findColumnIndex(headers, ['jenjang', 'tingkat']);
  const idxAsrama = findColumnIndex(headers, ['asrama', 'daerah']);
  const idxKamar = findColumnIndex(headers, ['kamar']);
  const idxWali = findColumnIndex(headers, ['nama wali', 'wali']);
  const idxKontak = findColumnIndex(headers, ['kontak wali', 'no hp', 'no wa', 'telepon']);
  const idxKota = findColumnIndex(headers, ['kota asal', 'kota', 'asal']);
  const idxStatus = findColumnIndex(headers, ['status']);

  if (idxNama === -1) {
    throw new Error(
      'Kolom "Nama Lengkap" tidak ditemukan. Gunakan template agar header sesuai.'
    );
  }

  return matrix.slice(1).map((row) => ({
    nis: idxNis >= 0 ? (row[idxNis] ?? '').trim() : '',
    nama: (row[idxNama] ?? '').trim(),
    jenisKelamin: idxJk >= 0 ? (row[idxJk] ?? '').trim() : 'Putra',
    kelas: idxKelas >= 0 ? (row[idxKelas] ?? '').trim() : '',
    jenjang: idxJenjang >= 0 ? (row[idxJenjang] ?? '').trim() : '',
    asrama: idxAsrama >= 0 ? (row[idxAsrama] ?? '').trim() : '',
    kamar: idxKamar >= 0 ? (row[idxKamar] ?? '').trim() : '',
    namaWali: idxWali >= 0 ? (row[idxWali] ?? '').trim() : '',
    kontakWali: idxKontak >= 0 ? (row[idxKontak] ?? '').trim() : '',
    kotaAsal: idxKota >= 0 ? (row[idxKota] ?? '').trim() : '',
    status: idxStatus >= 0 ? (row[idxStatus] ?? '').trim() : 'aktif',
  }));
}

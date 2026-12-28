# Rencana Migrasi Bertahap ke Cloudflare D1 (Kompatibel SQLite / Turso)

Dokumen ini merupakan fondasi tahap 1 untuk memindahkan jalur baca/tulis terpadat **PORTAL AL-HIKAM** dari penyimpanan blob JSON `portal_collections` (Supabase PostgREST) ke database relasional berbasis SQLite edge (**Cloudflare D1**, dengan skema SQLite standar yang tetap portabel ke **Turso** bila diperlukan).

> **Catatan Status:** Dokumen dan skema SQL (`db/d1/schema.sql`) bersifat fondasi — **tidak mengubah logika runtime aplikasi yang sedang aktif** dan tidak memengaruhi patch hemat egress / circuit breaker HTTP `402` yang sudah berjalan.

---

## 1. Mengapa Pindah dari Full-Table Hydrate `portal_collections`?

Pada arsitektur saat ini, hampir seluruh koleksi aplikasi disimpan sebagai satu baris dokumen JSON besar per `key` di `portal_collections`:

- **Egress tinggi per sinkronisasi:** satu kali full-table hydrate (`GET /rest/v1/portal_collections?select=key,data`) mengunduh seluruh koleksi (~2,19 MB) termasuk data yang tidak dibutuhkan pengguna saat itu.
- **Tidak ada filter baris di sisi database:** saat santri hanya membuka checklist liburan hari ini, aplikasi tetap harus mengunduh seluruh riwayat `laporanKegiatanRumah`, `users`, dan `santri`.
- **Risiko konflik tulis (CAS):** perubahan serentak oleh banyak santri/pengurus memaksa baca-ulang seluruh array JSON untuk melakukan penggabungan (`merge`).
- **Keuntungan Cloudflare D1:** query langsung terfilter menggunakan indeks (`WHERE tanggal = ? AND santri_id = ?`), ukuran payload turun drastis ke level baris (ratusan byte), tulis per item bersifat atomik melalui `UNIQUE(santri_id, tanggal, item_key)` (`INSERT ... ON CONFLICT DO UPDATE`), dan tetap kompatibel dengan SQLite/Turso.

---

## 2. Urutan Migrasi 3 Tahap

### Tahap 1 — `laporan_liburan` (Prioritas Tertinggi)
- **Alasan:** koleksi dengan frekuensi baca/tulis tertinggi selama periode liburan dan menjadi penyumbang utama beban merge & egress.
- **Pola query baru:**
  - Ambil checklist harian santri: `WHERE santri_id = ? AND tanggal = ?`.
  - Monitoring pengurus per hari: `WHERE tanggal = ?`.
  - Simpan/perbarui 1 item: `INSERT ... ON CONFLICT(santri_id, tanggal, item_key) DO UPDATE`.
- **Rollout aman:** mulai dari *dual-write* (tulis utama tetap berjalan, salinan asinkron ke D1), lanjutkan *shadow-read* untuk membandingkan konsistensi hasil, lalu alihkan bacaan checklist liburan ke D1.

### Tahap 2 — `users_ringkas`
- **Alasan:** login, pemeriksaan status aktif, dan pencarian cepat akun (termasuk kasus akun rangkap santri + pengurus) tidak perlu lagi mengunduh seluruh blob JSON `users`.
- **Pola query baru:**
  - Lookup berdasarkan `kode_akun` (`WHERE kode_akun = ?`) atau filter peran (`WHERE role = ? AND status_aktif = 1`).
- **Catatan:** simpan proyeksi ringkas (identitas, kode akun, role, status aktif, waktu pembaruan) agar validasi cepat dan payload sangat kecil.

### Tahap 3 — `audit_logs_index`
- **Alasan:** mempercepat pencarian dan pengurutan riwayat audit terbaru per aktor atau rentang waktu tanpa membebani baca penuh.
- **Pola query baru:**
  - Ambil log terbaru: `ORDER BY created_at DESC LIMIT 200`.
  - Filter berdasarkan aktor: `WHERE actor_id = ? ORDER BY created_at DESC LIMIT 200`.
- **Hubungan dengan Google Sheets:** kolom `sheet_ref` menunjuk baris/identitas arsip lengkap di spreadsheet **`PORTAL-AL-HIKAM-LOGS`**.

---

## 3. Peran Google Sheets (`PORTAL-AL-HIKAM-LOGS`) sebagai Backup

- Google Sheets **`PORTAL-AL-HIKAM-LOGS`** **tetap dipertahankan** sebagai backup dan arsip eksternal permanen untuk log audit, log liburan, dan pencatatan darurat.
- Jalur baca/tulis Google Sheets (`appendAuditLogToSheets`, `fetchAuditLogsFromSheets`) tidak dihapus selama seluruh tahapan migrasi.
- Jika terjadi gangguan koneksi atau kuota database utama, data historis di Sheets tetap aman dan dapat ditelusuri kembali melalui kolom `sheet_ref`.

---

## 4. Prinsip Keamanan & Rollback

1. Migrasi dijalankan bertahap per tabel — jangan memutus jalur lama sebelum hasil *shadow-read* konsisten.
2. Antrean offline lokal santri (`alhikam_pending_laporan_queue_v1`) tetap dipertahankan agar klik checklist tidak pernah hilang.
3. Siapkan *feature flag* per tahap sehingga pembacaan bisa langsung dikembalikan ke snapshot lokal / sumber sebelumnya tanpa mengubah tampilan UI.

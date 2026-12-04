/**
 * Kompresi gambar pas foto di browser menjadi JPEG ringan (~12-16 KB)
 * serta unggah ke Supabase Storage (bucket: foto-santri) bila dikonfigurasi,
 * sehingga kuota database PostgreSQL 500 MB tetap bersih dari data biner/base64.
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const SANTRI_BUCKET = 'foto-santri';

export async function compressImageToJpegBlob(
  file: File,
  maxSide = 220,
  quality = 0.72
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak didukung browser ini.'));
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Gagal mengompresi foto.'));
              return;
            }
            resolve({ blob, dataUrl });
          },
          'image/jpeg',
          quality
        );
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadSantriPhoto(
  file: File,
  identifierHint?: string
): Promise<{ url: string; storageMode: 'supabase' | 'inline-compressed'; sizeKb: number }> {
  const { blob, dataUrl } = await compressImageToJpegBlob(file, 220, 0.72);
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));

  // Jika kredensial Supabase tersedia, unggah ke Storage (kuota 1 GB terpisah dari DB 500 MB)
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    const cleanBase = SUPABASE_URL.replace(/\/+$/, '');
    const safePrefix = (identifierHint || 'santri')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const objectPath = `${safePrefix}-${Date.now()}.jpg`;
    const uploadEndpoint = `${cleanBase}/storage/v1/object/${SANTRI_BUCKET}/${objectPath}`;

    try {
      const response = await fetch(uploadEndpoint, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type': 'image/jpeg',
          'x-upsert': 'true',
        },
        body: blob,
      });

      if (response.ok) {
        const publicUrl = `${cleanBase}/storage/v1/object/public/${SANTRI_BUCKET}/${objectPath}`;
        return { url: publicUrl, storageMode: 'supabase', sizeKb };
      }
    } catch {
      // Jatuh ke mode terkompresi lokal jika bucket belum dibuat / offline
    }
  }

  return { url: dataUrl, storageMode: 'inline-compressed', sizeKb };
}
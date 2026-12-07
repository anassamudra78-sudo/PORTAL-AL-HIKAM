/**
 * Kompresi gambar pas foto di browser menjadi JPEG ringan (~12-16 KB)
 * serta unggah ke Supabase Storage (bucket: foto-santri) bila dikonfigurasi,
 * sehingga kuota database PostgreSQL 500 MB tetap bersih dari data biner/base64.
 */

import { getSupabaseClient } from './supabaseClient';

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
  const supabase = getSupabaseClient();
  if (supabase) {
    const safePrefix = (identifierHint || 'santri')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const objectPath = `${safePrefix}-${Date.now()}.jpg`;

    try {
      const { error } = await supabase.storage
        .from(SANTRI_BUCKET)
        .upload(objectPath, blob, {
          contentType: 'image/jpeg',
          upsert: true,
        });

      if (!error) {
        const { data } = supabase.storage.from(SANTRI_BUCKET).getPublicUrl(objectPath);
        if (data?.publicUrl) {
          return { url: data.publicUrl, storageMode: 'supabase', sizeKb };
        }
      }
    } catch {
      // Jatuh ke mode terkompresi lokal jika bucket belum dibuat / offline
    }
  }

  return { url: dataUrl, storageMode: 'inline-compressed', sizeKb };
}

/**
 * Center-crop persegi 1:1 dan kompres otomatis ke 200x200 px JPEG (kualitas 0.8)
 * untuk foto profil akun agar ukuran sangat ringan & proporsional di lingkaran avatar.
 */
export async function compressSquareProfilePhoto(
  file: File,
  targetSize = 200,
  quality = 0.8
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid atau rusak.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak didukung browser ini.'));
          return;
        }

        const side = Math.min(img.width, img.height);
        const sx = Math.max(0, Math.floor((img.width - side) / 2));
        const sy = Math.max(0, Math.floor((img.height - side) / 2));

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Gagal mengompresi foto profil.'));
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

export async function cropImageToSquareJpeg(
  imageSrc: string,
  crop: { sx: number; sy: number; sSize: number },
  targetSize = 200,
  quality = 0.8
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('Format gambar tidak valid atau gagal dimuat.'));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = targetSize;
      canvas.height = targetSize;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas tidak didukung browser ini.'));
        return;
      }

      const safeSize = Math.max(1, Math.min(crop.sSize, img.naturalWidth, img.naturalHeight));
      const safeX = Math.max(0, Math.min(img.naturalWidth - safeSize, crop.sx));
      const safeY = Math.max(0, Math.min(img.naturalHeight - safeSize, crop.sy));

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetSize, targetSize);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, safeX, safeY, safeSize, safeSize, 0, 0, targetSize, targetSize);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Gagal memotong dan mengompresi foto profil.'));
            return;
          }
          resolve({ blob, dataUrl });
        },
        'image/jpeg',
        quality
      );
    };
    img.src = imageSrc;
  });
}

export async function uploadCroppedProfileAvatar(
  cropped: { blob: Blob; dataUrl: string },
  identifierHint?: string
): Promise<{ url: string; storageMode: 'supabase' | 'inline-compressed'; sizeKb: number }> {
  const { blob, dataUrl } = cropped;
  const sizeKb = Math.max(1, Math.round(blob.size / 1024));

  const supabase = getSupabaseClient();
  if (supabase) {
    const safePrefix = (identifierHint || 'profil')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    const objectPath = `avatar-${safePrefix}-${Date.now()}.jpg`;

    try {
      const { error } = await supabase.storage
        .from(SANTRI_BUCKET)
        .upload(objectPath, blob, {
          contentType: 'image/jpeg',
          upsert: true,
        });

      if (!error) {
        const { data } = supabase.storage.from(SANTRI_BUCKET).getPublicUrl(objectPath);
        if (data?.publicUrl) {
          return { url: data.publicUrl, storageMode: 'supabase', sizeKb };
        }
      }
    } catch {
      // Jatuh ke data URL terkompresi jika storage offline/belum dikonfigurasi
    }
  }

  return { url: dataUrl, storageMode: 'inline-compressed', sizeKb };
}

export async function uploadProfileAvatar(
  file: File,
  identifierHint?: string
): Promise<{ url: string; storageMode: 'supabase' | 'inline-compressed'; sizeKb: number }> {
  const cropped = await compressSquareProfilePhoto(file, 200, 0.8);
  return uploadCroppedProfileAvatar(cropped, identifierHint);
}
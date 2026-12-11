// Utilitas AudioContext global & dua nada alarm berbeda untuk Portal Al-Hikam

let sharedAudioCtx: AudioContext | null = null;
let globalUnlockInstalled = false;
let isAudioUnlocked = false;

function resolveAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function getSharedAudioContext(): AudioContext | null {
  const Ctor = resolveAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export async function unlockAudioSilently(): Promise<boolean> {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (!isAudioUnlocked) {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      osc.frequency.setValueAtTime(440, now);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.012);
      isAudioUnlocked = true;
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function installGlobalAudioUnlock(): () => void {
  if (typeof window === 'undefined' || globalUnlockInstalled || isAudioUnlocked) {
    return () => {};
  }
  globalUnlockInstalled = true;

  const events: Array<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'click', 'keydown'];

  const handleFirstGesture = () => {
    void unlockAudioSilently();
    cleanup();
  };

  const cleanup = () => {
    for (const evt of events) {
      window.removeEventListener(evt, handleFirstGesture, true);
    }
    globalUnlockInstalled = false;
  };

  for (const evt of events) {
    window.addEventListener(evt, handleFirstGesture, {
      once: true,
      passive: true,
      capture: true,
    });
  }

  return cleanup;
}

async function ensureReadyContext(): Promise<AudioContext | null> {
  const ctx = getSharedAudioContext();
  if (!ctx) return null;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return null;
    }
  }
  return ctx.state === 'running' ? ctx : null;
}

/**
 * Alarm A — Penanda Masuk Waktu Salat (Semua Portal)
 * Suara khas jam digital masjid: dua bip pendek & satu bip panjang lembut
 * ("tit... tit... tiiit" di frekuensi ~920 Hz dengan fade-out halus).
 */
export async function playPrayerEntryAlarm(): Promise<void> {
  try {
    const ctx = await ensureReadyContext();
    if (!ctx) return;

    const base = ctx.currentTime + 0.02;
    const freq = 920;

    const scheduleBeep = (startOffset: number, duration: number, peakGain: number) => {
      const t0 = base + startOffset;
      const tEnd = t0 + duration;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.012);
      gain.gain.setValueAtTime(peakGain, Math.max(t0 + 0.02, tEnd - 0.045));
      gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(t0);
      osc.stop(tEnd + 0.01);
    };

    // "tit... tit... tiiit"
    scheduleBeep(0.0, 0.11, 0.2);
    scheduleBeep(0.21, 0.11, 0.2);
    scheduleBeep(0.44, 0.62, 0.22);
  } catch {
    // Abaikan jika browser belum mengizinkan pemutaran audio
  }
}

/**
 * Alarm B — Pengingat Jadwal Kegiatan & Mengaji (Khusus Pengurus & Asatidz)
 * Nada lonceng harmonis dua tingkat ("ding-dong" lembut naik ~659 Hz -> ~880 Hz dengan gema halus).
 */
export async function playScheduleChimeAlarm(): Promise<void> {
  try {
    const ctx = await ensureReadyContext();
    if (!ctx) return;

    const base = ctx.currentTime + 0.02;

    const scheduleChimeNote = (
      startOffset: number,
      fundamentalHz: number,
      duration: number,
      peakGain: number
    ) => {
      const t0 = base + startOffset;
      const tEnd = t0 + duration;

      // Nada utama (E5 / A5)
      const oscMain = ctx.createOscillator();
      const gainMain = ctx.createGain();
      oscMain.type = 'sine';
      oscMain.frequency.setValueAtTime(fundamentalHz, t0);

      gainMain.gain.setValueAtTime(0.0001, t0);
      gainMain.gain.linearRampToValueAtTime(peakGain, t0 + 0.018);
      gainMain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

      oscMain.connect(gainMain);
      gainMain.connect(ctx.destination);
      oscMain.start(t0);
      oscMain.stop(tEnd + 0.02);

      // Harmonik lembut oktaf atas untuk karakter lonceng hangat
      const oscHarm = ctx.createOscillator();
      const gainHarm = ctx.createGain();
      oscHarm.type = 'triangle';
      oscHarm.frequency.setValueAtTime(fundamentalHz * 2, t0);

      gainHarm.gain.setValueAtTime(0.0001, t0);
      gainHarm.gain.linearRampToValueAtTime(peakGain * 0.22, t0 + 0.014);
      gainHarm.gain.exponentialRampToValueAtTime(0.0001, t0 + duration * 0.55);

      oscHarm.connect(gainHarm);
      gainHarm.connect(ctx.destination);
      oscHarm.start(t0);
      oscHarm.stop(t0 + duration * 0.6);
    };

    // "ding" (E5 ~659.25 Hz) -> "dong" (A5 ~880 Hz) + ekor gema halus
    scheduleChimeNote(0.0, 659.25, 0.58, 0.19);
    scheduleChimeNote(0.28, 880, 1.12, 0.22);
    // Gema halus (echo tail)
    scheduleChimeNote(0.46, 880, 0.85, 0.06);
    scheduleChimeNote(0.66, 880, 0.65, 0.024);
  } catch {
    // Abaikan jika browser belum mengizinkan pemutaran audio
  }
}

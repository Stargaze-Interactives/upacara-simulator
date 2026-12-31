// Logika upacara MURNI (tanpa Three.js / DOM) agar mudah diuji. Cerminan tampilan dari state server.

export const ROLE_LABELS = {
  pemimpin: 'Pemimpin Upacara', pembina: 'Pembina Upacara',
  pengibar: 'Petugas Pengibar Bendera', pembaca: 'Pembaca Pembukaan UUD 1945', peserta: 'Peserta Upacara',
};
export const ROLE_ORDER = ['pemimpin', 'pembina', 'pembaca', 'pengibar', 'peserta'];
export const AI_SLOTS = { pembina: 1, pembaca: 1, pengibar: 3 }; // jumlah slot yang diisi AI bila kosong
export const STALE_MS = 90000;                        // dianggap offline setelah ini (sama dengan server)
export const MIN_FORMATION = 18;                      // total peserta minimal (manusia + AI) di barisan

/** Hitung tampilan tahap dari state server. serverNowMs = Date.now() + offset jam server. */
export function computeView(state, stages, status, serverNowMs) {
  const stage = stages.find((s) => s.idx === state.stage_idx) || stages[0];
  const auto = stage.duration_ms != null;
  let elapsed = 0;
  if (status === 'paused') elapsed = state.paused_elapsed_ms ?? 0;
  else if (status === 'running' && state.stage_started_at) elapsed = Math.max(0, serverNowMs - Date.parse(state.stage_started_at));
  const progress = auto ? Math.min(1, elapsed / stage.duration_ms) : 0;
  return {
    stage, auto, elapsed, progress,
    remainingMs: auto ? Math.max(0, stage.duration_ms - elapsed) : null,
    overdue: auto && status === 'running' && elapsed >= stage.duration_ms, // perlu tick ke server
    total: stages.length, number: stage.idx + 1,
  };
}

/** Hanya satu pemain yang online? Main sendirian tidak perlu mengisi peran wajib. */
export const isSolo = (players, nowMs, staleMs = STALE_MS) => players.filter((p) => nowMs - Date.parse(p.last_seen) < staleMs).length === 1;

export function missingRequiredRoles(players, required, nowMs = Date.now(), staleMs = STALE_MS) {
  if (isSolo(players, nowMs, staleMs)) return [];
  return required.filter((r) => !players.some((p) => p.role_key === r && nowMs - Date.parse(p.last_seen) < staleMs));
}

/** Pemain yang mengerjakan minigame: Pembaca UUD yang online, atau pemain online lain (Pemimpin paling akhir). Cerminan _puzzle_reader() di server. */
export function puzzleReader(players, nowMs, staleMs = STALE_MS) {
  const rank = (p) => (p.role_key === 'pembaca' ? 0 : p.role_key === 'pemimpin' ? 2 : 1);
  return players.filter((p) => nowMs - Date.parse(p.last_seen) < staleMs)
    .sort((a, b) => rank(a) - rank(b) || Date.parse(a.joined_at) - Date.parse(b.joined_at) || (a.user_id < b.user_id ? -1 : 1))[0] ?? null;
}
/** Memindahkan satu elemen susunan ke posisi baru. */
export function moveItem(order, from, to) {
  if (to < 0 || to >= order.length || from === to) return order;
  const o = [...order]; o.splice(to, 0, ...o.splice(from, 1)); return o;
}

/** Roster upacara: manusia sesuai peran + AI untuk slot kosong. Deterministik agar semua klien sama. */
export function buildRoster(players) {
  const sorted = [...players].sort((a, b) => Date.parse(a.joined_at) - Date.parse(b.joined_at) || a.user_id.localeCompare(b.user_id));
  const roster = [];
  const by = (r) => sorted.filter((p) => p.role_key === r);
  const push = (role, human, i) => roster.push({
    id: human ? human.user_id : `ai-${role}-${i}`, role, ai: !human,
    name: human ? human.display_name : `AI ${ROLE_LABELS[role]}`,
    avatar: human ? human.avatar || 'siswa' : i % 2 ? 'siswi' : 'siswa',
  });
  const pem = by('pemimpin')[0];
  push('pemimpin', pem, 0); // kosong (main sendirian) → AI
  const pb = by('pembina')[0];
  push('pembina', pb, 0);
  push('pembaca', by('pembaca')[0], 0);
  const pg = by('pengibar'), order = [1, 0, 2]; // pengibar manusia pertama berdiri di tengah, memegang tali
  for (let i = 0; i < AI_SLOTS.pengibar; i++) push('pengibar', pg[order[i]], i);
  const ps = [...by('peserta'), ...sorted.filter((p) => !p.role_key)]; // tanpa peran → peserta
  ps.forEach((p, i) => push('peserta', p, i));
  for (let i = ps.length; i < MIN_FORMATION; i++) push('peserta', null, i);
  return roster;
}

/** Posisi tetap di lapangan (x,z) dan arah hadap (yaw; 0 = menghadap +z). */
export function slotFor(entry, indexInRole) {
  switch (entry.role) {
    case 'pemimpin': return { x: 0, z: -3, yaw: 0 };
    case 'pembina': return { x: 0, z: -9, yaw: 0, y: 0.49 };
    case 'pembaca': return { x: 6.2, z: -5.5, yaw: 0 };
    case 'pengibar': return { x: -1.1 + indexInRole * 1.1, z: indexInRole === 1 ? -12.6 : -12.2, yaw: Math.PI };
    default: {
      const perRow = 6, row = Math.floor(indexInRole / perRow), col = indexInRole % perRow;
      return { x: (col - (perRow - 1) / 2) * 1.7, z: 3 + row * 2, yaw: Math.PI };
    }
  }
}

/** Pose tiap peran pada tahap tertentu. indexInRole: hanya pengibar tengah (1) yang menarik tali. */
export function poseFor(stageKey, role, indexInRole = 0) {
  if (stageKey === 'penghormatan') return 'salute';
  if (stageKey === 'laporan') return role === 'pemimpin' ? 'salute' : 'stand';
  if (stageKey === 'pengibaran') return role === 'pengibar' && indexInRole === 1 ? 'hoist' : 'salute';
  if (stageKey === 'mengheningkan_cipta') return 'bow';
  if (stageKey === 'pembacaan_teks') return role === 'pembaca' ? 'read' : 'stand';
  return 'stand';
}

/** Tugas pemain pada tahap ini: tekan sekali ('pose') atau tarik tali mengikuti irama ('pull'). null = cukup menyimak. */
export function actionFor(stageKey, role) {
  const pose = (pose, label, done, hint) => ({ type: 'pose', pose, label, done, hint });
  switch (stageKey) {
    case 'menyiapkan_barisan':
      return role === 'pemimpin' ? null : pose('stand', 'Siap!', 'Kamu sudah siap', 'Tekan bila kamu sudah siap di posisimu.');
    case 'penghormatan':
      return role === 'pembina' ? pose('salute', 'Balas hormat', 'Hormat dibalas', 'Balas penghormatan peserta upacara.') : pose('salute', 'Hormat!', 'Kamu memberi hormat', 'Beri hormat kepada Pembina Upacara.');
    case 'laporan':
      return role === 'pembina' ? pose('salute', 'Terima laporan', 'Laporan diterima', 'Terima laporan dari Pemimpin Upacara.') : null;
    case 'pengibaran':
      return role === 'pengibar' ? { type: 'pull', label: 'Tarik!', hint: 'Tekan saat lingkaran putih menyentuh tombol.' } : pose('salute', 'Hormat!', 'Kamu memberi hormat', 'Beri hormat kepada Bendera Merah Putih.');
    case 'mengheningkan_cipta':
      return pose('bow', 'Tundukkan kepala', 'Kamu mengheningkan cipta', 'Kenang jasa para pahlawan.');
    default: return null;
  }
}

/** Pose karakter. Manusia baru bergerak setelah menekan tombol; AI otomatis. act = aksi pemain itu di tahap ini (atau null). */
export function poseWithAction(stageKey, entry, i, act, humanPull) {
  const auto = poseFor(stageKey, entry.role, i);
  if (entry.ai) return humanPull && auto === 'hoist' ? 'salute' : auto; // ada pengibar manusia: AI tengah tidak ikut menarik
  const a = actionFor(stageKey, entry.role);
  if (!a) return auto;
  if (a.type === 'pull') return act?.pulling ? 'hoist' : 'stand';
  return act?.done ? a.pose : 'stand';
}

export const PULL_BEAT_MS = 1200, PULLS_NEEDED = 18; // tarikan tepat per pengibar untuk sampai puncak (30 dtk ≈ 25 ketukan)
/** Nilai satu tarikan: 1 = tepat irama, 0,5 = meleset. phase 0..1, ketukan di 0/1. */
export const pullValue = (phase) => (Math.min(phase, 1 - phase) <= 0.2 ? 1 : 0.5);
/** Tinggi bendera bila ditarik pemain. Tidak mendahului waktu, dan selalu dibantu sampai puncak menjelang tahap berakhir. */
export function pulledRaise(progress, pulls, pullers) {
  const help = progress < 0.8 ? progress * 0.35 : 0.28 + ((progress - 0.8) / 0.2) * 0.72;
  return Math.min(1, Math.max(help, Math.min(progress + 0.1, pulls / (PULLS_NEEDED * Math.max(1, pullers)))));
}

/** Teks protokol (narator) untuk tiap tahap. names = nama pemain per peran (kosong bila AI). */
export function narrationFor(stageKey, elapsedMs, names = {}, solved = false) {
  const by = (role, text) => (names[role] ? `${text}: ${names[role]}` : '');
  switch (stageKey) {
    case 'persiapan':
      if (elapsedMs < 3000) return ['Upacara bendera akan segera dimulai', 'Seluruh petugas dan peserta menuju tempat masing-masing'];
      if (elapsedMs < 6500) return ['Pemimpin Upacara memasuki lapangan upacara', by('pemimpin', 'Pemimpin Upacara')];
      return ['Pembina Upacara memasuki lapangan upacara', by('pembina', 'Pembina Upacara')];
    case 'menyiapkan_barisan': return ['Pemimpin Upacara menyiapkan barisan', by('pemimpin', 'Pemimpin Upacara')];
    case 'penghormatan': return ['Penghormatan umum kepada Pembina Upacara', 'Dipimpin oleh Pemimpin Upacara'];
    case 'laporan': return ['Laporan Pemimpin Upacara kepada Pembina Upacara', 'Upacara bendera siap dimulai'];
    case 'pengibaran': return ['Pengibaran Bendera Merah Putih', by('pengibar', 'Petugas pengibar') || 'Oleh petugas pengibar bendera'];
    case 'mengheningkan_cipta': return ['Mengheningkan cipta', 'Dipimpin oleh Pembina Upacara'];
    case 'pembacaan_teks': return ['Pembacaan Pembukaan Undang-Undang Dasar 1945', solved ? 'Susunan alinea sudah benar' : by('pembaca', 'Pembaca')];
    case 'penutupan': return ['Upacara bendera selesai', 'Barisan dibubarkan'];
    case 'selesai': return ['Upacara telah selesai', 'Terima kasih sudah mengikuti upacara'];
    default: return null;
  }
}
/** Tulisan tombol maju untuk pemberi aba-aba. */
export const commandLabel = (stageKey, solved) => ({ menyiapkan_barisan: 'Siap, gerak!', laporan: 'Laporan selesai' }[stageKey] ?? (stageKey === 'pembacaan_teks' && !solved ? 'Lewati' : 'Lanjut'));

/** Kode sesi dari link undangan (?kode=ABC123), atau null. */
export function inviteCode(search) {
  const c = (new URLSearchParams(search).get('kode') || '').trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(c) ? c : null;
}

/** Arah hadap per tahap; null = arah bawaan slot. */
export function yawFor(stageKey, role) {
  if (stageKey === 'pengibaran' && role !== 'pengibar') return Math.PI; // semua menghadap bendera
  if (role === 'pemimpin' && ['penghormatan', 'laporan', 'mengheningkan_cipta', 'pembacaan_teks'].includes(stageKey)) return Math.PI; // menghadap Pembina
  return null;
}

/** 0 = bendera di bawah, 1 = di puncak. */
export function flagRaise(stageKey, stageIdx, stages, progress) {
  const idx = stages.find((s) => s.key === 'pengibaran')?.idx ?? 4;
  if (stageIdx < idx) return 0;
  if (stageIdx === idx) return progress;
  return 1;
}

export const ERROR_TEXT = {
  NOT_AUTHENTICATED: 'Belum masuk. Muat ulang halaman.',
  INVALID_NAME: 'Nama harus 3–20 karakter: huruf, angka, garis bawah, spasi.',
  NAME_TAKEN: 'Nama itu sudah dipakai di sesi ini. Pilih nama lain.',
  SESSION_NOT_FOUND: 'Kode sesi tidak ditemukan atau sesi sudah ditutup.',
  SESSION_FULL: 'Sesi sudah penuh.',
  TOO_MANY_SESSIONS: 'Kamu sudah memiliki 3 sesi aktif.',
  ROLE_FULL: 'Peran itu sudah penuh / diambil pemain lain.',
  NOT_IN_LOBBY: 'Hanya bisa dilakukan saat di lobi.',
  FORBIDDEN: 'Kamu tidak punya izin untuk aksi ini.',
  NOT_MEMBER: 'Kamu bukan anggota sesi ini.',
  STALE: 'Perintah sudah usang (state sudah berubah). Coba lagi.',
  NOT_MANUAL: 'Tahap ini berjalan otomatis.',
  NOT_RUNNING: 'Upacara sedang tidak berjalan.',
  UNKNOWN_ROLE: 'Peran itu tidak dikenal. Database mungkin belum diperbarui.',
  CODE_GENERATION_FAILED: 'Gagal membuat kode sesi. Coba lagi.',
  NOT_READER: 'Hanya Pembaca UUD yang bisa menyusun alinea.',
  PUZZLE_NOT_ACTIVE: 'Susunan alinea sudah selesai atau belum dimulai.',
  BAD_ORDER: 'Susunan alinea tidak valid.',
  NOT_PAUSED: 'Upacara tidak sedang dijeda.',
};
export function errorMessage(e) {
  const m = String(e?.message || e || '');
  if (m.includes('MISSING_ROLES:')) {
    const roles = m.split('MISSING_ROLES:')[1].split(/[\s,]+/).filter(Boolean).map((r) => ROLE_LABELS[r] || r);
    return `Peran wajib belum terisi (atau pemainnya offline): ${roles.join(', ')}.`;
  }
  for (const k of Object.keys(ERROR_TEXT)) if (m.includes(k)) return ERROR_TEXT[k];
  if (/anonymous sign-ins are disabled/i.test(m)) return 'Login anonim belum diaktifkan di Supabase.';
  if (e?.status === 429 || /rate limit/i.test(m)) return 'Terlalu banyak pemain baru dari jaringan ini. Tunggu sebentar lalu coba lagi.';
  if (/Could not find the function|schema cache|PGRST202/i.test(m)) return 'Database belum diperbarui. Jalankan migrasi 0002 di Supabase.';
  if (/fetch|network|Failed/i.test(m)) return 'Tidak dapat terhubung ke server. Periksa internet / konfigurasi Supabase.';
  return 'Terjadi kesalahan: ' + m;
}

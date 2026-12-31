# Upacara Simulator

Simulasi upacara bendera sekolah Indonesia, multiplayer, langsung di browser desktop.
Developed by **Stargaze Interactives** · Created by **Harvey Jeremy**

Repo ini lanjutan dari `phase2.upacara-simulator`, yang dibiarkan utuh sebagai arsip.

## Yang baru dibanding Phase 2
- **Grafik baru:** karakter manusia berseragam, tekstur dan bayangan, langit dengan awan bergerak, pohon dan rumput tertiup angin, bendera kain. Tiga tingkat kualitas: Rendah, Sedang, Tinggi. Turun otomatis bila game terasa berat.
- **Minigame Pembukaan UUD 1945:** empat alinea diacak server, lalu diurutkan oleh **Pembaca UUD**. Bila peran itu kosong atau offline, pemain lain yang mengerjakan. Pemain lain melihat susunannya langsung.
- **Pose dan arah hadap** per tahap: hormat tangan kanan, menunduk saat mengheningkan cipta, menarik tali bendera, membaca naskah.
- **Pilihan karakter** putra/putri di lobi.
- **Main sendirian** tidak wajib jadi Pemimpin Upacara; perannya dijalankan AI dan pembuat sesi yang menekan "Lanjut".
- **Tanpa audio**, sesuai keputusan pemilik proyek (30 Des 2026).

## Bug Phase 2 yang diperbaiki
- Lobi macet bila Pemimpin menutup browser. Peran pemain yang offline lebih dari 90 detik kini bisa diambil.
- Layar tertinggal karena pembaruan yang datang saat data sedang dimuat terbuang.
- Tombol "Mulai" mati bila jam laptop salah.
- Klik di lobi hilang karena daftar terus dibangun ulang.
- "Sudah memiliki 3 sesi" walau sesi lama sudah kosong.
- Error saat upacara tidak terlihat; tidak ada tombol keluar; tidak ada pesan bila WebGL mati.
- Heartbeat pemain lain tidak lagi memicu muat ulang data.

## Setup database (Supabase)
1. Proyek baru: jalankan semua file di `supabase/migrations/` berurutan (`0001`, `0002`, `0003`) di **SQL Editor**.
   Proyek yang sudah dipakai Phase 2: cukup jalankan `0002` **satu kali**, lalu `0003`.
2. **Authentication → Sign In / Providers** → aktifkan **Anonymous Sign-Ins**.
3. **Authentication → Rate Limits** → naikkan batas *anonymous sign-ins* (bawaan 30 per jam per IP) bila satu kelas memakai Wi-Fi yang sama.

## Jalankan di komputer (Windows)
Butuh Node.js 20.19 atau lebih baru.
```bat
cd client
copy .env.example .env.local
rem isi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY di .env.local
npm install
npm run dev
```
Buka `http://localhost:5173` di dua browser atau profil berbeda. Dua tab di browser yang sama dianggap satu pemain.

## Deploy ke Vercel
**Root Directory: `client`**, framework Vite. Environment Variables: `VITE_SUPABASE_URL` dan `VITE_SUPABASE_PUBLISHABLE_KEY` (nama lama `VITE_SUPABASE_ANON_KEY` juga masih dibaca). Jangan pernah memasukkan *secret key* atau `service_role`.

## Tes
```bat
cd client
node --test src/ceremony/engine.test.mjs
cd ..\tests
npm install
npm test
npm run e2e
```
`npm run e2e` memainkan satu upacara penuh dengan tiga pemain di browser terpisah (butuh Google Chrome).

## Status uji (31 Desember 2026)
| Uji | Hasil |
|---|---|
| Logika klien | 10/10 lulus |
| SQL migrasi 0001–0003 (PGlite) | 18/18 lulus |
| Tiga pemain, lobi sampai selesai | 14/14 langkah lulus, **dengan server Supabase tiruan** |
| Build produksi | Sukses |
| Supabase sungguhan, dua identitas pemain di satu laptop | Lulus (30 Des) |
| Dua perangkat fisik berbeda | **Belum diuji** |
| Performa di Intel UHD 620 | Rendah ±51 fps, Sedang ±30 fps |

## Urutan upacara
Diatur di tabel `stages`; urutan sekarang hanya contoh, bukan prosedur resmi.

## Lisensi
Kode: MIT (lihat `LICENSE`). Sumber aset: lihat `CREDITS.md`.

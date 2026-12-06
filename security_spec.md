# Spesifikasi Keamanan Firestore — SAS ONLINE PAI SD NEGERI 003 BATAM KOTA

## 1. Invarian Data
1. Kunci jawaban (`exams/{examId}/answerKeys/{questionId}`) terpisah dari butir soal publik (`exams/{examId}/questions/{questionId}`) dan hanya dapat dibaca/ditulis oleh guru terautentikasi dan terverifikasi (`isTeacher()`).
2. Peserta tidak dapat mengakses ujian yang berstatus `draft` atau `ended` (`allow list` dan `allow get` memblokir status selain `active` bagi non-guru).
3. Satu peserta memiliki satu dokumen sesi deterministik (`{examId}__{classSlug}__{nameSlug}`). Pembuatan sesi hanya diizinkan saat ujian `active`, dengan `status == 'in_progress'`, `score == null`, dan `startedAt == request.time`.
4. Ketika sesi berstatus terminal atau terkunci (`submitted`, `timeout`, `kicked`, `ended_by_teacher`), peserta tidak dapat lagi mengubah jawaban maupun status sesi. Hanya guru (`isTeacher()`) yang dapat membuka kembali sesi yang dikeluarkan (`kicked` -> `in_progress`).
5. Daftar seluruh sesi (`allow list` pada `/sessions`) dan seluruh riwayat aktivitas (`allow read` pada `/sessions/{sessionId}/logs`) hanya dapat diakses oleh guru.

## 2. Dirty Dozen Payloads (Uji Penolakan)
1. **Peserta membaca kunci jawaban**: `GET /exams/exam1/answerKeys/q1` oleh anonim -> `PERMISSION_DENIED`.
2. **Peserta membuat atau mengubah soal**: `CREATE /exams/exam1/questions/q99` oleh anonim -> `PERMISSION_DENIED`.
3. **Peserta mengakses ujian berakhir**: `GET /exams/examEnded` oleh anonim -> `PERMISSION_DENIED`.
4. **Peserta mendaftar seluruh sesi peserta lain**: `LIST /sessions` oleh anonim -> `PERMISSION_DENIED`.
5. **Peserta mengubah nilai sendiri (Shadow Update)**: `UPDATE /sessions/s1` dengan `{ score: 100 }` -> `PERMISSION_DENIED`.
6. **Peserta membuka kunci sendiri setelah dikeluarkan**: `UPDATE /sessions/s1` (saat `existing.status == 'kicked'`) dengan `{ status: 'in_progress' }` -> `PERMISSION_DENIED`.
7. **Peserta mengubah jawaban setelah dikumpulkan**: `UPDATE /sessions/s1` (saat `existing.status == 'submitted'`) dengan `{ answers: { q1: ['B'] } }` -> `PERMISSION_DENIED`.
8. **Peserta membajak sesi peserta lain tanpa `studentSecret` yang cocok**: `UPDATE /sessions/s1` dengan `studentSecret` salah -> `PERMISSION_DENIED`.
9. **Pemalsuan waktu server (`startedAt` / `submittedAt`)**: `CREATE /sessions/s1` dengan `startedAt` lampau -> `PERMISSION_DENIED`.
10. **Injeksi ID dokumen melebihi batas atau karakter ilegal**: `CREATE /sessions/invalid$id...` -> `PERMISSION_DENIED`.
11. **Guru tidak terverifikasi email mencoba klaim admin via email spoofing**: `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
12. **Peserta menghapus atau mengubah log aktivitas**: `DELETE /sessions/s1/logs/l1` -> `PERMISSION_DENIED`.

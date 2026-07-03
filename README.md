# Nalar

Nalar adalah aplikasi web berbasis **RAG (Retrieval-Augmented Generation)** untuk membaca, mengindeks, dan mengobrol (chat) dengan dokumen (PDF/TXT). Pengguna mengunggah dokumen, sistem mengekstrak dan mengindeks isinya, lalu pengguna dapat bertanya jawab seputar isi dokumen tersebut secara natural, lengkap dengan sitasi sumber dan riwayat percakapan per sesi.

## Fitur Utama

- Upload dokumen PDF/TXT, termasuk PDF hasil scan (image-only) berkat analisis gambar otomatis.
- Ringkasan eksekutif otomatis setiap dokumen yang diunggah.
- Ekstraksi entitas otomatis: penulis, organisasi, tanggal, lokasi, dan konsep utama dari dokumen.
- Chat interaktif (streaming jawaban token-per-token) dengan konteks dari dokumen yang relevan.
- Isolasi dokumen per sesi/notebook, sehingga tiap sesi hanya "melihat" dokumennya sendiri.
- Knowledge Log — riwayat tanya-jawab dan ringkasan dokumen yang bisa ditinjau kembali.
- Viewer PDF bawaan untuk membaca dokumen langsung di aplikasi.

## Alur Kerja Sistem

### 1. Upload & Indexing Dokumen

```
Upload file (PDF/TXT)
      │
      ▼
Ekstraksi teks per halaman
      │
      ├─▶ Jika PDF berisi gambar/grafik/tabel → gambar diekstrak lalu
      │    dideskripsikan oleh sebuah API Vision-Language Model (VLM),
      │    hasil deskripsinya digabung ke teks dokumen
      │
      ▼
Ekstraksi entitas (penulis, organisasi, tanggal, topik utama)
menggunakan sebuah API model bahasa (LLM)
      │
      ▼
Teks dokumen dipecah menjadi potongan-potongan kecil (chunking)
      │
      ▼
Setiap potongan diubah menjadi vektor numerik (embedding)
lewat sebuah API embedding, lalu disimpan ke vector database lokal
      │
      ▼
Ringkasan eksekutif dibuat oleh sebuah API model bahasa (generative)
      │
      ▼
Metadata dokumen (nama, ukuran, ringkasan, entitas) disimpan ke database,
dan otomatis dicatat ke Knowledge Log
```

### 2. Chat / Tanya Jawab

```
Pertanyaan pengguna
      │
      ▼
Query diperluas (ditambah sinonim & entitas terkait) oleh
sebuah API model bahasa yang ringan & cepat → hasil pencarian lebih akurat
      │
      ▼
Query diubah menjadi vektor lewat API embedding, lalu dicari
kemiripannya di vector database (pencarian semantik)
      │
      ▼
Kandidat hasil pencarian semantik digabung dan diberi ranking ulang
bersama hasil pencarian berbasis kata kunci (keyword search),
menggunakan teknik Reciprocal Rank Fusion (RRF) — dijalankan lokal,
tanpa API eksternal
      │
      ▼
Potongan teks paling relevan + riwayat percakapan dikirim sebagai
konteks ke sebuah API model bahasa (generative) untuk menyusun jawaban
      │
      ▼
Jawaban di-stream ke antarmuka pengguna kata per kata, lengkap dengan
sumber kutipan (sources), lalu disimpan ke riwayat chat & Knowledge Log
```

## Peran Setiap API & Model

Sistem ini murni menggunakan layanan berbasis **API** (tanpa menjalankan model AI secara lokal). Berikut peran masing-masing dalam pipeline, tanpa menyebut penyedia layanan secara spesifik:

| Komponen | Jenis Layanan | Fungsi |
|---|---|---|
| **Model bahasa — ringan & cepat** | API LLM (small/fast model) | Memperluas (enhance) query pengguna dengan sinonim dan entitas terkait sebelum pencarian, agar hasil retrieval lebih relevan. |
| **Model bahasa — besar & akurat** | API LLM (large model) | Mengekstrak entitas terstruktur dari dokumen: penulis, nama orang, organisasi, tanggal, lokasi, dan konsep utama, dalam format JSON. |
| **Model visi-bahasa (VLM)** | API multimodal (vision) | Menganalisis gambar, grafik, diagram, dan tabel yang diekstrak dari PDF, lalu mendeskripsikannya dalam teks agar bisa ikut diindeks dan dicari. |
| **Model bahasa — generatif** | API LLM (generative, streaming) | Menghasilkan ringkasan eksekutif dokumen, dan menyusun jawaban chat berbasis konteks dokumen (dengan dukungan streaming & riwayat percakapan). |
| **API Embedding** | API embedding multibahasa | Mengubah potongan teks dokumen maupun query pengguna menjadi representasi vektor numerik untuk pencarian semantik (mendukung konteks panjang & banyak bahasa). |
| **Vector Database** | Database vektor (berjalan lokal, persisten) | Menyimpan seluruh embedding dokumen dan melakukan pencarian kemiripan (cosine similarity) saat proses retrieval. |
| **Keyword Search (BM25)** | Library lokal (bukan API) | Melakukan pencarian berbasis kecocokan kata kunci sebagai pelengkap pencarian semantik, digabung lewat Reciprocal Rank Fusion (RRF) agar hasil retrieval lebih presisi. |
| **Database Cloud (NoSQL)** | API database terkelola | Menyimpan data persisten aplikasi: metadata dokumen, riwayat pesan chat per sesi, dan Knowledge Log. |

> Kredensial/API key untuk setiap layanan di atas dikonfigurasi lewat file `.env` (lihat `.env.example` atau bagian **Konfigurasi** di bawah) dan tidak disertakan dalam repository ini.

## Arsitektur Retrieval (RAG)

Sistem menggabungkan dua strategi pencarian sekaligus (*hybrid search*):

1. **Pencarian semantik (vector search)** — memahami makna pertanyaan, bukan hanya kata yang cocok persis.
2. **Pencarian berbasis kata kunci (BM25)** — menangkap kecocokan istilah teknis/kata kunci spesifik yang mungkin terlewat oleh pencarian semantik.

Kedua hasil ini digabung dan diberi ranking ulang menggunakan **Reciprocal Rank Fusion (RRF)** sehingga potongan dokumen yang benar-benar relevan lebih mungkin muncul di urutan atas sebelum dikirim ke model bahasa untuk dijadikan jawaban.

## Tech Stack

- **Backend**: Flask (Python)
- **PDF/Text Processing**: pdfplumber, PyMuPDF
- **Text Chunking**: LangChain Text Splitters
- **Vector Store**: ChromaDB (persistent, lokal)
- **Keyword Ranking**: rank_bm25
- **Database**: MongoDB-compatible cloud database (via `pymongo`)
- **Frontend**: HTML, CSS, JavaScript (vanilla)

## Struktur Proyek

```
docu-mind/
├── app.py               # Flask routes & API endpoints
├── rag_engine.py         # Pipeline RAG: embedding, retrieval, generation
├── pdf_processor.py       # Ekstraksi teks & gambar dari PDF/TXT
├── db.py                  # Layer akses database (dokumen, pesan, log)
├── knowledge_log.py       # Helper Knowledge Log
├── static/                 # CSS & JS frontend
├── templates/               # Halaman HTML (home, chat, knowledge log)
└── data/
    ├── uploads/               # File dokumen yang diunggah (tidak di-commit)
    ├── chroma/                # Vector database lokal (tidak di-commit)
    └── faiss_index/           # (tidak di-commit)
```

## Konfigurasi

Salin `.env.example` menjadi `.env`, lalu isi setiap variabel dengan API key/kredensial dari masing-masing layanan yang dipakai (lihat tabel **Peran Setiap API & Model** di atas untuk fungsi masing-masing). File `.env` tidak boleh di-commit ke repository.

## Menjalankan Secara Lokal

```bash
python -m venv .venv
.venv\Scripts\activate        # Windows
pip install -r requirements.txt

copy .env.example .env
# lalu isi .env dengan API key/kredensial masing-masing

python app.py
```

Aplikasi akan berjalan di `http://localhost:5000`.

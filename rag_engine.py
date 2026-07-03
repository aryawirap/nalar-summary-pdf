"""
Nalar RAG Engine — Hybrid Pipeline
  Groq LLaMA → pra-pemrosesan (query enhancement + entity extraction)
  ChromaDB   → vector storage & retrieval (persistent, metadata-aware)
  BM25       → keyword re-ranking (Reciprocal Rank Fusion)
  Gemini     → generasi teks + VLM (gambar)
"""

import os
import json

import chromadb
import numpy as np
from groq import Groq
from openai import OpenAI
from rank_bm25 import BM25Okapi
from langchain_text_splitters import RecursiveCharacterTextSplitter

EMBED_MODEL   = "jina-embeddings-v3"         # Jina AI API — multilingual, 8192 token context
GROQ_FAST     = "llama-3.1-8b-instant"       # query enhancement — cepat
GROQ_SMART    = "llama-3.3-70b-versatile"    # entity extraction — akurat
GEMINI_GEN    = "gemini-3.5-flash"           # text generation
GEMINI_VISION = "gemini-3.5-flash"           # VLM
# Gemini 2.5 diam-diam memakai sebagian max_tokens untuk "thinking" internal,
# menyisakan sedikit/tanpa token untuk jawaban → matikan agar output tidak terpotong.
# Endpoint OpenAI-compat Google mensyaratkan field google-spesifik dibungkus
# dalam key literal "extra_body" di dalam body request (bukan cuma param SDK).
GEMINI_EXTRA_BODY = {"extra_body": {"google": {"thinking_config": {"thinking_budget": 0}}}}
CHROMA_DIR    = os.path.join("data", "chroma")
CHROMA_COLLECTION = "nalar_docs_jina_v3"     # collection untuk Jina embeddings
RRF_K         = 60                            # konstanta Reciprocal Rank Fusion
HISTORY_TURNS = 5                             # jumlah turn percakapan yang diingat (5 = 10 pesan)
EMBED_DIM     = 1024                          # dimensi jina-embeddings-v3


class RAGEngine:
    def __init__(self):
        print("[RAG] Initializing with Gemini + Jina Embeddings API…")
        self.splitter = RecursiveCharacterTextSplitter(
            chunk_size=1000,
            chunk_overlap=150,
            separators=["\n\n", "\n", ". ", " ", ""],
        )
        self.groq   = Groq(api_key=os.getenv("GROQ_API_KEY"))
        self.gemini = OpenAI(
            api_key=os.getenv("GEMINI_API_KEY"),
            base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        )
        self.jina   = OpenAI(
            api_key=os.getenv("JINA_API_KEY"),
            base_url="https://api.jina.ai/v1",
        )

        # ChromaDB persistent storage
        os.makedirs(CHROMA_DIR, exist_ok=True)
        self.chroma = chromadb.PersistentClient(path=CHROMA_DIR)
        self.col = self.chroma.get_or_create_collection(
            name=CHROMA_COLLECTION,
            metadata={"hnsw:space": "cosine", "hnsw:construction_ef": 100, "dimension": EMBED_DIM},
        )
        print("[RAG] Ready.")

    def _embed(self, texts: list[str]) -> np.ndarray:
        texts = [t.replace("\n", " ") for t in texts]
        resp = self.jina.embeddings.create(model=EMBED_MODEL, input=texts)
        vectors = [item.embedding for item in resp.data]
        return np.array(vectors, dtype=np.float32)

    # ══════════════════════════════════════════════════════════════════════════
    #  PRÉ-PEMROSESAN — Groq
    # ══════════════════════════════════════════════════════════════════════════

    def enhance_query(self, query: str) -> str:
        """Groq LLaMA-8B: perluas query dengan sinonim & entitas → retrieval lebih baik."""
        try:
            resp = self.groq.chat.completions.create(
                model=GROQ_FAST,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Kamu adalah mesin retrieval. Ekspansikan pertanyaan berikut "
                            "dengan sinonim, entitas terkait, dan kata kunci yang relevan "
                            "agar pencarian vektor lebih akurat. "
                            "Kembalikan HANYA satu kalimat singkat tanpa penjelasan."
                        ),
                    },
                    {"role": "user", "content": query},
                ],
                temperature=0.1,
                max_tokens=120,
            )
            return f"{query} {resp.choices[0].message.content.strip()}"
        except Exception:
            return query

    def extract_entities(self, text: str) -> dict:
        """Groq LLaMA-70B: ekstraksi entitas bernama & konsep utama dari dokumen."""
        try:
            resp = self.groq.chat.completions.create(
                model=GROQ_SMART,
                messages=[
                    {
                        "role": "system",
                        "content": (
                            "Kamu adalah sistem ekstraksi entitas untuk dokumen akademik dan umum. "
                            "Ekstrak dari teks berikut dan kembalikan JSON dengan key:\n"
                            "- penulis: nama penulis/author dokumen (dari baris pertama/halaman pertama, biasanya tercantum di bawah judul)\n"
                            "- nama_orang: semua nama orang yang disebutkan dalam teks\n"
                            "- organisasi: institusi, universitas, perusahaan, afiliasi\n"
                            "- tanggal: tahun terbit atau tanggal yang disebutkan\n"
                            "- lokasi: kota, negara, tempat\n"
                            "- konsep_utama: topik dan konsep teknis utama (maks 10 item)\n"
                            "Kembalikan array kosong jika tidak ditemukan. Jangan tambahkan penjelasan."
                        ),
                    },
                    {"role": "user", "content": text[:6000]},
                ],
                temperature=0.1,
                max_tokens=800,
                response_format={"type": "json_object"},
            )
            return json.loads(resp.choices[0].message.content)
        except Exception:
            return {}

    # ══════════════════════════════════════════════════════════════════════════
    #  VLM — Gemini Vision
    # ══════════════════════════════════════════════════════════════════════════

    def describe_image(self, image_b64: str, mime: str = "image/png") -> str:
        """Gemini VLM: deskripsikan gambar/grafik/tabel dari PDF."""
        try:
            resp = self.gemini.chat.completions.create(
                model=GEMINI_VISION,
                messages=[{
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": (
                                "Deskripsikan isi gambar, grafik, diagram, atau tabel ini "
                                "secara lengkap dalam Bahasa Indonesia. "
                                "Sebutkan semua data penting, label, angka, dan informasi yang terlihat."
                            ),
                        },
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": f"data:{mime};base64,{image_b64}",
                                "detail": "high",
                            },
                        },
                    ],
                }],
                max_tokens=600,
                extra_body=GEMINI_EXTRA_BODY,
            )
            return resp.choices[0].message.content.strip()
        except Exception:
            return ""

    # ══════════════════════════════════════════════════════════════════════════
    #  INDEXING — ChromaDB
    # ══════════════════════════════════════════════════════════════════════════

    def index_document(self, doc_id: str, text: str) -> int:
        chunks = self.splitter.split_text(text)
        if not chunks:
            return 0
        embeddings = self._embed(chunks)
        self.col.add(
            ids=[f"{doc_id}__{i}" for i in range(len(chunks))],
            embeddings=embeddings.tolist(),
            documents=chunks,
            metadatas=[{"doc_id": doc_id, "chunk_idx": i} for i in range(len(chunks))],
        )
        return len(chunks)

    # ══════════════════════════════════════════════════════════════════════════
    #  RETRIEVAL — ChromaDB vector + BM25 keyword re-ranking (RRF)
    # ══════════════════════════════════════════════════════════════════════════

    def search(
        self,
        query: str,
        doc_id: str | None = None,
        allowed_doc_ids: list[str] | None = None,
        k: int = 5,
        include_meta: bool = False,
    ) -> list[str] | list[dict]:
        if self.col.count() == 0:
            return []

        # Groq memperluas query sebelum embedding
        enhanced = self.enhance_query(query)
        q_vec = self._embed([enhanced])

        # ChromaDB where filter untuk session isolation
        where: dict | None = None
        if doc_id:
            where = {"doc_id": doc_id}
        elif allowed_doc_ids is not None:
            if len(allowed_doc_ids) == 0:
                return []
            where = (
                {"doc_id": allowed_doc_ids[0]}
                if len(allowed_doc_ids) == 1
                else {"doc_id": {"$in": allowed_doc_ids}}
            )

        # Ambil kandidat lebih banyak untuk re-ranking
        n_candidates = min(20, self.col.count())
        try:
            results = self.col.query(
                query_embeddings=q_vec.tolist(),
                n_results=n_candidates,
                where=where,
                include=["documents", "metadatas"],
            )
        except Exception:
            return []

        candidates: list[str] = results["documents"][0]
        metas: list[dict]     = results["metadatas"][0]
        if not candidates:
            return []

        meta_map = dict(zip(candidates, metas))

        if len(candidates) <= k:
            ranked = candidates
        else:
            # ── BM25 re-ranking ────────────────────────────────────────────
            tokenized_corpus = [c.lower().split() for c in candidates]
            bm25 = BM25Okapi(tokenized_corpus)
            bm25_scores = bm25.get_scores(query.lower().split())

            vector_rank = {chunk: i for i, chunk in enumerate(candidates)}
            bm25_order  = sorted(range(len(candidates)), key=lambda i: -bm25_scores[i])
            bm25_rank   = {candidates[i]: rank for rank, i in enumerate(bm25_order)}

            rrf: dict[str, float] = {
                chunk: 1 / (RRF_K + vector_rank[chunk]) + 1 / (RRF_K + bm25_rank[chunk])
                for chunk in candidates
            }
            ranked = sorted(candidates, key=lambda c: -rrf[c])[:k]

        if include_meta:
            return [
                {"text": c, "doc_id": meta_map.get(c, {}).get("doc_id", "")}
                for c in ranked
            ]
        return ranked

    # ══════════════════════════════════════════════════════════════════════════
    #  GENERATION — Gemini
    # ══════════════════════════════════════════════════════════════════════════

    def generate_answer(self, query: str, context_chunks: list[str], history: list[dict] | None = None) -> str:
        context = "\n\n---\n\n".join(context_chunks)
        messages = [{"role": "system", "content": self._system_prompt()}]
        for msg in (history or []):
            role = "assistant" if msg["role"] == "ai" else "user"
            messages.append({"role": role, "content": msg["content"]})
        messages.append({"role": "user", "content": f"Konteks:\n{context}\n\nPertanyaan: {query}"})
        resp = self.gemini.chat.completions.create(
            model=GEMINI_GEN,
            messages=messages,
            temperature=0.3,
            max_tokens=1024,
            extra_body=GEMINI_EXTRA_BODY,
        )
        return resp.choices[0].message.content

    def generate_summary(self, text: str) -> str:
        resp = self.gemini.chat.completions.create(
            model=GEMINI_GEN,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Buat ringkasan eksekutif singkat (3–4 kalimat) dari dokumen "
                        "berikut dalam Bahasa Indonesia. Fokus pada poin-poin utama."
                    ),
                },
                {"role": "user", "content": text[:4000]},
            ],
            temperature=0.3,
            max_tokens=300,
            extra_body=GEMINI_EXTRA_BODY,
        )
        return resp.choices[0].message.content

    def stream_answer(self, query: str, context_chunks: list[str], history: list[dict] | None = None):
        context = "\n\n---\n\n".join(context_chunks)
        messages = [{"role": "system", "content": self._system_prompt(streaming=True)}]
        for msg in (history or []):
            role = "assistant" if msg["role"] == "ai" else "user"
            messages.append({"role": role, "content": msg["content"]})
        messages.append({"role": "user", "content": f"Konteks:\n{context}\n\nPertanyaan: {query}"})
        stream = self.gemini.chat.completions.create(
            model=GEMINI_GEN,
            messages=messages,
            temperature=0.3,
            max_tokens=1024,
            stream=True,
            extra_body=GEMINI_EXTRA_BODY,
        )
        for chunk in stream:
            delta = chunk.choices[0].delta.content
            if delta:
                yield delta

    def _system_prompt(self, streaming: bool = False) -> str:
        base = (
            "Anda adalah asisten AI Nalar yang membantu menganalisis dokumen.\n"
            "Jawab pertanyaan hanya berdasarkan konteks yang diberikan.\n"
            "Jika informasi tidak ada dalam dokumen, sampaikan dengan jelas.\n"
            "Gunakan Bahasa Indonesia yang baik dan terstruktur."
        )
        if streaming:
            base += (
                "\nFormat jawaban dengan markdown: "
                "heading (##), bold (**), bullet list (-), tabel, atau blockquote jika sesuai."
            )
        return base

    # ── Deletion ──────────────────────────────────────────────────────────────
    def delete_document(self, doc_id: str) -> None:
        try:
            self.col.delete(where={"doc_id": doc_id})
        except Exception:
            pass

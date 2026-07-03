import os
import uuid
from datetime import datetime

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, redirect
from werkzeug.utils import secure_filename

load_dotenv()

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB

UPLOAD_DIR = os.path.join("data", "uploads")
ALLOWED_EXT = {"pdf", "txt"}
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs("data", exist_ok=True)

_rag = None


def get_rag():
    global _rag
    if _rag is None:
        from rag_engine import RAGEngine
        _rag = RAGEngine()
    return _rag


def allowed(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXT


# ── Pages ─────────────────────────────────────────────────────────────────────

@app.route("/")
def home():
    return render_template("home.html")


@app.route("/knowledge-log")
def knowledge_log_page():
    return render_template("knowledge_log.html")


@app.route("/chat")
def chat():
    session_id = request.args.get("session")
    if not session_id:
        return redirect(f"/chat?session={uuid.uuid4().hex[:12]}")
    return render_template("chat.html")


# ── API: documents ─────────────────────────────────────────────────────────────

@app.route("/api/documents", methods=["GET"])
def api_documents():
    from db import db_get_documents
    return jsonify(db_get_documents(request.args.get("session_id")))


@app.route("/api/upload", methods=["POST"])
def api_upload():
    from db import db_save_document
    if "file" not in request.files:
        return jsonify({"error": "Tidak ada file yang dikirim."}), 400

    file = request.files["file"]
    if not file.filename:
        return jsonify({"error": "Nama file kosong."}), 400
    if not allowed(file.filename):
        return jsonify({"error": "Format tidak didukung. Gunakan PDF atau TXT."}), 400

    session_id = request.form.get("session_id")
    doc_id = uuid.uuid4().hex[:8]
    filename = secure_filename(file.filename)
    file_path = os.path.join(UPLOAD_DIR, f"{doc_id}_{filename}")

    # Simpan file ke disk terlebih dahulu sebelum proses apapun
    file.save(file_path)

    # Baru mulai proses setelah file tersimpan
    try:
        from pdf_processor import extract_text, extract_pdf_images
        text = extract_text(file_path, filename)
    except Exception as exc:
        os.remove(file_path)
        return jsonify({"error": f"Gagal membaca file: {exc}"}), 500

    rag = get_rag()

    # --- VLM: deskripsikan gambar dalam PDF dengan GPT-4o-mini Vision --------
    # Dijalankan sebelum cek teks kosong agar PDF scanned (image-only) tetap bisa diproses
    image_descriptions: list[str] = []
    is_pdf = filename.lower().endswith(".pdf")
    if is_pdf:
        try:
            images = extract_pdf_images(file_path, max_images=5)
            for img in images:
                desc = rag.describe_image(img["b64"], img["mime"])
                if desc:
                    image_descriptions.append(f"[Gambar halaman {img['page']}]: {desc}")
        except Exception:
            import traceback; traceback.print_exc()

    full_text = text
    if image_descriptions:
        sep = "\n\n" if text.strip() else ""
        full_text = text + sep + "\n\n".join(image_descriptions)

    if not full_text.strip():
        os.remove(file_path)
        return jsonify({"error": "Dokumen tidak memiliki konten yang dapat dibaca (teks maupun gambar)."}), 400

    # --- Entity extraction SEBELUM indexing (Groq LLaMA-70B) ----------------
    entities: dict = {}
    try:
        entities = rag.extract_entities(full_text)
    except Exception:
        import traceback; traceback.print_exc()

    # --- Bangun metadata header agar penulis/entitas mudah ditemukan ---------
    def _as_list(val) -> list:
        if isinstance(val, list):
            return [str(v) for v in val if v]
        if isinstance(val, str) and val.strip():
            return [val.strip()]
        return []

    meta_lines = [f"Nama File: {filename}"]
    penulis    = _as_list(entities.get("penulis"))
    nama_orang = _as_list(entities.get("nama_orang"))
    all_authors = list(dict.fromkeys(penulis + nama_orang))
    if all_authors:
        meta_lines.append(f"Penulis / Author: {', '.join(all_authors)}")
    if _as_list(entities.get("organisasi")):
        meta_lines.append(f"Institusi / Organisasi: {', '.join(_as_list(entities['organisasi']))}")
    if _as_list(entities.get("tanggal")):
        meta_lines.append(f"Tahun / Tanggal: {', '.join(_as_list(entities['tanggal']))}")
    if _as_list(entities.get("konsep_utama")):
        meta_lines.append(f"Konsep Utama / Topik: {', '.join(_as_list(entities['konsep_utama']))}")

    metadata_header = "=== METADATA DOKUMEN ===\n" + "\n".join(meta_lines) + "\n========================"
    # metadata_header diindex bersama teks agar pertanyaan tentang penulis/institusi/topik bisa dijawab
    indexed_text = metadata_header + "\n\n" + full_text

    try:
        chunk_count = rag.index_document(doc_id, indexed_text)
    except Exception as exc:
        os.remove(file_path)
        import traceback; traceback.print_exc()
        return jsonify({"error": f"Gagal mengindeks dokumen: {exc}"}), 500

    # --- Summary (Gemini) -----------------------------------------------------
    summary = None
    try:
        summary = rag.generate_summary(full_text)
    except Exception:
        import traceback; traceback.print_exc()

    doc_meta = {
        "id": doc_id,
        "session_id": session_id,
        "name": filename,
        "size": os.path.getsize(file_path),
        "chunk_count": chunk_count,
        "summary": summary,
        "entities": entities,
        "image_count": len(image_descriptions),
        "uploaded_at": datetime.now().isoformat(),
        "file_path": file_path,
    }
    db_save_document(doc_meta)

    # --- Auto-log metadata dokumen ke Knowledge Log (Saran 2) ----------------
    from db import db_save_log
    log_parts = [f"Dokumen **{filename}** berhasil diindeks ({chunk_count} bagian)."]
    if summary:
        log_parts.append(f"\n\n**Ringkasan:**\n{summary}")
    if all_authors:
        log_parts.append(f"\n\n**Penulis:** {', '.join(all_authors)}")
    org_list = _as_list(entities.get("organisasi"))
    if org_list:
        log_parts.append(f"\n**Institusi:** {', '.join(org_list)}")
    konsep_list = _as_list(entities.get("konsep_utama"))
    if konsep_list:
        log_parts.append(f"\n**Topik Utama:** {', '.join(konsep_list[:6])}")
    if image_descriptions:
        log_parts.append(f"\n**Gambar dianalisis:** {len(image_descriptions)} gambar")
    db_save_log(
        question=filename,
        answer="".join(log_parts),
        doc_id=doc_id,
        session_id=session_id,
        log_type="document",
    )

    return jsonify(doc_meta), 201


@app.route("/api/documents/<doc_id>", methods=["DELETE"])
def api_delete_document(doc_id):
    from db import db_get_document, db_delete_document
    doc = db_get_document(doc_id)
    if not doc:
        return jsonify({"error": "Dokumen tidak ditemukan."}), 404

    fp = doc.get("file_path", "")
    if fp and os.path.exists(fp):
        try:
            os.remove(fp)
        except OSError:
            pass

    try:
        get_rag().delete_document(doc_id)
    except Exception:
        pass

    db_delete_document(doc_id)
    return jsonify({"message": "Dokumen berhasil dihapus."})


# ── API: chat messages history ────────────────────────────────────────────────

@app.route("/api/sessions/<session_id>/messages", methods=["GET"])
def api_session_messages(session_id):
    from db import db_get_messages
    return jsonify(db_get_messages(session_id))


# ── API: streaming chat ───────────────────────────────────────────────────────

@app.route("/api/chat/stream", methods=["POST"])
def api_chat_stream():
    from db import db_get_documents, db_get_messages, db_save_message, db_save_log
    from rag_engine import HISTORY_TURNS
    body = request.get_json(silent=True) or {}
    query = body.get("query", "").strip()
    doc_id = body.get("doc_id") or None
    session_id = body.get("session_id") or None

    if not query:
        return jsonify({"error": "Query tidak boleh kosong."}), 400

    if session_id:
        allowed_ids = [d["id"] for d in db_get_documents(session_id)]
    else:
        allowed_ids = None

    try:
        rag = get_rag()
        raw = rag.search(query, doc_id=doc_id, allowed_doc_ids=allowed_ids, k=5, include_meta=True)
    except Exception as exc:
        return jsonify({"error": f"Pencarian gagal: {exc}"}), 500

    if not raw:
        msg = ("Tidak ada dokumen di notebook ini. Upload dokumen terlebih dahulu."
               if session_id else "Tidak ada dokumen yang diindeks.")
        return jsonify({"error": msg}), 404

    chunks      = [r["text"] for r in raw]
    chunk_dids  = [r["doc_id"] for r in raw]

    # Bangun sources dengan nama dokumen (Saran 1 partial)
    doc_map = {d["id"]: d["name"] for d in db_get_documents(session_id)} if session_id else {}
    seen_keys: set[str] = set()
    sources: list[dict] = []
    for text, did in zip(chunks[:3], chunk_dids[:3]):
        key = text[:80]
        if key in seen_keys:
            continue
        seen_keys.add(key)
        sources.append({
            "text":   text[:120].rstrip() + "…",
            "doc":    doc_map.get(did, "Dokumen"),
            "doc_id": did,
        })

    # Ambil history SEBELUM save pesan user, agar history tidak include pesan saat ini
    history: list[dict] = []
    if session_id:
        all_msgs = db_get_messages(session_id)
        history = all_msgs[-(HISTORY_TURNS * 2):]

    # Save user message immediately
    if session_id:
        db_save_message(session_id, "user", query)

    def generate():
        import json as _json
        full_answer = ""
        try:
            for token in get_rag().stream_answer(query, chunks, history=history):
                full_answer += token
                yield f"data: {_json.dumps({'token': token}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {_json.dumps({'error': str(exc)})}\n\n"
            return

        # Save AI message and log (Saran 4: simpan chunks untuk debugging)
        if session_id:
            db_save_message(session_id, "ai", full_answer, sources=sources)
        db_save_log(query, full_answer, doc_id=doc_id, session_id=session_id, chunks=chunks)

        yield f"data: {_json.dumps({'done': True, 'sources': sources, 'chunks': chunks}, ensure_ascii=False)}\n\n"

    from flask import Response
    return Response(
        generate(),
        content_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ── API: serve document file (untuk PDF viewer) ──────────────────────────────

@app.route("/api/documents/<doc_id>/file")
def api_document_file(doc_id):
    from db import db_get_document
    from flask import send_file
    doc = db_get_document(doc_id)
    if not doc:
        return jsonify({"error": "Dokumen tidak ditemukan."}), 404
    fp = doc.get("file_path", "")
    if not fp or not os.path.exists(fp):
        return jsonify({"error": "File tidak tersedia di server."}), 404
    mime = "application/pdf" if fp.lower().endswith(".pdf") else "text/plain; charset=utf-8"
    return send_file(fp, mimetype=mime)


# ── API: knowledge log ────────────────────────────────────────────────────────

@app.route("/api/log", methods=["GET"])
def api_log():
    from db import db_get_log
    return jsonify(db_get_log(request.args.get("session_id")))


@app.route("/api/log", methods=["DELETE"])
def api_log_delete():
    from db import db_delete_log
    db_delete_log(request.args.get("session_id"))
    return jsonify({"message": "Log dihapus."})


@app.route("/api/log/<log_id>", methods=["DELETE"])
def api_log_delete_entry(log_id):
    from db import db_delete_log_entry
    db_delete_log_entry(log_id)
    return jsonify({"message": "Entri log dihapus."})


# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    app.run(debug=True, port=5000)


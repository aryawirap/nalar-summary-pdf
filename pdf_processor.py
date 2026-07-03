import os
import base64
import pdfplumber


def extract_text(file_path: str, filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    if ext == ".pdf":
        return _extract_pdf(file_path)
    elif ext == ".txt":
        return _extract_txt(file_path)
    raise ValueError(f"Format tidak didukung: {ext}. Gunakan PDF atau TXT.")


def _extract_pdf(file_path: str) -> str:
    text_parts = []
    with pdfplumber.open(file_path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text()
            if page_text:
                text_parts.append(page_text)
    return "\n".join(text_parts).strip()


def _extract_txt(file_path: str) -> str:
    with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
        return f.read().strip()


def extract_pdf_images(file_path: str, max_images: int = 5) -> list[dict]:
    """
    Ekstrak gambar dari PDF menggunakan PyMuPDF.
    Mengembalikan list of {b64, mime, page} — max_images gambar paling besar.
    """
    try:
        import fitz  # PyMuPDF
    except ImportError:
        return []

    results: list[dict] = []
    try:
        doc = fitz.open(file_path)
        candidates: list[dict] = []

        for page_num in range(len(doc)):
            page = doc[page_num]
            image_list = page.get_images(full=True)
            for img_info in image_list:
                xref = img_info[0]
                try:
                    base_img = doc.extract_image(xref)
                    width  = base_img.get("width", 0)
                    height = base_img.get("height", 0)
                    if width < 50 or height < 50:
                        continue  # skip icon/bullet kecil
                    candidates.append({
                        "data":  base_img["image"],
                        "ext":   base_img["ext"],
                        "page":  page_num + 1,
                        "size":  width * height,
                    })
                except Exception:
                    continue

        doc.close()

        # Ambil gambar terbesar (paling informatif) hingga max_images
        candidates.sort(key=lambda x: -x["size"])
        for c in candidates[:max_images]:
            mime = f"image/{c['ext']}" if c["ext"] != "jpg" else "image/jpeg"
            results.append({
                "b64":  base64.b64encode(c["data"]).decode("utf-8"),
                "mime": mime,
                "page": c["page"],
            })
    except Exception:
        pass  # jangan gagalkan upload jika ekstraksi gambar error

    return results

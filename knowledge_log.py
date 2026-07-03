import json
import os
from datetime import datetime

LOG_FILE = os.path.join("data", "knowledge_log.json")


def load_log() -> list:
    if not os.path.exists(LOG_FILE):
        return []
    with open(LOG_FILE, "r", encoding="utf-8") as f:
        try:
            return json.load(f)
        except json.JSONDecodeError:
            return []


def save_entry(question: str, answer: str, doc_id: str | None = None, session_id: str | None = None) -> dict:
    log = load_log()
    entry = {
        "id": len(log) + 1,
        "question": question,
        "answer": answer,
        "doc_id": doc_id,
        "session_id": session_id,
        "timestamp": datetime.now().isoformat(),
    }
    log.append(entry)
    os.makedirs("data", exist_ok=True)
    with open(LOG_FILE, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=2)
    return entry

"""
MongoDB layer — single source of truth for all persistent data.
Collections:
  documents    — uploaded doc metadata per session
  messages     — full chat history (user + ai) per session
  knowledge_log — Q&A pairs per session (right panel)
"""

import os
import uuid
from datetime import datetime
from pymongo import MongoClient, ASCENDING, DESCENDING

_client = None
_db = None


def get_db():
    global _client, _db
    if _db is None:
        uri = os.getenv("MONGODB_URI", "mongodb://localhost:27017/")
        _client = MongoClient(uri, serverSelectionTimeoutMS=5000)
        _db = _client[os.getenv("MONGODB_DB", "documind")]
        # Ensure indexes exist
        _db.documents.create_index("session_id")
        _db.documents.create_index("id", unique=True)
        _db.messages.create_index([("session_id", ASCENDING), ("timestamp", ASCENDING)])
        _db.knowledge_log.create_index([("session_id", ASCENDING), ("timestamp", ASCENDING)])
    return _db


def _s(doc):
    """Make MongoDB doc JSON-safe (ObjectId → str, drop _id)."""
    if doc is None:
        return None
    d = {k: v for k, v in doc.items() if k != "_id"}
    return d


# ── Documents ────────────────────────────────────────────────────────────────

def db_save_document(meta: dict):
    get_db().documents.insert_one(dict(meta))


def db_get_documents(session_id: str | None = None) -> list:
    query = {"session_id": session_id} if session_id else {}
    return [_s(d) for d in get_db().documents.find(query)]


def db_get_document(doc_id: str) -> dict | None:
    return _s(get_db().documents.find_one({"id": doc_id}))


def db_delete_document(doc_id: str):
    get_db().documents.delete_one({"id": doc_id})


# ── Messages (full chat history) ─────────────────────────────────────────────

def db_save_message(session_id: str, role: str, content: str, sources: list | None = None):
    doc = {
        "session_id": session_id,
        "role": role,           # "user" | "ai"
        "content": content,
        "sources": sources or [],
        "timestamp": datetime.now().isoformat(),
    }
    get_db().messages.insert_one(doc)
    return _s(doc)


def db_get_messages(session_id: str) -> list:
    return [_s(m) for m in get_db().messages.find(
        {"session_id": session_id},
        sort=[("timestamp", ASCENDING)],
    )]


def db_delete_session_messages(session_id: str):
    get_db().messages.delete_many({"session_id": session_id})


# ── Knowledge Log ─────────────────────────────────────────────────────────────

def db_save_log(
    question: str,
    answer: str,
    doc_id: str | None = None,
    session_id: str | None = None,
    chunks: list | None = None,
    log_type: str = "qa",        # "qa" | "document"
):
    entry = {
        "id": uuid.uuid4().hex[:16],
        "question": question,
        "answer": answer,
        "doc_id": doc_id,
        "session_id": session_id,
        "chunks": chunks or [],
        "log_type": log_type,
        "timestamp": datetime.now().isoformat(),
    }
    get_db().knowledge_log.insert_one(entry)
    return _s(entry)


def db_get_log(session_id: str | None = None) -> list:
    query = {"session_id": session_id} if session_id else {}
    return [_s(e) for e in get_db().knowledge_log.find(
        query, sort=[("timestamp", DESCENDING)]
    )]


def db_delete_log(session_id: str | None = None):
    query = {"session_id": session_id} if session_id else {}
    get_db().knowledge_log.delete_many(query)


def db_delete_log_entry(log_id: str):
    get_db().knowledge_log.delete_one({"id": log_id})

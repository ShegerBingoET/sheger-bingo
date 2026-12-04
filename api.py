import os
import hmac
import hashlib
import json
import time
from urllib.parse import parse_qsl
import psycopg2
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI()
def verify_telegram(init_data):
    data = dict(parse_qsl(init_data, strict_parsing=True))

    received_hash = data.pop("hash", None)
    if not received_hash:
        return None

    bot_token = os.environ.get("TELEGRAM_BOT_TOKEN")
    if not bot_token:
        return None

    data_check_string = "\n".join(
        f"{key}={value}" for key, value in sorted(data.items())
    )

    secret_key = hmac.new(
        b"WebAppData",
        bot_token.encode(),
        hashlib.sha256
    ).digest()

    calculated_hash = hmac.new(
        secret_key,
        data_check_string.encode(),
        hashlib.sha256
    ).hexdigest()

    if not hmac.compare_digest(calculated_hash, received_hash):
        return None

    auth_date = int(data.get("auth_date", 0))

    if time.time() - auth_date > 86400:
        return None

    return json.loads(data["user"])

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def home():
    return {"status": "Sheger Bingo API is running"}


@app.get("/db-status")
def db_status():
    @app.get("/tables-status")
def tables_status():
    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    cur = conn.cursor()

    cur.execute("""
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
    """)

    tables = [row[0] for row in cur.fetchall()]

    cur.close()
    conn.close()

    return {"tables": tables}
    try:
        conn = psycopg2.connect(os.environ["DATABASE_URL"])
        cur = conn.cursor()
        cur.execute("SELECT 1")
        cur.close()
        conn.close()
        return {"database": "connected"}
    except Exception:
        return {"database": "connection failed"}


def create_tables():
    conn = psycopg2.connect(os.environ["DATABASE_URL"])
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS card_reservations (
            id SERIAL PRIMARY KEY,
            round_id INTEGER NOT NULL,
            card_number INTEGER NOT NULL,
            telegram_user_id BIGINT NOT NULL,
            UNIQUE (round_id, card_number)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS game_rounds (
            id SERIAL PRIMARY KEY,
            status VARCHAR(20) NOT NULL DEFAULT 'selection',
            started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            selection_ends_at TIMESTAMPTZ NOT NULL,
            ended_at TIMESTAMPTZ
        )
    """)

    conn.commit()
    cur.close()
    conn.close()


@app.on_event("startup")
def startup_create_tables():
    create_tables()

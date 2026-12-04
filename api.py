import os
import psycopg2
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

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

    conn.commit()
    cur.close()
    conn.close()


@app.get("/setup-database")
def setup_database():
    try:
        create_tables()
        return {"status": "database table created"}
    except Exception:
        return {"status": "database setup failed"}

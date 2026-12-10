import os
from pydantic import BaseModel
import hmac
import hashlib
import json
import time
from urllib.parse import parse_qsl

import psycopg2
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

class CardReservationRequest(BaseModel):
    init_data: str
    round_id: int
    card_numbers: list[int]


class MyCardsRequest(BaseModel):
    init_data: str
    round_id: int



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
    try:
        conn = psycopg2.connect(os.environ["DATABASE_URL"])
        cur = conn.cursor()

        cur.execute("SELECT 1")

        cur.close()
        conn.close()

        return {"database": "connected"}

    except Exception:
        return {"database": "connection failed"}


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





@app.get("/current-round")
def current_round():
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:

                cur.execute("""
                    SELECT pg_advisory_xact_lock(20261207)
                """)

                # Selection yeroo isaa xumuree kaardii hin qabne xumuru
                cur.execute("""
                    UPDATE game_rounds gr
                    SET status = 'completed',
                        ended_at = NOW()
                    WHERE gr.status = 'selection'
                    AND gr.selection_ends_at <= NOW()
                    AND NOT EXISTS (
                        SELECT 1
                        FROM card_reservations cr
                        WHERE cr.round_id = gr.id
                    )
                """)

                # Selection yeroo isaa xumuree kaardii qabu drawing gochuu
                cur.execute("""
                    UPDATE game_rounds gr
                    SET status = 'drawing'
                    WHERE gr.status = 'selection'
                    AND gr.selection_ends_at <= NOW()
                    AND EXISTS (
                        SELECT 1
                        FROM card_reservations cr
                        WHERE cr.round_id = gr.id
                    )
                """)

                # Drawing ta'ee kaardii hin qabne xumuru
                cur.execute("""
                    UPDATE game_rounds gr
                    SET status = 'completed',
                        ended_at = NOW()
                    WHERE gr.status = 'drawing'
                    AND NOT EXISTS (
                        SELECT 1
                        FROM card_reservations cr
                        WHERE cr.round_id = gr.id
                    )
                """)

                # Round hojii irra jiru barbaaduu
                cur.execute("""
                    SELECT id, status, selection_ends_at,
                           GREATEST(0, EXTRACT(EPOCH FROM
                           (selection_ends_at - NOW())))::INTEGER,
                           GREATEST(0, EXTRACT(EPOCH FROM
                           (selection_ends_at + INTERVAL '4 seconds'
                           - NOW())))::INTEGER
                    FROM game_rounds
                    WHERE status IN ('selection', 'drawing')
                    ORDER BY id DESC
                    LIMIT 1
                """)

                round_data = cur.fetchone()

                # Round hojii irra jiru yoo hin jirre haaraa uumuu
                if not round_data:
                    cur.execute("""
                        INSERT INTO game_rounds (selection_ends_at)
                        VALUES (NOW() + INTERVAL '60 seconds')
                        RETURNING id, status, selection_ends_at,
                        GREATEST(0, EXTRACT(EPOCH FROM
                        (selection_ends_at - NOW())))::INTEGER,
                        0
                    """)

                    round_data = cur.fetchone()

                return {
                    "round_id": round_data[0],
                    "status": round_data[1],
                    "selection_ends_at": round_data[2].isoformat(),
                    "seconds_left": round_data[3],
                    "first_draw_in": round_data[4]
                }

    finally:
        conn.close()


        
 

@app.post("/draw-number/{round_id}")
def draw_number(round_id: int):
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:

                cur.execute("""
                    SELECT pg_advisory_xact_lock(20261207)
                """)

                cur.execute("""
                    SELECT status, selection_ends_at
                    FROM game_rounds
                    WHERE id = %s
                """, (round_id,))

                round_data = cur.fetchone()

                if not round_data:
                    raise HTTPException(
                        status_code=404,
                        detail="Round not found"
                    )

                if round_data[0] != "drawing":
                    return {"status": "not_drawing"}

                cur.execute("""
                    SELECT COUNT(*)
                    FROM drawn_numbers
                    WHERE round_id = %s
                """, (round_id,))

                draw_count = cur.fetchone()[0]

                if draw_count >= 75:
                    cur.execute("""
                        UPDATE game_rounds
                        SET status = 'completed',
                            ended_at = NOW()
                        WHERE id = %s
                    """, (round_id,))

                    return {"status": "completed"}

                next_order = draw_count + 1

                cur.execute("""
                    SELECT NOW() >=
                    %s + (%s * INTERVAL '4 seconds')
                """, (round_data[1], next_order))

                if not cur.fetchone()[0]:
                    return {
                        "status": "waiting",
                        "draw_order": next_order
                    }

                cur.execute("""
                    SELECT series.number
                    FROM generate_series(1, 75)
                    AS series(number)
                    WHERE NOT EXISTS (
                        SELECT 1
                        FROM drawn_numbers
                        WHERE round_id = %s
                        AND number = series.number
                    )
                    ORDER BY RANDOM()
                    LIMIT 1
                """, (round_id,))

                result = cur.fetchone()

                if not result:
                    return {"status": "no_numbers_available"}

                number = result[0]

                cur.execute("""
                    INSERT INTO drawn_numbers
                    (round_id, number, draw_order)
                    VALUES (%s, %s, %s)
                """, (round_id, number, next_order))

                return {
                    "status": "drawn",
                    "round_id": round_id,
                    "number": number,
                    "draw_order": next_order
                }

    finally:
        conn.close()
@app.get("/round/{round_id}/drawn-numbers")
def get_drawn_numbers(round_id: int):
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT number, draw_order
                    FROM drawn_numbers
                    WHERE round_id = %s
                    ORDER BY draw_order
                """, (round_id,))

                rows = cur.fetchall()

                return {
                    "round_id": round_id,
                    "drawn_numbers": [
                        {
                            "number": row[0],
                            "draw_order": row[1]
                        }
                        for row in rows
                    ]
                }

    finally:
        conn.close()





@app.post("/reserve-cards")
def reserve_cards(request: CardReservationRequest):
    if len(request.card_numbers) < 1 or len(request.card_numbers) > 2:
        raise HTTPException(
            status_code=400,
            detail="Choose 1 or 2 cards"
        )

    if len(set(request.card_numbers)) != len(request.card_numbers):
        raise HTTPException(
            status_code=400,
            detail="Duplicate card numbers"
        )

    if any(n < 1 or n > 600 for n in request.card_numbers):
        raise HTTPException(
            status_code=400,
            detail="Invalid card number"
        )

    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    telegram_user_id = user["id"]

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        cur = conn.cursor()

        cur.execute("""
            SELECT status, selection_ends_at > NOW()
            FROM game_rounds
            WHERE id = %s
            FOR UPDATE
        """, (request.round_id,))

        round_data = cur.fetchone()

        if not round_data or round_data[0] != "selection" or not round_data[1]:
            raise HTTPException(
                status_code=400,
                detail="Round is not open"
            )

        cur.execute("""
            SELECT COUNT(*)
            FROM card_reservations
            WHERE round_id = %s
            AND telegram_user_id = %s
        """, (request.round_id, telegram_user_id))

        existing = cur.fetchone()[0]

        if existing + len(request.card_numbers) > 2:
            raise HTTPException(
                status_code=400,
                detail="Maximum 2 cards allowed"
            )

        for card_number in request.card_numbers:
            cur.execute("""
                INSERT INTO card_reservations
                (round_id, card_number, telegram_user_id)
                VALUES (%s, %s, %s)
            """, (request.round_id, card_number, telegram_user_id))

        conn.commit()
        return {"status": "success"}

    except psycopg2.IntegrityError:
        conn.rollback()
        raise HTTPException(
            status_code=409,
            detail="A card is already reserved"
        )

    finally:
        conn.close()

@app.post("/my-cards")
def get_my_cards(request: MyCardsRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT cr.round_id, cr.card_number
                    FROM card_reservations cr
                    JOIN game_rounds gr ON gr.id = cr.round_id
                    WHERE cr.telegram_user_id = %s
                    ORDER BY cr.round_id DESC, cr.card_number
                """, (user["id"],))

                rows = cur.fetchall()

                if not rows:
                    return {
                        "round_id": None,
                        "card_numbers": []
                    }

                latest_round_id = rows[0][0]

                return {
                    "round_id": latest_round_id,
                    "card_numbers": [
                        row[1] for row in rows
                        if row[0] == latest_round_id
                    ]
                }

    finally:
        conn.close()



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

    cur.execute("""
        CREATE TABLE IF NOT EXISTS drawn_numbers (
            id SERIAL PRIMARY KEY,
            round_id INTEGER NOT NULL REFERENCES game_rounds(id),
            number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 75),
            draw_order INTEGER NOT NULL,
            drawn_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (round_id, number),
            UNIQUE (round_id, draw_order)
        )
    """)

    conn.commit()
    cur.close()
    conn.close()




@app.on_event("startup")
def startup_create_tables():
    create_tables()

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO game_rounds (selection_ends_at)
                SELECT NOW() + INTERVAL '60 seconds'
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM game_rounds
                    WHERE status = 'selection'
                    AND selection_ends_at > NOW()
                )
            """)

        conn.commit()

    finally:
        conn.close()

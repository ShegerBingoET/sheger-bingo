import os
import secrets
from datetime import datetime, timedelta, timezone

from pydantic import BaseModel, field_validator
import hmac
import hashlib
import json
import time
from urllib.parse import parse_qsl

import psycopg2
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()


# FUNCTION HAARAA AS GALCHI
def generate_bingo_card(card_number):
    ranges = [
        (1, 15),
        (16, 30),
        (31, 45),
        (46, 60),
        (61, 75)
    ]

    seed = card_number

    def seeded_random():
        nonlocal seed
        seed = (seed * 9301 + 49297) % 233280
        return seed / 233280

    columns = []

    for start, end in ranges:
        numbers = []

        while len(numbers) < 5:
            n = int(seeded_random() * (end - start + 1)) + start

            if n not in numbers:
                numbers.append(n)

        columns.append(numbers)

    return columns

def check_round_winners(cur, round_id):
    cur.execute("""
        SELECT number
        FROM drawn_numbers
        WHERE round_id = %s
    """, (round_id,))

    drawn = {row[0] for row in cur.fetchall()}

    cur.execute("""
        SELECT
            card_number,
            telegram_user_id,
            first_name,
            username
        FROM card_reservations
        WHERE round_id = %s
    """, (round_id,))

    reservations = cur.fetchall()

    winners = []

    for card_number, user_id, first_name, username in reservations:
        columns = generate_bingo_card(card_number)

        def marked(row, col):
            if row == 2 and col == 2:
                return True
            return columns[col][row] in drawn

        line_win = (
            any(
                all(marked(row, col) for col in range(5))
                for row in range(5)
            )
            or any(
                all(marked(row, col) for row in range(5))
                for col in range(5)
            )
            or all(marked(i, i) for i in range(5))
            or all(marked(i, 4 - i) for i in range(5))
        )

        corners_win = (
            marked(0, 0)
            and marked(0, 4)
            and marked(4, 0)
            and marked(4, 4)
        )

        if line_win:
            win_type = "line"
        elif corners_win:
            win_type = "four_corners"
        else:
            continue

        cur.execute("""
            INSERT INTO game_winners
            (round_id, telegram_user_id, card_number,
             win_type, first_name, username)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (round_id, telegram_user_id, card_number)
            DO NOTHING
        """, (
            round_id,
            user_id,
            card_number,
            win_type,
            first_name or "Player",
            username
        ))

        winners.append({
            "first_name": first_name or "Player",
            "card_number": card_number,
            "win_type": win_type
        })

    return winners

class CardReservationRequest(BaseModel):
    init_data: str
    round_id: int
    card_numbers: list[int]


class MyCardsRequest(BaseModel):
    init_data: str
    round_id: int
class AdminCheckRequest(BaseModel):
    init_data: str
class AdminPlayersRequest(BaseModel):
    init_data: str
    page: int = 1
    page_size: int = 100


class ProviderInviteRequest(BaseModel):
    init_data: str
    role: str
    invited_telegram_user_id: int

    @field_validator("role")
    @classmethod
    def validate_role(cls, value):
        if value not in ("manager", "support", "viewer"):
            raise ValueError("Invalid provider role")
        return value

    @field_validator("invited_telegram_user_id")
    @classmethod
    def validate_telegram_id(cls, value):
        if value <= 0:
            raise ValueError("Invalid Telegram User ID")
        return value


class ProviderAcceptRequest(BaseModel):
    init_data: str
    invite_code: str


class ProviderApprovalRequest(BaseModel):
    init_data: str
    provider_id: int
    action: str

    @field_validator("action")
    @classmethod
    def validate_action(cls, value):
        if value not in ("approve", "suspend", "reactivate", "remove"):
            raise ValueError("Invalid provider action")
        return value

    @field_validator("provider_id")
    @classmethod
    def validate_provider_id(cls, value):
        if value <= 0:
            raise ValueError("Invalid provider ID")
        return value

class ProviderRoleChangeRequest(BaseModel):
    init_data: str
    provider_id: int
    new_role: str

class WinnerRequest(BaseModel):
    init_data: str
    round_id: int
    card_number: int
    win_type: str


@app.post("/admin-create-provider-invite")
def admin_create_provider_invite(request: ProviderInviteRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    invite_code = create_provider_invite_code()
    invite_hash = hash_provider_invite_code(invite_code)

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO provider_invitations (
                        invite_code_hash,
                        invited_by,
                        invited_telegram_user_id,
                        role,
                        expires_at
                    )
                    VALUES (
                        %s, %s, %s, %s,
                        NOW() + INTERVAL '24 hours'
                    )
                    RETURNING id
                """, (
                    invite_hash,
                    user.get("id"),
                    request.invited_telegram_user_id,
                    request.role
                ))

                invitation_id = cur.fetchone()[0]

                cur.execute("""
                    INSERT INTO provider_activity_logs (
                        actor_telegram_user_id,
                        action,
                        details
                    )
                    VALUES (%s, %s, %s)
                """, (
                    user.get("id"),
                    "provider_invitation_created",
                    json.dumps({
                        "invitation_id": invitation_id,
                        "role": request.role,
                        "invited_telegram_user_id":
                            request.invited_telegram_user_id
                    })
                ))

        return {
            "success": True,
            "invitation_id": invitation_id,
            "invite_code": invite_code,
            "role": request.role,
            "expires_in_hours": 24
        }

    finally:
        conn.close()


@app.post("/provider-invitation-status")
def provider_invitation_status(request: AdminCheckRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT EXISTS (
                    SELECT 1
                    FROM provider_invitations
                    WHERE invited_telegram_user_id = %s
                      AND status = 'pending'
                      AND expires_at > NOW()
                )
            """, (user.get("id"),))

            has_invitation = cur.fetchone()[0]

        return {
            "has_invitation": has_invitation
        }

    finally:
        conn.close()


@app.post("/register-player")
def register_player(request: AdminCheckRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(status_code=401, detail="Invalid Telegram user")

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO players (
                        telegram_user_id,
                        first_name,
                        username
                    )
                    VALUES (%s, %s, %s)
                    ON CONFLICT (telegram_user_id)
                    DO UPDATE SET
                        first_name = EXCLUDED.first_name,
                        username = EXCLUDED.username
                """, (
                    user.get("id"),
                    user.get("first_name"),
                    user.get("username")
                ))

        return {"success": True}

    finally:
        conn.close()

@app.post("/admin-players")
def admin_players(request: AdminPlayersRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    page = max(request.page, 1)
    page_size = min(max(request.page_size, 1), 100)
    offset = (page - 1) * page_size

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT
                    id,
                    first_name,
                    username,
                    status,
                    created_at
                FROM players
                ORDER BY created_at DESC, id DESC
                LIMIT %s OFFSET %s
            """, (page_size, offset))

            rows = cur.fetchall()

            cur.execute("SELECT COUNT(*) FROM players")
            total_players = cur.fetchone()[0]

            players = [
                {
                    "id": row[0],
                    "first_name": row[1] or "Unknown",
                    "username": row[2],
                    "status": row[3],
                    "created_at": row[4].isoformat()
                }
                for row in rows
            ]

            return {
                "success": True,
                "total_players": total_players,
                "page": page,
                "page_size": page_size,
                "total_pages": (total_players + page_size - 1) // page_size,
                "players": players
            }

    finally:
        conn.close()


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

@app.post("/admin-check")
def admin_check(request: AdminCheckRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id:
        raise HTTPException(
            status_code=503,
            detail="Admin configuration missing"
        )

    if str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    return {
        "authorized": True,
        "message": "Admin access granted"
    }

def create_provider_invite_code():
    return secrets.token_urlsafe(32)

def hash_provider_invite_code(invite_code):
    return hashlib.sha256(
        invite_code.encode("utf-8")
    ).hexdigest()




@app.post("/provider-accept-invite")
def provider_accept_invite(request: ProviderAcceptRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(status_code=401, detail="Invalid Telegram user")

    invite_hash = hash_provider_invite_code(request.invite_code)
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT id, role, status, invited_telegram_user_id
                    FROM provider_invitations
                    WHERE invite_code_hash = %s
                    FOR UPDATE
                """, (invite_hash,))

                invitation = cur.fetchone()

                if not invitation:
                    raise HTTPException(
                        status_code=404,
                        detail="Invitation not found"
                    )

                invitation_id, role, status, invited_telegram_user_id = invitation

                if invited_telegram_user_id != user.get("id"):
                    raise HTTPException(
                        status_code=403,
                        detail="This invitation was issued to another Telegram user"
                    )

                cur.execute("""
                    SELECT id
                    FROM providers
                    WHERE telegram_user_id = %s
                """, (user.get("id"),))

                existing_provider = cur.fetchone()

                if existing_provider:
                    raise HTTPException(
                        status_code=409,
                        detail="You are already registered as a provider"
                    )

                if status != "pending":
                    raise HTTPException(
                        status_code=400,
                        detail="Invitation unavailable"
                    )

                cur.execute("""
                    UPDATE provider_invitations
                    SET status = 'accepted',
                        accepted_by = %s,
                        accepted_at = NOW()
                    WHERE id = %s
                      AND status = 'pending'
                      AND expires_at > NOW()
                """, (
                    user.get("id"),
                    invitation_id
                ))

                if cur.rowcount != 1:
                    raise HTTPException(
                        status_code=400,
                        detail="Invitation expired or unavailable"
                    )

                cur.execute("""
                    INSERT INTO providers (
                        telegram_user_id,
                        first_name,
                        username,
                        role,
                        status
                    )
                    VALUES (%s, %s, %s, %s, 'pending')
                """, (
                    user.get("id"),
                    user.get("first_name") or "Unknown",
                    user.get("username"),
                    role
                ))

                cur.execute("""
                    INSERT INTO provider_activity_logs (
                        actor_telegram_user_id,
                        action,
                        details
                    )
                    VALUES (%s, %s, %s)
                """, (
                    user.get("id"),
                    "provider_invitation_accepted",
                    json.dumps({
                        "invitation_id": invitation_id,
                        "role": role
                    })
                ))

        return {
            "success": True,
            "message": "Invitation accepted. Awaiting admin approval."
        }

    finally:
        conn.close()



@app.post("/admin-provider-approval")
def admin_provider_approval(request: ProviderApprovalRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    actions = {
        "approve": ("active", ["pending"]),
        "suspend": ("suspended", ["active"]),
        "reactivate": ("active", ["suspended"]),
        "remove": ("removed", ["active", "suspended", "inactive"])
    }

    if request.action not in actions:
        raise HTTPException(
            status_code=400,
            detail="Invalid action"
        )

    new_status, allowed_statuses = actions[request.action]

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    UPDATE providers
                    SET status = %s,
                        approved_at = CASE
                            WHEN %s = 'active'
                            THEN COALESCE(approved_at, NOW())
                            ELSE approved_at
                        END
                    WHERE id = %s
                      AND status = ANY(%s)
                    RETURNING id, first_name, role, status
                """, (
                    new_status,
                    new_status,
                    request.provider_id,
                    allowed_statuses
                ))

                provider = cur.fetchone()

                if not provider:
                    raise HTTPException(
                        status_code=404,
                        detail="Provider not found or action not allowed"
                    )

                cur.execute("""
                    INSERT INTO provider_activity_logs (
                        actor_telegram_user_id,
                        action,
                        details
                    )
                    VALUES (%s, %s, %s)
                """, (
                    user.get("id"),
                    f"provider_{request.action}",
                    json.dumps({
                        "provider_id": provider[0],
                        "first_name": provider[1],
                        "role": provider[2],
                        "new_status": provider[3]
                    })
                ))

        return {
            "success": True,
            "provider": {
                "id": provider[0],
                "first_name": provider[1],
                "role": provider[2],
                "status": provider[3]
            }
        }

    finally:
        conn.close()

@app.post("/admin-provider-role")
def admin_provider_role(request: ProviderRoleChangeRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    allowed_transitions = {
        "viewer": ["support"],
        "support": ["viewer", "manager"],
        "manager": ["support"]
    }

    if request.new_role not in ("viewer", "support", "manager"):
        raise HTTPException(
            status_code=400,
            detail="Invalid role"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                   SELECT id, first_name, role
                   FROM providers
                   WHERE id = %s
                   AND status = 'active'
                   FOR UPDATE
                """, (request.provider_id,))

                provider = cur.fetchone()

                if not provider:
                    raise HTTPException(
                        status_code=404,
                        detail="Provider not found"
                    )

                old_role = provider[2]

                if request.new_role not in allowed_transitions.get(old_role, []):
                    raise HTTPException(
                        status_code=400,
                        detail="Role transition not allowed"
                    )

                cur.execute("""
                    UPDATE providers
                    SET role = %s
                    WHERE id = %s
                    RETURNING id, first_name, role, status
                """, (
                    request.new_role,
                    request.provider_id
                ))

                updated_provider = cur.fetchone()

                cur.execute("""
                    INSERT INTO provider_activity_logs (
                        actor_telegram_user_id,
                        action,
                        details
                    )
                    VALUES (%s, %s, %s)
                """, (
                    user.get("id"),
                    "provider_role_changed",
                    json.dumps({
                        "provider_id": updated_provider[0],
                        "first_name": updated_provider[1],
                        "old_role": old_role,
                        "new_role": updated_provider[2]
                    })
                ))

        return {
            "success": True,
            "provider": {
                "id": updated_provider[0],
                "first_name": updated_provider[1],
                "old_role": old_role,
                "role": updated_provider[2],
                "status": updated_provider[3]
            }
        }

    finally:
        conn.close()

@app.post("/admin-provider-role-history")
def admin_provider_role_history(request: AdminCheckRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT
                    id,
                    details,
                    created_at
                FROM provider_activity_logs
                WHERE action = 'provider_role_changed'
                ORDER BY created_at DESC
                LIMIT 100
            """)

            rows = cur.fetchall()

        history = []

        for row in rows:
            details = row[1] or {}

            history.append({
                "id": row[0],
                "provider_id": details.get("provider_id"),
                "first_name": details.get("first_name"),
                "old_role": details.get("old_role"),
                "new_role": details.get("new_role"),
                "changed_by": "Admin",
                "created_at": row[2].isoformat()
            })

        return {
            "success": True,
            "history": history
        }

    finally:
        conn.close()

@app.post("/admin-providers")
def admin_providers(request: AdminCheckRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(status_code=401, detail="Invalid Telegram user")

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(status_code=403, detail="Access denied")

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT id, first_name, username, role, status, created_at
                FROM providers
                ORDER BY created_at DESC, id DESC
            """)

            rows = cur.fetchall()

            providers = [
                {
                    "id": row[0],
                    "first_name": row[1],
                    "username": row[2],
                    "role": row[3],
                    "status": row[4],
                    "created_at": row[5].isoformat()
                }
                for row in rows
            ]

        return {
            "success": True,
            "total_providers": len(providers),
            "providers": providers
        }

    finally:
        conn.close()

def get_provider_permissions(role):
    permissions = {
        "manager": [
            "view_players",
            "view_game_status",
            "manage_game"
        ],
        "support": [
            "view_players",
            "view_game_status"
        ],
        "viewer": [
            "view_game_status"
        ]
    }

    return permissions.get(role, [])

def verify_provider(init_data):
    user = verify_telegram(init_data)

    if not user:
        return None, None

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT id, role, status
                FROM providers
                WHERE telegram_user_id = %s
            """, (user.get("id"),))

            provider = cur.fetchone()

            if not provider or provider[2] != "active":
                return None, None

            return user, {
                "id": provider[0],
                "role": provider[1],
                "permissions": get_provider_permissions(provider[1])
            }

    finally:
        conn.close()

@app.post("/admin-dashboard-stats")
def admin_dashboard_stats(request: AdminCheckRequest):

    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    admin_id = os.environ.get("ADMIN_TELEGRAM_ID")

    if not admin_id or str(user.get("id")) != admin_id:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:

                # Current round
                cur.execute("""
                    SELECT id, status
                    FROM game_rounds
                    WHERE status IN ('selection', 'drawing')
                    ORDER BY id DESC
                    LIMIT 1
                """)
                current_round = cur.fetchone()

                # Players and reserved cartelas
                if current_round:
                    cur.execute("""
                        SELECT
                            COUNT(DISTINCT telegram_user_id),
                            COUNT(*)
                        FROM card_reservations
                        WHERE round_id = %s
                    """, (current_round[0],))

                    round_stats = cur.fetchone()
                else:
                    round_stats = (0, 0)

                # Completed games
                cur.execute("""
                    SELECT COUNT(*)
                    FROM game_rounds
                    WHERE status = 'completed'
                """)
                completed_games = cur.fetchone()[0]

                # Total winners
                cur.execute("""
                    SELECT COUNT(*)
                    FROM game_winners
                """)
                total_winners = cur.fetchone()[0]
                                # Recent Activity
                cur.execute("""
                    SELECT
                        round_id,
                        first_name,
                        card_number,
                        win_type,
                        won_at
                    FROM game_winners
                    ORDER BY won_at DESC
                    LIMIT 5
                """)

                recent_rows = cur.fetchall()

                recent_activity = [
                    {
                        "round_id": row[0],
                        "first_name": row[1] or "Unknown",
                        "card_number": row[2],
                        "win_type": row[3],
                        "won_at": row[4].isoformat() if row[4] else None
                    }
                    for row in recent_rows
                ]

                return {
                    "current_round": current_round[0] if current_round else None,
                    "current_round_status": current_round[1] if current_round else "none",
                    "players_in_round": round_stats[0],
                    "reserved_cartelas": round_stats[1],
                    "completed_games": completed_games,
                    "total_winners": total_winners,
                    "recent_activity": recent_activity
                }

    finally:
        conn.close()

@app.post("/provider-dashboard-stats")
def provider_dashboard_stats(request: AdminCheckRequest):
    user, provider = verify_provider(request.init_data)

    if not user or not provider:
        raise HTTPException(
            status_code=403,
            detail="Active provider access required"
        )

    if "view_game_status" not in provider["permissions"]:
        raise HTTPException(
            status_code=403,
            detail="Permission denied"
        )

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT id, status
                FROM game_rounds
                WHERE status IN ('selection', 'drawing')
                ORDER BY id DESC
                LIMIT 1
            """)
            current_round = cur.fetchone()

            cur.execute("""
                SELECT COUNT(*)
                FROM game_rounds
                WHERE status = 'completed'
            """)
            completed_games = cur.fetchone()[0]

            return {
                "success": True,
                "provider_role": provider["role"],
                "current_round": current_round[0] if current_round else None,
                "current_round_status": (
                    current_round[1] if current_round else "none"
                ),
                "completed_games": completed_games
            }

    finally:
        conn.close()


@app.post("/provider-players")
def provider_players(request: AdminPlayersRequest):
    user, provider = verify_provider(request.init_data)

    if not user or not provider:
        raise HTTPException(
            status_code=403,
            detail="Active provider access required"
        )

    if "view_players" not in provider["permissions"]:
        raise HTTPException(
            status_code=403,
            detail="Permission denied"
        )

    page = max(request.page, 1)
    page_size = min(max(request.page_size, 1), 100)
    offset = (page - 1) * page_size

    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT
                    first_name,
                    status,
                    created_at
                FROM players
                ORDER BY created_at DESC
                LIMIT %s OFFSET %s
            """, (page_size, offset))

            rows = cur.fetchall()

            cur.execute("SELECT COUNT(*) FROM players")
            total_players = cur.fetchone()[0]

            players = [
                {
                    "first_name": row[0] or "Unknown",
                    "status": row[1],
                    "created_at": (
                        row[2].isoformat() if row[2] else None
                    )
                }
                for row in rows
            ]

            return {
                "success": True,
                "provider_role": provider["role"],
                "total_players": total_players,
                "page": page,
                "page_size": page_size,
                "total_pages": (
                    (total_players + page_size - 1) // page_size
                ),
                "players": players
            }

    finally:
        conn.close()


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

                # Winner qabu round xumurame sekondii 4f agarsiisuu
                cur.execute("""
                    SELECT id, status, selection_ends_at,
                           0, 0
                    FROM game_rounds
                    WHERE status = 'completed'
                    AND ended_at >= NOW() - INTERVAL '4 seconds'
                    AND EXISTS (
                        SELECT 1
                        FROM game_winners
                        WHERE game_winners.round_id = game_rounds.id
                    )
                    ORDER BY id DESC
                    LIMIT 1
                """)

                completed_round = cur.fetchone()

                if completed_round:
                    return {
                        "round_id": completed_round[0],
                        "status": completed_round[1],
                        "selection_ends_at": completed_round[2].isoformat(),
                        "seconds_left": completed_round[3],
                        "first_draw_in": completed_round[4]
                    }

                # Round hojii irra jiru barbaaduu
                cur.execute("""
                    SELECT id, status, selection_ends_at,
                           GREATEST(
                               0,
                               EXTRACT(EPOCH FROM
                               (selection_ends_at - NOW()))
                           )::INTEGER,
                           GREATEST(
                               0,
                               EXTRACT(EPOCH FROM
                               (selection_ends_at + INTERVAL '4 seconds'
                               - NOW()))
                           )::INTEGER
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
                        GREATEST(
                            0,
                            EXTRACT(EPOCH FROM
                            (selection_ends_at - NOW()))
                        )::INTEGER,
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

                winners = check_round_winners(cur, round_id)

                if winners:
                    cur.execute("""
                        UPDATE game_rounds
                        SET status = 'completed',
                            ended_at = NOW()
                        WHERE id = %s
                    """, (round_id,))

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
    first_name = user.get("first_name", "Player")
    username = user.get("username")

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
               (round_id, card_number, telegram_user_id, first_name, username)
               VALUES (%s, %s, %s, %s, %s)
            """, (
               request.round_id,
               card_number,
               telegram_user_id,
               first_name,
               username
        ))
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

@app.post("/submit-winner")
def submit_winner(request: WinnerRequest):
    user = verify_telegram(request.init_data)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Invalid Telegram user"
        )

    return {
        "status": "server_managed",
        "message": "Winners are checked automatically."
    }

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
                    SELECT card_number
                    FROM card_reservations
                    WHERE round_id = %s
                    AND telegram_user_id = %s
                    ORDER BY card_number
                """, (
                    request.round_id,
                    user["id"]
                ))

                rows = cur.fetchall()

                return {
                    "round_id": request.round_id,
                    "card_numbers": [
                        row[0] for row in rows
                    ]
                }

    finally:
        conn.close()

@app.get("/round/{round_id}/winners")
def get_round_winners(round_id: int):
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT first_name, username, card_number, win_type, won_at
                    FROM game_winners
                    WHERE round_id = %s
                    ORDER BY won_at
                """, (round_id,))

                rows = cur.fetchall()

                return {
                    "round_id": round_id,
                    "winners": [
                        {
                            "first_name": row[0],
                            "username": row[1],
                            "card_number": row[2],
                            "win_type": row[3],
                            "won_at": row[4].isoformat()
                        }
                        for row in rows
                    ]
                }

    finally:
        conn.close()




def create_tables():
    conn = psycopg2.connect(os.environ["DATABASE_URL"])

    try:
        with conn.cursor() as cur:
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

            cur.execute("""
                CREATE TABLE IF NOT EXISTS game_winners (
                    id SERIAL PRIMARY KEY,
                    round_id INTEGER NOT NULL REFERENCES game_rounds(id),
                    telegram_user_id BIGINT NOT NULL,
                    card_number INTEGER NOT NULL,
                    win_type VARCHAR(30) NOT NULL,
                    won_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    UNIQUE (round_id, telegram_user_id, card_number)
                )
            """)

            cur.execute("""
                ALTER TABLE card_reservations
                ADD COLUMN IF NOT EXISTS first_name TEXT,
                ADD COLUMN IF NOT EXISTS username TEXT
            """)

            cur.execute("""
                ALTER TABLE game_winners
                ADD COLUMN IF NOT EXISTS first_name TEXT,
                ADD COLUMN IF NOT EXISTS username TEXT
            """)

            cur.execute("""
                CREATE TABLE IF NOT EXISTS players (
                    id SERIAL PRIMARY KEY,
                    telegram_user_id BIGINT NOT NULL UNIQUE,
                    first_name TEXT,
                    username TEXT,
                    status VARCHAR(20) NOT NULL DEFAULT 'active',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """)

            cur.execute("""
                CREATE TABLE IF NOT EXISTS providers (
                    id SERIAL PRIMARY KEY,
                    telegram_user_id BIGINT UNIQUE NOT NULL,
                    first_name TEXT NOT NULL,
                    username TEXT,
                    role VARCHAR(30) NOT NULL
                        CHECK (role IN ('manager', 'support', 'viewer')),
                    status VARCHAR(20) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'inactive', 'suspended')),
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    approved_at TIMESTAMPTZ
                )
            """)

            cur.execute("""
                ALTER TABLE providers
                DROP CONSTRAINT IF EXISTS providers_status_check
            """)

            cur.execute("""
                ALTER TABLE providers
                ADD CONSTRAINT providers_status_check
                CHECK (status IN (
                    'pending',
                    'active',
                    'inactive',
                    'suspended',
                    'removed'
                ))
            """)

            cur.execute("""
                ALTER TABLE providers
                ALTER COLUMN status SET DEFAULT 'pending'
            """)

            cur.execute("""
                ALTER TABLE providers
                DROP CONSTRAINT IF EXISTS providers_status_check
            """)

            cur.execute("""
                ALTER TABLE providers
                ADD CONSTRAINT providers_status_check
                CHECK (status IN ('pending', 'active', 'inactive', 'suspended'))
            """)

            cur.execute("""
                CREATE TABLE IF NOT EXISTS provider_invitations (
                    id SERIAL PRIMARY KEY,
                    invite_code_hash TEXT UNIQUE NOT NULL,
                    invited_by BIGINT NOT NULL,
                    accepted_by BIGINT,
                    status VARCHAR(20) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'accepted', 'expired', 'revoked')),
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    expires_at TIMESTAMPTZ NOT NULL,
                    accepted_at TIMESTAMPTZ
                )
            """)


            cur.execute("""
                ALTER TABLE provider_invitations
                ADD COLUMN IF NOT EXISTS invited_telegram_user_id BIGINT
            """)

            cur.execute("""
                ALTER TABLE provider_invitations
                ADD COLUMN IF NOT EXISTS role VARCHAR(30)
                CHECK (role IN ('manager', 'support', 'viewer'))
            """)

            cur.execute("""
                ALTER TABLE provider_invitations
                DROP CONSTRAINT IF EXISTS provider_invitations_status_check
            """)

            cur.execute("""
                ALTER TABLE provider_invitations
                ADD CONSTRAINT provider_invitations_status_check
                CHECK (status IN ('pending', 'accepted', 'expired', 'revoked'))
            """)

            cur.execute("""
                CREATE TABLE IF NOT EXISTS provider_activity_logs (
                    id SERIAL PRIMARY KEY,
                    actor_telegram_user_id BIGINT NOT NULL,
                    action VARCHAR(100) NOT NULL,
                    details JSONB,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """)

        conn.commit()

    finally:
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

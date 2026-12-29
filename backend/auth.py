from datetime import datetime, timedelta, timezone
import hashlib
import hmac
from pathlib import Path
import secrets
import sqlite3
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from pydantic import BaseModel

from email_utils import send_notification


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = DATA_DIR / "users.db"

TOKEN_TTL_DAYS = 7

ADMIN_EMAIL = "multidocument.framework@gmail.com"

router = APIRouter(prefix="/auth", tags=["auth"])


# --------------------------------------------------
# DATABASE CONNECTION
# --------------------------------------------------

def _get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


# --------------------------------------------------
# INITIALIZE DATABASE
# --------------------------------------------------

def init_db():

    conn = _get_conn()

    try:

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                expires_at TEXT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id)
            )
            """
        )

        conn.commit()

    finally:
        conn.close()


# --------------------------------------------------
# PASSWORD HASHING
# --------------------------------------------------

def _hash_password(password: str) -> str:

    salt = secrets.token_bytes(16)

    derived_key = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        120000
    )

    return (
        salt.hex()
        + ":"
        + derived_key.hex()
    )


def _verify_password(password: str, stored_hash: str) -> bool:

    try:

        salt_hex, key_hex = stored_hash.split(":")

        salt = bytes.fromhex(salt_hex)
        expected_key = bytes.fromhex(key_hex)

        actual_key = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt,
            120000
        )

        return hmac.compare_digest(
            actual_key,
            expected_key
        )

    except (ValueError, TypeError):
        return False


# --------------------------------------------------
# CREATE AUTHENTICATION SESSION
# --------------------------------------------------

def _create_session(conn, user_id: int):

    token = secrets.token_urlsafe(32)

    expires_at = (
        datetime.now(timezone.utc)
        + timedelta(days=TOKEN_TTL_DAYS)
    ).isoformat()

    conn.execute(
        """
        INSERT INTO sessions
        (token, user_id, expires_at)
        VALUES (?, ?, ?)
        """,
        (token, user_id, expires_at)
    )

    return token


# --------------------------------------------------
# EXTRACT BEARER TOKEN
# --------------------------------------------------

def _extract_bearer(authorization: Optional[str]):

    if not authorization:
        return None

    parts = authorization.split(" ", 1)

    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None

    return parts[1].strip()


# --------------------------------------------------
# GET USER BY TOKEN
# --------------------------------------------------

def _get_user_by_token(token: Optional[str]):

    if not token:
        return None

    conn = _get_conn()

    try:

        row = conn.execute(
            """
            SELECT
                users.id,
                users.name,
                users.email,
                sessions.expires_at
            FROM sessions
            JOIN users
                ON users.id = sessions.user_id
            WHERE sessions.token = ?
            """,
            (token,)
        ).fetchone()

        if not row:
            return None

        expires_at = datetime.fromisoformat(
            row["expires_at"]
        )

        if expires_at <= datetime.now(timezone.utc):

            conn.execute(
                "DELETE FROM sessions WHERE token = ?",
                (token,)
            )

            conn.commit()

            return None

        return {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"]
        }

    finally:
        conn.close()


# --------------------------------------------------
# REQUEST MODELS
# --------------------------------------------------

class RegisterRequest(BaseModel):

    name: str
    email: str
    password: str


class LoginRequest(BaseModel):

    email: str
    password: str


# --------------------------------------------------
# USER REGISTRATION
# --------------------------------------------------

@router.post("/register")
def register_user(
    payload: RegisterRequest,
    background_tasks: BackgroundTasks
):

    name = payload.name.strip()
    email = payload.email.strip().lower()
    password = payload.password

    if not name:

        raise HTTPException(
            status_code=400,
            detail="Full name is required."
        )

    if "@" not in email or "." not in email.split("@")[-1]:

        raise HTTPException(
            status_code=400,
            detail="Please enter a valid email address."
        )

    if len(password) < 6:

        raise HTTPException(
            status_code=400,
            detail="Password must be at least 6 characters."
        )

    now = datetime.now(timezone.utc).isoformat()

    conn = _get_conn()

    try:

        cur = conn.execute(
            """
            INSERT INTO users
            (name, email, password_hash, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (
                name,
                email,
                _hash_password(password),
                now
            )
        )

        user_id = cur.lastrowid

        token = _create_session(conn, user_id)

        conn.commit()

        # Welcome email to user

        background_tasks.add_task(
            send_notification,
            email,
            "Welcome to Multi-Document Framework!",
            f"""
Hello {name},

Welcome to Multi-Document Framework!

Your account has been successfully created.

You can now explore the following features:

1. Upload multiple documents.
2. Process and index documents.
3. Ask questions across multiple documents.
4. Generate quizzes.
5. Explore document analytics.

We are happy to have you!

Regards,
Multi-Document Framework Team
"""
        )

        return {
            "message": "Registration successful. Welcome email scheduled.",
            "token": token,
            "user": {
                "id": user_id,
                "name": name,
                "email": email
            }
        }

    except sqlite3.IntegrityError:

        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists."
        )

    finally:
        conn.close()


# --------------------------------------------------
# USER LOGIN
# --------------------------------------------------

@router.post("/login")
def login_user(
    payload: LoginRequest,
    background_tasks: BackgroundTasks
):

    email = payload.email.strip().lower()
    password = payload.password

    conn = _get_conn()

    try:

        row = conn.execute(
            """
            SELECT id, name, email, password_hash
            FROM users
            WHERE email = ?
            """,
            (email,)
        ).fetchone()

        if not row or not _verify_password(
            password,
            row["password_hash"]
        ):

            raise HTTPException(
                status_code=401,
                detail="Invalid email or password."
            )

        token = _create_session(conn, row["id"])

        conn.commit()

        login_time = datetime.now(
            timezone.utc
        ).strftime("%d-%m-%Y %H:%M:%S UTC")

        # EMAIL 1: LOGIN NOTIFICATION TO USER

        background_tasks.add_task(
            send_notification,
            row["email"],
            "New Login - Multi-Document Framework",
            f"""
Hello {row['name']},

Your Multi-Document Framework account was successfully accessed.

Login time: {login_time}

If this was you, no action is required.

If you do not recognize this login, please contact our support team.

Regards,
Multi-Document Framework Team
"""
        )

        # EMAIL 2: LOGIN ALERT TO PROJECT ADMIN

        background_tasks.add_task(
            send_notification,
            ADMIN_EMAIL,
            "New User Login - Multi-Document Framework",
            f"""
Hello Admin,

A user has successfully logged into Multi-Document Framework.

USER DETAILS

Name: {row['name']}
Email: {row['email']}
User ID: {row['id']}
Login Time: {login_time}

This is an automated login activity notification.

Regards,
Multi-Document Framework System
"""
        )

        return {
            "message": "Login successful. Email notifications scheduled.",
            "token": token,
            "user": {
                "id": row["id"],
                "name": row["name"],
                "email": row["email"]
            }
        }

    finally:
        conn.close()


# --------------------------------------------------
# GET CURRENT USER
# --------------------------------------------------

@router.get("/me")
def get_me(
    authorization: Optional[str] = Header(default=None)
):

    token = _extract_bearer(authorization)

    user = _get_user_by_token(token)

    if not user:

        raise HTTPException(
            status_code=401,
            detail="Session expired or invalid."
        )

    return {"user": user}


# --------------------------------------------------
# USER LOGOUT
# --------------------------------------------------

@router.post("/logout")
def logout_user(
    authorization: Optional[str] = Header(default=None)
):

    token = _extract_bearer(authorization)

    conn = _get_conn()

    try:

        conn.execute(
            "DELETE FROM sessions WHERE token = ?",
            (token,)
        )

        conn.commit()

        return {
            "message": "Logged out successfully."
        }

    finally:
        conn.close()


# --------------------------------------------------
# INITIALIZE DATABASE
# --------------------------------------------------

init_db()
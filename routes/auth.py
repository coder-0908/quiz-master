from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr
from pymongo.errors import DuplicateKeyError

from auth import MAX_BCRYPT_PASSWORD_BYTES, get_password_hash, verify_password, create_access_token
from database import get_db
from dependencies import get_current_user

router = APIRouter()

class RegisterRequest(BaseModel):
    email: EmailStr
    password: str

class UserStatsResponse(BaseModel):
    total_correct: int = 0
    total_incorrect: int = 0
    total_games: int = 0
    total_score: int = 0
    accuracy: float = 0.0
    updated_at: Optional[datetime] = None

class UserResponse(BaseModel):
    id: str
    email: EmailStr
    role: str = "user"
    stats: UserStatsResponse

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse

def _require_db(db):
    if db is None:
        raise HTTPException(status_code=503, detail="Database is not connected")
    return db

def _stats_payload(stats: dict | None) -> dict:
    stats = stats or {}
    total_correct = int(stats.get("total_correct", 0))
    total_incorrect = int(stats.get("total_incorrect", 0))
    total_attempted = total_correct + total_incorrect
    accuracy = round((total_correct / total_attempted) * 100, 2) if total_attempted else 0.0
    return {
        "total_correct": total_correct,
        "total_incorrect": total_incorrect,
        "total_games": int(stats.get("total_games", 0)),
        "total_score": int(stats.get("total_score", 0)),
        "accuracy": accuracy,
        "updated_at": stats.get("updated_at"),
    }

async def _ensure_user_stats(db, user_id):
    now = datetime.utcnow()
    await db.user_stats.update_one(
        {"user_id": user_id},
        {
            "$setOnInsert": {
                "user_id": user_id,
                "total_correct": 0,
                "total_incorrect": 0,
                "total_games": 0,
                "total_score": 0,
                "created_at": now,
                "updated_at": now,
            }
        },
        upsert=True,
    )
    return await db.user_stats.find_one({"user_id": user_id})

async def _user_payload(db, user: dict) -> dict:
    stats = await _ensure_user_stats(db, user["_id"])
    return {
        "id": str(user["_id"]),
        "email": user["email"],
        "role": user.get("role", "user"),
        "stats": _stats_payload(stats),
    }

@router.post("/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, db=Depends(get_db)):
    db = _require_db(db)
    email = payload.email.lower()
    if len(payload.password) < 6:
        raise HTTPException(status_code=422, detail="Password must be at least 6 characters")
    if len(payload.password.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES:
        raise HTTPException(status_code=422, detail="Password must be 72 bytes or fewer")
    existing = await db.users.find_one({"email": email})
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")
    user = {
        "email": email,
        "password_hash": get_password_hash(payload.password),
        "role": "user",
        "created_at": datetime.utcnow(),
        "updated_at": datetime.utcnow(),
    }
    try:
        result = await db.users.insert_one(user)
    except DuplicateKeyError:
        raise HTTPException(status_code=409, detail="Email already registered")
    user["_id"] = result.inserted_id
    profile = await _user_payload(db, user)
    token = create_access_token({"sub": str(result.inserted_id), "role": "user"})
    return {"access_token": token, "token_type": "bearer", "user": profile}

class LoginRequest(BaseModel):
    email: EmailStr
    password: str

@router.post("/auth/login", response_model=TokenResponse)
async def login(payload: LoginRequest, db=Depends(get_db)):
    db = _require_db(db)
    email = payload.email.lower()
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(payload.password, user.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    token = create_access_token({"sub": str(user["_id"]), "role": user.get("role", "user")})
    profile = await _user_payload(db, user)
    return {"access_token": token, "token_type": "bearer", "user": profile}

@router.get("/auth/me", response_model=UserResponse)
async def me(user=Depends(get_current_user), db=Depends(get_db)):
    db = _require_db(db)
    return await _user_payload(db, user)

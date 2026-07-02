from fastapi import APIRouter, Depends, HTTPException
from dependencies import get_current_user
from database import get_db

router = APIRouter(prefix="/api")

def _serialize_session(session):
    return {
        "id": str(session["_id"]),
        "topic": session.get("topic", "unknown"),
        "question_count": session.get("question_count", 0),
        "correct_count": session.get("correct_count", 0),
        "incorrect_count": session.get("incorrect_count", 0),
        "score": session.get("score", 0),
        "max_score": session.get("max_score", 0),
        "accuracy": session.get("accuracy", 0.0),
        "played_at": session.get("played_at"),
    }

@router.get("/stats/me")
async def get_my_stats(user=Depends(get_current_user), db=Depends(get_db)):
    if db is None:
        raise HTTPException(status_code=503, detail="Database is not connected")
    stats = await db.user_stats.find_one({"user_id": user["_id"]})
    sessions = await db.quiz_sessions.find({"user_id": user["_id"]}).sort("played_at", -1).limit(5).to_list(5)
    total_correct = stats.get("total_correct", 0) if stats else 0
    total_incorrect = stats.get("total_incorrect", 0) if stats else 0
    total_attempted = total_correct + total_incorrect
    accuracy = round((total_correct / total_attempted) * 100, 2) if total_attempted else 0.0
    if not stats:
        return {
            "total_correct": 0,
            "total_incorrect": 0,
            "total_games": 0,
            "total_score": 0,
            "accuracy": 0.0,
            "updated_at": None,
            "recent_sessions": [_serialize_session(session) for session in sessions],
        }
    return {
        "total_correct": total_correct,
        "total_incorrect": total_incorrect,
        "total_games": stats.get("total_games", 0),
        "total_score": stats.get("total_score", 0),
        "accuracy": accuracy,
        "updated_at": stats.get("updated_at"),
        "recent_sessions": [_serialize_session(session) for session in sessions],
    }

@router.get("/sessions/me")
async def get_my_sessions(user=Depends(get_current_user), db=Depends(get_db)):
    if db is None:
        raise HTTPException(status_code=503, detail="Database is not connected")
    sessions = await db.quiz_sessions.find({"user_id": user["_id"]}).sort("played_at", -1).limit(25).to_list(25)
    return {"sessions": [_serialize_session(session) for session in sessions]}

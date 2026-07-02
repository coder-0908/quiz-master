import os
import json
import random
from datetime import datetime
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import List, Optional
from google import genai
from motor.motor_asyncio import AsyncIOMotorClient

from database import connect_to_mongo, close_mongo_connection, get_db
from dependencies import get_current_user
from routes import auth as auth_routes, stats as stats_routes

load_dotenv()

# ---------------------------------------------------------------------------
# Gemini schema definitions
# ---------------------------------------------------------------------------
class GeminiQuestion(BaseModel):
    question_text: str = Field(description="The actual quiz question.")
    options: List[str] = Field(description="Exactly 4 multiple-choice options.")
    correct_answer: str = Field(description="The exact text of the correct option.")


class GeminiQuizData(BaseModel):
    questions: List[GeminiQuestion] = Field(description="List of unique quiz questions.")


# ---------------------------------------------------------------------------
# Request / response models matching the frontend (script-game.js) contract
# ---------------------------------------------------------------------------
class QuizRequest(BaseModel):
    count: int = 10
    difficulty: str = "easy"
    category: Optional[str] = "general"
    topic: Optional[str] = "General Knowledge"
    questionType: Optional[str] = "mixed"
    poolKey: Optional[str] = ""
    recentQuestions: Optional[List[str]] = []
    requestNonce: Optional[str] = ""


class FrontendQuestion(BaseModel):
    question: str
    options: List[str]
    correctIndex: int
    category: str
    points: int


class QuizResponse(BaseModel):
    questions: List[FrontendQuestion]


# /start-game and /submit-answers payloads (REST-style API surface)
class StartGameRequest(BaseModel):
    topic: str = "General Knowledge"
    difficulty: str = "easy"
    count: int = 10


class StartGameResponse(BaseModel):
    questions: List[FrontendQuestion]


class SubmittedAnswer(BaseModel):
    questionIndex: int
    selectedIndex: int


class SubmitAnswersRequest(BaseModel):
    questions: List[FrontendQuestion]
    answers: List[SubmittedAnswer]


class SubmitAnswersResponse(BaseModel):
    score: int
    maxScore: int
    correctCount: int
    incorrectCount: int
    accuracy: float
    results: List[dict]


# ---------------------------------------------------------------------------
# App + Gemini client
# ---------------------------------------------------------------------------
app = FastAPI(title="Quiz Master API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = genai.Client()  # picks up GEMINI_API_KEY from environment

DIFFICULTY_POINTS = {"easy": 10, "medium": 12, "hard": 15}


# ---------------------------------------------------------------------------
# Core generation logic (shared by /api/quiz and /start-game)
# ---------------------------------------------------------------------------
def generate_questions_from_gemini(
    topic: str,
    difficulty: str,
    count: int,
    question_type: str = "mixed",
    recent_questions: Optional[List[str]] = None,
) -> List[FrontendQuestion]:
    recent_questions = recent_questions or []

    qtype_hint = {
        "factual": "Focus on direct factual recall questions.",
        "scenario": "Frame questions as short scenarios or situational reasoning problems.",
        "rapid-fire": "Keep questions short, punchy, and quick to answer.",
        "mixed": "Use a healthy mix of factual, scenario-based, and quick-fire questions.",
    }.get(question_type or "mixed", "Use a healthy mix of question styles.")

    avoid_clause = ""
    if recent_questions:
        sample = recent_questions[:15]
        avoid_clause = (
            " Avoid repeating or closely rephrasing any of these previously used questions: "
            + " | ".join(sample)
        )

    prompt = (
        f"Generate {count} unique, completely non-repeating multiple-choice quiz questions "
        f"about the topic: '{topic}'. Difficulty level: {difficulty}. {qtype_hint} "
        f"Ensure the correct answer exactly matches one of the 4 options, and that all "
        f"4 options are plausible and roughly similar in length.{avoid_clause}"
    )

    try:
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt,
            config={
                "response_mime_type": "application/json",
                "response_schema": GeminiQuizData,
                "temperature": 0.85,
            },
        )
        raw = json.loads(response.text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Gemini generation failed: {e}")

    points = DIFFICULTY_POINTS.get(difficulty, 10)
    questions: List[FrontendQuestion] = []

    for q in raw.get("questions", []):
        options = q.get("options", [])
        correct = q.get("correct_answer", "")
        text = q.get("question_text", "")

        if not text or len(options) != 4 or correct not in options:
            continue

        correct_index = options.index(correct)

        questions.append(
            FrontendQuestion(
                question=text.strip(),
                options=[str(o).strip() for o in options],
                correctIndex=correct_index,
                category=topic,
                points=points,
            )
        )

    if not questions:
        raise HTTPException(status_code=502, detail="Gemini returned no usable questions.")

    return questions


# ---------------------------------------------------------------------------
# /api/quiz - consumed directly by the frontend (script-game.js)
# ---------------------------------------------------------------------------
@app.post("/api/quiz", response_model=QuizResponse)
def api_quiz(payload: QuizRequest):
    topic = payload.topic or payload.category or "General Knowledge"

    questions = generate_questions_from_gemini(
        topic=topic,
        difficulty=payload.difficulty,
        count=payload.count,
        question_type=payload.questionType,
        recent_questions=payload.recentQuestions,
    )

    random.shuffle(questions)
    return QuizResponse(questions=questions)


# ---------------------------------------------------------------------------
# /start-game - REST-style endpoint for external/API consumers
# ---------------------------------------------------------------------------
@app.post("/start-game", response_model=StartGameResponse)
def start_game(payload: StartGameRequest):
    questions = generate_questions_from_gemini(
        topic=payload.topic,
        difficulty=payload.difficulty,
        count=payload.count,
    )
    return StartGameResponse(questions=questions)


# ---------------------------------------------------------------------------
# /submit-answers - score a completed quiz
# ---------------------------------------------------------------------------
@app.post("/submit-answers", response_model=SubmitAnswersResponse)
async def submit_answers(payload: SubmitAnswersRequest, user=Depends(get_current_user), db=Depends(get_db)):
    if db is None:
        raise HTTPException(status_code=503, detail="Database is not connected")
    if len(payload.answers) != len(payload.questions):
        raise HTTPException(
            status_code=400,
            detail="Number of answers must match number of questions.",
        )
    answers_by_index = {answer.questionIndex: answer for answer in payload.answers}
    expected_indexes = set(range(len(payload.questions)))
    if set(answers_by_index.keys()) != expected_indexes:
        raise HTTPException(
            status_code=400,
            detail="Answers must include each questionIndex exactly once.",
        )

    score = 0
    max_score = 0
    correct_count = 0
    results = []

    for index, q in enumerate(payload.questions):
        a = answers_by_index[index]
        max_score += q.points
        is_correct = a.selectedIndex == q.correctIndex
        if is_correct:
            score += q.points
            correct_count += 1

        results.append(
            {
                "questionIndex": index,
                "question": q.question,
                "category": q.category,
                "correct": is_correct,
                "correctIndex": q.correctIndex,
                "selectedIndex": a.selectedIndex,
                "points": q.points,
                "pointsAwarded": q.points if is_correct else 0,
            }
        )

    total = len(payload.questions)
    incorrect_count = total - correct_count
    accuracy = round((correct_count / total) * 100, 2) if total else 0.0
    now = datetime.utcnow()
    topic = payload.questions[0].category if payload.questions else "unknown"

    await db.user_stats.update_one(
        {"user_id": user["_id"]},
        {
            "$setOnInsert": {
                "user_id": user["_id"],
                "created_at": now,
            },
            "$inc": {
                "total_correct": correct_count,
                "total_incorrect": incorrect_count,
                "total_games": 1,
                "total_score": score,
            },
            "$set": {
                "last_topic": topic,
                "last_score": score,
                "last_accuracy": accuracy,
                "updated_at": now,
            },
        },
        upsert=True,
    )

    await db.quiz_sessions.insert_one({
        "user_id": user["_id"],
        "topic": topic,
        "question_count": total,
        "correct_count": correct_count,
        "incorrect_count": incorrect_count,
        "score": score,
        "max_score": max_score,
        "accuracy": accuracy,
        "results": results,
        "played_at": now,
    })

    return SubmitAnswersResponse(
        score=score,
        maxScore=max_score,
        correctCount=correct_count,
        incorrectCount=incorrect_count,
        accuracy=accuracy,
        results=results,
    )


# ---------------------------------------------------------------------------
# Static frontend
# ---------------------------------------------------------------------------
STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")

app.mount("/assets", StaticFiles(directory=STATIC_DIR), name="assets")

# Include auth + stats routes
app.include_router(auth_routes.router)
app.include_router(stats_routes.router)


@app.on_event("startup")
async def startup():
    await connect_to_mongo()


@app.on_event("shutdown")
async def shutdown():
    await close_mongo_connection()


@app.get("/{full_path:path}")
def serve_frontend(full_path: str):
    requested = os.path.join(STATIC_DIR, full_path)
    if full_path and os.path.isfile(requested):
        return FileResponse(requested)
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))

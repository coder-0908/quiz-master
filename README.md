# Quiz Master - Integrated App

## Structure

```text
quiz_app/
├── main.py
├── auth.py
├── database.py
├── dependencies.py
├── requirements.txt
├── .env
├── routes/
│   ├── auth.py
│   └── stats.py
└── static/
    ├── index.html
    ├── style-game.css
    ├── script-game.js
    └── categories.config.json
```

## Run

```bash
pip install -r requirements.txt --break-system-packages
uvicorn main:app --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000`. The frontend is served directly by the backend.

Make sure MongoDB is running locally, or set `MONGODB_URI` in `.env`.
The app uses `MONGODB_DB=quiz_app` by default.

## Environment

Copy `.env.example` to `.env` and fill in your real secrets.
The `.env` file is ignored by Git and should not be committed to GitHub.

```text
GEMINI_API_KEY=your_gemini_key
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB=quiz_app
JWT_SECRET=use_a_long_random_secret
JWT_EXPIRE_MINUTES=60
```

## Endpoints

- `POST /auth/register` - creates a MongoDB user, initializes that user's stats document, and returns a JWT access token.
- `POST /auth/login` - verifies the user password and returns a JWT access token.
- `GET /auth/me` - returns the signed-in user and their current totals.
- `POST /api/quiz` - used by the frontend to fetch a batch of questions.
- `POST /start-game` - REST-style endpoint for external API consumers.
- `POST /submit-answers` - scores a completed quiz server-side. Requires `Authorization: Bearer <token>`, returns the score payload, and saves the result in MongoDB.
- `GET /api/stats/me` - returns the current user's total right answers, wrong answers, games, score, accuracy, and recent sessions.
- `GET /api/sessions/me` - returns the latest saved quiz sessions for the signed-in user.

## MongoDB Collections

- `users` - one document per registered user, with unique `email`, password hash, role, and timestamps.
- `user_stats` - one document per user, keyed by `user_id`, storing `total_correct`, `total_incorrect`, `total_games`, and `total_score`.
- `quiz_sessions` - one document per completed quiz, storing the user's answers, correct/wrong counts, score, max score, accuracy, topic, and played time.

## Notes

- The lobby includes an account panel. Signed-in players get JWT-backed result saving; guests can still play without saving stats.
- `categories.config.json` defines the category/subcategory taxonomy shown in the lobby.
- Answer checking still happens client-side during play, while `/submit-answers` verifies and persists the completed quiz for authenticated users.

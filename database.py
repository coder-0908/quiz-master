import os
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING
from typing import Optional

client: Optional[AsyncIOMotorClient] = None
db = None

async def create_indexes(database):
    await database.users.create_index([("email", ASCENDING)], unique=True)
    await database.user_stats.create_index([("user_id", ASCENDING)], unique=True)
    await database.quiz_sessions.create_index([("user_id", ASCENDING), ("played_at", ASCENDING)])

async def connect_to_mongo():
    global client, db
    if client is None:
        uri = os.environ.get("MONGODB_URI", "mongodb://localhost:27017")
        client = AsyncIOMotorClient(uri)
        db_name = os.environ.get("MONGODB_DB", "quiz_app")
        db = client[db_name]
        await create_indexes(db)
    return db

async def close_mongo_connection():
    global client, db
    if client:
        client.close()
        client = None
        db = None

def get_db():
    return db

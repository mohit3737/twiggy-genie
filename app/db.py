import os

from dotenv import load_dotenv
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

load_dotenv()

raw_url = os.getenv("DATABASE_URL", "sqlite:///./twiggy.db")
if raw_url.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg://" + raw_url[len("postgres://") :]
elif raw_url.startswith("postgresql://") and "+psycopg" not in raw_url:
    DATABASE_URL = "postgresql+psycopg://" + raw_url[len("postgresql://") :]
else:
    DATABASE_URL = raw_url

connect_args = (
    {"check_same_thread": False, "timeout": 10.0}
    if DATABASE_URL.startswith("sqlite")
    else {}
)
engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)

if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _configure_sqlite(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass

import os
from contextlib import contextmanager
from pathlib import Path

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://finanzen:finanzen@localhost:5432/finanzen")

pool = ConnectionPool(DATABASE_URL, min_size=1, max_size=8, kwargs={"row_factory": dict_row}, open=False)


def open_pool():
    if pool.closed:
        pool.open(wait=True, timeout=60)


@contextmanager
def conn():
    open_pool()
    with pool.connection() as c:
        yield c


def init_schema():
    sql = (Path(__file__).parent / "schema.sql").read_text(encoding="utf-8")
    with conn() as c:
        # serialize concurrent starts
        c.execute("SELECT pg_advisory_lock(4711)")
        try:
            c.execute(sql)
            c.commit()
        finally:
            c.execute("SELECT pg_advisory_unlock(4711)")
            c.commit()

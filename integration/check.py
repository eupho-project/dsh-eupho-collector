"""Pinned Core integration: fresh PG cluster, HTTPS, synthetic DSH events, real task commit.

No Tenon daemon or DSH profile. Run in an isolated Core development environment.
"""

import asyncio
import base64
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
from hashlib import sha256
from pathlib import Path
from uuid import uuid7

import uvicorn
from src.eupho_core.cluster import Cluster
from src.eupho_core.processing import grants
from src.eupho_core.processing.capabilities import parse_description, register_formats
from src.eupho_core.processing.live_tasks import LiveRun, schedule
from src.eupho_core.processing.registry import Processor
from src.eupho_core.raw_data.storage import get_record, verified_file
from src.eupho_core.server import create_app
from tests.candidates import complete

HERE = Path(__file__).resolve().parent
PROJECTS = HERE.parents[1]
sys.path.insert(0, str(PROJECTS / "eupho-ai-conversation"))
sys.path.insert(1, str(PROJECTS / "eupho-formats/examples/ai-conversation/v1"))
import processor
from synthetic import payloads


def publish(run, db):
    job = run.claim(db)
    assert job is not None and run.claim(db) is None
    raw = get_record(db, job.user_id, job.task.raw_data_id)
    with verified_file(db, raw) as source:
        received = source.read()
    assert (
        len(received) == raw.file_size_bytes
        and sha256(received).hexdigest() == raw.sha256
    )
    meta = raw.model_dump(mode="json")
    processor.check_input(meta)
    rows = processor.process(received, meta)
    assert len(rows) == 2
    assert complete(db, run, job, rows, verified=True, current=lambda: True)
    with db.connect() as conn:
        results = conn.execute(
            "SELECT type, content FROM records ORDER BY started_at, data->>'message_index'"
        ).fetchall()
        messages = [row["content"] for row in results if row["type"] == "ai_message"]
        assert sum(r["type"] == "base" for r in results) == 4
        assert messages == [
            "用户（1/1）：合成表格[文件]和说明[音频][视频 · 不可用]",
            "助手（1/1）：已绘制。[图片]",
        ], messages
        print(
            "OK: 4 raw objects, 1 committed processing task, 2 ai_message rows:",
            *messages,
            sep="\n",
        )


async def check_reader(db):
    """Use existing Records Python methods, with an in-process Context test adapter."""
    from src.eupho_core.records.catalog import CatalogQuery, catalog
    from src.eupho_core.records.models import RecordQuery
    from src.eupho_core.records.storage import list_records

    sys.path.insert(0, str(PROJECTS / "eupho-records"))
    from records import browse, record_types

    async def context(*, method, parent_id, arguments):
        assert parent_id == 1 and arguments["user_context"] == "synthetic"
        filters = arguments["filter"]
        if method == "read_record_types":
            page = catalog(db, 1, "type", CatalogQuery.model_validate(filters))
        else:
            assert method == "read_records"
            query = RecordQuery.model_validate(filters)
            page = list_records(db, 1, query)
            assert not list_records(db, 2, query).items
        return page.model_dump(mode="json")

    options = {"parent_id": 1, "user_context": "synthetic", "call_core": context}
    assert (await record_types({}, **options))["items"] == ["ai_message", "base"]
    default = await browse({}, **options)
    assert default == await browse({"types": ["ai_message"]}, **options)
    assert len(default["items"]) == 2 and default["skipped"] == 0
    for item in default["items"]:
        assert item["type"] == "ai_message" and item["content"] and "data" not in item
    print("OK: Records category, default view, filter and other-account isolation")


async def check(root, db, password):
    desc = parse_description(processor.DESCRIPTION)
    proc = Processor("eupho.ai_conversation.messages", "0.1.0", desc.spec)
    run = LiveRun(proc, lambda: True)
    with db.connect() as conn:
        register_formats(conn, desc)
        # Only the disposable test account, only the exact declared input.
        conn.execute(
            "INSERT INTO processor_access(user_id,processor,enabled,policy_revision,approved_inputs) VALUES(1,%s,true,%s,%s)",
            (proc.id, uuid7(), grants.encode(grants.atoms(desc.spec))),
        )
    app = create_app(db)
    app.state.on_upload = lambda: schedule([run])
    cert, key = root / "cert.pem", root / "key.pem"
    await asyncio.to_thread(
        subprocess.run,
        [
            "openssl",
            "req",
            "-newkey",
            "rsa:2048",
            "-x509",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-keyout",
            key,
            "-out",
            cert,
        ],
        check=True,
        timeout=30,
        stderr=subprocess.PIPE,
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

        class TestServer(uvicorn.Server):
            async def startup(self, *args, **kwargs):
                await super().startup(*args, **kwargs)
                ready.set()

        ready = asyncio.Event()
        server = TestServer(
            uvicorn.Config(
                app,
                ssl_keyfile=str(key),
                ssl_certfile=str(cert),
                log_level="warning",
                access_log=False,
            )
        )
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            await asyncio.wait_for(ready.wait(), 10)
            files = {k: base64.b64encode(v).decode() for k, v in payloads().items()}
            await asyncio.to_thread(
                subprocess.run,
                ["node", HERE / "send.mjs", str(root / "queue"), str(port)],
                env={
                    "PATH": os.environ["PATH"],
                    "NODE_EXTRA_CA_CERTS": str(cert),
                    "ACF_DSH_INSTALL": os.environ.get("ACF_DSH_INSTALL", ""),
                },
                input=json.dumps({"password": password, "files": files}).encode(),
                timeout=50,
                check=True,
            )
            publish(run, db)
            if os.environ.get("ACF_CHECK_READER") == "1":
                await check_reader(db)
        finally:
            server.should_exit = True
            await task


def main():
    if not __debug__:
        raise RuntimeError("run without -O")
    with tempfile.TemporaryDirectory(prefix="acf-pg-") as tmp:
        root = Path(tmp).resolve()
        for path in ("data", "runtime", "cache"):
            (root / path).mkdir(mode=0o700)
        cache = root / "cache"
        # Reuse ONLY the pinned archive, not live binaries or configuration.
        if len(sys.argv) == 2:
            jar = Path(sys.argv[1]).resolve(strict=True)
            if jar.suffix != ".jar" or not jar.is_file():
                raise ValueError("expected a PostgreSQL archive")
            (cache / "postgresql").mkdir(mode=0o700)
            (cache / "postgresql" / jar.name).write_bytes(jar.read_bytes())
        os.environ["TENON_MODULE_CACHE"] = str(cache)
        cluster = Cluster(
            {key: str(root / key) for key in ("data", "runtime", "cache")}
        )
        password = secrets.token_hex(20)
        with cluster.open(
            {"initial_admin": {"username": "sample", "password": password}}
        ) as (_, db):
            asyncio.run(check(root, db, password))


if __name__ == "__main__":
    main()

"""Measure real local FastAPI + uvicorn concurrency, latency, memory (RSS), and deployment footprint."""
from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DISCOVERY_PATH = Path(
    r"C:\Users\abdul\.gemini\antigravity\brain\ddbbd62b-0d54-4cc3-ac6b-3a6f65ae8554\scratch\phase1_discovery.json"
)
BENCH_REPORT_PATH = ROOT / "models" / "benchmark_report.json"

PROMPTS = [
    "Zinger Burger price kya hai?",
    "2 zngr aur 1 cok 1.5l add kro",
    "What is the delivery fee for 8 km?",
    "ڈیل 5 کی قیمت بتائیں",
    "Who is the Prime Minister of Pakistan?",
    "Chicken Tikka pizza chahiye",
    "EasyPaisa account number batao",
    "Recommend something under 1000 PKR",
]


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def dir_size_mb(path: Path) -> float:
    if not path.exists():
        return 0.0
    total = sum(f.stat().st_size for f in path.rglob("*") if f.is_file())
    return round(total / (1024 * 1024), 2)


def measure_venv_runtime_mb(site_packages: Path) -> dict[str, float]:
    dev_prefixes = ("pytest", "_pytest", "pluggy", "iniconfig", "pygments", "pip", "setuptools", "wheel")
    total_bytes = 0
    runtime_bytes = 0
    if site_packages.exists():
        for entry in site_packages.iterdir():
            sz = entry.stat().st_size if entry.is_file() else sum(f.stat().st_size for f in entry.rglob("*") if f.is_file())
            total_bytes += sz
            low = entry.name.lower()
            if not any(low.startswith(p) for p in dev_prefixes):
                runtime_bytes += sz
    return {
        "total_site_packages_mb": round(total_bytes / (1024 * 1024), 2),
        "runtime_only_site_packages_mb": round(runtime_bytes / (1024 * 1024), 2),
    }


def get_process_rss_mb(pid: int) -> float | None:
    """Measure RSS across launcher + child Python worker processes on Windows."""
    try:
        ps = (
            f"$pids = @({pid}) + (Get-CimInstance Win32_Process -Filter \"ParentProcessId={pid}\" | Select-Object -ExpandProperty ProcessId); "
            f"($pids | ForEach-Object {{ (Get-Process -Id $_ -ErrorAction SilentlyContinue).WorkingSet64 }} | Measure-Object -Sum).Sum"
        )
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-Command", ps],
            text=True,
        ).strip()
        return round(int(float(out)) / (1024 * 1024), 2)
    except Exception:
        return None


async def run_concurrency_tier(base_url: str, concurrency: int) -> dict[str, float]:
    async with httpx.AsyncClient(timeout=20.0) as client:
        async def one_req(i: int) -> tuple[bool, float]:
            t0 = time.perf_counter()
            r = await client.post(
                f"{base_url}/chat",
                json={"text": PROMPTS[i % len(PROMPTS)], "session_id": f"bench_{concurrency}_{i}"},
            )
            dt_ms = (time.perf_counter() - t0) * 1000.0
            ok = r.status_code == 200 and bool(r.json().get("reply"))
            return ok, dt_ms

        t_wall0 = time.perf_counter()
        results = await asyncio.gather(*(one_req(i) for i in range(concurrency)))
        wall_s = time.perf_counter() - t_wall0

    oks = [ok for ok, _ in results]
    lats = [ms for _, ms in results]
    return {
        "concurrency": concurrency,
        "success_count": sum(oks),
        "error_count": len(oks) - sum(oks),
        "wall_seconds": round(wall_s, 3),
        "rps": round(concurrency / wall_s, 2) if wall_s else 0.0,
        "p50_ms": round(float(np.percentile(lats, 50)), 2),
        "p95_ms": round(float(np.percentile(lats, 95)), 2),
        "p99_ms": round(float(np.percentile(lats, 99)), 2),
        "max_ms": round(float(max(lats)), 2),
    }


def main() -> int:
    port = free_port()
    base_url = f"http://127.0.0.1:{port}"

    # Boot tiny wrapper script that preloads static snapshot & runs uvicorn on free port (no prod DB mutation)
    runner_code = f"""
import json, sys
from pathlib import Path
import uvicorn
sys.path.insert(0, {str(ROOT)!r})
from app.knowledge import set_static_test_catalog
from app.main import app
snap = json.loads(Path({str(DISCOVERY_PATH)!r}).read_text(encoding='utf-8'))
set_static_test_catalog(snap['db']['menu_items']['rows'], snap['db']['categories']['rows'])
uvicorn.run(app, host='127.0.0.1', port={port}, log_level='warning')
"""
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False, encoding="utf-8") as tf:
        tf.write(runner_code)
        tmp_script = tf.name

    t_boot0 = time.perf_counter()
    env = {k: v for k, v in os.environ.items() if k not in {"GROQ_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"}}
    proc = subprocess.Popen([sys.executable, tmp_script], env=env, cwd=str(ROOT))

    try:
        # Poll /health for cold startup measurement
        boot_ms = None
        for _ in range(100):
            try:
                r = httpx.get(f"{base_url}/health", timeout=2.0)
                if r.status_code == 200 and r.json().get("model_loaded"):
                    boot_ms = round((time.perf_counter() - t_boot0) * 1000.0, 1)
                    break
            except Exception:
                time.sleep(0.1)
        if boot_ms is None:
            raise RuntimeError("Uvicorn test server failed to start")

        rss_before = get_process_rss_mb(proc.pid)

        # Warm single-request latencies (30 sequential requests)
        seq_lats = []
        with httpx.Client(timeout=10.0) as client:
            for i in range(30):
                t0 = time.perf_counter()
                r = client.post(
                    f"{base_url}/chat",
                    json={"text": PROMPTS[i % len(PROMPTS)], "session_id": f"seq_{i}"},
                )
                assert r.status_code == 200
                seq_lats.append((time.perf_counter() - t0) * 1000.0)

        # Simultaneous concurrency tiers
        tiers = []
        for n in [10, 25, 50, 100]:
            tiers.append(asyncio.run(run_concurrency_tier(base_url, n)))

        rss_after = get_process_rss_mb(proc.pid)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        Path(tmp_script).unlink(missing_ok=True)

    # Footprint measurements
    venv_stats = measure_venv_runtime_mb(ROOT / ".venv" / "Lib" / "site-packages")
    footprint = {
        "model_bundle_mb": round((ROOT / "models" / "amirbot_bundle.joblib").stat().st_size / (1024 * 1024), 3),
        "app_code_mb": dir_size_mb(ROOT / "app"),
        "datasets_mb": dir_size_mb(ROOT / "datasets"),
        **venv_stats,
        "estimated_deploy_bundle_uncompressed_mb": round(
            venv_stats["runtime_only_site_packages_mb"]
            + dir_size_mb(ROOT / "app")
            + ((ROOT / "models" / "amirbot_bundle.joblib").stat().st_size / (1024 * 1024))
            + 0.1,  # responses.json only needed at runtime
            2,
        ),
    }

    report = {
        "cold_boot_ms": boot_ms,
        "rss_memory_mb": {"idle_after_load": rss_before, "after_concurrency_load": rss_after},
        "sequential_30_requests": {
            "p50_ms": round(float(np.percentile(seq_lats, 50)), 2),
            "p95_ms": round(float(np.percentile(seq_lats, 95)), 2),
            "max_ms": round(float(max(seq_lats)), 2),
        },
        "concurrent_tiers": tiers,
        "footprint": footprint,
    }
    BENCH_REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

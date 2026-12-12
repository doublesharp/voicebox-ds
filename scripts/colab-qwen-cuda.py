"""Run Voicebox's real CUDA tests on one disposable Colab L4 from a Mac."""

import argparse
import base64
import inspect
import json
from pathlib import Path
import subprocess
import tempfile
import zlib

ROOT = Path(__file__).resolve().parents[1]

# Never bundle the checkout, user data, caches or a local recording. The model
# registry also imports MOSS and its scheduler when enumerating available engines.
MODULES = {
    "": "__init__ config",
    "backends": "__init__ base moss_tts_backend pytorch_backend qwen_assets qwen_cuda_variants qwen_cudagraph",
    "services": "__init__ inference_scheduler",
    "utils": "__init__ async_work audio audio_leveling cache hf_offline_patch hf_progress native_stream "
    "platform_detect progress tasks",
    "tests": "__init__ test_qwen_cudagraph_cuda test_qwen_cudagraph_cuda_cycles test_qwen_cudagraph_cuda_switch",
}


def bundle(root):
    paths = [Path("backend/pyproject.toml")]
    for folder, names in MODULES.items():
        paths.extend(Path("backend", folder, name + ".py") for name in names.split())
    files = {}
    for path in paths:
        source = root / path
        if source.resolve() != source or not source.is_file():
            raise ValueError(f"Expected a regular source file at {path}")
        text = source.read_text(encoding="utf-8")
        if path.suffix == ".py":
            compile(text, str(path), "exec")
        files[path.as_posix()] = text
    return base64.b64encode(zlib.compress(json.dumps(files).encode())).decode("ascii")


def remote_job(mode):
    """Runs in a new Python process on Colab, with an isolated Hugging Face cache."""
    import json
    import os
    from pathlib import Path
    import subprocess
    import sys
    import xml.etree.ElementTree as ET

    root = Path.cwd()
    refs = root / "refs"
    refs.mkdir()
    report = root / "report.json"
    os.environ.update(
        PYTHONPATH=str(root),
        HF_HOME=str(root / "hf"),
        HF_HUB_CACHE=str(root / "hf/hub"),
        VOICEBOX_TEST_REFS=str(refs),
        VOICEBOX_CUDAGRAPH_REPORT=str(report),
        USE_TF="0",
        USE_FLAX="0",
        TOKENIZERS_PARALLELISM="false",
        OMP_NUM_THREADS="2",
        HF_HUB_DISABLE_PROGRESS_BARS="1",
    )
    subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv"], check=True)
    pip = ["uv", "pip", "install", "--system"]
    subprocess.run(
        [
            *pip,
            "transformers==4.57.6",
            "pytest-asyncio",
            "onnxruntime",
            "sox",
            "einops",
            "torchaudio",
            "psutil",
        ],
        check=True,
    )
    subprocess.run([*pip, "--no-deps", "qwen-tts==0.1.1", "faster-qwen3-tts==0.3.2"], check=True)
    subprocess.run(["apt-get", "-qq", "update"], check=True)
    subprocess.run(["apt-get", "-qq", "install", "-y", "espeak-ng", "sox"], check=True)

    import librosa
    import soundfile as sf
    from huggingface_hub import snapshot_download
    from backend.backends.qwen_cuda_variants import (
        QWEN_CUDA_GRAPH_REQUIRED_FILES,
        QWEN_CUDA_GRAPH_VARIANTS,
        cuda_graph_unavailable_reason,
    )

    reason = cuda_graph_unavailable_reason()
    if reason:
        raise RuntimeError(reason)
    with (refs / "REFERENCES.txt").open("w") as index:
        for name, voice, text in (
            (
                "ref-a-af_heart.wav",
                "en+f3",
                "The quick brown fox jumps over the lazy dog near the quiet river bank.",
            ),
            (
                "ref-b-am_michael.wav",
                "en+m3",
                "A warm breeze moved across the harbor while the morning ferry pulled away.",
            ),
        ):
            raw = refs / "raw.wav"
            subprocess.run(["espeak-ng", "-v", voice, "-s", "150", "-w", str(raw), text], check=True)
            audio, rate = librosa.load(raw, sr=24000, mono=True)
            sf.write(refs / name, audio, rate, subtype="PCM_16")
            print(f"{name}|espeak-ng-{voice}|{text}", file=index)

    sizes = ["0.6B-cudagraph"] if mode == "smoke" else ["0.6B-cudagraph", "1.7B-cudagraph"]
    for size in sizes:
        model = QWEN_CUDA_GRAPH_VARIANTS[size]
        print("Downloading", size, model.revision, flush=True)
        snapshot_download(
            model.hf_repo_id, revision=model.revision, allow_patterns=list(QWEN_CUDA_GRAPH_REQUIRED_FILES)
        )

    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", VOICEBOX_CUDAGRAPH_SIZES=",".join(sizes))
    for suffix in [""] if mode == "smoke" else ["", "_cycles", "_switch"]:
        # Separate processes are required by the memory tests.
        args = [
            sys.executable,
            "-m",
            "pytest",
            "-q",
            "-x",
            "-rs",
            "-c",
            "backend/pyproject.toml",
            "--junitxml=tests.xml",
            f"backend/tests/test_qwen_cudagraph_cuda{suffix}.py",
        ]
        if mode == "smoke":
            args.extend(["-k", "host_lists_the_variant or replay_is_seed_reproducible"])
        subprocess.run(args, check=True)
        if ET.parse("tests.xml").find(".//skipped") is not None:
            raise RuntimeError("A required GPU test was skipped")
    results = json.loads(report.read_text())
    print("GPU", results["gpu"], "Torch", results["torch"])
    for size in sizes:
        sample = results["sizes"][size]
        print(
            size,
            "load seconds",
            sample["load_s"],
            "warm seconds",
            sample["warm_same_seed_s"]["p50"],
            "first streaming frame seconds",
            sample.get("streaming", {}).get("first_frame_s"),
        )


def make_script(payload, mode):
    # Colab's run command transfers one script. Bound the actual remote work
    # independently of the CLI's timeout, which only limits silence.
    seconds = 360 if mode == "smoke" else 900
    job = inspect.getsource(remote_job) + f"\nremote_job({mode!r})\n"
    return f"""import base64, json, subprocess, sys, tempfile, zlib
from pathlib import Path
with tempfile.TemporaryDirectory(dir="/content") as work:
    for name, source in json.loads(zlib.decompress(base64.b64decode({payload!r}))).items():
        path = Path(work, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(source, encoding="utf-8")
    job = Path(work, "check.py")
    job.write_text({job!r}, encoding="utf-8")
    # The Colab kernel only forwards its own Python output to the CLI.
    result = subprocess.run([sys.executable, "-u", str(job)], cwd=work, timeout={seconds},
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    print(result.stdout[-5000:], flush=True)
    result.check_returncode()
"""


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", choices=("smoke", "full"), help="Start an L4. Omit for a local dry run.")
    args = parser.parse_args(argv)
    payload = bundle(ROOT)
    script = make_script(payload, args.run or "smoke")
    compile(script, "voicebox-colab.py", "exec")
    if not args.run:
        print("Local bundle ready. No GPU started. Use --run smoke for 0.6B or --run full for both sizes.")
        return
    with tempfile.TemporaryDirectory(prefix="voicebox-colab-") as work:
        path = Path(work, "voicebox-colab.py")
        path.write_text(script, encoding="utf-8")
        # No --keep and no named session to accidentally reuse or stop.
        subprocess.run(["colab", "run", "--gpu", "L4", "--timeout", "960", str(path)], check=True)


if __name__ == "__main__":
    main()

"""The launcher can be exercised without allocating a GPU or contacting Colab."""

import base64
import importlib.util
import json
from pathlib import Path
import subprocess
import zlib

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "colab-qwen-cuda.py"
SPEC = importlib.util.spec_from_file_location("colab_qwen_cuda", SCRIPT)
launcher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(launcher)


def test_local_plan_never_starts_colab(monkeypatch, capsys):
    def unexpected(*args, **kwargs):
        pytest.fail("dry run started an external command")

    monkeypatch.setattr(subprocess, "run", unexpected)
    launcher.main([])
    assert "No GPU started" in capsys.readouterr().out


def test_bundle_limits_inputs_and_rejects_redirects(tmp_path):
    files = json.loads(zlib.decompress(base64.b64decode(launcher.bundle(launcher.ROOT))))
    assert "backend/backends/pytorch_backend.py" in files
    assert "backend/tests/test_qwen_cudagraph_cuda_switch.py" in files
    assert all(name.startswith("backend/") and name.endswith((".py", "pyproject.toml")) for name in files)
    for name, text in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    extra = tmp_path / "backend/extra.py"
    extra.write_text("unrelated")
    assert launcher.bundle(tmp_path) == launcher.bundle(launcher.ROOT)
    source = tmp_path / "backend/config.py"
    source.unlink()
    source.symlink_to(extra)
    with pytest.raises(ValueError, match="config.py"):
        launcher.bundle(tmp_path)


@pytest.mark.parametrize("mode, seconds", [("smoke", 360), ("full", 900)])
def test_one_bounded_ephemeral_run_and_cleanup_even_on_error(mode, seconds, monkeypatch):
    commands = []

    def simulate(args, *, check):
        commands.append(args)
        assert check and args[:-1] == ["colab", "run", "--gpu", "L4", "--timeout", "960"]
        script = Path(args[-1]).read_text()
        constants = compile(script, "colab.py", "exec").co_consts
        assert seconds in constants
        job = next(
            value for value in constants if isinstance(value, str) and value.startswith("def remote_job")
        )
        compile(job, "job.py", "exec")
        assert job.strip().endswith(f"remote_job('{mode}')")
        raise subprocess.CalledProcessError(1, args)

    monkeypatch.setattr(subprocess, "run", simulate)
    with pytest.raises(subprocess.CalledProcessError):
        launcher.main(["--run", mode])
    assert len(commands) == 1
    assert not Path(commands[0][-1]).exists()


def test_remote_wrapper_forwards_test_output_and_failure(tmp_path, monkeypatch, capsys):
    payload = launcher.bundle(launcher.ROOT)
    script = launcher.make_script(payload, "smoke").replace('dir="/content"', f"dir={str(tmp_path)!r}")

    def failed_test(args, *, cwd, timeout, stdout, stderr, text):
        assert timeout == 360 and stdout == subprocess.PIPE and stderr == subprocess.STDOUT and text
        assert (Path(cwd) / "backend/backends/pytorch_backend.py").is_file()
        assert Path(args[-1]).read_text().strip().endswith("remote_job('smoke')")
        return subprocess.CompletedProcess(args, 1, stdout="test failed on L4")

    monkeypatch.setattr(subprocess, "run", failed_test)
    with pytest.raises(subprocess.CalledProcessError):
        exec(script, {})
    assert "test failed on L4" in capsys.readouterr().out
    assert not list(tmp_path.iterdir())

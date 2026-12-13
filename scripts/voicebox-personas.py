"""JSON CLI for the local Voicebox persona library. Run with --help for options."""

import argparse
import json
import sys
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import quote

import httpx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=17593)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("list")
    save = sub.add_parser(
        "save", help="Save a JSON manifest from stdin, including any recorded words."
    )
    save.add_argument(
        "--recording",
        type=Path,
        action="append",
        default=[],
        help="New reading in manifest order",
    )
    save.add_argument(
        "--guide",
        type=Path,
        action="append",
        default=[],
        help="One file per word with guide_id=upload",
    )
    for action in ("direction", "audition"):
        cmd = sub.add_parser(action, help="Pass the JSON request on stdin.")
        cmd.add_argument("persona_id")
    args = parser.parse_args()
    with httpx.Client(
        base_url=f"http://127.0.0.1:{args.port}/studio/v1/",
        timeout=180,
        trust_env=False,
    ) as client:
        if args.action == "list":
            response = client.get("personas")
        elif args.action == "save":
            manifest = json.load(sys.stdin)
            with ExitStack() as stack:
                files = [
                    (key, (path.name, stack.enter_context(path.open("rb"))))
                    for key, paths in [
                        ("files", args.recording),
                        ("guides", args.guide),
                    ]
                    for path in paths
                ]
                response = client.post(
                    "personas", data={"manifest": json.dumps(manifest)}, files=files
                )
        else:
            response = client.post(
                f"personas/{quote(args.persona_id, safe='')}/{args.action}",
                json=json.load(sys.stdin),
            )
        if response.is_error:
            print(
                json.dumps(
                    {
                        "error": response.json().get("detail"),
                        "status": response.status_code,
                    }
                ),
                file=sys.stderr,
            )
            return 1
        print(json.dumps(response.json()))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, httpx.HTTPError) as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        sys.exit(1)

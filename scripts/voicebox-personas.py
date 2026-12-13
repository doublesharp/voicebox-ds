"""JSON CLI for the local Voicebox persona library and Studio projects. Run with --help for options."""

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
    versions = sub.add_parser("versions", help="List earlier versions of a persona.")
    versions.add_argument("persona_id")
    restore = sub.add_parser("restore", help="Restore a version as a new revision.")
    restore.add_argument("persona_id")
    restore.add_argument("version", type=int)
    restore.add_argument("--revision", type=int, required=True)
    backup = sub.add_parser(
        "backup", help="Write a private pack including original recordings."
    )
    backup.add_argument("persona_id")
    backup.add_argument("file", type=Path)
    backup.add_argument("--revision", type=int, required=True)
    backup.add_argument("--current-only", action="store_true")
    restore_pack = sub.add_parser(
        "import", help="Create a new persona from a private pack."
    )
    restore_pack.add_argument("file", type=Path)
    sub.add_parser("projects")
    sub.add_parser(
        "create",
        help="Pass the project name, script and production type as JSON on stdin.",
    )
    for action in (
        "project",
        "pause",
        "resume",
        "cancel",
        "generate",
        "excerpt",
        "command",
    ):
        cmd = sub.add_parser(
            action,
            help="Generate, excerpt and command read a Studio v1 JSON body from stdin.",
        )
        cmd.add_argument("project_id")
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
        elif args.action == "projects":
            response = client.get("projects")
        elif args.action == "create":
            response = client.post("projects", json=json.load(sys.stdin))
        elif hasattr(args, "project_id"):
            path = "projects/" + quote(args.project_id, safe="")
            if args.action == "project":
                response = client.get(path)
            elif args.action in ("pause", "resume", "cancel"):
                response = client.post(f"{path}/production-queue/{args.action}")
            else:
                endpoint = {
                    "command": "commands",
                    "excerpt": "excerpt",
                    "generate": "generation-jobs",
                }[args.action]
                response = client.post(f"{path}/{endpoint}", json=json.load(sys.stdin))
        elif args.action == "import":
            with args.file.open("rb") as data:
                response = client.post(
                    "personas/import", files={"file": (args.file.name, data)}
                )
        elif args.action in ("versions", "restore", "backup"):
            path = "personas/" + quote(args.persona_id, safe="")
            if args.action == "versions":
                response = client.get(f"{path}/versions")
            elif args.action == "restore":
                response = client.post(
                    f"{path}/versions/{args.version}",
                    params={"revision": args.revision},
                )
            else:
                response = client.get(
                    f"{path}/pack",
                    params={
                        "revision": args.revision,
                        "all_versions": not args.current_only,
                    },
                )
                if response.is_success:
                    with args.file.open("xb") as output:
                        output.write(response.content)
                    print(
                        json.dumps(
                            {"file": str(args.file), "bytes": len(response.content)}
                        )
                    )
                    return 0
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

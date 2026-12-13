"""Check the Python span calculation against the exact function proved by Lean."""

import sys

from backend.studio.pronunciation import _rebase_tag


def cases():
    for old in range(1, 10):
        for new in range(10):
            spans = range(min(old, new) + 1)
            for left in spans:
                for right in spans:
                    for start in range(old):
                        for width in range(1, old - start + 1):
                            yield old, new, left, right, start, width


def main():
    count = 0
    for inputs, line in zip(cases(), sys.stdin, strict=True):
        *fields, output = line.split()
        if tuple(map(int, fields)) != inputs:
            raise ValueError(f"Unexpected Lean row at {inputs}: {line}")
        proved = None if output == "-" else int(output)
        result = _rebase_tag(*inputs)
        if result != proved:
            raise ValueError(f"Tag offset at {inputs}: Lean={proved}, Python={result}")
        count += 1
    print(f"Lean and Python agree on {count} tag offset cases.")


if __name__ == "__main__":
    main()

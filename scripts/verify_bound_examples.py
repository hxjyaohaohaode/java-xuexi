"""Compile only fixed course fixtures, never a student's or a model's program."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "backend/src/main/java/io/typeforge/tutor/UpperBoundGuidance.java"
TYPES = ("Byte", "Short", "Integer", "Long", "Float", "Double")
PROBE = """
package io.typeforge.tutor;

public final class BoundExampleProbe {
    public static void main(String[] args) {
        for (String type : args) {
            String answer = UpperBoundGuidance.correction("List<? extends Number>",
                type + " 不是 Number 的子类。");
            if (answer == null) throw new AssertionError(type);
            System.out.println(answer.split("\\n\\n")[1]);
        }
    }
}
"""


def run(folder, *command):
    return subprocess.run(
        command, cwd=folder, stdin=subprocess.DEVNULL, capture_output=True,
        text=True, encoding="utf-8", errors="replace", timeout=90,
    )


def verify(folder):
    javac = ("javac", "-J-XX:TieredStopAtLevel=1", "-J-XX:+UseSerialGC",
             "-proc:none", "-encoding", "UTF-8", "--release", "17", "-XDrawDiagnostics")
    version = run(folder, "javac", "-version").stdout.strip()
    if not version.startswith("javac 17."):
        raise RuntimeError("Use a JDK 17 compiler")
    (folder / "BoundExampleProbe.java").write_text(PROBE, encoding="utf-8")
    run(folder, *javac, "-d", ".", str(SOURCE), "BoundExampleProbe.java").check_returncode()
    rendered = run(folder, "java", "-Dfile.encoding=UTF-8", "-cp", ".",
                   "io.typeforge.tutor.BoundExampleProbe", *TYPES)
    rendered.check_returncode()
    expected = []
    for wrapper in TYPES:
        other, value = ("Integer", "1") if wrapper == "Double" else ("Double", "1.0")
        expected.append([
            f"List<{other}> data = new ArrayList<>();",
            f"data.add({value});",
            "List<? extends Number> source = data;",
            "Number n = source.get(0);  // 可以读取",
            f'source.add({wrapper}.valueOf("1"));  // 编译不通过',
        ])
    if rendered.stdout.splitlines() != [line for example in expected for line in example]:
        raise RuntimeError("The lesson and the independently specified Java examples differ")
    results = []
    for include_write in (False, True):
        files = []
        for wrapper, example in zip(TYPES, expected):
            # Only compile the constant, independently authored fixture above.
            lines = ["import java.util.*;", f"class Test{wrapper} {{ static void check() {{"]
            lines.extend(example if include_write else example[:-1])
            lines.extend(["source.clear();", "}}"])
            files.append(f"Test{wrapper}.java")
            (folder / files[-1]).write_text("\n".join(lines), encoding="utf-8")
        outcome = run(folder, *javac, *files)
        if not include_write:
            outcome.check_returncode()
            continue
        diagnostics = [s for s in outcome.stderr.splitlines() if "compiler.err." in s]
        if outcome.returncode != 1 or len(diagnostics) != len(TYPES):
            raise RuntimeError(outcome.stderr)
        for wrapper, file in zip(TYPES, files):
            line = next((s for s in diagnostics if s.startswith(file + ":7:")), "")
            if "compiler.err.cant.apply" not in line:
                raise RuntimeError(outcome.stderr)
            results.append({"type": wrapper, "readAndClear": "COMPILED",
                            "write": "COMPILE_ERROR", "line": 7, "diagnostic": line.split()[1]})
    return {"result": "PASS", "compiler": version, "examples": results,
            "sourceSha256": hashlib.sha256(SOURCE.read_bytes()).hexdigest()}


if __name__ == "__main__":
    target = ROOT / ".work" / "bound-examples.json"
    target.parent.mkdir(exist_ok=True)
    target.write_text('{"result":"FAIL"}\n', encoding="utf-8")
    with tempfile.TemporaryDirectory() as folder:
        result = verify(Path(folder))
    target.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print("Verified six displayed upper-bound examples with", result["compiler"])

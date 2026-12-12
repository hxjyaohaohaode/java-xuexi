"""Inventory the actual packaged libraries. Only --osv queries public Maven coordinates."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import urllib.request
import zipfile

from verification_inputs import write_report

ROOT = Path(__file__).resolve().parents[1]


def inventory(jar, repository):
    with zipfile.ZipFile(jar) as app:
        libraries = {}
        for item in app.infolist():
            if item.filename.startswith("BOOT-INF/lib/") and item.filename.endswith(".jar"):
                name = Path(item.filename).name
                if name in libraries:
                    raise ValueError("Duplicate library name in package: " + name)
                libraries[name] = hashlib.sha256(app.read(item)).hexdigest()
    if not libraries:
        raise ValueError("Expected a packaged Spring Boot application")
    coordinates = {}
    for file in repository.rglob("*.jar"):
        if file.name not in libraries or hashlib.sha256(file.read_bytes()).hexdigest() != libraries[file.name]:
            continue
        parts = file.relative_to(repository).parts
        if len(parts) < 4 or parts[0] == "repository":
            continue
        name, version = ".".join(parts[:-3]) + ":" + parts[-3], parts[-2]
        if coordinates.setdefault(file.name, (name, version)) != (name, version):
            raise ValueError("Ambiguous local coordinate for " + file.name)
    # Spring Boot embeds its matching jarmode tool from the packaging plugin.
    for file in libraries:
        if file.startswith("spring-boot-jarmode-tools-") and file not in coordinates:
            version = file.removeprefix("spring-boot-jarmode-tools-").removesuffix(".jar")
            if coordinates.get("spring-boot-" + version + ".jar") != ("org.springframework.boot:spring-boot", version):
                continue
            plugin = (repository / "org/springframework/boot/spring-boot-loader-tools" /
                      version / f"spring-boot-loader-tools-{version}.jar")
            with zipfile.ZipFile(plugin) as loader:
                embedded = loader.read("META-INF/jarmode/spring-boot-jarmode-tools.jar")
            if hashlib.sha256(embedded).hexdigest() == libraries[file]:
                coordinates[file] = ("org.springframework.boot:spring-boot-jarmode-tools", version)
    unmatched = sorted(set(libraries) - set(coordinates))
    if unmatched:
        raise ValueError("No local Maven cache match for " + ", ".join(unmatched))
    return [{"name": name, "version": version, "sha256": libraries[file]}
            for file, (name, version) in sorted(coordinates.items())]


def query_osv(items):
    if any(item["name"].startswith("io.typeforge:") for item in items):
        raise ValueError("Project artifacts cannot be queried")
    queries = [{"package": {"ecosystem": "Maven", "name": item["name"]}, "version": item["version"]}
               for item in items]
    request = urllib.request.Request("https://api.osv.dev/v1/querybatch",
                                     data=json.dumps({"queries": queries}).encode(),
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=40) as reply:
        results = json.load(reply)["results"]
    if len(results) != len(items) or any(
        result.get("next_page_token") or "error" in result or not isinstance(result.get("vulns", []), list)
        for result in results
    ):
        raise ValueError("OSV returned a partial response")
    for item, result in zip(items, results):
        item["advisories"] = sorted({record["id"] for record in result.get("vulns", [])})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jar", type=Path, required=True)
    parser.add_argument("--repository", type=Path, default=Path.home()/".m2/repository")
    parser.add_argument("--output", type=Path, default=ROOT/".work/runtime-libraries.json")
    parser.add_argument("--osv", action="store_true", help="Send library names and versions to OSV. Only for public dependencies.")
    args = parser.parse_args()
    report = {"result": "INCOMPLETE", "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    write_report(args.output, report)
    sha = hashlib.sha256(args.jar.read_bytes()).hexdigest()
    items = inventory(args.jar, args.repository)
    if args.osv:
        query_osv(items)
    if sha != hashlib.sha256(args.jar.read_bytes()).hexdigest():
        raise ValueError("Packaged application changed during audit")
    matches = [item for item in items if item.get("advisories")]
    result = ("MATCHES" if matches else "NO_MATCHES") if args.osv else "INVENTORY_ONLY"
    report.update(result=result, jarSha256=sha, libraries=items, libraryCount=len(items),
                  matchedLibraries=len(matches) if args.osv else None)
    write_report(args.output, report)
    print(result, len(items), "packaged runtime libraries")
    for item in matches:
        print(item["name"], item["version"], ",".join(item["advisories"]))
    return int(bool(matches))


if __name__ == "__main__":
    raise SystemExit(main())

"""Exercise V020 to V021 on an empty disposable copy, with an actual conversation and a saved route."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import time
import uuid

from smoke_runtime import API
from verification_inputs import write_report
from verify_demo_upgrade import ROOT, instance


def post(client, path, body, expected=201):
    return client.request("POST", API + path, body, expected=(expected,), key=uuid.uuid4().hex)


def reply(client, request_id):
    for _ in range(100):
        value = client.request("GET", API + "/tutor/requests/" + request_id)
        if value.get("completedAt"):
            assert value["status"] == "COMPLETED", value.get("errorCode")
            return value
        time.sleep(.4)
    raise TimeoutError("No terminal tutor response")


def check(before, after, folder, result):
    name, password = "upgrade-" + uuid.uuid4().hex[:15], uuid.uuid4().hex + "Aa5!"
    with instance(before, folder, "v020") as client:
        user = client.register_and_login(name, password)
        release = client.request("GET", API + "/releases/active")["releaseId"]
        topic = next(c for c in client.request("GET", API + "/concepts?releaseId=" + release)["items"] if c["code"] == "G12")
        workspace = post(client, "/workspaces", dict(releaseId=release, title="导师升级", guidanceMode="ON_DEMAND"))["id"]
        base = "/workspaces/" + workspace
        bookmark = dict(conceptId=topic["id"], scene="lab", exerciseId=None)
        route = client.request("PUT", API + base + "/learning-path",
                               dict(revision=0, mode="APPLY", targetIds=[topic["id"]], bookmark=bookmark))
        conversation = post(client, "/tutor/conversations", dict(workspaceId=workspace, releaseId=release, title="泛型讨论"))
        context = post(client, base + "/context", dict(artifactIds=[]))
        body = dict(conversationId=conversation["id"], snapshotId=context["id"], question="PECS extends super",
                    mode="EVIDENCE_ONLY", hintLevel=2)
        old = reply(client, post(client, "/tutor/requests", body, 202)["id"])
        assert old["answer"] and old["evidenceRefs"] and "proposal" not in old
        result["before"] = dict(legacyAnswer=True, routeRevision=route["revision"])
    with instance(after, folder, "v021") as client:
        assert user["userId"] == client.login(name, password)["userId"]
        original = reply(client, old["id"])
        assert original.get("proposal") is None
        for field in ("answer", "question", "evidenceRefs", "limitations", "usage", "sourceState"):
            assert old[field] == original[field], field
        assert client.request("GET", API + base + "/learning-path")["settings"] == route
        focus = dict(conceptId=topic["id"], scene="lab", intent="NEXT_STEP", includeHistory=False)
        added = reply(client, post(client, "/tutor/requests", dict(body, focus=focus), 202)["id"])
        assert added["proposal"]["intent"] == "NEXT_STEP"
        result["upgrade"] = dict(sameUser=True, sameAnswerAndSources=True, sameBookmark=True, newProposal=True)
    with instance(after, folder, "restart") as client:
        client.login(name, password)
        history = client.request("GET", API + "/tutor/conversations/" + conversation["id"])
        messages = {message["id"]: message for message in history["messages"]}
        assert messages[old["id"]]["answer"] == old["answer"]
        assert messages[added["id"]]["proposal"] == added["proposal"]
        result["restart"] = dict(messages=len(messages), sameProposal=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    parser = argparse.ArgumentParser()
    parser.add_argument("--before", type=Path, required=True)
    parser.add_argument("--after", type=Path, required=True)
    args = parser.parse_args()
    jars = [file.resolve(strict=True) for file in (args.before, args.after)]
    report = dict(result="FAIL", jarSha256=[hashlib.sha256(file.read_bytes()).hexdigest() for file in jars])
    (ROOT / ".work").mkdir(exist_ok=True)
    temp = Path(tempfile.mkdtemp(prefix="tutor-upgrade-", dir=ROOT / ".work"))
    try:
        check(*jars, temp, report)
        report["result"] = "PASS"
    finally:
        write_report(ROOT / ".work/tutor-upgrade.json", report)
        print(json.dumps(report, indent=2))

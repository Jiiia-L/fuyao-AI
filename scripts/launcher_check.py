"""Exercise the Mac launchers with an isolated HOME and a temporary classroom."""
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import tempfile
import urllib.request
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parent.parent


@contextmanager
def launch(home, command, setup=""):
    process = subprocess.Popen(
        [str(ROOT / command)], cwd=home, start_new_session=True,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
        env=dict(os.environ, HOME=str(home), FUYAO_NO_OPEN="1")
    )
    try:
        process.stdin.write(setup)
        process.stdin.close()
        for line in process.stdout:
            if "http://127.0.0.1:" in line:
                url = line.split()[-1]
                break
        else:
            raise AssertionError(f"{command} did not start")

        client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

        def api(action, **fields):
            data = json.dumps(dict(action=action, **fields)).encode()
            headers = {"Content-Type": "application/json", "Origin": url, "X-Fuyao": "1"}
            with client.open(urllib.request.Request(url + "/api", data=data, headers=headers), timeout=10) as res:
                return json.load(res)

        yield api
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGINT)
        process.wait(timeout=10)


def check(home):
    password = secrets.token_hex(12)
    setup = f"teacher42\n测试教师\n{password}\n{password}\n"
    title = "独立课堂测试"
    for first in (True, False):
        with launch(home, "Classroom.command", setup if first else "") as api:
            assert api("load") == {"demo": False}
            api("login", login="teacher42", password=password)
            assert api("load")["user"]["teacher"] == 1
            if first:
                assert not api("load")["courses"]
                plan = {"title": title, "lessons": [{"id": -1, "body": "一段正文"}]}
                api("compose", mode="publish", request=secrets.token_hex(16), plan=plan)
            courses = api("load")["courses"]
            assert len(courses) == 1 and courses[0]["title"] == title
            assert courses[0]["lessons"][0]["body"] == "一段正文"
        print("PASSED independent classroom", "setup and publish" if first else "restart")
    with launch(home, "Start.command") as api:
        assert api("load") == {"demo": True}
        api("demo", teacher=True)
        assert len(api("load")["courses"]) == 3
        assert all(c["title"] != title for c in api("load")["courses"])
    print("PASSED demo isolation")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="扶摇 试教 ") as d:
        check(Path(d).resolve())

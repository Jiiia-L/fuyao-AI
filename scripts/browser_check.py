"""Opt-in smoke tests for the course editor and the actual packaged HTML."""
from contextlib import contextmanager
from pathlib import Path
import os
import subprocess
import shutil
import tempfile

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent


@contextmanager
def demo_url(folder):
    with subprocess.Popen(
        ["node", "server.mjs", "--demo"], cwd=ROOT,
        env=dict(os.environ, PORT="0", DATA_DIR=str(folder)), stdout=subprocess.PIPE,
        text=True, encoding="utf-8"
    ) as server:
        try:
            yield server.stdout.readline().split()[-1]
        finally:
            server.terminate()
            server.wait(timeout=10)


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def check(page, url, folder, offline):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.goto(url)
    if not offline:
        button(page, "教师体验").click()
    button(page, "新建课程").click()
    expect(page.locator("#editor input, #editor textarea")).to_have_count(2)
    assert "截止" not in page.locator("body").inner_text()
    assert not page.locator('input[type="datetime-local"]').count()
    page.get_by_label("课程名称", exact=True).fill("两分钟读懂配色")
    page.get_by_label("学习内容", exact=True).fill("只保留一个强调色。")
    page.reload()
    expect(page.get_by_label("学习内容", exact=True)).to_have_value("只保留一个强调色。")
    expect(page.get_by_label("课程名称", exact=True)).to_have_value("两分钟读懂配色")
    if offline:
        with page.expect_download() as result:
            button(page, "下载草稿").click()
        draft = folder / "draft.json"
        result.value.save_as(draft)
        fresh = page.context.new_page()
        fresh.goto(url)
        button(fresh, "新建课程").click()
        button(fresh, "导入讲义").click()
        fresh.locator("#handout").set_input_files(draft)
        expect(fresh.locator('[name="filename"]')).to_have_value("draft.json")
        button(fresh, "导入课程").click()
        expect(fresh.get_by_label("学习内容", exact=True)).to_have_value("只保留一个强调色。")
        fresh.close()
    button(page, "发布课程").click()
    expect(page.locator("dialog")).to_contain_text("课程已发布")
    with page.expect_download() as result:
        button(page, "下载学员版").click()
    path = folder / "reader.html"
    result.value.save_as(path)
    code = page.locator("dialog code").inner_text()
    assert code not in path.read_text(encoding="utf-8")
    reader = page.context.new_page()
    reader.goto(path.as_uri())
    expect(reader.locator("article")).to_contain_text("只保留一个强调色。")
    reader.get_by_role("checkbox").check()
    expect(reader.locator("output")).to_contain_text("已学 1 / 1")
    reader.close()
    button(page, "切换到学员并进入此课").click()
    expect(page.locator(".reading")).to_contain_text("只保留一个强调色。")
    button(page, "标记为已学完").click()
    expect(page.locator(".reading")).to_contain_text("已结课")
    page.reload()
    expect(page.locator(".reading")).to_contain_text("已结课")
    button(page, "切换教师").click()
    button(page, "新建课程").click()
    button(page, "导入讲义").click()
    page.get_by_label("讲义正文").fill("# 设计基础\n## 色彩\n蓝色\n## 字体\n字重")
    button(page, "导入课程").click()
    expect(page.locator(".outline-entry")).to_have_count(2)
    page.locator(".outline-entry").last.click()
    button(page, "＋ 作业").click()
    page.locator('[data-write="task"]').fill("写一句观察")
    button(page, "预览").click()
    expect(page.locator(".reading")).to_contain_text("写一句观察")
    button(page, "发布课程").click()
    button(page, "切换到学员并进入此课").click()
    button(page, "学完，下一节 →").click()
    page.get_by_label("我的答案").fill("粗体突出重点")
    page.reload()
    expect(page.get_by_label("我的答案")).to_have_value("粗体突出重点")
    button(page, "提交作业").click()
    expect(page.locator(".reading")).to_contain_text("待批改")
    button(page, "切换教师").click()
    page.locator(".inbox .item").filter(has_text="字体").click()
    page.get_by_label("批改反馈").fill("很好")
    button(page, "发送反馈").click()
    expect(page.locator("dialog")).not_to_be_visible()
    button(page, "切换学员").click()
    button(page, "我的作业").click()
    page.locator("#queue .item").filter(has_text="字体").click()
    expect(page.locator(".reading")).to_contain_text("很好")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors


if __name__ == "__main__":
    subprocess.run(["node", "scripts/build-offline.mjs"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory() as d, sync_playwright() as pw:
        folder = Path(d)
        chrome = os.environ.get("CHROME_BIN") or shutil.which("google-chrome")
        browser = pw.chromium.launch(executable_path=chrome)
        try:
            with demo_url(folder) as url:
                for offline, width in [(False, 1280), (True, 390)]:
                    context = browser.new_context(viewport={"width": width, "height": 844})
                    try:
                        page = context.new_page()
                        check(page, (ROOT / "Offline.html").as_uri() if offline else url, folder, offline)
                        print("PASSED", "offline" if offline else "server", width)
                    finally:
                        context.close()
        finally:
            browser.close()

"""Opt-in smoke tests for the course editor and the actual packaged HTML."""
from contextlib import contextmanager
from pathlib import Path
import base64
import os
import struct
import zlib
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


def export_copy(page, path):
    expect(button(page, "下载学员版")).to_have_count(0)
    button(page, "导出离线副本").click()
    expect(page.locator("dialog")).to_contain_text("素材可被提取")
    with page.expect_download() as result:
        button(page, "确认导出副本").click()
    result.value.save_as(path)
    raw = path.read_text(encoding="utf-8")
    code = result.value.suggested_filename.split("-")[-1].split(".")[0]
    assert len(code) == 8 and code in raw and "fuyao-v1" not in raw
    assert "打开原视频" not in raw and 'src="/clips/' not in raw


def check_shield(page, selector, online=False):
    element = page.locator(selector)
    expect(element).to_have_js_property("draggable", False)
    assert element.evaluate("""async el => {
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      const frame = el.closest('[data-guard]')
      const mark = frame.querySelector('canvas')
      const ctx = mark.getContext('2d')
      const blocked = name => !el.dispatchEvent(new MouseEvent(name,{bubbles:true,cancelable:true}))
      return blocked('contextmenu') && blocked('dragstart') &&
             mark.offsetWidth > 0 && mark.offsetHeight > 0 &&
             ctx.getImageData(0,0,mark.width,mark.height).data.some(x=>x!==0)
    }""")
    if online:
        assert element.get_attribute("src").startswith("/view/")
        expect(page.locator(".viewer-note")).to_contain_text("FY-")
    if selector.endswith("video"):
        assert element.evaluate("""v => !v.controls && v.hasAttribute('disablepictureinpicture') &&
              v.controlsList.contains('nodownload') && v.hasAttribute('disableremoteplayback')""")
        button(page, "全屏").click()
        expect(button(page, "退出全屏")).to_be_visible()
        assert element.evaluate("""v => {
          const frame=v.closest('[data-guard]')
          return (!!frame.querySelector('canvas')) && (frame===document.fullscreenElement||frame.classList.contains('g-wide'))
        }""")
        button(page, "退出全屏").click()
        expect(button(page, "全屏")).to_be_visible()
        page.locator(".g-tools select").select_option("1.5")
        expect(element).to_have_js_property("playbackRate", 1.5)
        page.locator(".g-tools select").select_option("1")
        assert element.evaluate("""async v => {
          v.muted=true
          v.loop=true
          await v.play()
          Object.defineProperty(document,'hidden',{value:true,configurable:true})
          document.dispatchEvent(new Event('visibilitychange'))
          const protectedNow=v.paused && v.closest('[data-guard]').classList.contains('g-away')
          delete document.hidden
          document.dispatchEvent(new Event('visibilitychange'))
          v.loop=false
          return protectedNow && v.paused
        }""")
        expect(page.locator(".g-locked")).to_have_count(0)
        button(page, "播放").click()
        expect(button(page, "暂停")).to_be_visible()
        button(page, "暂停").click()
        if online:
            def revoke(route):
                if route.request.post_data_json.get("action") == "view":
                    route.fulfill(status=404, json={"error": "访问已暂停"})
                else:
                    route.continue_()
            page.route("**/api", revoke)
            page.evaluate("""() => {
              Object.defineProperty(document,'hidden',{value:true,configurable:true})
              document.dispatchEvent(new Event('visibilitychange'))
              delete document.hidden
              document.dispatchEvent(new Event('visibilitychange'))
            }""")
            expect(page.locator(".g-cover")).to_contain_text("暂时无法验证")
            expect(element).to_be_hidden()
            assert not element.get_attribute("src")
            expect(button(page, "播放")).to_be_disabled()
            page.unroute("**/api", revoke)
            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
            expect(page.locator(".g-locked")).to_have_count(0)
            expect(element).to_have_js_property("videoWidth", 48)


def check_video(page, selector):
    video = page.locator(selector)
    video.scroll_into_view_if_needed()
    expect(video).to_have_js_property("videoWidth", 48)
    # Wait for an actual decoded frame without injecting an eval-based poll.
    video.evaluate("""async v => {
      v.muted = true
      await v.play()
      await new Promise((resolve,reject) => {v.requestVideoFrameCallback(resolve);setTimeout(()=>reject(Error("no frame")),4000)})
      v.pause()
    }""")


def sample_png():
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">2I5B", 24, 12, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress((b"\0" + b"\x10\x66\x59" * 24) * 12)) +
            chunk(b"IEND", b""))


def check_picture(page, selector, caption):
    picture = page.locator(selector)
    expect(picture).to_have_count(1)
    expect(picture).to_have_attribute("alt", caption)
    expect(picture).to_have_js_property("naturalWidth", 24)
    expect(picture).to_have_js_property("naturalHeight", 12)


def check_blocked_storage(context, url, folder):
    page = context.new_page()
    page.set_default_timeout(8000)
    page.add_init_script("""for (const key of ['localStorage', 'sessionStorage', 'indexedDB']) {
      Object.defineProperty(window, key, {get(){throw new DOMException("storage disabled", "SecurityError")}})
    }""")
    page.goto(url)
    button(page, "创建课程").click()
    page.get_by_label("学习内容", exact=True).fill("保留本机副本")
    expect(page.locator("#autosave")).to_contain_text("保存未完成")
    button(page, "插入图片").click()
    page.locator('[name="picture"]').set_input_files({
        "name": "safe-copy.png", "mimeType": "image/png", "buffer": sample_png()
    })
    button(page, "插入图片").last.click()
    check_picture(page, "#manuscript img", "课程插图")
    with page.expect_download() as result:
        button(page, "保存草稿").click()
    backup = folder / "blocked-backup.json"
    result.value.save_as(backup)
    raw = backup.read_text(encoding="utf-8")
    assert "data:image/png;base64" in raw and "保留本机副本" in raw
    page.close()


def check_drafts(context, url, folder, offline):
    errors = []

    def new():
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.set_default_timeout(9000)
        page.goto(url)
        return page

    page = new()
    button(page, "创建课程").click()
    name = "插图与草稿"
    # A new course can be saved before it has a title.
    page.get_by_label("学习内容", exact=True).fill("看下面的示意图。")
    page.keyboard.press("End")
    button(page, "插入图片").click()
    page.locator('[name="picture"]').set_input_files({
        "name": "diagram.png", "mimeType": "image/png", "buffer": sample_png()
    })
    page.locator("dialog [name=alt]").fill("示意图")
    button(page, "插入图片").last.click()
    check_picture(page, "#manuscript img", "示意图")
    button(page, "修改图注").click()
    page.locator("dialog [name=alt]").fill("图一 · 结构")
    button(page, "保存图注").click()
    check_picture(page, "#manuscript img", "图一 · 结构")
    expect(page.locator("#autosave")).to_contain_text("草稿已存本机" if offline else "草稿已存课堂")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.close()

    # Reopen from the teacher dashboard, with a fresh sessionStorage.
    page = new()
    blank = page.locator(".draft-row").filter(has_text="未命名课程")
    expect(blank).to_have_count(1)
    button(blank, "继续编辑").click()
    check_picture(page, "#manuscript img", "图一 · 结构")
    page.get_by_label("课程名称", exact=True).fill(name)
    button(page, "Markdown").click()
    field = page.get_by_label("Markdown 正文")
    assert "![图一 · 结构](image:" in field.input_value()
    field.press("Control+End")
    field.press("Enter")
    page.keyboard.insert_text("图后的结论。")
    button(page, "富文本").click()
    button(page, "保存草稿").click()
    expect(page.locator("#toast")).to_contain_text("草稿已保存")
    expect(page.locator("#manuscript")).to_contain_text("图后的结论。")
    page.get_by_label("课程名称", exact=True).press("Control+s")
    button(page, "更多").click()
    with page.expect_download() as result:
        button(page, "下载草稿").click()
    backup = folder / ("offline-pic.json" if offline else "server-pic.json")
    result.value.save_as(backup)
    assert "data:image/png;base64" in backup.read_text(encoding="utf-8")
    page.close()

    page = new()
    visible = page.locator(".draft-row").filter(has_text=name)
    expect(visible).to_have_count(1)
    button(visible, "继续编辑").click()
    check_picture(page, "#manuscript img", "图一 · 结构")
    expect(page.locator("#manuscript")).to_contain_text("图后的结论。")
    button(page, "预览").click()
    check_picture(page, ".reading img", "图一 · 结构")
    button(page, "发布课程").click()
    expect(page.locator("dialog")).to_contain_text("课程已发布")
    book = folder / "picture-lesson.html"
    export_copy(page, book)
    reader = context.new_page()
    reader.goto(book.as_uri())
    check_picture(reader, "article img", "图一 · 结构")
    check_shield(reader, "article img")
    expect(reader.locator("article figcaption")).to_contain_text("图一 · 结构")
    expect(reader.locator("button")).to_have_count(0)
    reader.close()
    button(page, "切换到学员并进入此课").click()
    check_picture(page, ".reading img", "图一 · 结构")
    check_shield(page, ".reading img", not offline)
    button(page, "切换教师").click()
    expect(page.locator(".draft-row").filter(has_text=name)).to_have_count(0)
    page.locator(".course-row").filter(has_text=name).get_by_role("button", name="编辑", exact=True).click()
    button(page, "移除图片").click()
    expect(page.locator("#manuscript img")).to_have_count(0)
    button(page, "保存草稿").click()
    expect(page.locator("#toast")).to_contain_text("草稿已保存")
    button(page, "我的课程").click()
    expect(page.locator(".draft-row").filter(has_text=name)).to_have_count(1)
    button(page, "切换学员").click()
    expect(page.locator(".draft-row")).to_have_count(0)
    page.locator(".course-row .item").filter(has_text=name).click()
    check_picture(page, ".reading img", "图一 · 结构")
    check_shield(page, ".reading img", not offline)
    button(page, "切换教师").click()
    button(page, "创建课程").click()
    button(page, "导入讲义").click()
    page.locator("#handout").set_input_files(backup)
    expect(page.locator('[name="filename"]')).to_have_value(backup.name)
    button(page, "导入课程").click()
    check_picture(page, "#manuscript img", "图一 · 结构")
    button(page, "移除图片").click()
    page.locator("#manuscript").click()
    page.locator("#manuscript").evaluate("""(editor, data) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array(data)], "paste.png", {type:"image/png"}))
      editor.dispatchEvent(new ClipboardEvent("paste", {bubbles:true, cancelable:true, clipboardData:dt}))
    }""", list(sample_png()))
    check_picture(page, "#manuscript img", "课程插图")
    expect(page.locator("#manuscript")).to_contain_text("图后的结论。")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors, errors
    page.close()


def check(page, url, folder, offline):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(8000)
    page.goto(url)
    if not offline:
        button(page, "教师体验").click()
    button(page, "创建课程").click()
    expect(page.locator("#editor [data-write]")).to_have_count(2)
    for text in ["截止", "作业", "批改", "我的答案"]:
        assert text not in page.locator("body").inner_text()
    assert not page.locator('input[type="datetime-local"]').count()
    page.get_by_label("课程名称", exact=True).fill("两分钟读懂配色")
    page.get_by_label("学习内容", exact=True).fill("只保留一个强调色。")
    page.reload()
    expect(page.get_by_label("学习内容", exact=True)).to_have_text("只保留一个强调色。")
    expect(page.get_by_label("课程名称", exact=True)).to_have_value("两分钟读懂配色")
    if offline:
        button(page, "更多").click()
        with page.expect_download() as result:
            button(page, "下载草稿").click()
        draft = folder / "draft.json"
        result.value.save_as(draft)
        fresh = page.context.new_page()
        fresh.goto(url)
        button(fresh, "创建课程").click()
        button(fresh, "导入讲义").click()
        fresh.locator("#handout").set_input_files(draft)
        expect(fresh.locator('[name="filename"]')).to_have_value("draft.json")
        button(fresh, "导入课程").click()
        expect(fresh.get_by_label("学习内容", exact=True)).to_have_text("只保留一个强调色。")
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
    expect(reader.locator("textarea,form,button")).to_have_count(0)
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
    button(page, "创建课程").click()
    button(page, "导入讲义").click()
    page.get_by_label("讲义正文").fill("# 设计基础\n## 色彩\n蓝色\n## 字体\n字重")
    button(page, "导入课程").click()
    expect(page.locator(".outline-entry")).to_have_count(2)
    page.locator(".outline-entry").last.click()
    button(page, "预览").click()
    expect(page.locator(".reading")).to_contain_text("字重")
    button(page, "发布课程").click()
    button(page, "切换到学员并进入此课").click()
    button(page, "学完，下一节 →").click()
    expect(page.locator(".reading")).to_contain_text("字重")
    expect(page.locator(".reading textarea")).to_have_count(0)
    button(page, "标记为已学完").click()
    expect(page.locator(".outline-panel")).to_contain_text("已结课")
    page.reload()
    expect(page.locator(".outline-panel")).to_contain_text("已结课")
    button(page, "切换教师").click()
    page.locator(".course-row .item").filter(has_text="设计基础").click()
    button(page, "学员进度 · 1").click()
    expect(page.locator(".roster")).to_contain_text("1 / 1 人已结课")
    with page.expect_download() as result:
        button(page, "导出 CSV").click()
    result.value.save_as(folder / "progress.csv")
    progress = (folder / "progress.csv").read_text(encoding="utf-8")
    assert "已结课" in progress and "作业" not in progress
    button(page, "查看明细").click()
    expect(page.locator("dialog")).to_contain_text("已学")
    for text in ["作业", "批改", "我的答案", "提交", "待跟进"]:
        assert text not in page.locator("body").inner_text()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button(page, "关闭").click()
    button(page, "教学工作台").click()
    button(page, "创建课程").click()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_label("课程名称", exact=True).fill("用标题建课")
    button(page, "Markdown").click()
    page.get_by_label("Markdown 正文").fill("## 第一小节\n**开场** 与 *例子*\n### 小标题\n- 示例\n## 第二小节\n讲解")
    expect(page.locator("#live-outline .outline-entry")).to_have_count(2)
    button(page, "富文本").click()
    expect(page.locator("#manuscript h2")).to_have_count(2)
    expect(page.locator("#manuscript strong")).to_have_text("开场")
    expect(page.locator("#manuscript li")).to_have_text("示例")
    page.locator("#manuscript p").last.click()
    page.keyboard.press("End")
    page.keyboard.press("Enter")
    page.keyboard.type("## ")
    page.keyboard.insert_text("第三小节")
    page.keyboard.press("Enter")
    page.keyboard.insert_text("关键观点")
    expect(page.locator("#live-outline .outline-entry")).to_have_count(3)
    page.keyboard.press("Shift+Home")
    button(page, "加粗").click()
    expect(page.locator("#manuscript")).to_contain_text("关键观点")
    page.keyboard.press("End")
    button(page, "插入视频").click()
    page.locator('[name="movie"]').set_input_files({
        "name": "clip.webm", "mimeType": "video/webm", "buffer": base64.b64decode("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIoEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIS7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WISh+hfWtVghWcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QT3kNV4JCwgTC6gSCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WISh+hfWtVghVnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z16ueBAKO3gQAAgJACAJ0BKjAAIAAARwiFhYiFhIgCAgJ08pV0gnGwAP79Aa5V6vMq/+6ev/9p6//2nr+SgKOVgQFNALEBAAQQjAAYABhYL/QACIAAo5WBApsAsQEABBCMABgAGFgv9AAIgAAcU7trkbuPs4EAt4r3gQHxggGj8IED")
    })
    button(page, "插入视频").last.click()
    expect(page.locator("#manuscript video")).to_have_count(1)
    check_video(page, "#manuscript video")
    page.reload()
    expect(page.locator("#manuscript h2")).to_have_count(3)
    expect(page.locator("#manuscript strong").last).to_have_text("关键观点")
    page.locator("#live-outline .outline-entry").last.click()
    button(page, "预览").click()
    expect(page.locator(".reading h1")).to_have_text("第三小节")
    check_video(page, ".reading video")
    button(page, "发布课程").click()
    expect(page.locator("dialog")).to_contain_text("课程已发布")
    path = folder / "video-reader.html"
    export_copy(page, path)
    portable = page.context.new_page()
    portable.set_default_timeout(8000)
    portable.goto(path.as_uri())
    expect(portable.locator("section")).to_have_count(3)
    check_video(portable, "video")
    check_shield(portable, "video")
    expect(portable.locator("section").last.locator("strong")).to_have_text("关键观点")
    portable.close()
    button(page, "切换到学员并进入此课").click()
    page.locator(".outline-panel .outline-entry").last.click()
    check_video(page, ".reading video")
    check_shield(page, ".reading video", not offline)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button(page, "切换教师").click()
    button(page, "创建课程").click()
    page.get_by_label("课程名称", exact=True).fill("图文课程")
    page.get_by_label("学习内容", exact=True).fill("开始")
    button(page, "小节标题").click()
    expect(page.locator("#manuscript h2")).to_have_text("开始")
    page.keyboard.press("End")
    page.keyboard.press("Enter")
    page.keyboard.insert_text("内容")
    button(page, "插入链接").click()
    page.locator("[name=label]").fill("课程资料")
    page.locator("[name=url]").fill("https://example.org/material")
    page.locator("dialog").get_by_role("button", name="插入链接").click()
    expect(page.locator("#manuscript a")).to_have_text("课程资料")
    button(page, "插入视频").click()
    page.locator("[name=url]").fill("https://example.org/video.mp4")
    page.locator("dialog").get_by_role("button", name="插入视频").click()
    expect(page.locator("#manuscript video")).to_have_attribute("src", "https://example.org/video.mp4")
    button(page, "移除视频").click()
    expect(page.locator("#manuscript video")).to_have_count(0)
    button(page, "我的课程").click()
    button(page, "创建课程").click()
    expect(page.locator("dialog")).not_to_be_visible()
    expect(page.get_by_label("课程名称", exact=True)).to_have_value("")
    # A watermarked media copy is not a source document for the editor.
    button(page, "导入讲义").click()
    page.locator("#handout").set_input_files(path)
    expect(page.locator('[name="filename"]')).to_have_value("video-reader.html")
    button(page, "导入课程").click()
    expect(page.locator("dialog")).to_contain_text("仅供阅读")
    expect(page.locator("#manuscript video")).to_have_count(0)
    button(page, "关闭").click()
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
                        page.close()
                        check_drafts(context, (ROOT / "Offline.html").as_uri() if offline else url, folder, offline)
                        if offline:
                            check_blocked_storage(context, (ROOT / "Offline.html").as_uri(), folder)
                        print("PASSED", "offline" if offline else "server", width)
                    finally:
                        context.close()
        finally:
            browser.close()

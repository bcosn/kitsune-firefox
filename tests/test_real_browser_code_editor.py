"""Issue #777 in a real browser: a code editor is read as its lines, and says what it has not mounted.

Opt-in and built on tests/real_browser_harness.py, which documents how to run it.
The page has an editor as CodeMirror 6 builds one: an editable .cm-content with preformatted text,
one .cm-line per line, and empty .cm-gap blocks as tall as the lines it has not mounted. Its file
has 120 lines: indented code, a line that repeats, and blank lines. A query's text field trims a
line and Markdown collapses its spaces, so neither reads such a file; tab.editor does, with where
its lines stand in the file.
"""
import asyncio
from http.server import BaseHTTPRequestHandler
import json
import unittest

from kitsune import script_runner
import real_browser_harness as harness
from test_real_browser_unnamed_controls import _SuiteBridge

FILE = [line for n in range(20) for line in
        (f"def step_{n}(value):", "    if value:", "        return value", "    return None", "", "")]
SECRET = "KITSUNE_FAKE_EDITOR_SECRET"

PAGE = """<!doctype html><meta charset="utf-8"><title>Editor</title>
<style>
  .cm-scroller { height: 200px; overflow: auto; font: 12px/20px monospace; width: 500px }
  .cm-content, #plain, #masked { white-space: pre; outline: none }
  .cm-line { height: 20px }
  #masked { -webkit-text-security: disc }
</style>
<h1>notes.py</h1>
<div class="cm-editor"><div class="cm-scroller"><div class="cm-content" contenteditable="true"></div></div></div>
<div id="plain" contenteditable="true"><div>for item in items:</div><div>    print(item)</div><div><br></div><div>done = True  </div></div>
<div id="rich" contenteditable="true"><p>A <b>bold</b>   claim</p></div>
<div id="masked" contenteditable="true"><div>    %s</div></div>
<script>
const lines = %s;
const lineHeight = 20, scroller = document.querySelector('.cm-scroller'), content = document.querySelector('.cm-content');
const gap = height => Object.assign(document.createElement('div'),
  { className: 'cm-gap', contentEditable: 'false', style: `height: ${height}px` });
// As a virtualized editor does: the lines in view and a few around them, and a gap for the rest.
function render() {
  const first = Math.max(0, Math.floor(scroller.scrollTop / lineHeight) - 3), last = Math.min(lines.length, first + 18);
  content.replaceChildren();
  if (first) content.append(gap(first * lineHeight));
  for (let i = first; i < last; i++) {
    const line = Object.assign(document.createElement('div'), { className: 'cm-line' });
    if (lines[i]) line.textContent = lines[i]; else line.append(document.createElement('br'));
    content.append(line);
  }
  if (last < lines.length) content.append(gap((lines.length - last) * lineHeight));
}
scroller.addEventListener('scroll', render);
render();
</script>""" % (SECRET, json.dumps(FILE))

# docs/python-api.md, "Code editors": every line of a file its editor mounts in parts.
READ_ALL = """editor, scroller = ".cm-content", ".cm-scroller"
step = int(tab.bounds(scroller)["height"])
tab.scroll("top", target=scroller)
found = {}
while True:
    part = tab.editor(editor)
    found.update({part["above"] + i: line for i, line in enumerate(part["lines"])})
    if not part["below"]:
        break
    tab.scroll("down", step, target=scroller)
    for _ in range(20):                      # until the editor has mounted the next lines
        if tab.editor(editor)["above"] != part["above"]:
            break
        time.sleep(0.1)
complete = sorted(found) == list(range(len(found)))
result = {"complete": complete, "text": "\\n".join(found[i] for i in sorted(found))}
"""


class _Page(BaseHTTPRequestHandler):
    def do_GET(self):
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class RealBrowserCodeEditorTests(harness.RealBrowserTestCase):
    @classmethod
    def setUpClass(cls):
        cls.site = harness.FixtureServer(_Page)
        cls.addClassCleanup(cls.site.stop)
        super().setUpClass()

    def script(self, tab, code):
        return asyncio.run(script_runner.run_python(code, _SuiteBridge(self.call), tab_id=tab))

    def test_an_editor_reads_as_its_lines_with_what_it_has_not_mounted(self):
        tab = self.open_tab(self.site.origin + "/")
        ran = self.script(tab, "result = tab.editor('.cm-content')")
        self.assertTrue(ran.get("ok"), ran)
        # The 18 lines the editor has mounted, with their indentation, the repeated line and the
        # blank lines, and the 102 it has not.
        self.assertEqual(ran["result"], {"lines": FILE[:18], "partial": True, "above": 0, "below": 102})
        self.assertIn("        return value", ran["result"]["lines"])
        self.assertEqual(ran["result"]["lines"][4:6], ["", ""])
        # A part of the editor reads the same way: one line, as it is.
        self.assertEqual(self.script(tab, "result = tab.editor('.cm-line >> nth=2')['lines']").get("result"),
                         ["        return value"])

        # The reads that lose a file's shape say so. A query trims each row; the warning names the read.
        ran = self.script(tab, "result = [row['text'] for row in tab.query('.cm-line', ['text'])][:3]")
        self.assertEqual(ran["result"], ["def step_0(value):", "if value:", "return value"])
        self.assertIn("These rows are lines of a code editor, and the text field trims each: tab.editor(target) reads "
                      "the editor's lines as they are. This editor holds 18 lines of its file in the page and leaves "
                      "out the rest (about 102 below).", ran["output"])
        # Markdown of the editor is its exact text, with the same warning of what is left out.
        ran = self.script(tab, "result = tab.markdown('.cm-content')")
        self.assertEqual(ran["result"], "\n".join(FILE[:18]))
        self.assertIn("leaves out the rest (about 102 below). tab.editor(target) returns these lines with where they "
                      "start; read it until above and below are 0 before replacing the text", ran["output"])
        # The direct replies carry the coverage as fields.
        direct = self.call("/api/markdown", {"tabId": tab, "selector": ".cm-content"})
        self.assertEqual(direct["editor"], {"lines": 18, "partial": True, "above": 0, "below": 102})
        self.assertEqual(self.call("/api/query", {"tabId": tab, "selector": ".cm-line"})["editor"], direct["editor"])

    def test_a_script_reads_a_whole_file_by_scrolling_its_editor(self):
        tab = self.open_tab(self.site.origin + "/")
        ran = self.script(tab, READ_ALL)
        self.assertTrue(ran.get("ok"), ran)
        self.assertEqual(ran["result"], {"complete": True, "text": "\n".join(FILE)})
        self.assertEqual(ran["output"], "")
        # In the middle of the file both counts say so.
        middle = self.script(tab, "tab.scroll('top', target='.cm-scroller'); tab.scroll('down', 1000, target='.cm-scroller')\n"
                                  "time.sleep(0.3)\nresult = tab.editor('.cm-content')")
        self.assertEqual((middle["result"]["above"], middle["result"]["below"], middle["result"]["partial"]),
                         (47, 55, True), middle)
        self.assertEqual(middle["result"]["lines"], FILE[47:65])

    def test_an_editor_that_holds_all_its_text_is_not_partial_and_other_targets_read_as_before(self):
        tab = self.open_tab(self.site.origin + "/")
        plain = ["for item in items:", "    print(item)", "", "done = True  "]
        ran = self.script(tab, "result = [tab.editor('#plain'), tab.markdown('#plain')]")
        self.assertEqual(ran.get("result"), [{"lines": plain, "partial": False, "above": 0, "below": 0}, "\n".join(plain)], ran)
        self.assertEqual(ran["output"], "")
        self.assertNotIn("partial", self.call("/api/markdown", {"tabId": tab, "selector": "#plain"})["editor"])
        # A rich-text editor is not preformatted: it reads as Markdown, as before, and is no code editor.
        ran = self.script(tab, "result = tab.markdown('#rich')")
        self.assertEqual((ran.get("result"), ran["output"]), ("A **bold** claim", ""), ran)
        refused = self.script(tab, "tab.editor('#rich')")
        self.assertEqual(refused["code"], "script_error", refused)
        self.assertIn("ValueError: '#rich' is not a code editor (an editable element with preformatted text)", refused["output"])
        # The page as a whole reads as before too: no editor field, and a query outside an editor has none.
        self.assertNotIn("editor", self.call("/api/markdown", {"tabId": tab}))
        self.assertNotIn("editor", self.call("/api/query", {"tabId": tab, "selector": "h1"}))

    def test_a_masked_editor_is_not_read(self):
        tab = self.open_tab(self.site.origin + "/")
        for route, body in (("/api/markdown", {"selector": "#masked"}), ("/api/query", {"selector": "#masked div"})):
            with self.subTest(route=route):
                reply = self.call(route, {"tabId": tab, **body})
                self.assertNotIn(SECRET, json.dumps(reply))
                self.assertNotIn("editor", reply)
        refused = self.script(tab, "tab.editor('#masked')")
        self.assertNotIn(SECRET, json.dumps(refused))
        self.assertIn("is not a code editor", refused["output"])


if __name__ == "__main__":
    unittest.main()

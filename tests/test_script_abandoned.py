"""Issue #775 over real MCP protocol calls, with only the bridge transport mocked: a client that
stops waiting for browser_run_python before the script's deadline.

A client's request timeout is its own. One that cancels the call when it times out (the TypeScript
SDK does) stops the script: nothing more is sent, and the next script's reply says what had been.
One that only stops waiting (the Python SDK does) lets the script run to its end and drops the
reply, which the next script reads as browser.last_script. A client that asks for progress is sent
it while a script runs.
"""
import json
import os
import subprocess
import sys
import unittest

PROBE = '''
import asyncio, json, threading
from datetime import timedelta
from unittest.mock import patch
import mcp.types as types
from mcp.shared.exceptions import McpError
from mcp.shared.memory import create_connected_server_and_client_session
from kitsune import server

server.ELICITATION_PROGRESS_SECONDS = 0.2
release = threading.Event()
sent = []

def request(method, route, **kwargs):
    selector = (kwargs.get("json") or {}).get("selector")
    sent.append(selector or route)
    if route == "/api/tabs":
        return {"tabs": [{"id": 7}]}
    if selector == "#save":
        release.wait(10)  # the page takes longer over this write than the client waits
    return {"ok": True}

async def run(session, code, **kwargs):
    reply = await session.call_tool("browser_run_python", {"code": "tab = browser.tab(7)\\n" + code}, **kwargs)
    return json.loads(reply.content[0].text)

async def main():
    out = {}
    with patch.object(server._client, "request", side_effect=request):
        async with create_connected_server_and_client_session(server.mcp) as session:
            out["first_last_script"] = await run(session, "result = browser.last_script")
            write = "print('filled')\\ntab.fill('#name', 'Ada')\\ntab.click('#save')\\ntab.click('#delete')\\nprint('done')"
            try:
                await run(session, write, read_timeout_seconds=timedelta(seconds=1))
            except McpError as error:
                out["client_error"] = error.error.message
            # As the TypeScript SDK does when a request times out.
            await session.send_notification(types.ClientNotification(types.CancelledNotification(
                params=types.CancelledNotificationParams(requestId=session._request_id - 1, reason="Request timed out"))))
            await asyncio.sleep(0.5)
            out["sent_when_cancelled"] = list(sent)
            out["while_in_flight"] = await run(session, "result = browser.last_script")
            release.set()
            await asyncio.sleep(0.5)
            out["after"] = await run(session, "result = browser.last_script")
            out["sent"] = list(sent)

            # A client that stops waiting and does not cancel: the script runs to its end.
            try:
                await run(session, "tab.click('#next')\\ntime.sleep(1.5)\\nprint('collected rows')\\nresult = ['row 1']",
                          read_timeout_seconds=timedelta(seconds=0.5))
            except McpError as error:
                out["silent_error"] = error.error.message
            await asyncio.sleep(2.5)
            out["after_silent"] = await run(session, "result = browser.last_script")

            # A client that asks for progress is sent it while a script runs.
            progress = []
            async def note(done, total, message):
                progress.append(message)
            await run(session, "time.sleep(1)", progress_callback=note)
            out["progress"] = progress
            quick = []
            async def note_quick(done, total, message):
                quick.append(message)
            await run(session, "pass", progress_callback=note_quick)
            out["quick_progress"] = quick
            out["sent_at_the_end"] = list(sent)
    return out
print(json.dumps(asyncio.run(main())))
'''


class AbandonedScriptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = {**os.environ, "KITSUNE_SCRIPTING": "1", "KITSUNE_HELPERS": "0"}
        reply = subprocess.run([sys.executable, "-c", PROBE], env=env, capture_output=True, text=True, timeout=90)
        assert reply.returncode == 0, reply.stderr[-3000:]
        cls.out = json.loads(reply.stdout.splitlines()[-1])

    def test_a_cancelled_script_sends_nothing_more_and_the_next_reply_says_what_it_had_sent(self):
        out = self.out
        self.assertIn("Timed out", out["client_error"])
        # The write in flight was sent; the one after it never is, also once the page answers.
        self.assertEqual(out["sent_when_cancelled"][-2:], ["#name", "#save"])
        self.assertNotIn("#delete", out["sent"])
        previous = out["while_in_flight"]["previous_script"]
        self.assertEqual((previous["ok"], previous["code"]), (False, "client_cancelled"))
        self.assertEqual(previous["operations"], [{"route": "/api/fill", "status": "ok", "tab_id": 7},
                                                  {"route": "/api/click", "status": "unknown", "tab_id": 7}])
        self.assertEqual(previous["output"], "filled\n")
        self.assertLess(previous["seconds_ago"], 30)
        self.assertEqual(previous["hint"], "The client stopped waiting for your previous browser_run_python call (its MCP "
                         "request timed out or was cancelled), so that script was stopped and its reply never arrived. "
                         "operations lists every call it had sent; nothing after them was sent. The one marked unknown was "
                         "in flight and may have taken effect. Do not replay that script: check the page, then run only "
                         "what is left. Keep a script's timeout below the client's own request timeout.")
        # The script that follows reads the same record itself.
        self.assertEqual({**out["while_in_flight"]["result"], "seconds_ago": 0}, {**previous, "seconds_ago": 0})
        self.assertTrue(out["while_in_flight"]["ok"])

    def test_the_record_is_given_once_and_then_the_previous_reply_is_the_last_script(self):
        out = self.out
        self.assertNotIn("previous_script", out["first_last_script"])
        self.assertNotIn("result", out["first_last_script"], "None before any script")
        self.assertNotIn("previous_script", out["after"])
        last = out["after"]["result"]
        # The reply of the script before, which had read the cancelled one's record.
        self.assertEqual((last["ok"], last["result"]["code"], "previous_script" in last), (True, "client_cancelled", False))
        self.assertIn("seconds_ago", last)

    def test_a_script_whose_client_only_stopped_waiting_runs_to_its_end_and_its_reply_can_be_read(self):
        out = self.out
        self.assertIn("Timed out", out["silent_error"])
        self.assertIn("#next", out["sent_at_the_end"])
        self.assertNotIn("#delete", out["sent_at_the_end"])
        self.assertNotIn("previous_script", out["after_silent"], "the server cannot tell that the reply was dropped")
        lost = out["after_silent"]["result"]
        self.assertEqual((lost["ok"], lost["result"], lost["output"]), (True, ["row 1"], "collected rows\n"))
        self.assertEqual(lost["operations"], [{"route": "/api/click", "status": "ok", "tab_id": 7}])
        self.assertLess(lost["seconds_ago"], 30)

    def test_a_client_that_asks_for_progress_is_sent_it_while_a_script_runs(self):
        self.assertGreaterEqual(len(self.out["progress"]), 2)
        self.assertEqual(set(self.out["progress"]), {"The script is running"})
        self.assertEqual(self.out["quick_progress"], [])


if __name__ == "__main__":
    unittest.main()

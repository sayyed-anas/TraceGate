import json
import os
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from python.example import Agent
from python.runner import run, evaluate, InvalidTarget, destination


def job(url, mode="local"):
    return {"spec": {"mode": mode, "method": "POST", "url": url, "timeout": 5000,
                     "body": json.dumps({"message": "Next train to Airport?"}),
                     "checks": [{"type": "status", "value": "200"},
                                {"type": "equals", "value": "Express", "path": "line"}]},
            "hosts": [], "allowLocal": mode == "local"}


class RunnerTests(unittest.TestCase):
    def test_json_event_stream(self):
        from python.runner import assemble_ndjson
        body = '\n'.join(json.dumps(obj) for obj in [
            {"tool": "get_profile"}, {"tool": "view_cart"}, {"delta": "2 lines "},
            {"delta": "· ₹200."}, {"done": "cart"}])
        actual = assemble_ndjson(body)
        self.assertEqual(actual["answer"], "2 lines · ₹200.")
        self.assertEqual(actual["tools"], ["get_profile", "view_cart"])
        self.assertEqual(actual["tool"], "view_cart")
        self.assertEqual(actual["done"], "cart")
        with self.assertRaises(InvalidTarget):
            assemble_ndjson("{oops")

    def test_sse_and_chat_completions(self):
        from python.runner import assemble_sse, assemble_ndjson
        def frame(value):
            return "data: " + json.dumps({"choices": [{"delta": {"content": value}}]}) + "\r\n\r\n"
        fields = assemble_sse(frame("Hello ") + frame("world") + "data: [DONE]\n\n")
        self.assertEqual(fields, {"answer": "Hello world", "done": True})
        items = [json.dumps({"message":{"content": v}}) for v in ["Hi ", "there"]]
        self.assertEqual(assemble_ndjson("\n".join(items))["answer"], "Hi there")

    def serve(self, context=None, handler=Agent):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        if context:
            server.socket = context.wrap_socket(server.socket, server_side=True)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server.server_port

    def test_local(self):
        port = self.serve()
        request = job(f"http://localhost:{port}/chat")
        result = run(request)
        self.assertEqual(result["outcome"], "passed", result)
        self.assertEqual(len(result["timeline"]), 4)
        request["spec"]["url"] = f"http://localhost:{port}/health"
        request["spec"]["method"] = "GET"
        request["spec"]["checks"] = [{"type": "json", "value": ""}]
        self.assertTrue(run(request)["checks"][0]["ok"])

    def test_missing_fields_are_not_success(self):
        checks = [{"type": op, "value": "foo", "path": "missing"} for op in ("excludes", "exists", "equals")]
        result = evaluate(checks, 200, 10, '{"a": 1}')
        self.assertFalse(any(item["ok"] for item in result))

    def test_indexed_path_and_case(self):
        self.assertTrue(all(x["ok"] for x in evaluate([
            {"type": "contains", "path": "choices.0.content", "value": "HELLO"},
            {"type": "exists", "path": "choices.0.content", "value": ""},
            {"type": "latency", "value": "100"},
        ], 200, 100, '{"choices":[{"content":"Hello there"}]}')))

    def test_local_constraints(self):
        for url in ("http://example.com:8080", "http://localhost", "http://localhost:80",
                    "http://localhost@other.test:9000", "http://[::1]:8000/path?a=b"):
            with self.assertRaises(InvalidTarget):
                destination(url, "local", True, [])
        with self.assertRaises(InvalidTarget):
            destination("http://localhost:8000", "local", False, [])

    def test_mixed_dns_rejected(self):
        def answer(address):
            return (0, 0, 0, "", (address, 443))
        for ip in ("127.0.0.1", "10.0.0.1", "::1", "169.254.169.254", "::ffff:127.0.0.1", "224.1.1.1"):
            with patch("socket.getaddrinfo", return_value=[answer("93.184.216.34"), answer(ip)]):
                with self.assertRaises(InvalidTarget):
                    destination("https://agent.example/chat", "live", False, [])

    def test_timeout(self):
        with patch("socket.create_connection", side_effect=TimeoutError()):
            result = run(job("http://localhost:8787/chat"))
            self.assertEqual(result["outcome"], "error")
            self.assertIn("timed out", result["error"])

    @unittest.skipUnless(shutil.which("openssl"), "OpenSSL is needed to create a temporary TLS fixture")
    def test_live_tls(self):
        # No public network or production secrets. Route only the test's socket to the fixture.
        with tempfile.TemporaryDirectory() as root:
            crt, key = Path(root) / "site.crt", Path(root) / "site.key"
            subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                            "-days", "1", "-subj", "/CN=agent.test", "-addext",
                            "subjectAltName=DNS:agent.test", "-out", str(crt), "-keyout",
                            str(key)], stderr=subprocess.DEVNULL, check=True)
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(crt, key)
            class LiveAgent(Agent):
                def do_POST(self):
                    if self.path != "/api/chat":
                        return super().do_POST()
                    self.rfile.read(int(self.headers.get("Content-Length", 0)))
                    if self.headers.get("Authorization") != "Bearer fixture-value":
                        return self.respond(401, {"error": "Sign in again"})
                    self.send_response(200)
                    self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                    self.end_headers()
                    for event in [{"tool": "view_cart"}, {"delta": "2 lines "},
                                  {"delta": "· ₹234."}, {"done": "cart"}]:
                        self.wfile.write(json.dumps(event).encode() + b"\n")
                        self.wfile.flush()
            port = self.serve(ctx, LiveAgent)
            resolve, connect = socket.getaddrinfo, socket.create_connection

            def fake_dns(host, service, *args, **kwargs):
                if host == "agent.test":
                    return [(2, 1, 6, "", ("93.184.216.34", 443))]
                return resolve(host, service, *args, **kwargs)

            def fixture(address, timeout):
                self.assertEqual(address, ("93.184.216.34", 443))
                return connect(("127.0.0.1", port), timeout=timeout)

            with patch("socket.getaddrinfo", fake_dns), patch("socket.create_connection", fixture), \
                    patch.dict(os.environ, {"SSL_CERT_FILE": str(crt)}):
                result = run(job("https://agent.test/chat", "live"))
                self.assertEqual(result["outcome"], "passed", result)

                chat = job("https://agent.test/api/chat", "live")
                chat["spec"]["body"] = '{"text":"Show cart"}'
                chat["spec"]["checks"] = [
                    {"type": "status", "value": "200"},
                    {"type": "equals", "path": "done", "value": "cart"},
                    {"type": "contains", "path": "tools", "value": "view_cart"},
                    {"type": "contains", "path": "answer", "value": "lines · ₹234"},
                ]
                self.assertEqual(run(chat)["status"], 401)
                chat["auth"], chat["token"] = "bearer", "fixture-value"
                response = run(chat)
                self.assertEqual(response["outcome"], "passed", response)
                self.assertEqual(response["stream"], "NDJSON")
                self.assertEqual(len(response["raw"].splitlines()), 4)

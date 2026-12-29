"""Orbit Transit. A deterministic, offline tool-using example with a fictional timetable."""
import json
import os
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TRAINS = {
    "harbor": ("Harbor", "09:15", "Blue", 3),
    "airport": ("Airport", "09:30", "Express", 1),
    "university": ("University", "09:22", "Green", 2),
}


def reply(message):
    stop = next((name for name in TRAINS if re.search(r"\b" + name + r"\b", message.lower())), None)
    if not stop:
        return {"answer": "Try Harbor, Airport or University from Central.", "tool": None}
    name, departure, line, platform = TRAINS[stop]
    return {"answer": f"The next train to {name} leaves at {departure} from platform {platform}.",
            "line": line, "platform": platform, "tool": "lookup_departure"}


class Agent(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, code, payload):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self.respond(200, {"ok": True, "agent": "Orbit Transit"})
        else:
            self.respond(404, {"error": "Use POST /chat"})

    def do_POST(self):
        if self.path != "/chat":
            return self.respond(404, {"error": "Use POST /chat"})
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 32768:
                raise ValueError()
            message = json.loads(self.rfile.read(size))["message"]
            if not isinstance(message, str) or not message.strip():
                raise ValueError()
        except (TypeError, KeyError, ValueError, RecursionError):
            return self.respond(400, {"error": "Send a nonempty message string."})
        # Simulate timetable lookup latency for the trace view.
        time.sleep(0.12)
        self.respond(200, reply(message))


if __name__ == "__main__":
    port = int(os.getenv("EXAMPLE_PORT", "8765"))
    with ThreadingHTTPServer(("127.0.0.1", port), Agent) as agent:
        print(f"Orbit Transit listening at http://localhost:{agent.server_port}/chat", flush=True)
        agent.serve_forever()

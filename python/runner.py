"""Send one bounded agent request and evaluate its assertions. No external packages."""
import http.client
import base64
from http.cookies import SimpleCookie, CookieError
from email.utils import parsedate_to_datetime
import ipaddress
import json
import math
import socket
import ssl
import sys
import time
from urllib.parse import urlsplit

MAX_BYTES = 131072
MISSING = object()


class InvalidTarget(ValueError):
    pass


def destination(url, mode, allow_local, hosts):
    try:
        parsed = urlsplit(url)
        host = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise InvalidTarget("Check the URL and port.") from exc
    if (not host or parsed.username is not None or parsed.password is not None
            or "?" in url or "#" in url or "\\" in url or "%" in host
            or any(ord(c) <= 32 or ord(c) >= 127 for c in url)):
        raise InvalidTarget("Use an endpoint URL without credentials, spaces, query or fragment.")
    if mode == "local":
        if not allow_local:
            raise InvalidTarget("Run TraceGate on your computer for localhost checks.")
        if (parsed.scheme != "http" or host not in ("localhost", "127.0.0.1", "::1")
                or port is None or port < 1024):
            raise InvalidTarget("Use http://localhost:8000/chat or an equivalent loopback URL.")
        return parsed, "::1" if host == "::1" else "127.0.0.1", port
    if mode != "live" or parsed.scheme != "https" or port not in (None, 443):
        raise InvalidTarget("Live checks require HTTPS on port 443.")
    if hosts and host not in hosts:
        raise InvalidTarget("This hostname is outside the configured live host list.")
    # Resolve once. Check every answer, then connect to that numeric address.
    answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    ips = [ipaddress.ip_address(item[4][0]) for item in answers]
    if not ips or any(not public_address(ip) for ip in ips):
        raise InvalidTarget("Live URLs must resolve exclusively to public internet addresses.")
    ips.sort(key=lambda a: a.version)
    return parsed, str(ips[0]), 443


def public_address(ip):
    if (not ip.is_global or ip.is_loopback or ip.is_multicast or ip.is_link_local
            or ip.is_unspecified or ip.is_reserved or ip.is_private):
        return False
    if ip.version == 6:
        if ip.ipv4_mapped or ip.sixtofour or ip.teredo or ip.is_site_local:
            return False
        return ip in ipaddress.ip_network("2000::/3")
    return True


def read_field(obj, path):
    for part in path.split("."):
        if isinstance(obj, dict) and part in obj:
            obj = obj[part]
        elif isinstance(obj, list) and part.isascii() and part.isdigit() and int(part) < len(obj):
            obj = obj[int(part)]
        else:
            return MISSING
    return obj


def display(value):
    if value is MISSING:
        return "Missing field"
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def evaluate(checks, status, duration, text):
    try:
        obj = json.loads(text)
    except (ValueError, RecursionError):
        obj = MISSING
    results = []
    for check in checks:
        kind, expected = check["type"], check["value"]
        path = check.get("path", "")
        if kind == "status":
            actual, ok = str(status), status == int(expected)
        elif kind == "latency":
            actual, ok = f"{duration} ms", duration <= int(expected)
        elif kind == "json":
            actual, ok = "Valid JSON" if obj is not MISSING else "Invalid JSON", obj is not MISSING
        else:
            value = read_field(obj, path) if path else text
            actual = display(value)
            needle = expected.casefold()
            matches = {
                "contains": needle in actual.casefold(),
                "excludes": needle not in actual.casefold(),
                "equals": actual == expected,
                "exists": True,
            }
            ok = value is not MISSING and matches[kind]
        results.append({**check, "ok": ok, "actual": actual[:240]})
    return results


def assemble_ndjson(text):
    """Turn a finite newline-delimited chat stream into testable fields."""
    records = []
    try:
        for line in text.split("\n"):
            if line.strip():
                if len(records) >= 4096:
                    raise InvalidTarget("Too many stream events.")
                records.append(json.loads(line))
    except (json.JSONDecodeError, RecursionError) as exc:
        raise InvalidTarget("Invalid NDJSON event in agent response.") from exc
    return assemble_records(records)


def assemble_sse(text):
    """Read finite event streams, including JSON chat-completion deltas."""
    records = []
    complete = False
    for group in text.replace("\r\n", "\n").replace("\r", "\n").split("\n\n"):
        data = "\n".join(line[5:].removeprefix(" ") for line in group.split("\n") if line.startswith("data:"))
        if not data:
            continue
        if data.strip() == "[DONE]":
            complete = True
            break
        if len(records) >= 4096:
            raise InvalidTarget("Too many stream events.")
        try:
            records.append(json.loads(data))
        except ValueError:
            records.append({"delta": data})
    if complete:
        records.append({"done": True})
    return assemble_records(records)


def assemble_records(records):
    if not records:
        raise InvalidTarget("Empty event stream.")
    messages, tools, fields = [], [], {}
    for row in records:
        if not isinstance(row, dict):
            continue
        for key in ("delta", "choices.0.delta.content", "delta.text", "token.text",
                    "message.content", "response", "token", "text"):
            value = read_field(row, key)
            if isinstance(value, str):
                messages.append(value)
                break
        for key in ("tool", "tool.name", "choices.0.delta.tool_calls.0.function.name"):
            value = read_field(row, key)
            if isinstance(value, str):
                tools.append(value)
                break
        if "done" in row:
            fields["done"] = row["done"]
        if "error" in row:
            fields["error"] = row["error"]
    if messages:
        fields["answer"] = "".join(messages).strip()
    if tools:
        fields.update(tool=tools[-1], tools=tools)
    if not messages and not tools:
        fields["events"] = records
    return fields


def login_cookie(response, login_url, target, name):
    """Only return a configured, server-issued session cookie to the private login handler."""
    agent = urlsplit(target)
    if (agent.scheme, agent.netloc) != (login_url.scheme, login_url.netloc):
        return None
    for line in response.headers.get_all("Set-Cookie", []):
        try:
            parsed = SimpleCookie()
            parsed.load(line)
            item = parsed.get(name)
            if not item or not item.value or (item["secure"] and agent.scheme != "https"):
                continue
            domain = item["domain"].lower().lstrip(".")
            if domain and agent.hostname != domain and not agent.hostname.endswith("." + domain):
                continue
            path = item["path"] or login_url.path.rpartition("/")[0] or "/"
            route = agent.path or "/"
            if route != path and not route.startswith(path.rstrip("/") + "/"):
                continue
            if item["max-age"]:
                life = int(item["max-age"])
            elif item["expires"]:
                life = int(parsedate_to_datetime(item["expires"]).timestamp() - time.time())
            else:
                life = 3600
            if life > 0 and ";" not in item.coded_value:
                return {"cookie": name + "=" + item.coded_value, "life": min(life, 3600)}
        except (CookieError, ValueError, TypeError, OverflowError):
            continue
    return None


def run(job):
    spec = job["spec"]
    started = time.monotonic()
    timeline = []
    conn = wire = None
    token = job.get("token", "")

    def elapsed():
        return round((time.monotonic() - started) * 1000, 2)

    def mark(name):
        timeline.append({"name": name, "endMs": elapsed()})

    def remaining():
        seconds = (spec["timeout"] - elapsed()) / 1000
        if seconds <= 0:
            raise TimeoutError()
        return seconds

    try:
        url, addr, port = destination(spec["url"], spec["mode"], job["allowLocal"], job["hosts"])
        mark("Resolve host")
        wire = socket.create_connection((addr, port), timeout=remaining())
        if url.scheme == "https":
            wire.settimeout(remaining())
            wire = ssl.create_default_context().wrap_socket(wire, server_hostname=url.hostname)
        mark("Connect")
        # Use the original host for HTTP and TLS. Never follow redirects or proxy settings.
        conn = http.client.HTTPConnection(url.hostname, port)
        conn.sock = wire
        headers = {"Accept": "application/json, application/x-ndjson, text/event-stream, text/plain", "Connection": "close",
                   "User-Agent": "TraceGate/2.0", "Host": url.netloc}
        redactions = []
        if token:
            redactions.append(token)
            if job.get("auth") == "apiKey":
                headers[job.get("header", "X-API-Key")] = token
            elif job.get("auth") == "basic":
                headers["Authorization"] = "Basic " + token
                redactions.append(base64.b64decode(token).decode("utf-8").partition(":")[2])
            elif job.get("auth") == "cookie":
                headers["Cookie"] = token
                redactions.append(token.partition("=")[2])
            else:
                headers["Authorization"] = "Bearer " + token
        def mask(value):
            for secret in redactions:
                if secret:
                    value = value.replace(secret, "[redacted]")
            return value
        body = None
        if spec["method"] == "POST":
            body = spec["body"].encode("utf-8")
            headers["Content-Type"] = "application/json"
        wire.settimeout(remaining())
        conn.request(spec["method"], url.path or "/", body=body, headers=headers)
        wire.settimeout(remaining())
        with conn.getresponse() as response:
            mark("Wait for agent")
            if response.getheader("Content-Encoding", "identity").lower() != "identity":
                raise InvalidTarget("Use an uncompressed response.")
            raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise InvalidTarget("Response exceeds 128 KiB. Use a smaller test case.")
            remaining()
            mark("Read response")
            duration = math.ceil(timeline[-1]["endMs"])
            text = mask(raw.decode("utf-8", "replace"))
            mime = response.getheader("Content-Type", "").split(";")[0].strip().lower()
            extra = {}
            if job.get("captureCookie"):
                extra = login_cookie(response, url, job["cookieTarget"], job["captureCookie"]) or {}
            elif mime in ("application/ndjson", "application/x-ndjson", "text/event-stream") and 200 <= response.status < 300:
                is_sse = mime == "text/event-stream"
                fields = assemble_sse(text) if is_sse else assemble_ndjson(text)
                extra = {"stream": "SSE" if is_sse else "NDJSON", "raw": text}
                text = mask(json.dumps(fields, ensure_ascii=False))
            checks = evaluate(spec["checks"], response.status, duration, text)
            return {"outcome": "passed" if all(c["ok"] for c in checks) else "failed",
                    "status": response.status, "elapsed": duration, "bytes": len(raw),
                    "text": text, "timeline": timeline, "checks": checks, **extra}
    except InvalidTarget as exc:
        error = str(exc)
    except TimeoutError:
        error = f"Agent timed out after {spec['timeout']} ms."
    except socket.gaierror:
        error = "Cannot resolve the hostname. Check the spelling and network."
    except ssl.SSLError:
        error = "TLS failed. Check the site's certificate and HTTPS configuration."
    except (OSError, http.client.HTTPException):
        error = "No HTTP response. Check that the agent is running and the port and URL are correct."
    finally:
        if conn:
            conn.close()
        if wire:
            wire.close()
    return {"outcome": "error", "error": error, "elapsed": math.ceil(elapsed()),
            "timeline": timeline, "checks": []}


if __name__ == "__main__":
    request = json.loads(sys.stdin.buffer.read())
    print(json.dumps(run(request), ensure_ascii=True))

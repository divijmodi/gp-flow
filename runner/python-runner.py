"""Runs one Python Code node for GP Flow (called by the runner, never directly).
Reads {"code", "input", "vars", "allow_network"} as JSON on stdin; prints {"output", "vars"} or {"error"}.
The code sees `input` (text), `json_input` (parsed, if it is JSON) and `vars` (dict), and sets `result`
(or prints). Unless allowed, network access is switched off by replacing the socket functions: a guard
against accidents, not a security sandbox. The runner also kills it after the time limit."""
import io, json, sys, contextlib, traceback

def main():
    job = json.loads(sys.stdin.read())
    if not job.get("allow_network"):
        import socket
        def _blocked(*a, **k):
            raise OSError("Network access is off for this Python node (turn on 'allowNetwork' to use it)")
        socket.socket.connect = _blocked  # type: ignore[method-assign]
        socket.socket.connect_ex = _blocked  # type: ignore[method-assign]
        socket.socket.sendto = _blocked  # type: ignore[method-assign]
        socket.create_connection = _blocked  # type: ignore
        socket.getaddrinfo = _blocked  # type: ignore
    text = job.get("input", "")
    try:
        parsed = json.loads(text)
    except Exception:
        parsed = None
    scope = {"input": text, "json_input": parsed, "vars": dict(job.get("vars") or {}), "result": None, "__name__": "__gpflow__"}
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            exec(compile(job["code"], "<python node>", "exec"), scope)
    except Exception as e:
        tb = traceback.extract_tb(e.__traceback__)
        line = next((f.lineno for f in reversed(tb) if f.filename == "<python node>"), None)
        print(json.dumps({"error": f"{type(e).__name__}: {e}" + (f" (line {line})" if line else "")}))
        return
    res = scope.get("result")
    if res is None:
        res = out.getvalue().rstrip("\n")
    elif not isinstance(res, str):
        res = json.dumps(res, ensure_ascii=False, indent=2, default=str)
    vars_out = {k: (v if isinstance(v, str) else json.dumps(v, default=str)) for k, v in (scope.get("vars") or {}).items()}
    print(json.dumps({"output": res, "vars": vars_out}, ensure_ascii=False))

if __name__ == "__main__":
    main()

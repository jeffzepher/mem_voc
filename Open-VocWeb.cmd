@echo off
setlocal
cd /d "%~dp0"
python -c "from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer; from threading import Timer; import webbrowser; server = ThreadingHTTPServer(('127.0.0.1', 8765), SimpleHTTPRequestHandler); url = 'http://127.0.0.1:8765/'; print('VocWeb: ' + url + '  (keep this window open)', flush=True); Timer(0.3, webbrowser.open, args=[url]).start(); server.serve_forever()"
if errorlevel 1 pause

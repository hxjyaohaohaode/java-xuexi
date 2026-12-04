#!/usr/bin/env python3
"""Loopback-only free-model gateway. Keys come from environment; never from frontend or logs."""
from __future__ import annotations
import hashlib
import hmac
import json
import os
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PREFERRED = ('baidu/ernie-5.5-flash-preview:free', 'particle-ai/particle-1:free', 'nvidia/nemotron-3.5-super-vl:free', 'openrouter/free')
MAX_BODY = 262144
MAX_RESPONSE = 1048576

def free_models(catalog, preferred=PREFERRED):
    admitted = set()
    for model in catalog.get('data', []):
        identity = model.get('id', '')
        pricing = model.get('pricing', {})
        try:
            free = all(float(pricing.get(field, 1)) == 0 for field in ('prompt', 'completion'))
        except (TypeError, ValueError):
            continue
        if free and (identity.endswith(':free') or identity == 'openrouter/free') and 'text' in model.get('architecture', {}).get('output_modalities', []):
            admitted.add(identity)
    return tuple(model for model in preferred if model in admitted)

class Gateway:
    def __init__(self, keys, token, proxy=None, audit=None):
        if not keys or any(not key.startswith('sk-or-') for key in keys) or len(token) < 32:
            raise ValueError('Provide server-only OpenRouter keys and a random local gateway token')
        self.keys, self.token, self.audit = tuple(dict.fromkeys(keys)), token, audit
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({'https': proxy} if proxy else {}))
        self.slots = threading.BoundedSemaphore(1)
        self.models = ()
        self.completed = 0
        self.last_status = 'STARTING'
        self.last_model = None
        self.last_request = 0.0
        self.total_tokens = 0
        self.lock = threading.Lock()

    def refresh_models(self):
        with self.opener.open('https://openrouter.ai/api/v1/models', timeout=25) as response:
            self.models = free_models(json.loads(response.read(4_194_304)))
        if not self.models:
            raise ValueError('No verified zero-price text models are available; paid fallback is forbidden')
        self.last_status = 'READY'

    def record(self, value):
        if self.audit:
            with self.lock, open(self.audit, 'a', encoding='utf-8') as output:
                output.write(json.dumps(value, ensure_ascii=False) + '\n')

    def complete(self, body, request_id):
        if not isinstance(body, dict) or body.get('stream') or not isinstance(body.get('messages'), list):
            return 400, {'error': {'message': 'Non-streaming messages are required'}}
        if body.get('model') not in ('typeforge/free-teaching', *self.models):
            return 400, {'error': {'message': 'Only the configured free teaching models are allowed'}}
        if not self.slots.acquire(blocking=False):
            return 429, {'error': {'message': 'A free-model request is active; retry after it completes'}}
        try:
            # One request at a time and a conservative interval; another key does not raise account limits.
            remaining = 3.2 - (time.monotonic() - self.last_request)
            if remaining > 0:
                time.sleep(remaining)
            start = time.monotonic()
            for index, model in enumerate(self.models[:3]):
                key = self.keys[min(index, len(self.keys)-1)]
                outgoing = dict(body)
                outgoing.update(model=model, provider={'require_parameters': True, 'max_price': {'prompt': 0, 'completion': 0}}, stream=False)
                outgoing.pop('models', None)
                outgoing['reasoning'] = {'enabled': False, 'exclude': True}
                payload = json.dumps(outgoing, ensure_ascii=False).encode()
                request = urllib.request.Request('https://openrouter.ai/api/v1/chat/completions', data=payload, headers={
                    'Authorization': 'Bearer '+key, 'Content-Type': 'application/json', 'Accept': 'application/json',
                    'HTTP-Referer': 'http://localhost:8080', 'X-Title': 'TypeForge private learning preview'})
                self.last_request = time.monotonic()
                try:
                    with self.opener.open(request, timeout=210) as response:
                        raw = response.read(MAX_RESPONSE+1)
                    if len(raw) > MAX_RESPONSE:
                        self.last_status = 'RESPONSE_TOO_LARGE'
                        return 502, {'error': {'message': self.last_status}}
                    result = json.loads(raw)
                    if 'error' in result:
                        self.last_status = 'UPSTREAM_RESPONSE_ERROR'
                        return 502, {'error': {'message': self.last_status}}
                    usage = result.get('usage', {})
                    cost = usage.get('cost')
                    if cost is not None and float(cost) != 0:
                        self.last_status = 'UNEXPECTED_NONZERO_COST'
                        self.models = ()
                        return 502, {'error': {'message': 'Free-only routing has stopped after inconsistent upstream billing'}}
                    self.completed += 1
                    self.total_tokens += int(usage.get('total_tokens', 0))
                    self.last_status = 'READY'
                    self.last_model = result.get('model')
                    self.record({'request': hashlib.sha256(request_id.encode()).hexdigest()[:16], 'model': self.last_model,
                        'tokens': usage.get('total_tokens'), 'reportedCost': cost, 'seconds': round(time.monotonic()-start, 2),
                        'finishReason': result.get('choices', [{}])[0].get('finish_reason')})
                    return 200, result
                except urllib.error.HTTPError as error:
                    # A definite HTTP rejection can use a bounded free fallback; unknown network outcomes never retry.
                    self.last_status = f'UPSTREAM_HTTP_{error.code}'
                    try:
                        detail = str(json.loads(error.read(32768)).get('error', {}).get('message', ''))[:500]
                    except (ValueError, OSError):
                        detail = ''
                    for secret in self.keys:
                        detail = detail.replace(secret, '[redacted]')
                    self.record({'model': model, 'status': error.code, 'attempt': index+1, 'message': detail})
                    if error.code not in (400, 401, 403, 404, 429, 502, 503) or index == min(2, len(self.models)-1):
                        return (429 if error.code == 429 else 502), {'error': {'message': self.last_status}}
                    time.sleep(3.2)
                except (OSError, TimeoutError, ValueError):
                    self.last_status = 'UPSTREAM_OUTCOME_UNKNOWN'
                    return 502, {'error': {'message': 'Upstream outcome is unknown; no automatic duplicate generation was sent'}}
            return 503, {'error': {'message': 'No free endpoint is available'}}
        finally:
            self.slots.release()

def serve(gateway, port):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass
        def reply(self, status, value):
            raw = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(raw)))
            if status == 429:
                self.send_header('Retry-After', '30')
            self.end_headers()
            try:
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                pass
        def do_GET(self):
            if self.path != '/health':
                return self.reply(404, {'error': 'not found'})
            self.reply(200, {'status': gateway.last_status, 'freeOnly': True, 'models': gateway.models,
                'completed': gateway.completed, 'tokens': gateway.total_tokens, 'lastModel': gateway.last_model})
        def do_POST(self):
            if self.path != '/v1/chat/completions':
                return self.reply(404, {'error': 'not found'})
            if not hmac.compare_digest(self.headers.get('Authorization', ''), 'Bearer '+gateway.token):
                return self.reply(401, {'error': 'unauthorized'})
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_BODY:
                    return self.reply(413, {'error': 'request size limit'})
                self.connection.settimeout(10)
                body = json.loads(self.rfile.read(length))
            except (OSError, ValueError):
                return self.reply(400, {'error': 'invalid request'})
            status, result = gateway.complete(body, self.headers.get('Idempotency-Key', 'local'))
            self.reply(status, result)
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.daemon_threads = True
    print(f'Free teaching gateway ready on 127.0.0.1:{port}; {len(gateway.models)} verified free models', flush=True)
    server.serve_forever()

if __name__ == '__main__':
    gateway = Gateway(json.loads(os.environ.pop('TYPEFORGE_OPENROUTER_KEYS_JSON')), os.environ.pop('TYPEFORGE_GATEWAY_TOKEN'),
        os.environ.get('TYPEFORGE_NETWORK_PROXY'), os.environ.get('TYPEFORGE_GATEWAY_AUDIT'))
    gateway.refresh_models()
    serve(gateway, int(os.environ.get('TYPEFORGE_GATEWAY_PORT', '8097')))

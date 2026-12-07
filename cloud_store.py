"""Server-only Supabase PostgREST and private Storage access."""
from __future__ import annotations

import base64
import json
import os
import threading
import time
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit, urlunsplit

import requests
from requests.adapters import HTTPAdapter
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent
# This checkout's .env is authoritative; shells may carry credentials for a
# different Supabase project.
load_dotenv(ROOT / ".env", override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
_SUPABASE_KEY_RAW = os.getenv("SUPABASE_SECRET_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
# Keys never contain whitespace; remove line breaks introduced by multiline
# copy/paste into hosted environment-variable forms.
SUPABASE_KEY = "".join(_SUPABASE_KEY_RAW.split())
SUPABASE_BUCKET = os.getenv("SUPABASE_STORAGE_BUCKET", "gradecraft-private")


class CloudStoreError(RuntimeError):
    pass


def configured() -> bool:
    return bool(SUPABASE_URL and SUPABASE_KEY)


def require_configured() -> None:
    if not configured():
        raise CloudStoreError(
            "Supabase is required. Set SUPABASE_URL and SUPABASE_SECRET_KEY in .env."
        )


def _headers(extra: dict | None = None) -> dict:
    require_configured()
    headers = {"apikey": SUPABASE_KEY}
    # Supabase's new sb_secret keys are API keys, not JWTs. Legacy service_role
    # keys still require the Authorization bearer header for Storage access.
    if SUPABASE_KEY.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {SUPABASE_KEY}"
    if extra:
        headers.update(extra)
    return headers


_thread_local = threading.local()


def _session() -> requests.Session:
    sess = getattr(_thread_local, "session", None)
    if sess is None:
        sess = requests.Session()
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=32)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _thread_local.session = sess
    return sess


def request(method: str, path: str, *, params=None, json_body=None, data=None,
            headers=None, timeout=(12, 45), expected=(200, 201, 204)):
    require_configured()
    prefer = str((headers or {}).get("Prefer", ""))
    idempotent = method.upper() in {"GET", "HEAD", "DELETE"} or "resolution=merge-duplicates" in prefer
    retry_delays = (0.4, 1.1) if idempotent else ()
    response = None
    last_exc = None

    for attempt in range(len(retry_delays) + 1):
        try:
            response = _session().request(
                method,
                f"{SUPABASE_URL}{path}",
                params=params,
                json=json_body,
                data=data,
                headers=_headers(headers),
                timeout=timeout,
            )
        except requests.RequestException as exc:
            last_exc = exc
            if attempt < len(retry_delays) and not isinstance(exc, requests.exceptions.InvalidHeader):
                time.sleep(retry_delays[attempt])
                continue
            # Never echo raw request exceptions: InvalidHeader messages can contain
            # the rejected header value (including the API key itself).
            host = urlsplit(SUPABASE_URL).hostname or "unknown host"
            if isinstance(exc, requests.exceptions.InvalidHeader):
                detail = "invalid HTTP header; whitespace was removed from the configured key"
            elif isinstance(exc, requests.Timeout):
                detail = "request timed out"
            elif isinstance(exc, requests.SSLError):
                detail = "TLS connection error"
            elif isinstance(exc, requests.ConnectionError):
                detail = "connection error"
            else:
                detail = type(exc).__name__
            raise CloudStoreError(
                f"Could not reach Supabase at {host} ({detail})."
            ) from exc

        if response.status_code in expected:
            break
        if response.status_code in (502, 503, 504) and attempt < len(retry_delays):
            time.sleep(retry_delays[attempt])
            continue
        detail = response.text[:240].replace("\n", " ")
        raise CloudStoreError(f"Supabase returned HTTP {response.status_code}: {detail}")

    if response is None:
        raise CloudStoreError("Could not reach Supabase.") from last_exc
    if not response.content:
        return None
    try:
        return response.json()
    except ValueError:
        return response.content


def select(table: str, params: dict) -> list[dict]:
    rows = request("GET", f"/rest/v1/{table}", params=params)
    if not isinstance(rows, list):
        raise CloudStoreError(f"Supabase returned an invalid response for {table}.")
    return rows


def insert(table: str, value: dict, *, upsert=False, params=None) -> list[dict]:
    prefer = "return=representation"
    if upsert:
        prefer += ",resolution=merge-duplicates"
    rows = request(
        "POST", f"/rest/v1/{table}", params=params,
        headers={"Prefer": prefer, "Content-Type": "application/json"},
        json_body=[value], expected=(200, 201, 204),
    )
    return rows if isinstance(rows, list) else []


def update(table: str, params: dict, value: dict, *, returning=True) -> list[dict]:
    rows = request(
        "PATCH", f"/rest/v1/{table}", params=params,
        headers={
            "Prefer": "return=representation" if returning else "return=minimal",
            "Content-Type": "application/json",
        },
        json_body=value, expected=(200, 204),
    )
    return rows if isinstance(rows, list) else []


def upload(storage_path: str, body: bytes, content_type: str) -> None:
    if len(body) > 6 * 1024 * 1024:
        _upload_resumable(storage_path, body, content_type)
        return
    bucket = quote(SUPABASE_BUCKET, safe="")
    path = "/".join(quote(part, safe="") for part in storage_path.split("/"))
    request(
        "POST", f"/storage/v1/object/{bucket}/{path}", data=body,
        headers={"Content-Type": content_type, "x-upsert": "true"},
        timeout=(15, 180), expected=(200, 201),
    )


def upload_file(storage_path: str, file_path: str | Path, content_type: str) -> None:
    """Upload a local file without reading it all into memory; use TUS above 6 MB."""
    source = Path(file_path)
    size = source.stat().st_size
    if size <= 6 * 1024 * 1024:
        upload(storage_path, source.read_bytes(), content_type)
        return
    _upload_resumable(storage_path, source, content_type, size=size)


def _storage_origin() -> str:
    """Use Supabase's direct Storage host for large uploads when using a project URL."""
    parsed = urlsplit(SUPABASE_URL)
    host = parsed.hostname or ""
    if host.endswith(".supabase.co") and not host.endswith(".storage.supabase.co"):
        host = host[:-len(".supabase.co")] + ".storage.supabase.co"
    netloc = host + (f":{parsed.port}" if parsed.port else "")
    return urlunsplit((parsed.scheme, netloc, parsed.path.rstrip("/"), "", ""))


def _tus_request(method: str, url: str, *, headers: dict, data=None):
    try:
        response = _session().request(method, url, headers=headers, data=data, timeout=(15, 90))
    except requests.RequestException as exc:
        raise CloudStoreError("Supabase resumable upload was interrupted by a network error.") from exc
    return response


def _upload_resumable(storage_path: str, source, content_type: str, *, size: int | None = None) -> None:
    """Upload in 6 MB TUS chunks and recover an uncertain chunk via HEAD offset."""
    require_configured()
    if isinstance(source, bytes):
        size = len(source)
    elif size is None:
        size = Path(source).stat().st_size

    bucket = SUPABASE_BUCKET
    endpoint = _storage_origin() + "/storage/v1/upload/resumable"
    metadata = {
        "bucketName": bucket,
        "objectName": storage_path,
        "contentType": content_type,
        "cacheControl": "3600",
    }
    encoded_metadata = ",".join(
        f"{key} {base64.b64encode(value.encode('utf-8')).decode('ascii')}"
        for key, value in metadata.items()
    )
    auth_headers = _headers()
    create_headers = {
        **auth_headers,
        "Tus-Resumable": "1.0.0",
        "Upload-Length": str(size),
        "Upload-Metadata": encoded_metadata,
        "x-upsert": "true",
    }
    created = _tus_request("POST", endpoint, headers=create_headers, data=b"")
    if created.status_code != 201:
        detail = created.text[:240].replace("\n", " ")
        raise CloudStoreError(f"Supabase resumable upload setup failed (HTTP {created.status_code}): {detail}")
    upload_url = urljoin(endpoint + "/", created.headers.get("Location", ""))
    if not created.headers.get("Location"):
        raise CloudStoreError("Supabase did not return a resumable upload URL.")

    chunk_size = 6 * 1024 * 1024
    retry_delays = (1, 2, 4, 8, 12)
    offset = 0
    if isinstance(source, bytes):
        stream = None
    else:
        stream = open(source, "rb")
    try:
        while offset < size:
            if stream is None:
                chunk = source[offset:offset + chunk_size]
            else:
                stream.seek(offset)
                chunk = stream.read(min(chunk_size, size - offset))
            if not chunk:
                raise CloudStoreError("The source file ended before the resumable upload completed.")

            attempt = 0
            while True:
                try:
                    response = _tus_request("PATCH", upload_url, headers={
                        **auth_headers,
                        "Tus-Resumable": "1.0.0",
                        "Upload-Offset": str(offset),
                        "Content-Type": "application/offset+octet-stream",
                    }, data=chunk)
                    if response.status_code == 204:
                        next_offset = int(response.headers.get("Upload-Offset", offset + len(chunk)))
                        if next_offset <= offset or next_offset > size:
                            raise CloudStoreError("Supabase returned an invalid resumable upload offset.")
                        offset = next_offset
                        break
                    if response.status_code not in (409, 500, 502, 503, 504):
                        detail = response.text[:240].replace("\n", " ")
                        raise CloudStoreError(
                            f"Supabase resumable upload failed (HTTP {response.status_code}): {detail}"
                        )
                except (CloudStoreError, requests.RequestException) as exc:
                    if isinstance(exc, CloudStoreError) and "network error" not in str(exc):
                        raise

                # PATCH may have reached Storage even if the response was lost.
                # Read the authoritative server offset before retrying that chunk.
                try:
                    head = _tus_request("HEAD", upload_url, headers={
                        **auth_headers, "Tus-Resumable": "1.0.0",
                    })
                    if head.status_code == 200:
                        server_offset = int(head.headers.get("Upload-Offset", "0"))
                        if offset <= server_offset <= size and server_offset != offset:
                            offset = server_offset
                            break
                except CloudStoreError:
                    pass

                if attempt >= len(retry_delays):
                    raise CloudStoreError("Supabase resumable upload failed after retries.")
                time.sleep(retry_delays[attempt])
                attempt += 1
    finally:
        if stream is not None:
            stream.close()


def download(storage_path: str) -> bytes:
    bucket = quote(SUPABASE_BUCKET, safe="")
    path = "/".join(quote(part, safe="") for part in storage_path.split("/"))
    body = request(
        "GET", f"/storage/v1/object/{bucket}/{path}",
        headers={"Accept": "application/octet-stream"}, timeout=(15, 180),
        expected=(200,),
    )
    if not isinstance(body, bytes):
        raise CloudStoreError("Supabase Storage returned an invalid file response.")
    return body


def delete(storage_path: str) -> None:
    bucket = quote(SUPABASE_BUCKET, safe="")
    path = "/".join(quote(part, safe="") for part in storage_path.split("/"))
    request("DELETE", f"/storage/v1/object/{bucket}/{path}", expected=(200, 204))


def cache_get(cache_key: str):
    rows = select("gradecraft_ai_cache", {
        "cache_key": f"eq.{cache_key}", "select": "cache_value", "limit": "1",
    })
    return rows[0]["cache_value"] if rows else None


def cache_put(cache_key: str, kind: str, model: str, value) -> None:
    insert("gradecraft_ai_cache", {
        "cache_key": cache_key, "cache_kind": kind, "model": model,
        "cache_value": value,
    }, upsert=True)


def ping() -> bool:
    request("GET", "/rest/v1/", timeout=(10, 15), expected=(200,))
    return True

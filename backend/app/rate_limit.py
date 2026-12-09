import threading
import time
from collections import defaultdict, deque

from fastapi import Request

LOCK = threading.Lock()
HITS = defaultdict(deque)
LIMITS = {
    "/api/auth/login": (12, 60),
    "/api/auth/forgot-password": (6, 300),
    "/api/auth/reset-password": (12, 300),
    "/api/auth/reset-with-recovery-key": (12, 300),
    "/api/auth/register": (12, 60),
    "/api/auth/google/start": (12, 60),
    "/api/setup/admin": (6, 300),
    "/api/sync/setup/connect": (12, 300),
    "/api/sync/setup/pull": (12, 300),
    "/api/sync/connect": (12, 60),
    "/webhook/whatsapp": (120, 60),
}
DEFAULT_LIMIT = 240
DEFAULT_WINDOW = 60


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def is_rate_limited(request: Request) -> bool:
    if request.method == "OPTIONS":
        return False
    path = request.url.path
    limit, window = LIMITS.get(path, (DEFAULT_LIMIT, DEFAULT_WINDOW))
    key = (path, _client(request))
    now = time.time()
    with LOCK:
        if len(HITS) > 10000:
            for entry, times in list(HITS.items()):
                if not times or times[-1] <= now - DEFAULT_WINDOW:
                    HITS.pop(entry, None)
        hits = HITS[key]
        while hits and hits[0] <= now - window:
            hits.popleft()
        if len(hits) >= limit:
            return True
        hits.append(now)
        return False

"""The whole app state in one JSON file."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

SERVER_OWNED = ("calls", "alerts", "requests")


class Store:
    def __init__(self, path: Path):
        self.path = path
        self.lock = asyncio.Lock()  # hold this around every load-change-save

    def load(self) -> dict:
        # A missing file is a fresh start. A damaged one raises, so that the
        # next save cannot silently replace the family's data.
        if not self.path.exists():
            return {}
        return json.loads(self.path.read_text("utf-8") or "{}")

    def save(self, state: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
        tmp.replace(self.path)


def merge_state(stored: dict, incoming: dict) -> dict:
    """Save a browser's copy without losing calls that arrived by hook since it
    last loaded. The app never deletes calls, alerts or requests one by one."""
    out = dict(incoming)
    for key in SERVER_OWNED:
        mine = incoming.get(key) or []
        known = {x.get("id") for x in mine}
        out[key] = [x for x in stored.get(key) or [] if x.get("id") not in known] + mine
    played = {m.get("id"): m for m in stored.get("messages") or [] if m.get("status") == "played"}
    out["messages"] = [
        {**m, "status": "played", "playedAt": played[m["id"]].get("playedAt")} if m.get("id") in played else m
        for m in incoming.get("messages") or []
    ]
    if stored.get("callsSince"):
        out["callsSince"] = stored["callsSince"]
    return out

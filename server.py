#!/usr/bin/env python3
"""
Neuf — serveur multijoueur.

Bibliothèque standard Python uniquement (aucune dépendance à installer).
Les parties vivent en mémoire : un redémarrage du serveur les efface.

API (JSON, CORS ouvert) :
  GET  /api/health
  POST /api/rooms                      {name, level, mistakes, notes, hints}  -> crée une partie
  POST /api/rooms/<code>/join          {name}                                 -> rejoint une partie
  POST /api/rooms/<code>/sync          {playerId, token, ready?, progress?, mistakes?, status?, pause?}
  POST /api/rooms/<code>/leave         {playerId, token}

En local, le serveur sert aussi le dossier www/ :  python3 server.py  puis http://localhost:8090
Sur Render : commande de démarrage « python3 server.py » (le port vient de $PORT).
"""
import json
import os
import random
import re
import secrets
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

PORT = int(os.environ.get("PORT", "8090"))
HERE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(HERE, "www") if os.path.isdir(os.path.join(HERE, "www")) else None

LEVELS = ("facile", "moyen", "difficile", "maitre", "extreme")
PUZZLES_PER_LEVEL = 20
MISTAKE_OPTIONS = (0, 1, 3, 5)          # 0 = illimité
MAX_PLAYERS = 4
COLORS = ("#f26b38", "#3b82f6", "#e5b000", "#b14fe0")   # orange, bleu, jaune, violet
COUNTDOWN = 3.5        # secondes entre « tout le monde est prêt » et le départ
LOBBY_TIMEOUT = 20     # joueur retiré du salon s'il ne donne plus signe de vie
ONLINE_WINDOW = 12     # « hors ligne » au-delà
GAME_TIMEOUT = 90      # joueur considéré parti en cours de partie
PAUSE_TIMEOUT = 30     # pause levée si son auteur ne donne plus signe de vie
ROOM_TTL = 3 * 3600

rooms = {}
lock = threading.Lock()


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------- logique des parties
def clean_name(value):
    name = re.sub(r"\s+", " ", str(value or "")).strip()[:16]
    if not name:
        raise ApiError(400, "Choisissez un pseudo.")
    return name


def new_player(name, slot, now):
    return {
        "id": secrets.token_hex(6), "token": secrets.token_hex(16),
        "name": name, "slot": slot, "color": COLORS[slot],
        "ready": False, "progress": 0, "mistakes": 0,
        "status": "lobby", "time": None, "rank": None, "seen": now,
    }


def public_room(room, now):
    players = []
    for p in sorted(room["players"], key=lambda p: p["slot"]):
        players.append({
            "id": p["id"], "name": p["name"], "color": p["color"], "ready": p["ready"],
            "progress": p["progress"], "mistakes": p["mistakes"], "status": p["status"],
            "time": p["time"], "rank": p["rank"], "online": now - p["seen"] < ONLINE_WINDOW,
        })
    starts_in = None
    if room["startAt"] is not None:
        starts_in = round(max(0.0, room["startAt"] - now), 2)
    pause = room.get("pause")
    return {
        "code": room["code"], "status": room["status"], "host": room["host"],
        "settings": room["settings"], "puzzle": room["puzzle"],
        "startsIn": starts_in, "players": players,
        "paused": {"by": pause["by"], "name": pause["name"]} if pause else None,
    }


def game_time(room, now):
    """Temps de jeu écoulé depuis le départ, pauses déduites."""
    t = now - room["startAt"] - room.get("pausedTotal", 0.0)
    if room.get("pause"):
        t -= now - room["pause"]["at"]
    return max(0, round(t))


def resume(room, now):
    if room.get("pause"):
        room["pausedTotal"] = room.get("pausedTotal", 0.0) + now - room["pause"]["at"]
        room["pause"] = None


def get_room(code):
    room = rooms.get(code)
    if not room:
        raise ApiError(404, "Aucune partie avec ce code.")
    return room


def auth(room, body):
    pid, token = body.get("playerId"), body.get("token")
    for p in room["players"]:
        if p["id"] == pid and secrets.compare_digest(p["token"], str(token or "")):
            return p
    raise ApiError(403, "Vous ne faites plus partie de cette partie.")


def remove_player(room, player):
    room["players"].remove(player)
    if room["host"] == player["id"] and room["players"]:
        room["host"] = min(room["players"], key=lambda p: p["slot"])["id"]


def maybe_start(room, now):
    if room["status"] != "lobby" or len(room["players"]) < 2:
        return
    if all(p["ready"] for p in room["players"]):
        room["status"] = "playing"
        room["startAt"] = now + COUNTDOWN
        for p in room["players"]:
            p["status"] = "playing"


def maybe_finish(room, now=None):
    if room["status"] == "playing" and all(p["status"] in ("won", "lost", "left") for p in room["players"]):
        room["status"] = "finished"
        resume(room, now or time.time())


def housekeeping(now):
    for code in list(rooms):
        room = rooms[code]
        if room["status"] == "lobby":
            for p in list(room["players"]):
                if now - p["seen"] > LOBBY_TIMEOUT:
                    remove_player(room, p)
            if not room["players"]:
                del rooms[code]
                continue
            maybe_start(room, now)
        elif room["status"] == "playing":
            for p in room["players"]:
                if p["status"] == "playing" and now - p["seen"] > GAME_TIMEOUT:
                    p["status"] = "left"
            # une pause dont l'auteur a disparu ou a fini est levée automatiquement
            pause = room.get("pause")
            if pause:
                by = next((q for q in room["players"] if q["id"] == pause["by"]), None)
                if not by or by["status"] != "playing" or now - by["seen"] > PAUSE_TIMEOUT:
                    resume(room, now)
            maybe_finish(room, now)
        if now - room["updated"] > ROOM_TTL or all(now - p["seen"] > 600 for p in room["players"]):
            rooms.pop(code, None)


def create_room(body, now):
    name = clean_name(body.get("name"))
    level = body.get("level")
    if level not in LEVELS:
        raise ApiError(400, "Difficulté inconnue.")
    try:
        mistakes = int(body.get("mistakes", 3))
    except (TypeError, ValueError):
        mistakes = 3
    if mistakes not in MISTAKE_OPTIONS:
        raise ApiError(400, "Nombre d’erreurs invalide.")
    free = [c for c in (f"{n:04d}" for n in range(1000, 10000)) if c not in rooms] if len(rooms) > 4000 else None
    for _ in range(200):
        code = random.choice(free) if free else f"{random.randint(1000, 9999)}"
        if code not in rooms:
            break
    else:
        raise ApiError(503, "Trop de parties en cours, réessayez plus tard.")
    host = new_player(name, 0, now)
    rooms[code] = {
        "code": code, "status": "lobby", "host": host["id"], "created": now, "updated": now,
        "settings": {"level": level, "mistakes": mistakes,
                     "notes": bool(body.get("notes", True)), "hints": bool(body.get("hints", True))},
        "puzzle": {"level": level, "index": random.randrange(PUZZLES_PER_LEVEL)},
        "startAt": None, "players": [host], "pause": None, "pausedTotal": 0.0,
    }
    return {"code": code, "playerId": host["id"], "token": host["token"], "room": public_room(rooms[code], now)}


def join_room(code, body, now):
    room = get_room(code)
    name = clean_name(body.get("name"))
    if room["status"] != "lobby":
        raise ApiError(409, "Cette partie a déjà commencé.")
    if len(room["players"]) >= MAX_PLAYERS:
        raise ApiError(409, "Cette partie est complète (4 joueurs maximum).")
    used = {p["slot"] for p in room["players"]}
    slot = min(s for s in range(MAX_PLAYERS) if s not in used)
    player = new_player(name, slot, now)
    room["players"].append(player)
    room["updated"] = now
    return {"code": code, "playerId": player["id"], "token": player["token"], "room": public_room(room, now)}


def sync_room(code, body, now):
    room = get_room(code)
    p = auth(room, body)
    p["seen"] = now
    room["updated"] = now
    if room["status"] == "lobby" and "ready" in body:
        p["ready"] = bool(body["ready"])
        maybe_start(room, now)
    elif room["status"] == "playing" and now >= (room["startAt"] or 0) and p["status"] == "playing":
        try:
            p["progress"] = max(0, min(100, int(body.get("progress", p["progress"]))))
            p["mistakes"] = max(0, int(body.get("mistakes", p["mistakes"])))
        except (TypeError, ValueError):
            pass
        if "pause" in body:
            if body["pause"] and not room.get("pause"):
                room["pause"] = {"by": p["id"], "name": p["name"], "at": now}
            elif not body["pause"] and room.get("pause"):
                resume(room, now)
        status = body.get("status")
        if status in ("won", "lost"):
            p["status"] = status
            p["time"] = game_time(room, now)
            if status == "won":
                p["progress"] = 100
                p["rank"] = 1 + sum(1 for q in room["players"] if q["rank"])
        maybe_finish(room, now)
    return {"room": public_room(room, now)}


def leave_room(code, body, now):
    room = rooms.get(code)
    if not room:
        return {"ok": True}
    p = auth(room, body)
    if room["status"] == "lobby":
        remove_player(room, p)
        if not room["players"]:
            del rooms[code]
    elif room["status"] == "playing" and p["status"] == "playing":
        p["status"] = "left"
        maybe_finish(room)
    return {"ok": True}


ROUTES = [
    (re.compile(r"^/api/rooms$"), lambda m, b, now: create_room(b, now)),
    (re.compile(r"^/api/rooms/(\d{4})/join$"), lambda m, b, now: join_room(m.group(1), b, now)),
    (re.compile(r"^/api/rooms/(\d{4})/sync$"), lambda m, b, now: sync_room(m.group(1), b, now)),
    (re.compile(r"^/api/rooms/(\d{4})/leave$"), lambda m, b, now: leave_room(m.group(1), b, now)),
]


# ---------------------------------------------------------------- HTTP
class Handler(SimpleHTTPRequestHandler):
    server_version = "Neuf/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR or HERE, **kwargs)

    def log_message(self, fmt, *args):
        if os.environ.get("NEUF_LOG"):
            super().log_message(fmt, *args)

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")

    def json(self, status, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/api/health", "/healthz"):
            with lock:
                n = len(rooms)
            return self.json(200, {"ok": True, "rooms": n})
        if path.startswith("/api/"):
            return self.json(404, {"error": "Introuvable."})
        if not STATIC_DIR:
            return self.json(200, {"service": "Neuf multijoueur", "ok": True})
        return super().do_GET()

    def do_HEAD(self):
        if not STATIC_DIR or urlparse(self.path).path.startswith("/api/"):
            self.send_response(200)
            self.cors()
            self.end_headers()
            return
        return super().do_HEAD()

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 4096:
                raise ApiError(413, "Requête trop volumineuse.")
            body = json.loads(self.rfile.read(length) or b"{}") if length else {}
            if not isinstance(body, dict):
                raise ApiError(400, "Requête invalide.")
            for pattern, fn in ROUTES:
                m = pattern.match(path)
                if m:
                    now = time.time()
                    with lock:
                        housekeeping(now)
                        result = fn(m, body, now)
                    return self.json(200, result)
            raise ApiError(404, "Introuvable.")
        except ApiError as e:
            return self.json(e.status, {"error": e.message})
        except json.JSONDecodeError:
            return self.json(400, {"error": "Requête invalide."})
        except Exception as e:  # pragma: no cover
            print("Erreur:", repr(e), flush=True)
            return self.json(500, {"error": "Erreur du serveur."})


def main():
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Neuf multijoueur sur le port {PORT}" + (f" (sert {STATIC_DIR})" if STATIC_DIR else ""), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

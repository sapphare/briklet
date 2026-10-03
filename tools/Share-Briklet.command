#!/bin/bash
# Share-Briklet.command
#
# Temporarily publishes the built web app on a public Cloudflare URL so you can
# send it to friends. Double-click this file in Finder (or run it from Terminal).
# Nothing is installed and no account is needed — a "quick tunnel" gives a
# random https://<words>.trycloudflare.com address that lives as long as this
# window stays open. Press Ctrl+C (or close the window) to stop sharing.
#
# The link is copied to your clipboard and opened in the browser so you can
# check it before sending it on. The app is client-side only, so friends get
# their own empty copy — your texts and vocabulary never leave this Mac.

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

PORT="${BRIKLET_SHARE_PORT:-4173}"
TMP="${TMPDIR:-/tmp}"
ORIGIN_LOG="${TMP}/briklet-share-origin.log"
TUNNEL_LOG="${TMP}/briklet-share-tunnel.log"
# A browser User-Agent: Cloudflare's edge filters some non-browser clients.
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
ORIGIN_PID=""
TUNNEL_PID=""
CLEANED=""
HAVE_DIG=""

cleanup() {
  # Guarded: this runs from INT/TERM/HUP *and* from EXIT, and must do its
  # work exactly once.
  [ -n "$CLEANED" ] && return 0
  CLEANED=1
  trap - INT TERM HUP EXIT
  echo
  echo "▸ Shutting the share down…"
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null
  [ -n "$ORIGIN_PID" ] && kill "$ORIGIN_PID" 2>/dev/null
  sleep 1
  [ -n "$TUNNEL_PID" ] && kill -9 "$TUNNEL_PID" 2>/dev/null
  [ -n "$ORIGIN_PID" ] && kill -9 "$ORIGIN_PID" 2>/dev/null
  wait 2>/dev/null
  echo "▸ Done — the public link no longer works."
  exit 0
}
# EXIT as well, so closing the Terminal window (SIGHUP, or an early error)
# never leaves the tunnel or the local server running behind your back.
trap cleanup INT TERM HUP EXIT

echo "┌─────────────────────────────────────────────┐"
echo "│  Briklet — share a temporary public link    │"
echo "└─────────────────────────────────────────────┘"

# 1. Tools ------------------------------------------------------------------
missing=""
command -v python3 >/dev/null 2>&1 || missing="python3"
command -v cloudflared >/dev/null 2>&1 || missing="$missing cloudflared"
command -v dig >/dev/null 2>&1 && HAVE_DIG=1
if [ -n "$missing" ]; then
  echo "✗ Missing:$missing"
  echo "  Install cloudflared with:  brew install cloudflared"
  echo "  (python3 ships with the Xcode command line tools: xcode-select --install)"
  exit 1
fi

# 2. The app itself ---------------------------------------------------------
if [ ! -f dist/index.html ]; then
  echo "▸ Building the web app (first run)…"
  npm run build || { echo "✗ Build failed."; exit 1; }
fi

# 3. A free port ------------------------------------------------------------
# A leftover server on this port would silently serve a stale build.
if lsof -ti "tcp:$PORT" >/dev/null 2>&1; then
  echo "▸ Freeing port $PORT…"
  lsof -ti "tcp:$PORT" | xargs kill 2>/dev/null
  sleep 1
fi

# 4. Serve dist on loopback only -------------------------------------------
# Deliberately NOT `vite preview`: it rejects requests whose Host header isn't
# in its allow-list (a tunnel always sends its own hostname), answering 403
# before the app is ever reached. A plain static server has no such check.
echo "▸ Serving the built app on http://127.0.0.1:$PORT …"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory dist >"$ORIGIN_LOG" 2>&1 &
ORIGIN_PID=$!
sleep 2
if ! kill -0 "$ORIGIN_PID" 2>/dev/null; then
  echo "✗ The local server didn't start — see $ORIGIN_LOG"
  exit 1
fi
# Alive isn't enough — make sure it is really serving dist, so we never tunnel a
# broken origin and hand out a link that can't work.
if [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$PORT/" 2>/dev/null)" != "200" ]; then
  echo "✗ The local server isn't answering on port $PORT — see $ORIGIN_LOG"
  exit 1
fi

# 5. Cloudflare quick tunnel (no account) ----------------------------------
# http2 rather than the default QUIC: UDP:7844 is blocked on plenty of networks
# (and by most VPNs), which makes the default protocol fail with edge errors.
rm -f "$TUNNEL_LOG"
echo "▸ Asking Cloudflare for a public URL…"
cloudflared tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate --protocol http2 >"$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!

URL=""
for _ in $(seq 1 90); do
  URL=$(grep -o "https://[a-z0-9-]*\.trycloudflare\.com" "$TUNNEL_LOG" 2>/dev/null | head -1)
  [ -n "$URL" ] && break
  kill -0 "$TUNNEL_PID" 2>/dev/null || break   # tunnel died at startup
  sleep 1
done

if [ -z "$URL" ]; then
  echo "✗ Cloudflare didn't hand back a URL. Last lines of $TUNNEL_LOG:"
  tail -5 "$TUNNEL_LOG"
  exit 1
fi

printf '%s' "$URL" | pbcopy 2>/dev/null
echo
echo "  Your link (already copied to the clipboard):"
echo "     $URL"
echo

# 6. Wait until it actually answers before you send it to anyone ------------
# A fresh quick-tunnel hostname is not a wildcard: Cloudflare publishes its DNS
# record separately, so for a while the name does not even resolve. That is
# usually seconds, but behind a VPN or a slow resolver it can take minutes. So
# poll patiently, and watch DNS as well as HTTP for a useful diagnosis.
echo "▸ Checking that it's reachable — the link is fine, it may just still be"
echo "  propagating to Cloudflare's edge (seconds normally, minutes on a VPN)."
echo -n "  "
CODE=""
HOSTNAME_ONLY="${URL#https://}"
for i in $(seq 1 100); do
  if [ -n "$HAVE_DIG" ] && [ -z "$(dig +short "$HOSTNAME_ONLY" 2>/dev/null)" ]; then
    echo -n "·"            # · = the hostname does not resolve yet
  else
    CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -A "$UA" "$URL/" 2>/dev/null)
    [ "$CODE" = "200" ] && break
    echo -n "+"            # + = resolves, but the edge isn't answering 200 yet
  fi
  [ $((i % 25)) -eq 0 ] && { echo; echo -n "  "; }
  sleep 3
done
echo; echo

echo "════════════════════════════════════════════════════════"
if [ "$CODE" = "200" ]; then
  echo "  ✅ Live — send this link to your friends:"
  echo
  echo "     $URL"
  echo
  echo "  Works on phones too. Each visitor gets their own empty copy"
  echo "  of the app — nothing is shared between them."
  open "$URL" 2>/dev/null
else
  if [ -n "$CODE" ]; then
    echo "  ⚠  The tunnel is up but the edge answered HTTP $CODE just now."
  else
    echo "  ⚠  The tunnel is up but the name hadn't finished propagating yet."
  fi
  echo "     It usually works moments later — try this in a browser:"
  echo
  echo "     $URL"
fi
echo "════════════════════════════════════════════════════════"
echo
echo "  • Keep this window open — closing it (or Ctrl+C) kills the link."
echo "  • The address is random on every run and only lives while this"
echo "    window is open."
echo "  • For a permanent, offline share, send briklet-web.zip instead."
echo
echo "▸ Live. Press Ctrl+C to stop sharing."

# A short sleep loop rather than `wait`: bash defers a trap while it is blocked
# inside a builtin, so polling in 1-second steps guarantees a signal is acted on
# quickly no matter how the script was started.
while kill -0 "$TUNNEL_PID" 2>/dev/null; do
  sleep 1
done
cleanup

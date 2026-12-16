#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$SCRIPT_DIR/.bot.pid"
LOG_FILE="$SCRIPT_DIR/bot.log"

for extra_bin in "$HOME/snap/antigravity-cli/common/local/bin" "$HOME/local/bin" "$HOME/.local/bin" "/snap/bin"; do
  [[ -d "$extra_bin" ]] && PATH="$extra_bin:$PATH"
done
export PATH

get_pid() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      echo "$pid"
      return 0
    fi
    rm -f "$PID_FILE"
  fi
  pgrep -f "node $SCRIPT_DIR/bot.js" | head -n 1 || true
}

start_bot() {
  local pid
  pid="$(get_pid)"
  if [[ -n "$pid" ]]; then
    echo "✅ El bot ya está encendido en segundo plano (PID: $pid)."
    return 0
  fi

  cd "$SCRIPT_DIR"
  nohup node "$SCRIPT_DIR/bot.js" </dev/null >> "$LOG_FILE" 2>&1 &
  pid=$!
  disown "$pid" 2>/dev/null || true
  echo "$pid" > "$PID_FILE"

  sleep 2
  if kill -0 "$pid" 2>/dev/null; then
    echo "🚀 Bot iniciado en segundo plano (PID: $pid)."
    echo "   Logs:   ./start.sh logs"
    echo "   Estado: ./start.sh status"
    echo "   Apagar: ./start.sh stop"
  else
    rm -f "$PID_FILE"
    echo "❌ El bot se cerró al iniciar. Revisa $LOG_FILE:"
    tail -n 20 "$LOG_FILE"
    exit 1
  fi
}

stop_bot() {
  local pid
  pid="$(get_pid)"
  if [[ -z "$pid" ]]; then
    echo "ℹ️ El bot no estaba corriendo."
    rm -f "$PID_FILE"
    return 0
  fi

  kill "$pid" 2>/dev/null || true
  sleep 1
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
  echo "🛑 Bot apagado (PID: $pid)."
}

case "${1:-start}" in
  start)
    start_bot
    ;;
  stop)
    stop_bot
    ;;
  restart)
    stop_bot
    start_bot
    ;;
  status)
    pid="$(get_pid)"
    if [[ -n "$pid" ]]; then
      echo "✅ Bot encendido (PID: $pid)."
    else
      echo "⚪ Bot apagado."
    fi
    ;;
  logs)
    tail -f "$LOG_FILE"
    ;;
  *)
    echo "Uso: $0 [start|stop|restart|status|logs]"
    exit 1
    ;;
esac

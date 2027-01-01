# Reads settings from .env for the scripts next to it. Sourced, never run; the caller sets $here first.
ENV_FILE="${ENV_FILE:-$here/.env}"

# Read line by line, never sourced: .env holds other secrets and text that is not shell.
setting() {
  [ -r "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -1 | tr -d '\r' | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

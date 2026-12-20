# Sourced by the API check step, using its isolated database, test clock and server helpers.
set -eo pipefail
script="../scripts/$SCRIPT"
node "$script" | tee "$RUNNER_TEMP/confirmation.log"
slot=$(awk 'NF >= 2 && $(NF-1) == "--hold-restart" {print $NF}' "$RUNNER_TEMP/confirmation.log")
[[ "$slot" =~ ^[1-9][0-9]*$ ]]
kill "$server"
wait "$server" || true

# The controller advances the clock under the slot lock, then waits for both instances.
node "$script" --hold-restart "$slot" > "$RUNNER_TEMP/lock.log" &
controller=$!
trap 'kill "$server" "${second:-}" "$controller" 2>/dev/null || true' EXIT
for attempt in {1..100}; do
  grep -q '已锁排班' "$RUNNER_TEMP/lock.log" && break
  kill -0 "$controller"
  sleep 0.1
done
grep -q '已锁排班' "$RUNNER_TEMP/lock.log"
CLINIC_PORT=18097 launch_server
second=$server
start_server
wait "$controller"
cat "$RUNNER_TEMP/lock.log"
node "$script" --after-restart "$slot"
kill "$second"
wait "$second" || true
trap 'kill "$server" 2>/dev/null || true' EXIT

# Turn off confirmation without discarding pending appointments or changing the clock.
node "$script" --before-off | tee "$RUNNER_TEMP/before-off.log"
slot=$(awk 'NF >= 2 && $(NF-1) == "--off" {print $NF}' "$RUNNER_TEMP/before-off.log")
[[ "$slot" =~ ^[1-9][0-9]*$ ]]
kill "$server"
wait "$server" || true
export CLINIC_CONFIRMATION_ENABLED=false
start_server
node "$script" --off "$slot"

#!/usr/bin/env bash
# Regenerate RTL golden vectors from RC.sv using iverilog/vvp.
# Produces valid JSON files in src/core/testdata/.
#
# Usage:
#   RTL_DIR=/path/to/router_rebuild.0427 SIM_DIR=/path/to/router_rebuild/sim ./rtl-gen/regenerate.sh
#
# Required environment variables:
#   RTL_DIR  — directory containing RC.sv
#   SIM_DIR  — directory containing sync_fifo.sv and axi_register_slice.sv
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -z "${RTL_DIR:-}" ] || [ -z "${SIM_DIR:-}" ]; then
  echo "Error: RTL_DIR and SIM_DIR must be set." >&2
  echo "  RTL_DIR — directory containing RC.sv" >&2
  echo "  SIM_DIR — directory containing sync_fifo.sv and axi_register_slice.sv" >&2
  echo "Example:" >&2
  echo "  RTL_DIR=/path/to/router_rebuild.0427 SIM_DIR=/path/to/sim ./rtl-gen/regenerate.sh" >&2
  exit 1
fi
OUT_DIR="$PROJECT_DIR/src/core/testdata"

RC_SV="$RTL_DIR/RC.sv"
SYNC_FIFO="$SIM_DIR/sync_fifo.sv"
AXI_SLICE="$SIM_DIR/axi_register_slice.sv"

mkdir -p "$OUT_DIR"

echo "=== Compiling P2P golden vector generator ==="
iverilog -g2012 -DVCS_SIM \
  -o "$SCRIPT_DIR/gen_p2p" \
  "$RC_SV" "$SYNC_FIFO" "$AXI_SLICE" \
  "$SCRIPT_DIR/gen_p2p_vectors.sv"

echo "=== Running P2P generator (8192 vectors) ==="
vvp "$SCRIPT_DIR/gen_p2p" 2>/dev/null \
  | sed '/ \$finish /d' \
  > "$OUT_DIR/p2p-golden-vectors.json"

# Validate JSON
python3 -c "import json; d=json.load(open('$OUT_DIR/p2p-golden-vectors.json')); print(f'P2P: {len(d)} vectors OK')"

echo "=== Compiling multicast golden vector generator ==="
iverilog -g2012 -DVCS_SIM \
  -o "$SCRIPT_DIR/gen_mcast" \
  "$RC_SV" "$SYNC_FIFO" "$AXI_SLICE" \
  "$SCRIPT_DIR/gen_mcast_vectors.sv"

echo "=== Running multicast generator ==="
vvp "$SCRIPT_DIR/gen_mcast" 2>/dev/null \
  | sed '/ \$finish /d' \
  > "$OUT_DIR/mcast-golden-vectors.json"

# Strip trailing whitespace from inputPort values
python3 -c "
import json
with open('$OUT_DIR/mcast-golden-vectors.json') as f:
    data = json.load(f)
for v in data:
    v['inputPort'] = v['inputPort'].strip()
with open('$OUT_DIR/mcast-golden-vectors.json', 'w') as f:
    json.dump(data, f)
print(f'Multicast: {len(data)} vectors OK')
"

# Clean up compiled binaries
rm -f "$SCRIPT_DIR/gen_p2p" "$SCRIPT_DIR/gen_mcast"

echo "=== Done. Golden vectors written to $OUT_DIR ==="

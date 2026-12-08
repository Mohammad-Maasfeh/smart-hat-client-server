#!/usr/bin/env bash
# Rebuilds the Smart Hat shield KiCad project from the scripts in this folder, then checks it.
#   bash build_all.sh            schematic + board + routing + checks + exports
#   bash build_all.sh sch        only the schematic and its checks
#   bash build_all.sh board      everything except the schematic
#   bash build_all.sh exports    only the exports (step 6), from the saved files
# Needs: KiCad 10 (kicad-cli + its Python), Node 18+, Python 3.11+, Java 25 + Freerouting 2.6,
# KiCAD-MCP-Server (see mcp_call.mjs for the paths it reads from the environment) and
# InteractiveHtmlBom 2.12 unpacked in its own folder (IBOM_DIR, default ~/tools/InteractiveHtmlBom).
# Do NOT pip-install InteractiveHtmlBom into KiCad's Python: imported there, it registers itself as a
# KiCad toolbar plugin, and outside the KiCad window that pops up a blocking "wxWidgets Debug Alert"
# (assert "PgmOrNull()" failed in register_action). Run as its own script it does not register.
set -euo pipefail
MODE=${1:-all}

HERE=$(cd "$(dirname "$0")" && pwd -W 2>/dev/null || pwd)   # C:/... form on Windows (Git Bash)
PCBDIR=$(cd "$HERE/.." && pwd -W 2>/dev/null || pwd)
KICAD_DIR=${KICAD_DIR:-"$LOCALAPPDATA/Programs/KiCad/10.0"}
KCLI="$KICAD_DIR/bin/kicad-cli.exe"
KPY="$KICAD_DIR/bin/python.exe"
# Java 25 for Freerouting (Eclipse Temurin JRE by default)
if [ -z "${JAVA_HOME:-}" ]; then
  JAVA_HOME=$(ls -d "/c/Program Files/Eclipse Adoptium"/jre-25* 2>/dev/null | head -1 || true)
  [ -n "$JAVA_HOME" ] && JAVA_HOME=$(cygpath -m "$JAVA_HOME")
  export JAVA_HOME
fi
SCH="$PCBDIR/kicad/smart_hat_shield.kicad_sch"
BRD="$PCBDIR/kicad/smart_hat_shield.kicad_pcb"
OUT="$PCBDIR/exports"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT"

if [ "$MODE" = all ] || [ "$MODE" = sch ]; then
echo "== 1. schematic (KiCAD-MCP-Server: batch_add_and_connect, add_no_connect, ...)"
rm -f "$SCH"
python "$HERE/build_schematic.py" "$SCH" > "$WORK/sch_calls.json"
node "$HERE/mcp_call.mjs" "$WORK/sch_calls.json" > "$WORK/sch_out.txt" || { grep -B1 -A3 'ERROR\|EXCEPTION' "$WORK/sch_out.txt"; exit 1; }
if grep -q '✗' "$WORK/sch_out.txt"; then grep '✗' "$WORK/sch_out.txt"; echo "a part was not added"; exit 1; fi
python "$HERE/set_title_block.py" "$SCH"

echo "== 2. schematic checks"
"$KCLI" sch erc --format json --severity-all --exit-code-violations -o "$OUT/erc_report.json" "$SCH"
"$KCLI" sch export netlist --format kicadsexpr -o "$WORK/shield.net" "$SCH" > /dev/null
python "$HERE/check_netlist.py" "$WORK/shield.net" | tail -1
"$KCLI" sch export pdf -o "$OUT/smart_hat_shield_schematic.pdf" "$SCH" > /dev/null
[ "$MODE" = sch ] && exit 0
fi

if [ "$MODE" != exports ]; then
echo "== 3. board: import the schematic, outline, placement, rules, labels, ground pours"
printf '[{"tool":"create_board_from_schematic","args":{"schematicPath":"%s","boardPath":"%s","overwrite":true}}]' "$SCH" "$BRD" > "$WORK/new_board.json"
node "$HERE/mcp_call.mjs" "$WORK/new_board.json" > /dev/null
python "$HERE/build_board.py" "$BRD" > "$WORK/board_calls.json"
node "$HERE/mcp_call.mjs" "$WORK/board_calls.json" > "$WORK/board_out.txt" || { grep -B1 -A3 'ERROR\|EXCEPTION' "$WORK/board_out.txt"; exit 1; }
echo "board placed"
# lock the hand-routed M4 track: routed with the power and motor nets below, it then reaches Freerouting as
# fixed copper that the other motor lines must go round (a left-out net only reaches it as thin keepouts)
"$KPY" - "$BRD" <<'PY'
import sys
import pcbnew
b = pcbnew.LoadBoard(sys.argv[1])
n = 0
for t in b.GetTracks():
    if t.GetNetname() == "/M4_NEG":
        t.SetLocked(True)
        n += 1
b.Save(sys.argv[1])
print("M4 track locked:", n, "segments")
PY

echo "== 4. routing with Freerouting (MCP autoroute): power + motor nets first, then the signals"
POWER_MOTOR='"/5V_RAIL","/GND","/VIN_RAW","/VIN_F","/VIN_P","/M1_NEG","/M2_NEG","/M3_NEG","/M4_NEG","/M5_NEG","/M6_NEG","/M7_NEG","/M8_NEG"'
printf '[{"tool":"open_project","args":{"filename":"%s"}},
 {"tool":"autoroute","args":{"boardPath":"%s","maxPasses":40,"timeout":500,"routeNets":[%s]}},
 {"tool":"save_board","args":{}},
 {"tool":"autoroute","args":{"boardPath":"%s","maxPasses":40,"timeout":500,"excludeNets":[%s]}},
 {"tool":"save_board","args":{}}]' "$BRD" "$BRD" "$POWER_MOTOR" "$BRD" "$POWER_MOTOR" > "$WORK/route.json"
node "$HERE/mcp_call.mjs" "$WORK/route.json" > "$WORK/route_out.txt" || { grep -A5 'ERROR\|EXCEPTION' "$WORK/route_out.txt"; exit 1; }
grep -o '"message": "Autoroute[^"]*"' "$WORK/route_out.txt"
"$KPY" "$HERE/finish_board.py" "$BRD"
# fill the pours, then drop GND stitching vias inside them (both pours joined every ~7 mm)
"$KCLI" pcb drc --refill-zones --save-board -o "$WORK/fill.rpt" "$BRD" > /dev/null
printf '[{"tool":"open_project","args":{"filename":"%s"}},{"tool":"add_gnd_stitching_vias","args":{"gndNet":"/GND","strategies":["grid","in_zones"],"viaSize":0.7,"viaDrill":0.35,"spacing":7,"clearance":0.3,"edgeMargin":1.5}},{"tool":"save_board","args":{}}]' "$BRD" > "$WORK/stitch.json"
node "$HERE/mcp_call.mjs" "$WORK/stitch.json" > "$WORK/stitch_out.txt" || { grep -A5 'ERROR\|EXCEPTION' "$WORK/stitch_out.txt"; exit 1; }
grep -o '"placed_count": [0-9]*' "$WORK/stitch_out.txt"
"$KPY" "$HERE/finish_board.py" "$BRD" --vias

echo "== 5. DRC (zones refilled, board checked against the schematic)"
"$KCLI" pcb drc --format json --severity-all --refill-zones --save-board --schematic-parity -o "$OUT/drc_report.json" "$BRD" > /dev/null
python - "$OUT/drc_report.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
err = [v for v in d["violations"] if v["severity"] == "error"]
warn = [v for v in d["violations"] if v["severity"] == "warning"]
print("DRC: %d errors, %d warnings, %d unconnected, %d schematic parity issues"
      % (len(err), len(warn), len(d.get("unconnected_items", [])), len(d.get("schematic_parity", []))))
for v in err + warn:
    print("  ", v["severity"], v["type"], "|", " ; ".join(i["description"] for i in v["items"]))
sys.exit(1 if err or d.get("unconnected_items") or d.get("schematic_parity") else 0)
PY
fi

echo "== 6. exports: Gerbers + drill (zip), BOM, 3D model and pictures, interactive BOM, KiCad project zip"
# Gerbers + Excellon drill files (separate plated / non-plated holes), the layer set board makers ask for
G="$OUT/gerbers"; rm -rf "$G"; mkdir -p "$G"
cat > "$WORK/export.json" <<JSON
[{"tool":"export_gerbers","args":{"boardPath":"$BRD","outputDir":"$G","subtractSoldermask":true,
   "layers":["F.Cu","B.Cu","F.Paste","B.Paste","F.Silkscreen","B.Silkscreen","F.Mask","B.Mask","Edge.Cuts"]}},
 {"tool":"export_drill","args":{"boardPath":"$BRD","outputDir":"$G","excellonSeparateTh":true}},
 {"tool":"export_sch_bom","args":{"schematicPath":"$SCH","outputPath":"$OUT/smart_hat_shield_bom.csv",
   "fields":"Reference,Value,Footprint,\${QUANTITY},Manufacturer,MPN,Socket",
   "labels":"References,Value,Footprint,Qty,Manufacturer,MPN,Socket","groupBy":"Value,Footprint,MPN"}},
 {"tool":"export_3d_cli","args":{"boardPath":"$BRD","outputPath":"$OUT/smart_hat_shield.glb","format":"glb","force":true,
   "includeTracks":true,"includePads":true,"includeSilkscreen":true,"includeSoldermask":true}}]
JSON
node "$HERE/mcp_call.mjs" "$WORK/export.json" > "$WORK/export_out.txt" || { grep -A5 'ERROR\|EXCEPTION' "$WORK/export_out.txt"; exit 1; }
# 3D pictures (top, bottom, three-quarter view), transparent background
for v in "top|--side top" "bottom|--side bottom" "iso|--side top --rotate -35,0,-25 --perspective --zoom 0.85"; do
  "$KCLI" pcb render ${v#*|} --quality high --width 1600 --height 1350 -o "$OUT/smart_hat_shield_3d_${v%%|*}.png" "$BRD" > /dev/null
done
# interactive BOM (one HTML page: click a part in the list, see it on the board)
IBOM_DIR=${IBOM_DIR:-"$HOME/tools/InteractiveHtmlBom"}
INTERACTIVE_HTML_BOM_CLI_MODE=1 INTERACTIVE_HTML_BOM_NO_DISPLAY=1 "$KPY" "$IBOM_DIR/InteractiveHtmlBom/generate_interactive_bom.py" \
  "$BRD" --no-browser --dest-dir "$OUT" --name-format smart_hat_shield_ibom --extra-fields "Manufacturer,MPN" \
  --include-tracks --include-nets --highlight-pin1 selected --checkboxes "Sourced,Placed" > "$WORK/ibom.txt" 2>&1 || { cat "$WORK/ibom.txt"; exit 1; }
# zips: Gerbers for the board maker; the KiCad project to open and edit
python - "$OUT" "$PCBDIR/kicad" <<'PY'
import os, sys, zipfile
out, kicad = sys.argv[1], sys.argv[2]
g = os.path.join(out, "gerbers")
with zipfile.ZipFile(os.path.join(out, "smart_hat_shield_gerbers.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(os.listdir(g)):
        z.write(os.path.join(g, f), f)
with zipfile.ZipFile(os.path.join(out, "smart_hat_shield_kicad.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    for f in ("smart_hat_shield.kicad_pro", "smart_hat_shield.kicad_sch", "smart_hat_shield.kicad_pcb"):
        z.write(os.path.join(kicad, f), "smart_hat_shield/" + f)
    for f in sorted(os.listdir(g)):
        z.write(os.path.join(g, f), "smart_hat_shield/gerbers/" + f)
print("zips:", ", ".join("%s %.0f kB" % (n, os.path.getsize(os.path.join(out, n)) / 1024)
                         for n in ("smart_hat_shield_gerbers.zip", "smart_hat_shield_kicad.zip")))
PY
# light copies for the web page (pcb/exports/web): the 3D board as a small gzip GLB, two pictures
python "$HERE/web_assets.py" "$OUT"
# the 1:1 fit-check print: outline, UNO R4 headers and holes, the PCA9685 sockets, the two real boards' outlines
"$KPY" "$HERE/fit_check.py" "$BRD" "$WORK/fit_check.kicad_pcb"
"$KCLI" pcb export pdf --mode-single --layers Edge.Cuts,F.Cu,B.Cu,F.Fab,B.Fab,User.Comments --drill-shape-opt 2 \
  --scale 1 --black-and-white --include-border-title -o "$OUT/smart_hat_shield_fit_check_1to1.pdf" "$WORK/fit_check.kicad_pcb" > /dev/null
ls -la "$OUT" "$OUT/web"

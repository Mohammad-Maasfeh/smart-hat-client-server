# Writes the list of KiCAD-MCP-Server tool calls that place the Smart Hat shield board.
#   python build_board.py <path to smart_hat_shield.kicad_pcb> > board_calls.json
#   node mcp_call.mjs board_calls.json
# Run it on a board made by create_board_from_schematic (all parts present, none placed yet).
#
# Coordinates below are "shield" mm: (0, 0) is the top-left corner of the 100 x 84 mm board,
# x to the right, y down. The top edge is the FRONT of the hat (sensor S1), then clockwise.
# The UNO R4 sits under the middle of the shield, with its USB-C on the left side.
import json
import math
import sys

PCB = sys.argv[1]
calls = [{"tool": "open_project", "args": {"filename": PCB}}]  # every MCP session starts by opening the board

# KiCad page position of the shield's (0, 0). Chosen so the UNO headers land exactly on the
# positions of KiCad's own "Arduino_Uno" shield template (UNO corner at template (100, 46.66)).
OX, OY = 84.29, 31.33


def K(x, y):
    """shield mm -> KiCad page mm"""
    return round(OX + x, 3), round(OY + y, 3)


# ---------------------------------------------------------------- board outline
# An octagon 100 x 84 mm with 18 mm corner cuts: 8 edges, one per sensor direction.
W, H, CUT = 100.0, 84.0, 18.0
OCT = [(CUT, 0), (W - CUT, 0), (W, CUT), (W, H - CUT), (W - CUT, H), (CUT, H), (0, H - CUT), (0, CUT)]
calls.append({"tool": "add_board_outline", "args": {"shape": "polygon", "params": {
    "x": 0, "y": 0, "unit": "mm", "points": [dict(zip("xy", K(*p))) for p in OCT]}}})

moves = {}


def put(ref, x, y, rot=0, layer=None):
    kx, ky = K(x, y)
    m = {"x": kx, "y": ky, "unit": "mm", "rotation": round(rot, 3)}
    if layer:
        m["layer"] = layer
    moves[ref] = m


labels = []  # (text, x, y, size, rotation)

# ---------------------------------------------------------------- sensor + motor connector pairs on the 8 edges
# Each edge carries its sensor connector Sn (JST-XH 4 pin) and, next to it, motor connector Mn (JST-XH 2 pin).
# The two 470 ohm resistors of the sensor sit just inside, by pins 2 (Trig) and 3 (Echo).
EDGES = [  # (n, direction, edge start, edge end, where the pair starts along the edge, label: along, depth, size)
    (1, "FRONT", (18, 0), (82, 0), 20.5, 3.75, 13.2, 1.0),
    (2, "FRONT-R", (82, 0), (100, 18), 1.23, 3.75, 14.5, 1.0),
    (3, "RIGHT", (100, 18), (100, 66), 12.5, 3.75, 15.5, 1.0),
    (4, "BACK-R", (100, 66), (82, 84), 1.23, 8.5, 14.5, 0.9),
    (5, "BACK", (82, 84), (18, 84), 4.5, 3.75, 13.2, 1.0),
    (6, "BACK-L", (18, 84), (0, 66), 1.23, 3.75, 14.5, 1.0),
    (7, "LEFT", (0, 66), (0, 18), 5.0, 3.75, 15.5, 1.0),
    (8, "FRONT-L", (0, 18), (18, 0), 1.23, 3.75, 14.5, 1.0),
]
PIN_DEPTH = 3.4      # pin row this far in from the board edge (connector body then starts ~1 mm from the edge)
RES_DEPTH = 9.5      # resistor centres this far in
S_COURT, GAP, M_COURT = 13.49, 1.0, 8.5   # courtyard lengths along the edge (XH 4 pin, gap, XH 2 pin)
for n, word, a, b, s0, lab_s, lab_d, lab_size in EDGES:
    L = math.dist(a, b)
    t = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)        # along the edge, clockwise
    nn = (-t[1], t[0])                                 # into the board
    at = lambda s, d: (a[0] + t[0] * s + nn[0] * d, a[1] + t[1] * s + nn[1] * d)
    conn_rot = math.degrees(math.atan2(-t[1], t[0]))   # footprint x axis along the edge, body inside
    res_rot = math.degrees(math.atan2(t[0], t[1]))     # resistor pin 2 (connector side) towards the edge
    s_pin1 = s0 + 3.0                                  # XH pin 1 is 3.0 mm from the courtyard end
    m_pin1 = s0 + S_COURT + GAP + 3.0
    put("J1%d" % n, *at(s_pin1, PIN_DEPTH), conn_rot)
    put("J2%d" % n, *at(m_pin1, PIN_DEPTH), conn_rot)
    put("R1%d" % n, *at(s_pin1 + 2.5, RES_DEPTH), res_rot)   # Trig resistor by pin 2
    put("R2%d" % n, *at(s_pin1 + 5.0, RES_DEPTH), res_rot)   # Echo resistor by pin 3
    labels.append(("S%d %s" % (n, word), *at(s_pin1 + lab_s, lab_d), lab_size))
    labels.append(("M%d" % n, *at(m_pin1 + 1.25, 9.0), 1.2))

# ---------------------------------------------------------------- UNO R4 WiFi headers (bottom side, pins down into the UNO)
# Pin 1 positions from KiCad's Arduino_Uno template; pins run to the right (+x).
# (On the bottom side a footprint is mirrored, so 270 degrees here runs the pins to the right.)
put("J4", 34.506, 17.87, 270, "B.Cu")   # SCL SDA AREF GND D13..D8
put("J5", 61.43, 17.87, 270, "B.Cu")    # D7..D0
put("J6", 43.65, 66.13, 270, "B.Cu")    # NC IOREF RESET 3V3 5V GND GND VIN
put("J7", 66.51, 66.13, 270, "B.Cu")    # A0..A5
# the UNO's 4 mounting holes
put("MH1", 30.95, 17.87)
put("MH2", 29.68, 66.13)
put("MH3", 81.75, 33.11)
put("MH4", 81.75, 61.05)

# ---------------------------------------------------------------- PCA9685 module (Adafruit 815), upside down on sockets
# Module control header pin 1 (V+) at (MX, MY). Seen from above, upside down: control header A on the
# left, B on the right (58.42 mm apart), PWM pins CH0..CH7 along the module's top edge.
MX, MY = 17.5, 38.0
put("J31", MX, MY, 0)               # control header A: V+ VCC SDA SCL OE GND, downwards
put("J32", MX + 58.42, MY, 0)       # control header B
put("J33", MX + 5.08, MY, 90)       # CH0..CH3, to the right
put("J34", MX + 17.78, MY, 90)      # CH4..CH7
# ULN2803A in a socket, just above the module's PWM pins: IN1..IN8 on its lower row, in the same
# left-to-right order as CH0..CH7 (no crossing traces); OUT1..OUT8 on the upper row.
put("U1", 24.0, 30.6, 90)
put("C2", 49.0, 24.0)      # bulk 100 uF next to ULN COM / GND
put("C6", 49.5, 28.6)      # 100 nF next to ULN
put("C4", 88.5, 24.0)      # bulk 100 uF, right side
put("C7", 72.0, 40.5)      # 100 nF on the module's VCC (UNO 5V)

# ---------------------------------------------------------------- power section (back edge, where the power bank cable comes in)
put("J1", 28.5, 84 - 3.4, 0)        # USB-C, front face on the board edge
put("R1", 25.0, 75.2)               # CC1 5.1k
put("R2", 28.6, 75.2)               # CC2 5.1k
put("J2", 50.5, 84 - 5.5, 180)      # screw terminal, wire entry at the edge
put("F1", 27.5, 71.8)               # PTC fuse
# Q1 source and Q2 source sit on one line (y 70.95), so the main current path is a straight 1 mm track
put("Q1", 33.5, 71.9, 180)          # reverse-polarity FET: drain left (from F1), source right
put("Q2", 38.5, 70.0)               # ON/OFF FET: source left (from Q1), drain right (5 V rail)
put("C5", 37.0, 73.6, 270)          # 10 uF on VIN_P, under the Q1-Q2 path
put("R3", 33.8, 74.9)               # Q1 gate to GND
put("R4", 34.3, 68.5)               # Q2 gate pull-up (OFF by default)
put("C1", 38.5, 67.45)              # soft start
put("R5", 42.0, 69.0)               # Q2 gate to the switch
put("SW1", 51.0, 70.4)              # slide switch ON/OFF
put("J3", 47.5, 61.0, 0)            # EXT SWITCH: cable to the rocker switch on the hat shell
put("C3", 63.0, 71.0)               # bulk 100 uF after the switch FET
put("R6", 57.5, 61.5)
put("D1", 61.0, 61.5, 180)          # green ON light
put("TP1", 66.0, 61.0)
put("TP2", 70.0, 61.0)
put("TP3", 74.0, 61.0)

calls.append({"tool": "batch_move_components", "args": {"moves": moves}})

# ---------------------------------------------------------------- design rules and net classes
calls.append({"tool": "set_design_rules", "args": {
    "clearance": 0.2, "trackWidth": 0.3, "viaDiameter": 0.7, "viaDrill": 0.35,
    "minTrackWidth": 0.25, "minViaDiameter": 0.6, "minViaDrill": 0.3}})
# signals 0.3 mm (fits between 2.54 mm header pins), 5 V and GND 1.0 mm, motor wires 0.6 mm
calls.append({"tool": "create_netclass", "args": {"name": "Default", "traceWidth": 0.3, "clearance": 0.2,
                                                  "viaDiameter": 0.7, "viaDrill": 0.35}})
POWER = ["/5V_RAIL", "/VIN_RAW", "/VIN_F", "/VIN_P", "/GND"]
MOTOR = ["/M%d_NEG" % i for i in range(1, 9)]
# one clearance (0.2 mm) for every class: Freerouting sees pads of nets left out of a routing pass
# with the default clearance, so a bigger class clearance there would end in DRC errors.
calls.append({"tool": "create_netclass", "args": {"name": "Power", "traceWidth": 1.0, "clearance": 0.2,
                                                  "viaDiameter": 0.9, "viaDrill": 0.45, "nets": POWER}})
calls.append({"tool": "create_netclass", "args": {"name": "Motor", "traceWidth": 0.6, "clearance": 0.2,
                                                  "viaDiameter": 0.8, "viaDrill": 0.4, "nets": MOTOR}})

# ---------------------------------------------------------------- silkscreen
def silk(text, x, y, size, rot=0, layer="F.SilkS"):
    calls.append({"tool": "add_board_text", "args": {
        "text": text, "position": dict(zip("xy", K(x, y)), unit="mm"), "layer": layer,
        "size": size, "thickness": round(size * 0.15, 3), "rotation": rot}})


for text, x, y, size in labels:
    silk(text, x, y, size)
silk("-", 45.42, 73.3, 0.8)
silk("+", 52.0, 73.2, 0.8)
silk("ON", 46.6, 70.4, 0.9)
silk("OFF", 59.7, 70.4, 0.9)
silk("EXT SW", 41.5, 61.0, 0.8)
silk("5V", 66.0, 58.6, 0.8)
silk("GND", 70.0, 58.6, 0.8)
silk("5V UNO", 74.0, 58.6, 0.8)
silk("SMART HAT SHIELD", 59.5, 43.0, 1.5)
silk("for UNO R4 WiFi, rev 0.1 concept", 59.5, 45.2, 0.9)
silk("PCA9685 module plugs on top, upside down", 46.0, 57.0, 0.8)
silk("Design concept: not yet", 59.5, 47.1, 0.8)
silk("manufactured or tested", 59.5, 48.4, 0.8)
silk("Check before ordering.", 59.5, 49.7, 0.8)

# ---------------------------------------------------------------- motor M4, routed by hand
# Freerouting takes M4 (ULN OUT4 -> back-right corner) straight through two rows of 2.54 mm pins and
# necks it down to 0.15-0.25 mm. This path keeps the full 0.6 mm: up out of the ULN, right along the
# gap under the UNO header row, down the right side under the module (between J32 and the UNO holes
# MH3/MH4), past the end of the A0-A5 header, to M4 pin 2. The autorouter then routes around it.
M4_PATH = [(31.62, 22.98), (31.62, 20.6), (70.6, 20.6), (79.0, 29.0), (79.0, 62.0), (81.2, 64.2), (81.2, 77.6), (82.6, 78.6)]
# Also: UNO header J6 pins 6 and 7 are both GND; tracks box pin 7 in, so join them directly.
for net, width, path in (("/M4_NEG", 0.6, M4_PATH), ("/GND", 0.6, [(56.35, 66.13), (58.89, 66.13)])):
    for (x0, y0), (x1, y1) in zip(path, path[1:]):
        calls.append({"tool": "route_trace", "quiet": True, "args": {
            "start": dict(zip("xy", K(x0, y0)), unit="mm"), "end": dict(zip("xy", K(x1, y1)), unit="mm"),
            "layer": "F.Cu", "width": width, "net": net}})
# The ON light's GND pad (D1 pin 1) sits in a small patch of top pour, boxed in by the 5 V track above
# and the A0/A1 tracks below, so that patch never reaches the rest of GND. A 0.4 mm stub down to a via
# 1.6 mm below the pad takes it to the bottom pour.
calls.append({"tool": "route_trace", "quiet": True, "args": {
    "start": dict(zip("xy", K(61.94, 61.5)), unit="mm"), "end": dict(zip("xy", K(61.94, 63.1)), unit="mm"),
    "layer": "F.Cu", "width": 0.4, "net": "/GND"}})
calls.append({"tool": "add_via", "quiet": True, "args": {"position": dict(zip("xy", K(61.94, 63.1)), unit="mm"), "net": "/GND"}})

# ---------------------------------------------------------------- reference designators
# The edge connectors carry "Sn ..." / "Mn" labels, the 16 sensor resistors are all 470 ohm and the
# small power parts sit close together, so their reference text goes to the assembly (F.Fab) layer
# instead of the silkscreen. The BOM, the interactive BOM and the fab drawing still show them.
TO_FAB = ["J1%d" % i for i in range(1, 9)] + ["J2%d" % i for i in range(1, 9)] +          ["R1%d" % i for i in range(1, 9)] + ["R2%d" % i for i in range(1, 9)] +          ["TP1", "TP2", "TP3", "R1", "R2", "R3", "R4", "R5", "C1", "C5", "Q1", "Q2", "SW1"]
for ref in TO_FAB:
    calls.append({"tool": "move_footprint_text", "quiet": True, "args": {"reference": ref, "field": "reference", "layer": "F.Fab"}})
REF_AT = {  # ref: (x, y, rotation) in shield mm
    "C6": (53.0, 28.6, 0), "C2": (50.0, 20.4, 0), "C4": (94.6, 24.0, 0), "C7": (72.0, 38.7, 0),
    "J1": (28.5, 81.6, 0), "F1": (31.3, 68.9, 0), "C3": (63.0, 74.6, 0),
    "J31": (14.0, 44.35, 90), "J32": (79.5, 44.35, 90),
    "J33": (26.39, 40.7, 0), "J34": (39.09, 40.7, 0), "U1": (35.2, 26.8, 0), "J3": (54.5, 61.0, 0),
    "J4": (46.0, 20.6, 0), "J5": (70.3, 20.6, 0), "J6": (52.5, 63.4, 0), "J7": (72.9, 63.4, 0),  # bottom side
}
for ref, (x, y, r) in REF_AT.items():
    kx, ky = K(x, y)
    calls.append({"tool": "move_footprint_text", "quiet": True, "args": {
        "reference": ref, "field": "reference", "x": kx, "y": ky, "unit": "mm", "rotation": r}})

# ---------------------------------------------------------------- ground on both copper layers (filled after routing)
for layer, prio in (("B.Cu", 0), ("F.Cu", 0)):
    calls.append({"tool": "add_copper_pour", "args": {"layer": layer, "net": "/GND", "clearance": 0.3,
                                                      "minWidth": 0.25, "priority": prio}})

calls.append({"tool": "save_board", "args": {}})
print(json.dumps(calls, indent=1))

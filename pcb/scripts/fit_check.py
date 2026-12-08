# Makes the board file for the 1:1 fit-check print: the shield's outline, the UNO R4 headers (J4-J7), the four
# mounting holes (MH1-MH4) and the PCA9685 module's sockets (J31-J34), and nothing else; plus, on the
# User.Comments layer, the outlines of the real boards that must fit (the UNO R4 and the PCA9685 module), a 50 mm
# bar to check the printer's scale, and a few lines on how to use the sheet.
#   "<KiCad>/bin/python.exe" fit_check.py <smart_hat_shield.kicad_pcb> <fit_check.kicad_pcb>
# build_all.sh then prints it with: kicad-cli pcb export pdf --scale 1 (no fit to page) ...
#
# Where the numbers come from:
#  - UNO R4 WiFi: 68.58 x 53.34 mm (2.7 x 2.1 in), the UNO form factor. Its holes (MH1-MH4) and headers on this
#    board follow KiCad's Arduino UNO shield template; the outline is drawn round them with the UNO drawing's
#    hole positions (13.97, 2.54), (15.24, 50.8), (66.04, 7.62), (66.04, 35.56) mm from its corner.
#  - PCA9685 module: Adafruit 815's own board file (adafruit/Adafruit-16-Channel-PWM-Servo-Driver-PCB, rev C and
#    the older file, the same here), measured from the control header's pin 1 (V+): the board 62.23 x 25.40 mm,
#    from -1.905 to +60.325 along the long side and -6.477 to +18.923 across; holes 2.5 mm at (1.27, -3.302),
#    (1.27, 15.748), (57.15, -3.302), (57.15, 15.748); the servo headers' V+ and GND rows 2.54 and 5.08 mm from
#    the PWM row; the power terminal block's centre at (29.21, 15.113). The module sits upside down, so seen
#    from above its long side runs the same way and its short side is turned over (y becomes -y and back).
import re
import sys

import pcbnew

src, dst = sys.argv[1], sys.argv[2]
KEEP = {"J4", "J5", "J6", "J7", "MH1", "MH2", "MH3", "MH4", "J31", "J32", "J33", "J34"}


def block_end(text, k):
    """the index just after the bracket that closes the "(" at text[k]"""
    depth = 0
    while True:
        c = text[k]
        if c == '"':                      # skip a quoted string, it may hold brackets
            k += 1
            while text[k] != '"':
                k += 2 if text[k] == "\\" else 1
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return k + 1
        k += 1


def wanted(kind, block):
    """keep this top-level item of the board file in the print?"""
    if kind in ("segment", "via", "arc", "zone", "group"):
        return False                      # tracks, vias, ground pours, groups
    if kind == "footprint":
        ref = re.search(r'\(property "Reference" "([^"]*)"', block)
        return ref is not None and ref.group(1) in KEEP
    if kind.startswith("gr_") or kind == "dimension":
        return '(layer "Edge.Cuts")' in block     # of the drawings, only the outline
    return True                           # the header, layers, rules, nets ...


def stripped(text):
    """the board file's text with only what the print is for. This is done on the text, before loading: KiCad
    10's Python crashes when it removes a zone or a footprint from a loaded board."""
    out, i = [], 0
    for m in re.finditer(r"\n\t\((\w+)", text):    # top-level items: one tab in
        if m.start() < i:
            continue                      # inside an item already handled
        k = m.start() + 2                 # the item's "("
        e = block_end(text, k)
        if not wanted(m.group(1), text[k:e]):
            out.append(text[i:m.start()])
            i = e
    out.append(text[i:])
    return "".join(out)


# ---------------------------------------------------------------- keep only what the print is for
with open(src, encoding="utf-8", newline="") as f:
    board_text = stripped(f.read())
with open(dst, "w", encoding="utf-8", newline="") as f:
    f.write(board_text)
b = pcbnew.LoadBoard(dst)
F = pcbnew.FromMM
for ref in KEEP:
    b.FindFootprintByReference(ref).Value().SetVisible(False)     # the reference (J4, MH1, ...) is enough

L = pcbnew.Cmts_User


def pos(ref, pad):
    """a pad's position in mm (KiCad page coordinates)"""
    p = b.FindFootprintByReference(ref).FindPadByNumber(pad).GetPosition()
    return pcbnew.ToMM(p.x), pcbnew.ToMM(p.y)


def line(x0, y0, x1, y1, w=0.15):
    s = pcbnew.PCB_SHAPE(b)
    s.SetShape(pcbnew.SHAPE_T_SEGMENT)
    s.SetStart(pcbnew.VECTOR2I(F(x0), F(y0)))
    s.SetEnd(pcbnew.VECTOR2I(F(x1), F(y1)))
    s.SetLayer(L)
    s.SetWidth(F(w))
    b.Add(s)


def box(x0, y0, x1, y1, w=0.15):
    for a in ((x0, y0, x1, y0), (x1, y0, x1, y1), (x1, y1, x0, y1), (x0, y1, x0, y0)):
        line(*a, w)


def circle(x, y, d, w=0.12):
    s = pcbnew.PCB_SHAPE(b)
    s.SetShape(pcbnew.SHAPE_T_CIRCLE)
    s.SetCenter(pcbnew.VECTOR2I(F(x), F(y)))
    s.SetEnd(pcbnew.VECTOR2I(F(x + d / 2), F(y)))
    s.SetLayer(L)
    s.SetWidth(F(w))
    b.Add(s)


def text(t, x, y, size=1.2, left=True):
    s = pcbnew.PCB_TEXT(b)
    s.SetText(t)
    s.SetPosition(pcbnew.VECTOR2I(F(x), F(y)))
    s.SetLayer(L)
    s.SetTextSize(pcbnew.VECTOR2I(F(size), F(size)))
    s.SetTextThickness(F(size * 0.15))
    if left:
        s.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_LEFT)
    b.Add(s)


# ---------------------------------------------------------------- the UNO R4 WiFi under the shield
# from MH2 (the UNO's hole at (13.97, 2.54) from its corner): corner = MH2 - (13.97, -2.54) in page mm
mh2 = b.FindFootprintByReference("MH2").GetPosition()
ux, uy = pcbnew.ToMM(mh2.x) - 13.97, pcbnew.ToMM(mh2.y) + 2.54     # the UNO corner by its power jack
box(ux, uy - 53.34, ux + 68.58, uy, 0.2)
text("UNO R4 WiFi outline, 68.6 x 53.3 mm (under the shield; USB-C and DC jack on the left)", ux, uy - 53.34 - 2.0, 1.0)

# ---------------------------------------------------------------- the PCA9685 module on top, upside down
mx, my = pos("J31", "1")                      # the module's control header pin 1 (V+)
M = lambda ex, ey: (mx + ex, my + ey)         # module mm (Adafruit file, from V+) -> page mm, turned over
x0, y0 = M(-1.905, -6.477)
x1, y1 = M(60.325, 18.923)
box(x0, y0, x1, y1, 0.2)
for ex, ey in ((1.27, -3.302), (1.27, 15.748), (57.15, -3.302), (57.15, 15.748)):
    circle(*M(ex, ey), 2.5)
# the servo headers' V+ and GND rows: they also point down if the 3 x 4 headers are soldered on
for start in (5.08, 17.78, 33.02, 45.72):
    for k in range(4):
        for ey in (-2.54, -5.08):
            circle(*M(start + 2.54 * k, ey), 1.0, 0.1)
tx, ty = M(29.21, 15.113)
box(tx - 3.6, ty - 3.5, tx + 3.6, ty + 3.5, 0.12)
text("terminal block", tx - 3.4, ty, 0.8)
text("PCA9685 module (Adafruit 815), components down: 62.2 x 25.4 mm", x0, y0 - 1.2, 1.0)    # just above it

# ---------------------------------------------------------------- scale bar and notes, under the board
bx = pcbnew.ToMM(b.GetBoardEdgesBoundingBox().GetLeft())
by = pcbnew.ToMM(b.GetBoardEdgesBoundingBox().GetBottom()) + 8.0
line(bx, by, bx + 50.0, by, 0.3)
for k in range(6):
    line(bx + 10.0 * k, by - (1.5 if k % 5 == 0 else 1.0), bx + 10.0 * k, by, 0.2)
text("50 mm: measure it. If it is not 50.0 mm, print again at 100 % (Actual size, no fit to page).", bx + 52.0, by - 0.4, 1.1)
notes = [
    "SMART HAT SHIELD: 1:1 FIT CHECK. Top view, as the shield sits on the UNO R4.",
    "1. Lay the UNO R4 under the sheet, its outline on the box above: J4-J7 must sit over its header sockets",
    "   and MH1-MH4 over its holes (push a pin through the printed holes).",
    "2. Lay the PCA9685 module on the sheet, components down: its 6-pin rows on J31/J32 and CH0-CH7 on J33/J34.",
    "Design concept: not yet manufactured or tested.",
]
for i, t in enumerate(notes):
    text(t, bx, by + 5.0 + 2.2 * i, 1.1)

tb = b.GetTitleBlock()                    # the sheet's title block
tb.SetTitle("Smart Hat shield: 1:1 fit check")
tb.SetComment(0, "Design concept: not yet manufactured or tested")
tb.SetComment(1, "Print on A4 landscape at 100 % (Actual size)")
b.Save(dst)
print("fit-check board written to", dst)

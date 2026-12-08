# Writes the title block (title, date, revision, team, warning) into a .kicad_sch or .kicad_pcb file.
# KiCAD-MCP-Server has no title-block tool, so this small script edits the file text directly.
#   python set_title_block.py <file.kicad_sch | file.kicad_pcb>
import re
import sys

TITLE = "Smart Hat shield for Arduino UNO R4 WiFi"
DATE = "2026-12-08"
REV = "0.1 concept"
COMPANY = "Smart Hat team"
COMMENTS = [
    "Design concept: not yet manufactured or tested",
    "Replaces the Perma-Proto board and the loose wires.",
    "Pins as smart_hat_8way: S1 D2/D3 ... S6 D13/D12, S7 A0/A1, S8 A2/A3.",
    "Bank port 1 -> Pi 5 -> R4. Port 2 -> J1/J2 -> J3 shell switch -> 5V_RAIL.",   # short: it must fit the block
]

path = sys.argv[1]
text = open(path, encoding="utf8").read()
q = lambda s: '"' + s.replace('"', '\\"') + '"'
block = ("\t(title_block\n\t\t(title %s)\n\t\t(date %s)\n\t\t(rev %s)\n\t\t(company %s)\n" % (q(TITLE), q(DATE), q(REV), q(COMPANY))
         + "".join("\t\t(comment %d %s)\n" % (i + 1, q(c)) for i, c in enumerate(COMMENTS)) + "\t)\n")
# drop an existing title block (it is a balanced block that starts with a tab and "(title_block")
m = re.search(r"\n\t\(title_block\n.*?\n\t\)\n", text, re.S)
if m:
    text = text[:m.start() + 1] + text[m.end():]
# put the new one right after the (paper ...) line
text, n = re.subn(r"(\n\t\(paper [^\n]*\)\n)", lambda mm: mm.group(1) + block, text, count=1)
assert n == 1, "no (paper ...) line found"
open(path, "w", encoding="utf8").write(text)
print("title block written to", path)

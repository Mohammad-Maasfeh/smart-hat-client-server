# Writes the list of KiCAD-MCP-Server tool calls that draw the Smart Hat shield schematic.
#   python build_schematic.py <path to smart_hat_shield.kicad_sch> > calls.json
#   node mcp_call.mjs calls.json        (mcp_call.mjs runs each call on the MCP server, in order)
#
# Every part is placed with batch_add_and_connect, and every pin is joined to its net by a
# label (a short wire plus the net's name). Parts with the same label name are connected.
# Coordinates are in mm on an A3 sheet (420 x 297 mm), on the 1.27 mm schematic grid.
import json
import sys

SCH = sys.argv[1]
calls = []


def part(sym, ref, value, fp, x, y, nets=None, rot=0):
    c = {"symbol": sym, "reference": ref, "value": value, "footprint": fp, "position": {"x": x, "y": y}}
    if rot:
        c["rotation"] = rot
    if nets:
        c["nets"] = nets
    return c


def batch(components):
    calls.append({"tool": "batch_add_and_connect", "quiet": True,
                  "args": {"schematicPath": SCH, "stubLength": 2.54, "components": components}})


def text(t, x, y, size=1.8, bold=False):
    calls.append({"tool": "add_schematic_text", "quiet": True,
                  "args": {"schematicPath": SCH, "text": t, "position": {"x": x, "y": y}, "fontSize": size, "bold": bold}})


def nc(ref, pin):
    calls.append({"tool": "add_no_connect", "quiet": True, "args": {"schematicPath": SCH, "componentRef": ref, "pinNumber": pin}})


R0603 = "Resistor_SMD:R_0603_1608Metric"
C0603 = "Capacitor_SMD:C_0603_1608Metric"
XH2 = "Connector_JST:JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical"
XH4 = "Connector_JST:JST_XH_B4B-XH-A_1x04_P2.50mm_Vertical"

calls.append({"tool": "create_schematic", "args": {"name": "smart_hat_shield", "path": SCH.rsplit("/", 1)[0], "paper": "A3"}})
calls.append({"tool": "set_schematic_paper", "args": {"schematicPath": SCH, "paper": "A3"}})

# ---------------------------------------------------------------- 1. power in, switch, 5 V rail
text("1. POWER IN (power bank port 2) -> fuse -> reverse-polarity FET -> ON/OFF FET -> 5V_RAIL", 15, 17, 2.2, True)
batch([
    # USB-C, power only. 5.1 k on CC1 and CC2 tell the power bank "a device is here", so it turns 5 V on.
    part("Connector:USB_C_Receptacle_PowerOnly_6P", "J1", "USB-C 5V in", "Connector_USB:USB_C_Receptacle_GCT_USB4125-xx-x-0190_6P_TopMnt_Horizontal",
         35, 45, {"A9": "VIN_RAW", "A5": "CC1", "B5": "CC2", "A12": "GND", "SH": "GND"}),
    part("Device:R", "R1", "5.1k", R0603, 68.58, 55.88, {"1": "CC1", "2": "GND"}),
    part("Device:R", "R2", "5.1k", R0603, 78.74, 55.88, {"1": "CC2", "2": "GND"}),
    # the same input for a cut USB cable (red +, black -), as on today's hat
    part("Connector:Screw_Terminal_01x02", "J2", "5V in (cut cable)", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal",
         45.72, 93.98, {"1": "VIN_RAW", "2": "GND"}),
    # self-resetting fuse: a short in a sensor or motor cable cuts the current, then it recovers
    part("Device:Polyfuse", "F1", "1.5A hold", "Fuse:Fuse_1812_4532Metric", 101.6, 40.64, {"1": "VIN_RAW", "2": "VIN_F"}, rot=90),
    # Q1: if the cut cable is wired backwards, Q1 stays off and nothing is damaged
    part("Transistor_FET:AO3401A", "Q1", "AO3401A", "Package_TO_SOT_SMD:SOT-23", 129.54, 40.64, {"3": "VIN_F", "2": "VIN_P", "1": "Q1_G"}, rot=90),
    part("Device:R", "R3", "10k", R0603, 119.38, 60.96, {"1": "Q1_G", "2": "GND"}),
    part("Device:C", "C5", "10uF", "Capacitor_SMD:C_0805_2012Metric", 139.7, 60.96, {"1": "VIN_P", "2": "GND"}),
    # Q2: the ON/OFF transistor. The switch only pulls its gate to GND (tiny current);
    # Q2 carries the motor and sensor current. R4/C1 make it turn on slowly (a few ms),
    # so the power bank does not see the capacitors charging as a short.
    part("Transistor_FET:AO3401A", "Q2", "AO3401A", "Package_TO_SOT_SMD:SOT-23", 177.8, 40.64, {"2": "VIN_P", "3": "5V_RAIL", "1": "Q2_G"}, rot=270),
    part("Device:R", "R4", "100k", R0603, 154.94, 60.96, {"1": "VIN_P", "2": "Q2_G"}),
    part("Device:C", "C1", "100nF", C0603, 165.1, 60.96, {"1": "VIN_P", "2": "Q2_G"}),
    part("Device:R", "R5", "22k", R0603, 177.8, 60.96, {"1": "Q2_G", "2": "SW_CTRL"}),
    # on-board slide switch (common = pin 2). Pin 1 side = ON (gate pulled to GND).
    part("Switch:SW_SPDT", "SW1", "ON/OFF", "Button_Switch_THT:SW_Slide_SPDT_Straight_CK_OS102011MS2Q", 203.2, 93.98, {"2": "SW_CTRL", "1": "GND"}),
    # the same switch job for the rocker switch on the hat shell (in parallel with SW1)
    part("Connector_Generic:Conn_01x02", "J3", "EXT SWITCH", XH2, 243.84, 93.98, {"1": "SW_CTRL", "2": "GND"}),
    part("power:PWR_FLAG", "#FLG01", "PWR_FLAG", "", 25.4, 109.22, {"1": "VIN_RAW"}),
])
nc("SW1", "3")
text("J1 or J2: use ONE input cable, from power bank port 2.\nSW1 or the shell switch on J3 turns the 5 V rail on (either one closed = ON).", 60, 104, 1.5)

# ---------------------------------------------------------------- 2. UNO R4 WiFi headers
text("2. ARDUINO UNO R4 WiFi HEADERS (pins as in smart_hat_8way)", 15, 130, 2.2, True)
H10 = "Connector_PinHeader_2.54mm:PinHeader_1x10_P2.54mm_Vertical"
H8 = "Connector_PinHeader_2.54mm:PinHeader_1x08_P2.54mm_Vertical"
H6 = "Connector_PinHeader_2.54mm:PinHeader_1x06_P2.54mm_Vertical"
batch([
    part("Connector_Generic:Conn_01x10", "J4", "UNO D8-D13 SDA SCL", H10, 45.72, 152.4,
         {"1": "SCL", "2": "SDA", "4": "GND", "5": "D13", "6": "D12", "7": "D11", "8": "D10", "9": "D9", "10": "D8"}),
    part("Connector_Generic:Conn_01x08", "J5", "UNO D0-D7", H8, 45.72, 195.58,
         {"1": "D7", "2": "D6", "3": "D5", "4": "D4", "5": "D3", "6": "D2"}),
    part("Connector_Generic:Conn_01x08", "J6", "UNO POWER", H8, 99.06, 152.4, {"5": "5V_UNO", "6": "GND", "7": "GND"}),
    part("Connector_Generic:Conn_01x06", "J7", "UNO A0-A5", H6, 99.06, 190.5, {"1": "A0", "2": "A1", "3": "A2", "4": "A3"}),
    part("power:PWR_FLAG", "#FLG02", "PWR_FLAG", "", 124.46, 165.1, {"1": "5V_UNO"}),
    part("power:PWR_FLAG", "#FLG03", "PWR_FLAG", "", 124.46, 182.88, {"1": "GND"}),
])
for ref, pin in [("J4", "3"), ("J5", "7"), ("J5", "8"), ("J6", "1"), ("J6", "2"), ("J6", "3"), ("J6", "4"), ("J6", "8"), ("J7", "5"), ("J7", "6")]:
    nc(ref, pin)
text("J4 1 SCL 2 SDA 3 AREF 4 GND 5 D13 6 D12 7 D11 8 D10 9 D9 10 D8\n"
     "J5 1 D7 ... 6 D2 7 D1 8 D0      J6 1 NC 2 IOREF 3 RESET 4 3V3 5 5V 6 GND 7 GND 8 VIN\n"
     "J7 1 A0 2 A1 3 A2 4 A3 5 A4 6 A5\n"
     "The R4 is powered by the Raspberry Pi 5 over its USB-C cable (not by this board).\n"
     "Its 5V pin feeds only the PCA9685 logic (5V_UNO), never the motor rail.", 15, 224.79, 1.5)

# ---------------------------------------------------------------- 3. PCA9685 module + ULN2803
text("3. PCA9685 MODULE (Adafruit 815 layout, plugged in upside down) + ULN2803A", 140, 127, 2.2, True)
SOCK6 = "Connector_PinSocket_2.54mm:PinSocket_1x06_P2.54mm_Vertical"
SOCK4 = "Connector_PinSocket_2.54mm:PinSocket_1x04_P2.54mm_Vertical"
ctrl = {"2": "5V_UNO", "3": "SDA", "4": "SCL", "5": "GND", "6": "GND"}  # 1 V+ unused, 5 OE tied to GND as today
batch([
    part("Connector:Conn_01x06_Socket", "J31", "PCA CTRL end A", SOCK6, 160.02, 142.24, dict(ctrl)),
    part("Connector:Conn_01x06_Socket", "J32", "PCA CTRL end B", SOCK6, 160.02, 172.72, dict(ctrl)),
    part("Connector:Conn_01x04_Socket", "J33", "PCA CH0-CH3", SOCK4, 205.74, 137.16, {"1": "PWM0", "2": "PWM1", "3": "PWM2", "4": "PWM3"}),
    part("Connector:Conn_01x04_Socket", "J34", "PCA CH4-CH7", SOCK4, 205.74, 152.4, {"1": "PWM4", "2": "PWM5", "3": "PWM6", "4": "PWM7"}),
    # ULN2803A: PCA CH0..CH7 -> IN1..IN8; OUT1..OUT8 -> motor black wires; COM (flyback diodes) -> 5 V rail
    part("Transistor_Array:ULN2803A", "U1", "ULN2803A", "Package_DIP:DIP-18_W7.62mm_Socket", 251.46, 152.4,
         {"1": "PWM0", "2": "PWM1", "3": "PWM2", "4": "PWM3", "5": "PWM4", "6": "PWM5", "7": "PWM6", "8": "PWM7",
          "9": "GND", "10": "5V_RAIL",
          "18": "M1_NEG", "17": "M2_NEG", "16": "M3_NEG", "15": "M4_NEG", "14": "M5_NEG", "13": "M6_NEG", "12": "M7_NEG", "11": "M8_NEG"}),
])
nc("J31", "1")
nc("J32", "1")

# ---------------------------------------------------------------- 4. rail parts
text("4. 5 V RAIL: bulk capacitors near the motors, ON light, test points", 140, 200, 2.2, True)
CP5 = "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm"
batch([
    part("Device:C_Polarized", "C2", "100uF", CP5, 147.32, 215.9, {"1": "5V_RAIL", "2": "GND"}),
    part("Device:C_Polarized", "C3", "100uF", CP5, 160.02, 215.9, {"1": "5V_RAIL", "2": "GND"}),
    part("Device:C_Polarized", "C4", "100uF", CP5, 172.72, 215.9, {"1": "5V_RAIL", "2": "GND"}),
    part("Device:C", "C6", "100nF", C0603, 185.42, 215.9, {"1": "5V_RAIL", "2": "GND"}),
    part("Device:C", "C7", "100nF", C0603, 198.12, 215.9, {"1": "5V_UNO", "2": "GND"}),
    part("Device:R", "R6", "1k", R0603, 213.36, 215.9, {"1": "5V_RAIL", "2": "LED_A"}),
    part("Device:LED", "D1", "GREEN ON", "LED_SMD:LED_0805_2012Metric", 226.06, 228.6, {"2": "LED_A", "1": "GND"}),
    part("Connector:TestPoint", "TP1", "5V_RAIL", "TestPoint:TestPoint_Pad_D2.0mm", 241.3, 213.36, {"1": "5V_RAIL"}),
    part("Connector:TestPoint", "TP2", "GND", "TestPoint:TestPoint_Pad_D2.0mm", 254.0, 213.36, {"1": "GND"}),
    part("Connector:TestPoint", "TP3", "5V_UNO", "TestPoint:TestPoint_Pad_D2.0mm", 266.7, 213.36, {"1": "5V_UNO"}),
])
# the 4 holes of the UNO R4 (M3), so the shield and the UNO can be screwed together on standoffs.
# DIN 965 = M3 countersunk/low-head size: MH1 is only 3.6 mm from the SCL pin (use a nylon screw there).
# (The PCA9685 module's own holes are not used: they sit 3.5 mm from its header pins, and the
#  module is held by its 20 socket pins.)
batch([part("Mechanical:MountingHole", "MH%d" % (i + 1), "M3", "MountingHole:MountingHole_3.2mm_M3_DIN965", 147.32 + 12.7 * i, 246.38) for i in range(4)])

# ---------------------------------------------------------------- 5. sensors
text("5. SENSORS S1-S8 (HC-SR04): 1 VCC 2 TRIG 3 ECHO 4 GND", 280, 17, 2.0, True)
SENS = [("S1", "Front", "D2", "D3"), ("S2", "Front-Right", "D4", "D5"), ("S3", "Right", "D6", "D7"),
        ("S4", "Back-Right", "D8", "D9"), ("S5", "Back", "D10", "D11"), ("S6", "Back-Left", "D13", "D12"),
        ("S7", "Left", "A0", "A1"), ("S8", "Front-Left", "A2", "A3")]
comps = []
for i, (s, pos, trig, echo) in enumerate(SENS):
    y = 30.48 + 19.05 * i
    n = i + 1
    # 470 ohm in each signal line: if a sensor cable is pinched and shorts, the R4 pin survives
    comps.append(part("Device:R", "R1%d" % n, "470", R0603, 335.28, y - 2.54, {"1": trig, "2": s + "_TRIG"}, rot=90))
    comps.append(part("Device:R", "R2%d" % n, "470", R0603, 335.28, y + 5.08, {"1": echo, "2": s + "_ECHO"}, rot=90))
    comps.append(part("Connector_Generic:Conn_01x04", "J1%d" % n, "%s %s" % (s, pos), XH4, 393.7, y,
                      {"1": "5V_RAIL", "2": s + "_TRIG", "3": s + "_ECHO", "4": "GND"}))
batch(comps)

# ---------------------------------------------------------------- 6. motors
text("6. MOTORS M1-M8: pin 1 red + 5V_RAIL, pin 2 black - ULN", 280, 185.42, 2.0, True)
comps = []
for i in range(8):
    x = 302.26 + 30.48 * (i % 4)
    y = 195.58 + 30.48 * (i // 4)
    comps.append(part("Connector_Generic:Conn_01x02", "J2%d" % (i + 1), "M%d" % (i + 1), XH2, x, y,
                      {"1": "5V_RAIL", "2": "M%d_NEG" % (i + 1)}))
batch(comps)


# ---------------------------------------------------------------- tidy: Reference/Value text of rotated parts and small connectors
U = []
def fields(ref, rx, ry, vx, vy):
    U.append({"reference": ref, "property": "Reference", "x": rx, "y": ry, "angle": 0})
    U.append({"reference": ref, "property": "Value", "x": vx, "y": vy, "angle": 0})
for i in range(8):
    y = 30.48 + 19.05 * i
    fields("R1%d" % (i + 1), 335.28, y - 4.57, 335.28, y - 0.51)
    fields("R2%d" % (i + 1), 335.28, y + 3.05, 335.28, y + 7.11)
    x = 302.26 + 30.48 * (i % 4)
    yy = 195.58 + 30.48 * (i // 4)
    fields("J2%d" % (i + 1), x, yy - 3.81, x, yy + 6.35)
fields("F1", 101.6, 37.59, 101.6, 44.2)
fields("Q1", 129.54, 32.39, 138.43, 46.99)
fields("Q2", 187.96, 38.1, 187.96, 48.26)
fields("J2", 45.72, 88.9, 45.72, 100.33)
fields("J3", 243.84, 90.17, 243.84, 100.33)
for ref, x in (("C5", 139.7), ("C1", 165.1)):
    fields(ref, x + 4.45, 59.69, x + 4.45, 62.23)
fields("U1", 246.38, 135.89, 256.54, 135.89)
fields("R1", 72.39, 54.61, 72.39, 57.15)
fields("R2", 82.55, 54.61, 82.55, 57.15)
fields("R4", 158.75, 59.69, 158.75, 62.23)
fields("R5", 181.61, 59.69, 181.61, 62.23)
fields("D1", 226.06, 224.79, 226.06, 233.68)
fields("J1", 35.0, 29.21, 35.0, 26.67)
for ref, x, y in (("#FLG01", 25.4, 109.22), ("#FLG02", 124.46, 165.1), ("#FLG03", 124.46, 182.88)):
    U.append({"reference": ref, "property": "Reference", "x": x, "y": y - 7.62, "angle": 0, "visible": False})
    U.append({"reference": ref, "property": "Value", "x": x, "y": y - 5.08, "angle": 0})
for ref, x in (("TP1", 241.3), ("TP2", 254.0), ("TP3", 266.7)):
    U.append({"reference": ref, "property": "Reference", "x": x, "y": 208.28, "angle": 0})
    U.append({"reference": ref, "property": "Value", "x": x, "y": 205.74, "angle": 0, "visible": False})
calls.append({"tool": "batch_set_schematic_property_positions", "quiet": True, "args": {"schematicPath": SCH, "updates": U}})

# ---------------------------------------------------------------- buyable part numbers (checked on DigiKey, Dec 2026)
# Each part gets hidden Manufacturer and MPN fields, so the BOM CSV and the interactive BOM list what to buy.
MPN = {
    "J1": ("GCT", "USB4125-GF-A-0190"),
    "R1": ("Yageo", "RC0603FR-075K1L"), "R2": ("Yageo", "RC0603FR-075K1L"),
    "J2": ("Phoenix Contact", "1715721"),
    "F1": ("Bourns", "MF-MSMF150/8X-2"),
    "Q1": ("Alpha & Omega", "AO3401A"), "Q2": ("Alpha & Omega", "AO3401A"),
    "R3": ("Yageo", "RC0603FR-0710KL"),
    "C5": ("Murata", "GRM21BR61E106KA73L"),
    "R4": ("Stackpole", "RMCF0603FT100K"),
    "C1": ("Yageo", "CC0603KRX7R9BB104"), "C6": ("Yageo", "CC0603KRX7R9BB104"), "C7": ("Yageo", "CC0603KRX7R9BB104"),
    "R5": ("Yageo", "RC0603FR-0722KL"),
    "SW1": ("C&K", "OS102011MS2QN1"),
    "J3": ("JST", "B2B-XH-A(LF)(SN)"),
    "J4": ("Wurth Elektronik", "61301011121"),
    "J5": ("Wurth Elektronik", "61300811121"), "J6": ("Wurth Elektronik", "61300811121"),
    "J7": ("Wurth Elektronik", "61300611121"),
    "J31": ("Wurth Elektronik", "61300611821"), "J32": ("Wurth Elektronik", "61300611821"),
    "J33": ("Wurth Elektronik", "61300411821"), "J34": ("Wurth Elektronik", "61300411821"),
    "U1": ("STMicroelectronics", "ULN2803A"),
    "C2": ("Panasonic", "EEU-FR1A101"), "C3": ("Panasonic", "EEU-FR1A101"), "C4": ("Panasonic", "EEU-FR1A101"),
    "R6": ("Yageo", "RC0603FR-071KL"),
    "D1": ("Lite-On", "LTST-C171GKT"),
}
for n in range(1, 9):
    MPN["R1%d" % n] = MPN["R2%d" % n] = ("Yageo", "RC0603FR-07470RL")
    MPN["J1%d" % n] = ("JST", "B4B-XH-A(LF)(SN)")   # cable side: XHP-4 housing + 4 SXH-001T-P0.6 crimps
    MPN["J2%d" % n] = ("JST", "B2B-XH-A(LF)(SN)")   # cable side: XHP-2 housing + 2 SXH-002T-P0.6 crimps (thin motor leads)
EXTRA = {"U1": {"Socket": "On Shore ED18DT (DIP-18 socket)"}}
for ref, (mfr, mpn) in MPN.items():
    props = {"Manufacturer": mfr, "MPN": mpn}
    props.update(EXTRA.get(ref, {}))
    calls.append({"tool": "edit_schematic_component", "quiet": True,
                  "args": {"schematicPath": SCH, "reference": ref, "properties": props}})

print(json.dumps(calls, indent=1))

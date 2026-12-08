# Smart Hat shield: design note (rev 0.1 concept)

> **Design concept: not yet manufactured or tested.**

This note explains the PCB in [`../kicad`](../kicad): what it is, how it is powered, what it costs and what is
still unknown. The files it describes are in [`../exports`](../exports) (schematic PDF, Gerbers, BOM, 3D model,
interactive BOM, and a 1:1 fit-check print).

## 1. What the board is

A **shield** for the Arduino UNO R4 WiFi we already use. It plugs onto the R4's headers and takes the place of
the Perma-Proto board and the loose wires. Nothing about the code changes: the R4 still runs
`arduino/smart_hat_8way` with the same pins.

On the board:

- 4 male headers (J4 to J7) that plug into the R4, on the bottom side.
- Sockets for our PCA9685 module (J31 to J34). The module plugs in from the top, upside down, so its CH0 to CH7
  pins land in J33/J34 and go straight to the ULN2803A's IN1 to IN8.
- The ULN2803A (U1), in a DIP-18 socket, with COM on the 5 V rail for the motors' flyback diodes.
- 8 sensor plugs S1 to S8 (JST XH, 4 pins) and 8 motor plugs M1 to M8 (JST XH, 2 pins), round the edge in hat
  order (S1 at the front, clockwise from above), each named on the silkscreen. Each motor plug sits next to its
  sensor's plug.
- The power input: USB-C (J1) **or** a 2-pin screw terminal (J2), a 1.5 A resettable fuse, reverse-polarity
  protection, the on/off transistor with its plug J3 for the one on/off switch (the rocker switch on the hat
  shell, as on our hat today; there is no switch on the board), 3 × 100 µF bulk capacitors spread near the
  motor plugs, a green ON light and three test pads (5V, GND, 5V UNO).
- 4 M3 holes in the same places as the UNO's holes.

Each sensor's VCC goes straight to the 5 V rail and its GND to the ground plane (no splitters). Trig and Echo
each pass a 470 Ω series resistor (R11 to R28) on their way to the R4, to limit current if a cable is plugged in
wrong.

**The Raspberry Pi 5 is not on this board.** It sits next to it, runs the vision app with the webcam on its USB,
and talks to the R4 over a USB cable (the same cable powers the R4).

## 2. Block diagram

```mermaid
flowchart LR
  subgraph BANK["Power bank, two 5 V outputs"]
    P1["Port 1"]
    P2["Port 2"]
  end
  CAM["Webcam<br/>Thronmax Stream Go X1 Pro"] -- USB --> PI
  P1 -- "USB-C, 5 V" --> PI["Raspberry Pi 5<br/>beside the shield, not on it<br/>runs the vision app"]
  PI -- "USB cable: power + serial" --> R4["Arduino UNO R4 WiFi<br/>runs smart_hat_8way<br/>(the shield sits on top)"]
  P2 -- "USB-C J1 or screw terminal J2" --> IN
  subgraph SHIELD["Smart Hat shield (this PCB)"]
    IN["5 V in"] --> F1["Fuse 1.5 A"] --> Q1["Reverse-polarity FET Q1"] --> Q2["ON/OFF FET Q2<br/>the shell switch on J3 drives its gate"] --> RAIL["5V_RAIL<br/>3 × 100 µF"]
    PCA["PCA9685 module<br/>plugged in upside down"] -- "CH0-CH7" --> ULN["ULN2803A"]
    RAIL --> SPL["Sensor plugs S1-S8<br/>JST XH 4-pin"]
    RAIL --> MPL["Motor plugs M1-M8<br/>JST XH 2-pin"]
    ULN -- "OUT1-OUT8 (motor -)" --> MPL
    RAIL -- "COM" --> ULN
  end
  R4 -- "headers: Trig/Echo D2-D13, A0-A3" --> SPL
  R4 -- "headers: SDA/SCL + 5 V logic (5V_UNO)" --> PCA
  SPL --- SEN["8 × HC-SR04 on the hat shell"]
  MPL --- MOT["8 × disc motors on the headband"]
```

All grounds are joined: the shield's ground plane, the R4's GND pins (through the headers), and through the R4's
USB cable the Pi's ground.

## 3. Pins (the same as `smart_hat_8way`)

| Sensor | Place on the hat | Trig | Echo | Plug | Motor plug | PCA9685 | ULN2803A |
|---|---|---|---|---|---|---|---|
| S1 | Front | D2 | D3 | J11 | M1 = J21 | CH0 | IN1 → OUT1 |
| S2 | Front-Right | D4 | D5 | J12 | M2 = J22 | CH1 | IN2 → OUT2 |
| S3 | Right | D6 | D7 | J13 | M3 = J23 | CH2 | IN3 → OUT3 |
| S4 | Back-Right | D8 | D9 | J14 | M4 = J24 | CH3 | IN4 → OUT4 |
| S5 | Back | D10 | D11 | J15 | M5 = J25 | CH4 | IN5 → OUT5 |
| S6 | Back-Left | D13 | D12 | J16 | M6 = J26 | CH5 | IN6 → OUT6 |
| S7 | Left | A0 | A1 | J17 | M7 = J27 | CH6 | IN7 → OUT7 |
| S8 | Front-Left | A2 | A3 | J18 | M8 = J28 | CH7 | IN8 → OUT8 |

Sensor plug pins: 1 VCC (5 V), 2 Trig, 3 Echo, 4 GND. Motor plug pins: 1 red (+, 5 V), 2 black (−, to the ULN).
The PCA9685 module: VCC from the R4's 5 V pin (5V_UNO), GND, SDA, SCL; OE tied to GND as today; V+ and its
screw terminal unused.

## 4. Power

### Where the power goes

- **Bank port 1 → Pi 5.** The Pi powers the webcam and, through the USB cable, the R4.
- **Bank port 2 → shield.** USB-C J1 (5.1 kΩ on CC1 and CC2, so a USB-C source turns its 5 V on) or the screw
  terminal J2 → fuse F1 → Q1 (P-channel FET wired as reverse-polarity protection) → Q2 (P-channel FET, the
  on/off switch) → 5V_RAIL → motors, sensors, ULN COM, ON light.
- There is one on/off switch: the rocker switch on the hat shell, on a 2-pin cable to J3 (as on our hat
  today). It never carries the motor current: it only pulls Q2's gate to ground through R5 (22 kΩ), about
  0.2 mA, so any small on/off switch will do. R4 (100 kΩ) holds Q2 off when the switch is open, and also when
  nothing is plugged into J3, so the board is off until its switch is connected and closed.
- The R4's own 5 V pin only feeds the PCA9685's logic (5V_UNO). It never touches the motor rail, so a motor
  surge cannot reset the R4.

### Budget

| Load | Supply | Typical | Worst case | Where the number comes from |
|---|---|---|---|---|
| Raspberry Pi 5 running the vision app | port 1 | ~1.0 A (5 W) | ~2.4 A (12 W) | measured by others: 3 to 5 W idle, 9 to 12 W at full CPU load [4][5] |
| Webcam (USB 2.0, powered by the bus) | port 1, via the Pi | ~0.25 A (estimate) | 0.5 A (USB 2.0 limit) | the maker gives no figure [6] |
| UNO R4 WiFi | port 1, via the Pi's USB | ~0.1 A | ~0.5 A peaks | Arduino's power article; its test conditions are not clear [7] |
| PCA9685 logic | R4 5 V pin | < 0.01 A | < 0.01 A | |
| **Port 1 total** | | **~1.35 A** | **~3.4 A** | |
| 8 disc motors through the ULN2803A | port 2 | 0 to ~0.3 A (a few on, PWM) | 0.8 A (all 8 at full) | 100 mA each at 5 V for the Adafruit 1201 disc [8]; with the ULN's ~0.9 V drop each gets ~4.1 V, ~85 mA |
| 8 HC-SR04 | port 2 | ~0.03 A (8 × 2 mA idle + 1 × 15 mA measuring; the sketch reads one at a time) | 0.16 A (8 × 20 mA) | Cytron HC-SR04 manual: 15 mA working (10 to 20), 2 mA quiescent [9] |
| ON light | port 2 | 3 mA | 3 mA | (5 V − 2 V) / 1 kΩ |
| **Port 2 total** | | **~0.05 to 0.35 A** | **~0.97 A (4.9 W)** | |

What this means:

1. **Port 1 needs a strong output.** A Pi 5 running YOLO and DINOv2 on its CPU can draw 2 A or more. The
   README's "5 V 2 A power bank" is too small for port 1. Use a bank that gives at least 5 V 3 A (15 W) on that
   port, and check that it can do that while port 2 is also in use (many banks share one limit between ports).
2. **The Pi's USB ports share 600 mA** unless the Pi detects a 5 V 5 A USB-PD supply (then 1.6 A). Most power
   banks do not offer 5 V 5 A, so expect the 600 mA limit [1][2]. Webcam (~0.25 A) plus R4 (~0.1 A) fits; their
   peaks together could reach it. Measure with the real webcam before relying on it.
3. **Port 2 is light:** under 1 A even with all 8 motors at full. Fuse F1 holds 1.5 A and trips at 3 A [3].
   Q1 and Q2 together lose about 0.12 W at 1 A (60 mΩ each at 4.5 V gate drive [3]).
4. **ULN2803A heat:** with all 8 motors at full it drops about 0.9 V × 0.1 A × 8 = 0.72 W [10]. Datasheets give
   55 to 73 °C/W junction to ambient (none of the values found is clearly for the DIP package), so that is a
   40 to 53 °C rise: warm but inside its limits at room temperature. In normal use the motors run on PWM and
   rarely all together.
5. **USB-C input current:** with 5.1 kΩ on CC1/CC2 the board takes what the source offers. A source that only
   advertises "default USB power" may limit itself to 0.5 or 0.9 A; most power banks give 1.5 to 3 A. Use J2
   (a cut USB cable) if the bank's USB-C port misbehaves.
6. **Total for the bank:** up to ~17 W on port 1 plus ~5 W on port 2. Pick a bank rated for at least 20 W with
   both outputs on at once.

## 5. The board

- **Size:** 100 × 84 mm octagon (18 mm corners cut off), 2 copper layers, 1.6 mm FR-4.
- **Parts:** 68 footprints (61 parts to buy, a DIP socket, 4 mounting holes and 3 test pads).
- **Placement:** sensor and motor plugs round the edge in hat order; the ULN2803A near the PCA9685's PWM pins
  (each motor line runs from the ULN to its plug); the power parts together in the back-left corner, next to
  USB-C and the screw terminal; one 100 µF capacitor near each group of motor plugs.
- **Routing:** Freerouting, then cleaned up by script. Net classes: power (5V_RAIL, input, GND) 1.0 mm, motor
  lines 0.6 mm, signals 0.3 mm. Ground pours on both sides, joined by 58 stitching vias. Thermal reliefs only
  on through-hole pads (easier hand soldering).
- **Checks:** ERC 0 errors, 0 warnings. DRC 0 errors, 0 warnings, 0 unconnected, 0 differences from the
  schematic. A script also checks 159 netlist facts (every sensor pin, PCA channel, ULN pin and motor plug)
  against the table in section 3.
- **Height:** the shield sits about 11 mm above the R4 (the R4's female headers plus the male header's plastic).
  Clip the through-hole leads flush on the bottom so nothing touches the R4's parts.

## 6. Parts list

Prices: DigiKey US, quantity 1, in USD, without tax or shipping, checked on 2026-12-08. Mouser did not load, so
the prices come from one distributor only. Every MPN is also stored in the schematic (fields *Manufacturer* and
*MPN*) and in [`../exports/smart_hat_shield_bom.csv`](../exports/smart_hat_shield_bom.csv).

### On the board

| Qty | Ref | Part | Maker | MPN | Each | Line |
|---|---|---|---|---|---|---|
| 1 | U1 | Darlington array, 8 channels, DIP-18 | STMicroelectronics | ULN2803A | 4.17 | 4.17 |
| 1 | (U1) | DIP-18 socket, 7.62 mm | On Shore | ED18DT | 0.53 | 0.53 |
| 8 | J11–J18 | JST XH header, 4 pins, vertical | JST | B4B-XH-A(LF)(SN) | 0.17 | 1.36 |
| 9 | J21–J28, J3 | JST XH header, 2 pins, vertical | JST | B2B-XH-A(LF)(SN) | 0.10 | 0.90 |
| 1 | J1 | USB-C receptacle, power only, 1.9 mm pegs | GCT | USB4125-GF-A-0190 | 0.61 | 0.61 |
| 1 | J2 | Screw terminal, 2 pins, 5.08 mm | Phoenix Contact | 1715721 | 1.16 | 1.16 |
| 2 | Q1, Q2 | P-channel MOSFET, 30 V, SOT-23 | Alpha & Omega | AO3401A | 0.52 | 1.04 |
| 1 | F1 | Resettable fuse 1.5 A hold, 8 V, 1812 | Bourns | MF-MSMF150/8X-2 | 0.64 | 0.64 |
| 3 | C2–C4 | 100 µF 10 V electrolytic, 5 mm | Panasonic | EEU-FR1A101 | 0.39 | 1.17 |
| 1 | J4 | Male header 1×10 | Würth Elektronik | 61301011121 | 0.90 | 0.90 |
| 2 | J5, J6 | Male header 1×8 | Würth Elektronik | 61300811121 | 0.38 | 0.76 |
| 1 | J7 | Male header 1×6 | Würth Elektronik | 61300611121 | 0.33 | 0.33 |
| 2 | J31, J32 | Female header 1×6 (PCA9685 control pins) | Würth Elektronik | 61300611821 | 0.28 | 0.56 |
| 2 | J33, J34 | Female header 1×4 (PCA9685 CH0–CH7) | Würth Elektronik | 61300411821 | 0.42 | 0.84 |
| 16 | R11–R18, R21–R28 | 470 Ω 1 % 0603 | Yageo | RC0603FR-07470RL | 0.028 | 0.45 |
| 2 | R1, R2 | 5.1 kΩ 0603 (USB-C CC) | Yageo | RC0603FR-075K1L | 0.10 | 0.20 |
| 1 | R3 | 10 kΩ 0603 | Yageo | RC0603FR-0710KL | 0.10 | 0.10 |
| 1 | R4 | 100 kΩ 0603 | Stackpole | RMCF0603FT100K | 0.11 | 0.11 |
| 1 | R5 | 22 kΩ 0603 | Yageo | RC0603FR-0722KL | 0.10 | 0.10 |
| 1 | R6 | 1 kΩ 0603 | Yageo | RC0603FR-071KL | 0.10 | 0.10 |
| 3 | C1, C6, C7 | 100 nF X7R 0603 | Yageo | CC0603KRX7R9BB104 | 0.14 | 0.42 |
| 1 | C5 | 10 µF X5R 0805 | Murata | GRM21BR61E106KA73L | 0.17 | 0.17 |
| 1 | D1 | Green LED 0805 | Lite-On | LTST-C171GKT | 0.15 | 0.15 |
| | | | | | **Board parts** | **16.77** |

### Cable ends (on the sensor and motor wires)

| Qty | Part | Maker | MPN | Price |
|---|---|---|---|---|
| 8 | XH housing, 4 pins | JST | XHP-4 | 0.80 |
| 9 | XH housing, 2 pins | JST | XHP-2 | 0.90 |
| 50 (pack of 100) | XH crimp contact, 30 to 26 AWG | JST | SXH-002T-P0.6 | 4.71 |
| | | | **Cable parts** | **6.41** |

For 22 to 28 AWG wire use SXH-001T-P0.6 instead. A crimp tool is needed (not counted); ready-crimped XH leads
are an option.

### The board itself

JLCPCB: 5 boards, 2 layers, up to 100 × 100 mm, **$2.00** plus shipping (from their help page; the live quote
was not run).

### Estimated cost

About **$24 per hat** (board parts $16.77 + cable parts $6.41 + one fifth of the $2 PCB order = $23.58), plus
shipping and tax. The shell's own on/off switch is not counted: the hat already has it. Not counted because the
team already has them: UNO R4 WiFi (ABX00087, $27.50), the PCA9685 module (Adafruit 815 layout, $14.95), the
Pi 5, the webcam, the 8 HC-SR04 and the 8 motors.

## 7. Check before ordering

1. **PCA9685 module fit.** The sockets J31 to J34 follow Adafruit 815's own board file [11]: the two 6-pin
   rows 58.42 mm apart, pins in the order V+, VCC, SDA, SCL, OE, GND, and CH0 to CH7 in the row level with V+
   (CH0 5.08 mm and CH4 17.78 mm from it). The board is 62.2 × 25.4 mm (Adafruit gives 2.5" × 1" [12]). Print
   `exports/smart_hat_shield_fit_check_1to1.pdf` on A4 at 100 % (its 50 mm bar must measure 50 mm), lay our R4
   and our module on it, and check on the module:
   - the 6-pin headers are **straight** (not right-angle, as on many clones) and their pins come out of the
     **component side**, the same side as the servo headers. Soldered for a breadboard (pins out of the bottom),
     they would point up when the module is turned over;
   - the pin names next to the 6-pin rows read GND, OE, SCL, SDA, VCC, V+, and the rows are 58.4 mm apart;
   - nothing on the component side is taller than about 10 mm: those parts hang into the 11 mm gap above the
     shield (the 8.5 mm tall sockets [13] plus the module header's 2.5 mm plastic). Measure the terminal block;
     a big capacitor in the module's C2 place would not fit;
   - with the 3 × 4 servo headers soldered on, their V+ and GND pins hang down about 0.7 mm from the edge of
     U1's socket (on paper): check with the real parts.
2. **R4 clearances.** The R4's USB-C and DC jack sit under the shield's left side, about 15 mm in from its
   edge. The Pi's cable plugs into that USB-C in the 11 mm gap between the boards, so it needs a slim plug.
   The jack's height is not in Arduino's drawings: check with the real boards that no lead on the shield's
   bottom touches it. The R4's ESP32 header position was not checked either.
3. **MH1 is 3.6 mm from the SCL pin.** Use a nylon screw or spacer there.
4. **Board size and price.** The outline is exactly 100 mm wide. JLCPCB's $2 price is for boards up to 100 ×
   100 mm. If their tool reads 100.1 mm (the outline line's width), the price goes up; shrinking the board by
   1 mm would avoid that.
5. **Screw terminal direction.** J2's wire entry faces the board's back edge: check that a cable fits there on
   the hat.
6. **Power bank.** See section 4: port 1 must give at least 5 V 3 A while port 2 is in use.
7. **Webcam current.** Not published; measure it with a USB meter.
8. **Prices** come from DigiKey only (Mouser did not load). The ULN2803A is the most expensive part; Toshiba's
   TBD62083APG (MOSFET outputs, less heat) is a pin-compatible alternative DigiKey suggests.

## 8. Tools

| Tool | Version | Used for |
|---|---|---|
| KiCad (kicad-cli and its Python) | 10.0.8 | the schematic, board, ERC, DRC, Gerbers, drill, BOM, 3D export and pictures |
| KiCAD-MCP-Server (mixelpixx) | 2.10.0 | drives KiCad: places every symbol and footprint, the outline, rules, net classes, labels, pours, autorouting and the exports |
| Freerouting | 2.6.0 (Java 25) | the autorouter behind the MCP server's `autoroute` |
| InteractiveHtmlBom | 2.12.0 | the interactive BOM page |
| Python, numpy, Pillow, PyMuPDF | 3.12 | the build scripts, the light 3D model and the pictures for the web page |
| Node.js | 18+ | runs the MCP server and `mcp_call.mjs` |

How to rebuild everything: see [`../README.md`](../README.md).

## Sources

1. Raspberry Pi, "USB Power delivery on Raspberry Pi 5" (white paper RP-009856-WP):
   https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-009856-WP-1-USB%20Power%20delivery%20on%20Raspberry%20Pi%205.pdf
2. Raspberry Pi 27 W USB-C power supply product brief (600 mA default USB limit):
   https://datasheets.raspberrypi.com/power-supply/27w-usb-c-power-supply-product-brief.pdf
3. DigiKey product pages for every part in section 6, checked 2026-12-08 (for example
   https://www.digikey.com/en/products/detail/stmicroelectronics/ULN2803A/599591 and
   https://www.digikey.com/en/products/detail/alpha-omega-semiconductor-inc/AO3401A/1855773); AO3401A figures
   from the AOS datasheet rev 3.1; JLCPCB: https://jlcpcb.com/help/article/how-do-i-place-an-order
4. raspberry.tips, Raspberry Pi power consumption, all models compared:
   https://raspberry.tips/en/faq/raspberry-pi-power-consumption-update-2026-all-models-compared
5. LinuxLinks, Raspberry Pi 5 power consumption: https://www.linuxlinks.com/raspberry-pi5-mini-pc-power-consumption/
6. Thronmax Stream Go X1 Pro listing (USB 2.0, no power figure):
   https://www.wasserman.eu/en/p/thronmax-stream-go-x1-pro-webcam-1920-x-1080-pixels-usb-20-black-1211020
7. Arduino, Power consumption on Arduino boards: https://docs.arduino.cc/learn/electronics/power-consumption
8. Adafruit 1201, Vibrating Mini Motor Disc: https://www.adafruit.com/product/1201
9. Cytron HC-SR04 user's manual: https://embedded.fel.cvut.cz/sites/default/files/kurzy/lpe/ultrasonic_hc-sr04/HCSR04_DS_Cytron.pdf
10. TI ULN2803A datasheet (V_CE(sat) 0.9 V typ at 100 mA): https://www.ti.com/document-viewer/ULN2803A/datasheet
11. Adafruit's board files for the 815 (Eagle, rev C and the older file agree on every position used here):
    https://github.com/adafruit/Adafruit-16-Channel-PWM-Servo-Driver-PCB
12. Adafruit 815, 16-Channel 12-bit PWM/Servo Driver (size 2.5" × 1"): https://www.adafruit.com/product/815
13. DigiKey, Würth Elektronik 61300611821 (insulation height 8.50 mm):
    https://www.digikey.com/en/products/detail/w%C3%BCrth-elektronik/61300611821/16608482
14. Arduino UNO R4 WiFi datasheet (board 68.58 × 53.34 mm, hole positions):
    https://docs.arduino.cc/resources/datasheets/K000007_R4-datasheet.pdf

Found in only one source, so treat with care: the R4's current figures [7], the webcam's (none published), the
DigiKey prices (Mouser did not load), the 55 °C/W thermal figure for the ULN2803A family and the sockets'
8.50 mm height [13].

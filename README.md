# Smart Hat: client-server version

A hat that warns its wearer about obstacles. Eight ultrasonic sensors sit round the hat, one every 45 degrees,
and each one drives a vibration motor on the headband under it: the closer the object, the harder that motor
buzzes.

In this version the hat is also a **server** and a web page is its **client**:

- **The server:** an Arduino UNO R4 WiFi inside the hat. It reads the 8 sensors, drives the 8 motors and answers
  small web requests on port 80.
- **The client:** one web page ([client/index.html](client/index.html)) that shows the hat live in 3D and sends it
  commands. It is one file that works offline: no server, no install.
- They meet on a phone hotspot (2.4 GHz).
- **MATLAB** ([matlab/smart_hat_matlab.m](matlab/smart_hat_matlab.m)) talks to the hat over the USB cable.
  There the hat is the client and MATLAB the server (see [Two ways to connect](#two-ways-to-connect)). It can also
  use Wi-Fi, like the page.

**Hosted demo (simulation only):** https://mohammad-maasfeh.github.io/smart-hat-client-server/

The hosted page runs in simulation: it makes up readings in exactly the hat's format. Browsers block a https page
from calling the hat's plain http address, so for live mode download this repo and open `client/index.html` on a
laptop on the hat's hotspot (see [Run the client live](#run-the-client-live)).

![The page: the hat in 3D with its 8 sensors, and the panel with the hat's IP, the alert distance and the readings](screenshots/readme/1-live-hat.png)

![Five engineers build and test the hat in a 3D workshop, here a hand at 25 cm making motor M1 buzz](screenshots/readme/2-engineers-3d.png)

![How the page talks to the hat: the laptop, the phone hotspot and the hat, with each question and answer drawn as a dot](screenshots/readme/3-how-it-talks.png)

## What is in this repo

| Path | What it is |
|---|---|
| `arduino/smart_hat_8way/smart_hat_8way.ino` | the hat's program (the server) |
| `arduino/smart_hat_8way/arduino_secrets.h` | the hotspot's name and password (`CHANGE_ME` until you fill them in) |
| `client/index.html` | the web page (the client), built and ready to open |
| `pcb/` | the PCB design (concept); the page's 3D board and its links read `pcb/exports/`, so keep this folder beside `client/` |
| `client/source/` | the page's source; only needed to change the page |
| `matlab/smart_hat_matlab.m` | the MATLAB program: USB cable, or Wi-Fi |
| `HOW_TO_RUN.txt` | the full step-by-step guide |

## The hat's API

The hat answers four addresses on port 80. All are `GET`, every answer is JSON, and CORS is open
(`Access-Control-Allow-Origin: *`), so a page opened from a file can call it.

| Address | What it does |
|---|---|
| `/data` | everything the hat knows right now (the page asks about 5 times a second) |
| `/test?m=1` … `/test?m=8` | buzz one motor for 0.5 s; `/test?m=all` replays the start-up pulse M1 to M8 |
| `/settings?alert=100` | set the alert distance, 30 to 200 cm |
| `/pause?on=1` | stop every motor while the sensors keep measuring; `on=0` starts them again |

The hat turns the motors back on by itself 10 s after the page stops asking, so a closed laptop never leaves the
wearer without warnings.

One answer from `/data` (`null` means the sensor sees nothing within 2 m):

```json
{"dist_cm":[85,null,42,null,null,null,null,null],
 "sensor_ok":[1,1,1,1,1,1,1,1],
 "motor":[1,0,1,0,0,0,0,0],
 "strength":[65,0,30,0,0,0,0,0],
 "alert_cm":100, "paused":0, "uptime_s":42, "loop_ms":162}
```

The lists of eight run S1 to S8 (sensors) or M1 to M8 (motors). `motor` is 0 off, 1 buzzing, 2 a test buzz;
`strength` is how hard each motor buzzes, in %.

## Wiring

Parts: Arduino UNO R4 WiFi, 8 × HC-SR04, PCA9685, 1 × ULN2803, 8 × disc motors (red +, black −), 3 × 100 µF and
1 × 1000 µF capacitors, 4 lever splitters (5-way), one breadboard, jumpers. "5 V" and "GND" below mean the
breadboard's red (+) and blue (−) rails, fed from the UNO's 5V and GND pins.

### Sensors (4 wires each)

Clockwise seen from above, S1 at the forehead. Trig and Echo go straight into the UNO header.

| Sensor | Position on hat | VCC | GND | Trig → UNO | Echo → UNO |
|---|---|---|---|---|---|
| S1 | Front | splitter 5V-A | splitter GND-A | D2 | D3 |
| S2 | Front-Right | splitter 5V-A | splitter GND-A | D4 | D5 |
| S3 | Right | splitter 5V-A | splitter GND-A | D6 | D7 |
| S4 | Back-Right | splitter 5V-A | splitter GND-A | D8 | D9 |
| S5 | Back | splitter 5V-B | splitter GND-B | D10 | D11 |
| S6 | Back-Left | splitter 5V-B | splitter GND-B | D13 | D12 |
| S7 | Left | splitter 5V-B | splitter GND-B | A0 | A1 |
| S8 | Front-Left | splitter 5V-B | splitter GND-B | A2 | A3 |

S6 is the one pair the other way round (Trig D13, Echo D12). D13 is also the board's "L" LED, so it flickers
while S6 is read; that is normal.

### PCA9685 (PWM board, 6-pin header)

| PCA9685 pin | To |
|---|---|
| GND | GND |
| OE | GND |
| SCL | UNO SCL |
| SDA | UNO SDA |
| VCC | 5 V |
| V+ and the screw terminal | nothing |

### ULN2803 and the 8 motors

ULN2803 pin 9 → GND, pin 10 (COM) → 5 V. Each motor has 3 wires:

| Motor | PCA9685 channel | → ULN2803 IN | Motor black (−) → ULN2803 OUT | Motor red (+) | Sensor it answers |
|---|---|---|---|---|---|
| M1 | CH0 | IN1 = pin 1 | OUT1 = pin 18 | 5 V | S1 Front |
| M2 | CH1 | IN2 = pin 2 | OUT2 = pin 17 | 5 V | S2 Front-Right |
| M3 | CH2 | IN3 = pin 3 | OUT3 = pin 16 | 5 V | S3 Right |
| M4 | CH3 | IN4 = pin 4 | OUT4 = pin 15 | 5 V | S4 Back-Right |
| M5 | CH4 | IN5 = pin 5 | OUT5 = pin 14 | 5 V | S5 Back |
| M6 | CH5 | IN6 = pin 6 | OUT6 = pin 13 | 5 V | S6 Back-Left |
| M7 | CH6 | IN7 = pin 7 | OUT7 = pin 12 | 5 V | S7 Left |
| M8 | CH7 | IN8 = pin 8 | OUT8 = pin 11 | 5 V | S8 Front-Left |

Motor Mx sits on the headband at the same place as sensor Sx. Power: on a laptop's USB, all 8 motors at full can
draw more than the port gives (the UNO resets). For the final build use a 5 V 2 A power bank with two outputs:
one to the UNO's USB-C, one to the breadboard rails, with the switch in the 5 V wire and all grounds joined.

## Upload the sketch

1. In the Arduino IDE, install **Arduino UNO R4 Boards** (Boards Manager) and **Adafruit PWM Servo Driver
   Library** (Library Manager).
2. Open `arduino/smart_hat_8way/arduino_secrets.h` and replace both `CHANGE_ME` with the hotspot's name and
   password, exactly as the phone shows them. The hotspot must be 2.4 GHz (iPhone: turn on "Maximise
   Compatibility"; Android: AP band 2.4 GHz).
   Or let the page do it: in "The two programs that run the hat", type the name and password and press "Download
   the Arduino folder". You get the sketch folder with `arduino_secrets.h` filled in; nothing is sent anywhere.
3. Open `arduino/smart_hat_8way/smart_hat_8way.ino`, pick **Tools > Board > Arduino UNO R4 WiFi** and its port,
   and press Upload. At power-up the motors pulse once, M1 to M8.
4. Turn on the hotspot and open **Tools > Serial Monitor** at 115200 baud. It prints
   `Wi-Fi: connected. Hat IP address: 172.20.10.x` (an iPhone hotspot); the hat's LED matrix scrolls the same
   address, and the MATLAB window shows it over the USB cable.

`#define USE_WIFI false` at the top of the sketch gives the plain hat with no Wi-Fi. With `true`, the hat still
works if the hotspot is missing or drops: Wi-Fi never stops the sensors or the motors.

## Run the client live

1. Download this repo (Code > Download ZIP) and unzip it on a laptop.
2. Join the laptop to the same hotspot as the hat (iPhone: Settings > Personal Hotspot > turn on "Allow Others to
   Join" and "Maximize Compatibility").
3. Double-click `client/index.html`. No internet, server or install is needed.
4. The page finds the hat by itself: it asks the 13 addresses an iPhone hotspot gives (172.20.10.2 to 172.20.10.14)
   at the same time, puts the one that answers like the hat into "Hat IP" and connects. The dot at the top turns
   green and says "Live". It remembers the address and asks it first next time.
   "Hat not found"? Turn the hat on and press "Find the hat", or type the IP from the LED matrix into "Hat IP" and
   press "Connect to the hat". If the browser asks to allow access to devices on the local network, press Allow,
   then "Find the hat".

Any browser on the hotspot can also call the API directly, for example `http://172.20.10.x/data`.

Not connecting? The hat and the laptop on the same hotspot, 2.4 GHz (Maximize Compatibility), the IP typed
exactly, the hat turned on.

**MATLAB (USB cable):** plug the hat's USB-C cable into the laptop, close the Arduino IDE Serial Monitor (only one
program can use the port), open `matlab/smart_hat_matlab.m` and press Run. It finds the port by itself; if the
laptop has several, set `PORT` at the top (Arduino IDE > Tools > Port shows it). The window shows the radar, a
gauge with the closest obstacle, the table, the controls and the hat's IP for the web page. Closing the window
closes the port. For Wi-Fi instead, set `CONNECTION = "wifi"` and `HAT_IP`. It needs MATLAB R2019b or newer
(`serialport`, `uifigure`) and no toolbox or Support Package.

### The lines on the USB cable

115200 baud, one line of text each way, each ending with `\r\n` (`Serial.println`, MATLAB's `"CR/LF"`):

| Direction | Line | What it is |
|---|---|---|
| hat → MATLAB | `D,85,-1,42,-1,-1,-1,-1,-1,65,0,30,0,0,0,0,0,100,0` | 5 times a second: 8 distances in cm (`-1` = nothing within 2 m), 8 strengths in %, the alert distance, paused 0/1 |
| hat → MATLAB | `IP,172.20.10.2` | every 5 s, once the hat is on Wi-Fi |
| MATLAB → hat | `T1` … `T8`, `TA` | buzz one motor for 0.5 s; `TA` buzzes M1 to M8 in order |
| MATLAB → hat | `A30` … `A200` | set the alert distance in cm |
| MATLAB → hat | `P1`, `P0` | pause on, off |
| hat → MATLAB | `OK,T3` or `ERR,T9: motor must be T1 to T8 or TA` | the answer to each command |

The hat reads a command one character at a time, only what has already arrived (`readStringUntil` would stop the
sensors for up to 1 s). A pause from MATLAB ends by itself after 10 s without a command; while its pause button is
on, MATLAB sends `P1` again every 4 s. The Serial Monitor's table of distances stays on the same cable: MATLAB
reads only lines that start with `D,`, `IP,`, `OK,` or `ERR,`, so people and MATLAB can share it, and the sketch
needs no switch between the two. Together they use about a tenth of the cable's speed.

## Two ways to connect

MATLAB needs no Support Package: the hat prints lines of text with `Serial.println` on the USB cable, and MATLAB
reads them with `serialport` and sends commands with `writeline`. On Wi-Fi the hat runs a small web server for the
web page.

| Step | Where our project does it |
|---|---|
| No Support Package: `serialport` in place of `arduino()` | `smart_hat_matlab.m` section 6: `serialport(PORT, 115200)` |
| The board reads a short command and acts on it | sketch section 11 reads `T1`–`T8`, `TA`, `A30`–`A200`, `P1`, `P0` one character at a time and answers `OK` or `ERR` |
| MATLAB sends a command with `writeline` | every button and the slider in the MATLAB window send one `writeline` |
| A MATLAB window with buttons and live readings | the MATLAB window; it reads with a callback, so it needs no timer |
| The board prints one line of readings with `Serial.println` | the `D,…` line 5 times a second, and `IP,…` every 5 s |
| MATLAB opens the port and reads a line: `pause(2)`, `flush`, `readline`, `split`, `str2double` | the same calls in section 6 and in `onLine` |
| MATLAB reads each line as soon as it arrives: `configureTerminator(s, "CR/LF")` and `configureCallback(s, "terminator", …)` | the same two calls: `onLine` runs for every line, no timer and no loop |
| A window that updates with each new line, with a gauge | one window, updated by that callback, with a gauge for the closest obstacle |
| Close the port: `clear s` or `delete(s)` | closing the window runs `delete(s)` |

**Who is the client, and who is the server?** Over USB the hat is the client and MATLAB the server; over Wi-Fi the
hat is the HTTP server and the web page / MATLAB are clients.

## Change the page

The page is built from `client/source` with Node.js: `npm install`, then `npm run build`. That writes a new
`client/index.html`, with the current sketch and MATLAB program read in from their folders.

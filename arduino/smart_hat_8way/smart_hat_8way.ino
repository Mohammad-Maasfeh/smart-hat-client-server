// =============================================================================
//  smart_hat_8way.ino   -   the Smart Hat
//  Board: Arduino UNO R4 WiFi
//
//  WHAT THE HAT DOES
//  - 8 HC-SR04 ultrasonic sensors sit on the hat, one every 45 degrees.
//    S1 is at the forehead, then S2 to S8 go clockwise (seen from above).
//  - 8 vibration motors sit on the headband. Motor Mx is under sensor Sx.
//    The PCA9685 board makes one PWM signal per motor (channels CH0 to CH7)
//    and the ULN2803 chip switches the motor current.
//  - At start-up the motors buzz once, M1 to M8 in order: "the hat is ready".
//  - Then each sensor drives its own motor: silent when nothing is inside the
//    alert distance, stronger the closer the object, full power at 20 cm.
//
//  TWO WAYS TO TALK TO THE HAT
//  1. The USB cable, for MATLAB.
//     Here the hat is the CLIENT: it sends its readings to MATLAB, the SERVER,
//     which shows them and sends commands back. Plain text, one line each:
//       hat -> MATLAB, 5 times a second, all the readings in one line:
//         D,<8 distances in cm, -1 = nothing within 2 m>,<8 strengths in %>,<alert cm>,<paused 0/1>
//       hat -> MATLAB, every 5 s once the hat is on Wi-Fi:   IP,172.20.10.2
//       MATLAB -> hat, one short command per line:
//         T1 ... T8     buzz that motor for 0.5 s      TA   buzz M1 to M8 in order
//         A30 ... A200  set the alert distance in cm   P1 / P0   pause on / off
//       The hat answers each command with OK,<command> or ERR,<reason>.
//     This part works the same when USE_WIFI is false.
//  2. Wi-Fi, for the web page (only when USE_WIFI is true).
//     Here the hat is the SERVER: it owns the sensors and the motors. It joins
//     the phone hotspot and answers a web page (the CLIENT) with a small HTTP
//     API. Every answer is JSON, and any web page may ask (CORS header "*").
//       GET /data               the 8 distances, the 8 motors, the settings
//       GET /test?m=1 ... 8     buzz that motor for 0.5 s  (m=all: replay the start-up pulse)
//       GET /settings?alert=cm  change the alert distance live (30 to 200 cm)
//       GET /pause?on=1         pause all vibration  (on=0 resumes it)
//
//  SAFETY FIRST
//  The sensors drive the motors in every case. Between two sensor readings
//  the network and the USB cable get one short step at most, they never wait
//  for MATLAB or the web page, and the hat works exactly the same with no
//  Wi-Fi and no cable at all. A pause ends by itself after 10 s of silence
//  from the one who asked for it.
// =============================================================================


// -----------------------------------------------------------------------------
// 1. THE ONE SWITCH
// -----------------------------------------------------------------------------
// true  : the hat + the Wi-Fi server for the web page.
// false : the plain hat, sensors and motors only. The Wi-Fi code is not even
//         built, so this is the safe version if Wi-Fi gives trouble at the demo.
// The hat logic (sections 4 to 8) and the USB cable for MATLAB (section 11)
// are the same code in both cases.
#define USE_WIFI true


// -----------------------------------------------------------------------------
// 2. LIBRARIES
// -----------------------------------------------------------------------------
#include <Wire.h>                     // I2C bus to the PCA9685 (pins SDA and SCL)
#include <Adafruit_PWMServoDriver.h>  // PCA9685 board. Library Manager: "Adafruit PWM Servo Driver Library"

#if USE_WIFI
#include <WiFiS3.h>                   // Wi-Fi of the UNO R4 WiFi (comes with the board package)
#include "Arduino_LED_Matrix.h"       // the 12 x 8 LED matrix on the board (comes with the board package)
#include "arduino_secrets.h"          // the hotspot name and password (edit that file)
#endif


// -----------------------------------------------------------------------------
// 3. PINS  (build sheet v4.2, step 6; motors: step 4)
// -----------------------------------------------------------------------------
// Index 0 is S1 and index 7 is S8. Motor Mx is on PCA9685 channel CH(x-1), so
// one index i means the same sensor, its motor and its PCA9685 channel.
const uint8_t SENSOR_COUNT = 8;
//                                      S1  S2  S3  S4  S5   S6  S7  S8
const uint8_t TRIG_PIN[SENSOR_COUNT] = { 2,  4,  6,  8, 10,  13, A0, A2 };
const uint8_t ECHO_PIN[SENSOR_COUNT] = { 3,  5,  7,  9, 11,  12, A1, A3 };
// (S6 is the one pair the other way round: Trig D13, Echo D12, as wired.)
// D13 is also the board's small "L" LED, so it flickers while S6 is read. That is normal.


// -----------------------------------------------------------------------------
// 4. THE NUMBERS, AND WHY
// -----------------------------------------------------------------------------

// USB cable speed: 115200 baud. Set the Serial Monitor, and MATLAB's serialport(),
// to the same number. (115200 baud carries about 11 500 characters a second; the
// table and the D lines need about 1 200.)
const long SERIAL_BAUD = 115200;

// Alert distance at start-up: 100 cm.
// Why: at walking speed (about 1.4 m per second) 100 cm leaves the wearer about
// 0.7 s, more than twice a normal reaction time (about 0.25 s), to stop or turn.
// The web page can change it live between ALERT_MIN_CM and ALERT_MAX_CM.
const int ALERT_DEFAULT_CM = 100;
const int ALERT_MIN_CM     = 30;   // must stay above FULL_STRENGTH_CM, so the buzz has room to grow
const int ALERT_MAX_CM     = 200;  // we only measure up to MAX_RANGE_CM, so no point going further

// Full strength at 20 cm or closer: the object is almost touching the hat.
const int FULL_STRENGTH_CM = 20;

// The weakest buzz we send, at the edge of the alert distance: 30 %.
// Why: a small disc motor needs about a third of full power before it starts to
// turn. Below that the wearer feels nothing, so the edge of the alert zone
// would be silent. Test it on your own motors: if the weakest buzz is not felt,
// raise this number.
const int MIN_STRENGTH_PERCENT = 30;

// How far we measure: 2 m. Sound travels about 343 m per second, so it needs
// about 58 microseconds to go 1 cm AND come back.
const int  MAX_RANGE_CM = 200;
const long US_PER_CM    = 58;

// Echo timeout: 12 000 microseconds (12 ms) = 2 m there and back (200 x 58 = 11 600, rounded up).
// Why: if no echo has come back by then, nothing is within 2 m. We stop waiting,
// so one missing echo costs at most 12 ms and can never slow the loop down.
const unsigned long ECHO_TIMEOUT_US = 12000;

// After the Trig pulse a working HC-SR04 first sends its 8 sound pulses and then
// raises Echo, within about 0.5 ms. If Echo is still low after 3 ms the sensor is
// not answering (a loose wire or no power), and we move on.
const unsigned long ECHO_START_TIMEOUT_US = 3000;

// The HC-SR04 cannot measure closer than about 2 cm. A shorter echo (often a
// reading of 0) is noise, never "very close", so we ignore it.
const int MIN_VALID_CM = 2;

// Sensors are read ONE AFTER THE OTHER, never two at once, with 20 ms from one
// sensor's sound to the next sensor's.
// Why: a sensor must not hear the sound of its neighbour. In 20 ms sound goes
// 6.9 m, so anything still bouncing around comes from more than 3.4 m away and is
// far too weak to fool the next sensor. One full round of 8 sensors takes about
// 8 x 20 = 160 ms, so every sensor is read about 6 times a second.
const unsigned long SENSOR_GAP_MS = 20;

// A sensor must miss its echo 3 times in a row before we believe nothing is there.
// Why: a soft coat or a slanted wall can swallow one echo. Without this the
// motor would stutter on and off. The safe mistake is to buzz 0.5 s too long,
// never to go silent too early.
const uint8_t MISSES_BEFORE_CLEAR = 3;

// PCA9685 PWM frequency: 1000 Hz.
// Why: fast enough that the motor feels like one smooth buzz instead of separate
// kicks, and well inside what the PCA9685 (24 to 1526 Hz) and the ULN2803 can switch.
const float PWM_FREQ_HZ = 1000;
const uint16_t PWM_MAX = 4095;     // the PCA9685 counts 0 to 4095 in one PWM period (12 bits)

// Start-up pulse: each motor 200 ms on, then 100 ms off, M1 to M8.
// Why: 200 ms is long enough to feel each motor clearly and short enough that
// the whole round takes 8 x 300 = 2.4 s.
const unsigned long PULSE_ON_MS  = 200;
const unsigned long PULSE_GAP_MS = 100;

// A test buzz (from MATLAB or the web page) lasts 0.5 s.
const unsigned long TEST_MS = 500;

// The Serial Monitor shows the 8 distances and strengths 4 times a second.
const unsigned long PRINT_EVERY_MS = 250;

// MATLAB gets one D line every 200 ms, so 5 times a second, as often as the web
// page asks. That is about as often as each sensor is read (6 times a second).
const unsigned long DATA_EVERY_MS = 200;

// Once the hat is on Wi-Fi it repeats its IP line every 5 s, so MATLAB learns it
// even when it was started after the hat.
const unsigned long IP_EVERY_MS = 5000;

// A pause lasts only while the one who asked for it (MATLAB on the cable, or the
// web page on Wi-Fi) keeps talking to the hat. After 10 s of silence the vibration
// comes back by itself, so the wearer is never left without warnings because a
// laptop went to sleep or a cable came out.
const unsigned long PAUSE_NEEDS_CLIENT_MS = 10000;


// -----------------------------------------------------------------------------
// 5. THE HAT'S STATE  (what the hat knows right now)
// -----------------------------------------------------------------------------
Adafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver();   // PCA9685 at its usual address 0x40

int     distanceCm[SENSOR_COUNT];      // last good distance in cm; -1 = nothing within 2 m
uint8_t missCount[SENSOR_COUNT];       // echoes missed in a row
uint8_t noAnswerCount[SENSOR_COUNT];   // turns in a row the sensor did not answer at all
uint8_t strengthPct[SENSOR_COUNT];     // what each motor does now, 0 to 100 %
uint8_t motorMode[SENSOR_COUNT];       // 0 = off, 1 = on (driven by its sensor), 2 = test buzz
uint16_t sentDuty[SENSOR_COUNT];       // last value sent to the PCA9685, so we only send changes

int  alertCm = ALERT_DEFAULT_CM;       // the alert distance in use
bool paused  = false;                  // true = all vibration paused (by MATLAB or the web page)

// Who can pause the hat, and when each one last spoke to it
const uint8_t FROM_USB = 0;            // MATLAB on the USB cable
const uint8_t FROM_WEB = 1;            // the web page (or MATLAB) on Wi-Fi
uint8_t       pausedBy = FROM_USB;     // who asked for the pause now in force
unsigned long lastHeardMs[2];          // [FROM_USB] last USB command, [FROM_WEB] last web request

// Test buzzes from MATLAB or the web page
bool          testOn[SENSOR_COUNT];
unsigned long testStartMs[SENSOR_COUNT];
bool          replayOn = false;        // replaying the start-up pulse (m=all)
unsigned long replayStartMs = 0;

// Timing of the sensor loop
uint8_t       nextSensor    = 0;       // which sensor is read next (0 = S1)
unsigned long lastTriggerMs = 0;       // when the last sensor was read
unsigned long sweepStartMs  = 0;       // when the current round of 8 began
unsigned long loopMs        = 0;       // how long the last full round of 8 took
unsigned long lastPrintMs   = 0;


// -----------------------------------------------------------------------------
// 6. SENSORS
// -----------------------------------------------------------------------------
// Results of one measurement besides a time in microseconds:
const long ECHO_NOTHING   = -1;   // no echo within 2 m: nothing there
const long ECHO_NO_ANSWER = -2;   // Echo never went high: the sensor is not answering
const long ECHO_BUSY      = -3;   // Echo still high from the last sound: skip this turn

// Send one sound from sensor i and time its echo. Returns microseconds, or one
// of the three results above. It never waits longer than about 15 ms.
long measureEchoMicros(uint8_t i) {
  // The Echo line must be low before we start; if it is still high, the last
  // sound of this sensor has not finished, so we skip it this time.
  if (digitalRead(ECHO_PIN[i]) == HIGH) return ECHO_BUSY;

  // A 10 microsecond HIGH pulse on Trig asks the sensor to send its sound.
  digitalWrite(TRIG_PIN[i], LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN[i], HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN[i], LOW);

  // Wait for Echo to go high: the sound has left the sensor.
  unsigned long waitStart = micros();
  while (digitalRead(ECHO_PIN[i]) == LOW) {
    if (micros() - waitStart > ECHO_START_TIMEOUT_US) return ECHO_NO_ANSWER;
  }

  // Echo stays high until the echo comes back: that time is the distance.
  unsigned long echoStart = micros();
  while (digitalRead(ECHO_PIN[i]) == HIGH) {
    if (micros() - echoStart > ECHO_TIMEOUT_US) return ECHO_NOTHING;
  }
  return (long)(micros() - echoStart);
}

// Read sensor i once and update what the hat knows about its distance.
void readSensor(uint8_t i) {
  long us = measureEchoMicros(i);

  // Is the sensor answering at all? (Shown on the web page as a wiring problem.)
  if (us == ECHO_NO_ANSWER || us == ECHO_BUSY) {
    if (noAnswerCount[i] < 255) noAnswerCount[i]++;
  } else {
    noAnswerCount[i] = 0;
  }

  int cm = (us > 0) ? (int)(us / US_PER_CM) : 0;
  if (us > 0 && cm >= MIN_VALID_CM) {
    // A good echo: use it.
    distanceCm[i] = cm;
    missCount[i] = 0;
  } else {
    // No echo, or a reading of 0: ignore it, keep the last distance for now.
    if (missCount[i] < 255) missCount[i]++;
    if (missCount[i] >= MISSES_BEFORE_CLEAR) distanceCm[i] = -1;   // 3 in a row: nothing there
  }
}

bool sensorAnswers(uint8_t i) {
  return noAnswerCount[i] < MISSES_BEFORE_CLEAR;
}


// -----------------------------------------------------------------------------
// 7. MOTORS
// -----------------------------------------------------------------------------
// How strong motor i should buzz for a distance, in percent.
uint8_t strengthFor(int cm) {
  if (cm < 0 || cm > alertCm) return 0;        // nothing inside the alert distance: silent
  if (cm <= FULL_STRENGTH_CM) return 100;      // 20 cm or closer: full power
  // In between: a straight line from MIN_STRENGTH_PERCENT at the alert distance
  // up to 100 % at 20 cm. Example with alert 100 cm: 60 cm gives 30 + 70 x 40/80 = 65 %.
  long span   = alertCm - FULL_STRENGTH_CM;    // 80 cm with the default alert
  long closer = alertCm - cm;                  // how far inside the alert zone it is
  return MIN_STRENGTH_PERCENT + (100 - MIN_STRENGTH_PERCENT) * closer / span;
}

// Send a strength to motor i through the PCA9685 (only when it changed).
void setMotor(uint8_t i, uint8_t percent) {
  uint16_t duty = (uint32_t)percent * PWM_MAX / 100;
  if (duty == sentDuty[i]) return;   // no change: no I2C traffic
  pwm.setPin(i, duty);               // setPin also handles fully on (4095) and fully off (0)
  sentDuty[i] = duty;
}

// Is motor i inside its slot of the start-up pulse, `elapsed` ms after the pulse began?
bool inPulseSlot(uint8_t i, unsigned long elapsed) {
  unsigned long slotStart = (unsigned long)i * (PULSE_ON_MS + PULSE_GAP_MS);
  return elapsed >= slotStart && elapsed - slotStart < PULSE_ON_MS;
}

bool testActive(uint8_t i, unsigned long now) {
  if (testOn[i] && now - testStartMs[i] < TEST_MS) return true;
  if (replayOn && inPulseSlot(i, now - replayStartMs)) return true;
  return false;
}

// Decide every motor from its sensor (or a test, or the pause) and send it.
void updateMotors() {
  unsigned long now = millis();
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) {
    if (testOn[i] && now - testStartMs[i] >= TEST_MS) testOn[i] = false;   // test over
    uint8_t percent;
    if (testActive(i, now)) {
      percent = 100;                 // a test (MATLAB or web page) buzzes even while paused
      motorMode[i] = 2;
    } else if (paused) {
      percent = 0;
      motorMode[i] = 0;
    } else {
      percent = strengthFor(distanceCm[i]);
      motorMode[i] = (percent > 0) ? 1 : 0;
    }
    strengthPct[i] = percent;
    setMotor(i, percent);
  }
  // The replay of the start-up pulse ends after the last motor's slot.
  if (replayOn && now - replayStartMs >= SENSOR_COUNT * (PULSE_ON_MS + PULSE_GAP_MS)) replayOn = false;
}

// At power-up: M1 to M8 buzz once in order, then the hat is ready.
// (This one may use delay(): the sensors have not started yet.)
void startupPulse() {
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) {
    setMotor(i, 100);
    delay(PULSE_ON_MS);
    setMotor(i, 0);
    delay(PULSE_GAP_MS);
  }
}

void startTest(uint8_t i) {
  testOn[i] = true;
  testStartMs[i] = millis();
}

void startReplay() {
  replayOn = true;
  replayStartMs = millis();
}


// -----------------------------------------------------------------------------
// 8. ONE STEP OF THE HAT  (called on every turn of loop())
// -----------------------------------------------------------------------------
// End a pause whose owner went quiet. If 20 ms have passed, read the next sensor.
// Then update all 8 motors.
void hatStep() {
  unsigned long now = millis();

  // A pause only lasts while the one who asked for it keeps talking (PAUSE_NEEDS_CLIENT_MS).
  if (paused && now - lastHeardMs[pausedBy] > PAUSE_NEEDS_CLIENT_MS) {
    paused = false;
    Serial.println(pausedBy == FROM_USB ? "No command from MATLAB for 10 s: vibration resumed by itself."
                                        : "No web page for 10 s: vibration resumed by itself.");
  }

  if (now - lastTriggerMs >= SENSOR_GAP_MS) {
    lastTriggerMs = now;
    readSensor(nextSensor);
    nextSensor++;
    if (nextSensor == SENSOR_COUNT) {          // one full round of 8 is done
      nextSensor = 0;
      loopMs = now - sweepStartMs;
      sweepStartMs = now;
    }
  }
  updateMotors();
}


// -----------------------------------------------------------------------------
// 9. SERIAL MONITOR  (test the hat with no web page)
// -----------------------------------------------------------------------------
// One line 4 times a second, for example:
// S1  85cm  65% | S2 ---cm   0% | ... | loop 162 ms | alert 100 cm
// MATLAB skips these lines: it only reads lines that start with "D,", "IP,",
// "OK," or "ERR," (section 11), so people and MATLAB can share the one cable.
void printStep() {
  unsigned long now = millis();
  if (now - lastPrintMs < PRINT_EVERY_MS) return;
  lastPrintMs = now;

  char line[220];
  int n = 0;
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) {
    char dist[6];
    if (!sensorAnswers(i))      snprintf(dist, sizeof dist, "err");   // wiring problem
    else if (distanceCm[i] < 0) snprintf(dist, sizeof dist, "---");   // nothing within 2 m
    else                        snprintf(dist, sizeof dist, "%3d", distanceCm[i]);
    n += snprintf(line + n, sizeof line - n, "S%d %scm %3d%% | ", i + 1, dist, strengthPct[i]);
  }
  snprintf(line + n, sizeof line - n, "loop %lu ms | alert %d cm%s",
           loopMs, alertCm, paused ? " | PAUSED" : "");
  Serial.println(line);
}


// =============================================================================
// 10. THE WI-FI SERVER  (only built when USE_WIFI is true)
// =============================================================================
#if USE_WIFI

WiFiServer server(80);        // port 80: the normal port for http://
WiFiClient client;            // the web page we are answering now (one at a time)
ArduinoLEDMatrix matrix;      // the LED matrix on the board

// --- Network numbers, and why --------------------------------------------------
// How often we ask the Wi-Fi chip whether we are still connected: once a second
// is quick enough to notice a lost hotspot and costs almost nothing.
const unsigned long STATUS_EVERY_MS = 1000;
// If joining the hotspot has not worked after 15 s, ask again (the phone may
// have turned its hotspot on later than the hat).
const unsigned long REJOIN_EVERY_MS = 15000;
// A web page gets 300 ms to send its request. A slow page is dropped, so it can
// never hold the hat up.
const unsigned long CLIENT_TIMEOUT_MS = 300;
// (A pause from the web page ends after 10 s without a request: PAUSE_NEEDS_CLIENT_MS, section 4.)
// The Wi-Fi chip on the UNO R4 is a second processor (an ESP32-S3) that answers
// commands over a serial line. If it ever hangs, the library would wait 10 s for
// an answer; we wait 1 s at most, so even then the motors pause for 1 s only.
const unsigned long MODEM_TIMEOUT_MS = 1000;
// The IP address scrolls on the LED matrix, one column every 90 ms.
const unsigned long SCROLL_EVERY_MS = 90;

// --- Network state ---------------------------------------------------------------
enum NetState { NET_OFF, NET_JOINING, NET_ONLINE };
NetState netState = NET_OFF;

// What we are doing with the current web page, one small step per loop() turn
enum ClientStep { NO_CLIENT, READING, SENDING, CLOSING };
ClientStep clientStep = NO_CLIENT;

unsigned long joinStartMs   = 0;
unsigned long lastStatusMs  = 0;
unsigned long clientStartMs = 0;

char    requestLine[96];           // "GET /data HTTP/1.1"
uint8_t requestLen = 0;
bool    lineDone   = false;
uint8_t endCount   = 0;            // counts the "\r\n\r\n" that ends the request
char    ipText[16] = "";           // "172.20.10.2"

static char body[420];             // the JSON answer
static char reply[700];            // the whole HTTP answer: headers + JSON
int  replyLen = 0;

// Start joining the hotspot. With WiFi.setTimeout(0) this only sends the request
// to the Wi-Fi chip and returns at once; we check the result later.
void startJoin() {
  WiFi.begin(SECRET_SSID, SECRET_PASS);
  joinStartMs = millis();
  netState = NET_JOINING;
  Serial.print("Wi-Fi: joining \"");
  Serial.print(SECRET_SSID);
  Serial.println("\" ...");
}

// Build the JSON answer with everything the hat knows.
// Example: {"dist_cm":[85,null,...],"sensor_ok":[1,1,...],"motor":[1,0,...],
//           "strength":[65,0,...],"alert_cm":100,"paused":0,"uptime_s":42,"loop_ms":162}
// dist_cm null = nothing within 2 m. motor: 0 off, 1 on, 2 test buzz. strength in %.
void buildStateJson() {
  int n = snprintf(body, sizeof body, "{\"dist_cm\":[");
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) {
    if (distanceCm[i] < 0) n += snprintf(body + n, sizeof body - n, "%snull", i ? "," : "");
    else                   n += snprintf(body + n, sizeof body - n, "%s%d", i ? "," : "", distanceCm[i]);
  }
  n += snprintf(body + n, sizeof body - n, "],\"sensor_ok\":[");
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) n += snprintf(body + n, sizeof body - n, "%s%d", i ? "," : "", sensorAnswers(i) ? 1 : 0);
  n += snprintf(body + n, sizeof body - n, "],\"motor\":[");
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) n += snprintf(body + n, sizeof body - n, "%s%d", i ? "," : "", motorMode[i]);
  n += snprintf(body + n, sizeof body - n, "],\"strength\":[");
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) n += snprintf(body + n, sizeof body - n, "%s%d", i ? "," : "", strengthPct[i]);
  snprintf(body + n, sizeof body - n, "],\"alert_cm\":%d,\"paused\":%d,\"uptime_s\":%lu,\"loop_ms\":%lu}",
           alertCm, paused ? 1 : 0, millis() / 1000, loopMs);
}

// Put the HTTP headers and the body together in `reply`.
// "Access-Control-Allow-Origin: *" (CORS) lets a page opened from a file ask the hat.
void buildReply(const char* status, const char* type, const char* text) {
  replyLen = snprintf(reply, sizeof reply,
    "HTTP/1.1 %s\r\n"
    "Content-Type: %s\r\n"
    "Access-Control-Allow-Origin: *\r\n"
    "Cache-Control: no-store\r\n"
    "Connection: close\r\n"
    "Content-Length: %d\r\n"
    "\r\n"
    "%s",
    status, type, (int)strlen(text), text);
  if (replyLen >= (int)sizeof reply) replyLen = sizeof reply - 1;
}

// Find "key=value" in a query such as "m=3&x=1". Copies the value, returns true if found.
bool getParam(const char* query, const char* key, char* value, size_t size) {
  size_t keyLen = strlen(key);
  const char* p = query;
  while (p && *p) {
    if (strncmp(p, key, keyLen) == 0 && p[keyLen] == '=') {
      p += keyLen + 1;
      size_t k = 0;
      while (*p && *p != '&' && k < size - 1) value[k++] = *p++;
      value[k] = '\0';
      return true;
    }
    p = strchr(p, '&');
    if (p) p++;
  }
  return false;
}

// Read the request line ("GET /test?m=3 HTTP/1.1"), do what it asks, prepare the answer.
void handleRequest() {
  // Split "METHOD PATH?QUERY VERSION"
  char method[8] = "", target[80] = "";
  sscanf(requestLine, "%7s %79s", method, target);
  char* query = strchr(target, '?');
  if (query) *query++ = '\0'; else query = (char*)"";
  const char* path = target;
  lastHeardMs[FROM_WEB] = millis();   // the web page is still there (it asks 5 times a second)

  // A browser may first ask "may I?" with OPTIONS (a CORS preflight). We say yes.
  if (strcmp(method, "OPTIONS") == 0) {
    replyLen = snprintf(reply, sizeof reply,
      "HTTP/1.1 204 No Content\r\n"
      "Access-Control-Allow-Origin: *\r\n"
      "Access-Control-Allow-Methods: GET, OPTIONS\r\n"
      "Access-Control-Allow-Headers: *\r\n"
      "Access-Control-Allow-Private-Network: true\r\n"
      "Access-Control-Max-Age: 600\r\n"
      "Connection: close\r\n\r\n");
    return;
  }
  if (strcmp(method, "GET") != 0) {
    buildReply("405 Method Not Allowed", "application/json", "{\"error\":\"use GET\"}");
    return;
  }

  char value[8];
  if (strcmp(path, "/data") == 0) {
    // nothing to change: just answer with the state
  } else if (strcmp(path, "/test") == 0) {
    if (!getParam(query, "m", value, sizeof value)) {
      buildReply("400 Bad Request", "application/json", "{\"error\":\"use /test?m=1 to 8, or m=all\"}");
      return;
    }
    if (strcmp(value, "all") == 0) {
      startReplay();
    } else {
      int m = atoi(value);
      if (m < 1 || m > SENSOR_COUNT) {
        buildReply("400 Bad Request", "application/json", "{\"error\":\"m must be 1 to 8, or all\"}");
        return;
      }
      startTest(m - 1);
    }
  } else if (strcmp(path, "/settings") == 0) {
    if (!getParam(query, "alert", value, sizeof value)) {
      buildReply("400 Bad Request", "application/json", "{\"error\":\"use /settings?alert=30 to 200\"}");
      return;
    }
    alertCm = constrain(atoi(value), ALERT_MIN_CM, ALERT_MAX_CM);
  } else if (strcmp(path, "/pause") == 0) {
    if (!getParam(query, "on", value, sizeof value) || (value[0] != '0' && value[0] != '1')) {
      buildReply("400 Bad Request", "application/json", "{\"error\":\"use /pause?on=1 or on=0\"}");
      return;
    }
    paused = (value[0] == '1');
    if (paused) pausedBy = FROM_WEB;    // it lasts while the web page keeps asking
    Serial.println(paused ? "Web page: vibration PAUSED" : "Web page: vibration resumed");
  } else if (strcmp(path, "/") == 0) {
    buildReply("200 OK", "text/plain",
      "Smart Hat server. Try /data, /test?m=1, /settings?alert=100, /pause?on=0\n");
    return;
  } else {
    buildReply("404 Not Found", "application/json", "{\"error\":\"unknown path\"}");
    return;
  }

  // Every command answers with the new state, so the page sees the change at once.
  updateMotors();          // a new test, alert or pause takes effect before we answer
  buildStateJson();
  buildReply("200 OK", "application/json", body);
}

// --- LED matrix: show the IP address --------------------------------------------
// A 3 x 5 pixel font for the digits 0 to 9. Each digit is 5 rows of 3 pixels
// (binary 111 = all three pixels of that row on).
const uint8_t DIGIT_ROWS[10][5] = {
  {0b111, 0b101, 0b101, 0b101, 0b111},  // 0
  {0b010, 0b110, 0b010, 0b010, 0b111},  // 1
  {0b111, 0b001, 0b111, 0b100, 0b111},  // 2
  {0b111, 0b001, 0b111, 0b001, 0b111},  // 3
  {0b101, 0b101, 0b111, 0b001, 0b001},  // 4
  {0b111, 0b100, 0b111, 0b001, 0b111},  // 5
  {0b111, 0b100, 0b111, 0b101, 0b111},  // 6
  {0b111, 0b001, 0b001, 0b001, 0b001},  // 7
  {0b111, 0b101, 0b111, 0b101, 0b111},  // 8
  {0b111, 0b101, 0b111, 0b001, 0b111},  // 9
};
uint8_t textColumns[80];     // the IP drawn as columns of 5 pixels (bit 0 = top row)
int     textWidth   = 0;     // how many columns that is
int     scrollPos   = 0;
unsigned long lastScrollMs = 0;
uint8_t frame[8][12];        // the 8 rows x 12 columns we send to the matrix

// Turn the IP text into pixel columns, once, when we get the address.
void prepareScrollText(const char* text) {
  textWidth = 0;
  for (const char* c = text; *c && textWidth < 74; c++) {
    if (*c >= '0' && *c <= '9') {
      const uint8_t* rows = DIGIT_ROWS[*c - '0'];
      for (int col = 0; col < 3; col++) {
        uint8_t bits = 0;
        for (int r = 0; r < 5; r++) if (rows[r] & (0b100 >> col)) bits |= (1 << r);
        textColumns[textWidth++] = bits;
      }
    } else if (*c == '.') {
      textColumns[textWidth++] = 0b10000;   // one pixel on the bottom row
    }
    textColumns[textWidth++] = 0;           // one empty column between characters
  }
  scrollPos = 0;
}

void matrixStep() {
  unsigned long now = millis();
  if (now - lastScrollMs < SCROLL_EVERY_MS) return;
  lastScrollMs = now;
  memset(frame, 0, sizeof frame);

  if (netState == NET_ONLINE && textWidth > 0) {
    // The text enters from the right, crosses the 12 columns and leaves on the left.
    for (int x = 0; x < 12; x++) {
      int col = scrollPos + x - 12;
      uint8_t bits = (col >= 0 && col < textWidth) ? textColumns[col] : 0;
      for (int r = 0; r < 5; r++) frame[r + 1][x] = (bits >> r) & 1;   // rows 1 to 5 of 8
    }
    scrollPos++;
    if (scrollPos > textWidth + 12) scrollPos = 0;
  } else if (netState == NET_JOINING) {
    // Joining: three dots light up one after another.
    int lit = (now / 300) % 4;
    for (int d = 0; d < lit; d++) frame[4][3 + d * 3] = 1;
  }
  matrix.renderBitmap(frame, 8, 12);
}

// --- One step of the network (called on every turn of loop()) -------------------
// Each call does ONE small thing and returns, so the hat reads its next sensor
// within a few milliseconds. The longest step is sending the answer to the
// Wi-Fi chip (about 30 ms for 350 bytes), and the motors keep their PWM meanwhile.
void netStep() {
  unsigned long now = millis();

  switch (netState) {
    case NET_OFF:
      return;

    case NET_JOINING:
      if (now - lastStatusMs < STATUS_EVERY_MS) return;
      lastStatusMs = now;
      if (WiFi.status() == WL_CONNECTED) {
        IPAddress ip = WiFi.localIP();
        if (ip[0] == 0) return;              // joined, but the phone has not given us an address yet
        snprintf(ipText, sizeof ipText, "%d.%d.%d.%d", ip[0], ip[1], ip[2], ip[3]);
        server.begin();
        prepareScrollText(ipText);
        netState = NET_ONLINE;
        Serial.println();
        Serial.print("Wi-Fi: connected. Hat IP address: ");
        Serial.println(ipText);
        Serial.println("Type this address into the web page (index.html).");
        Serial.println();
      } else if (now - joinStartMs > REJOIN_EVERY_MS) {
        Serial.println("Wi-Fi: not joined yet, asking again. (The hat keeps working.)");
        startJoin();
      }
      return;

    case NET_ONLINE:
      if (clientStep == NO_CLIENT) {
        // Once a second: are we still on the hotspot?
        if (now - lastStatusMs >= STATUS_EVERY_MS) {
          lastStatusMs = now;
          if (WiFi.status() != WL_CONNECTED) {
            Serial.println("Wi-Fi: lost the hotspot. (The hat keeps working.)");
            startJoin();
            return;
          }
        }
        // Has a web page connected? (one short question to the Wi-Fi chip)
        client = server.available();
        if (client) {
          clientStep = READING;
          clientStartMs = now;
          requestLen = 0;
          lineDone = false;
          endCount = 0;
        }
        return;
      }

      if (clientStep == READING) {
        // Take whatever part of the request has arrived; never wait for the rest.
        int available = client.available();
        while (available-- > 0) {
          int c = client.read();
          if (c < 0) break;
          if (!lineDone) {
            if (c == '\n') { lineDone = true; requestLine[requestLen] = '\0'; }
            else if (c != '\r' && requestLen < sizeof requestLine - 1) requestLine[requestLen++] = (char)c;
          }
          // The request ends with an empty line ("\r\n\r\n"). We read it all, so the
          // connection closes cleanly afterwards.
          endCount = (c == '\r' || c == '\n') ? endCount + 1 : 0;
          if (endCount >= 4) break;
        }
        if (lineDone && endCount >= 4) {
          handleRequest();
          clientStep = SENDING;
        } else if (now - clientStartMs > CLIENT_TIMEOUT_MS) {
          if (lineDone) { handleRequest(); clientStep = SENDING; }   // headers cut short: answer anyway
          else clientStep = CLOSING;                                 // too slow: drop it
        }
        return;
      }

      if (clientStep == SENDING) {
        client.write((const uint8_t*)reply, replyLen);   // one block, one exchange with the Wi-Fi chip
        clientStep = CLOSING;
        return;
      }

      if (clientStep == CLOSING) {
        client.stop();
        clientStep = NO_CLIENT;
        return;
      }
      return;
  }
}

void setupWifi() {
  matrix.begin();
  if (WiFi.status() == WL_NO_MODULE) {
    Serial.println("Wi-Fi: the module does not answer. Running as the plain hat.");
    netState = NET_OFF;
    return;
  }
  modem.timeout(MODEM_TIMEOUT_MS);      // see MODEM_TIMEOUT_MS above
  if (String(WiFi.firmwareVersion()) < WIFI_FIRMWARE_LATEST_VERSION) {
    Serial.println("Wi-Fi: an update of the Wi-Fi firmware is available (IDE: Tools > Firmware Updater).");
  }
  WiFi.setTimeout(0);                   // WiFi.begin() returns at once instead of waiting up to 10 s
  startJoin();
}

#endif  // USE_WIFI


// =============================================================================
// 11. THE USB CABLE: MATLAB  (built in both versions)
// =============================================================================
// The hat prints one line of readings with Serial.println, and MATLAB sends it
// one short command per line. Two choices keep this simple and safe:
// - A command is read one character at a time, only what has already arrived.
//   readStringUntil() waits up to 1 s for the end of the line, and the sensors
//   and the motors would stop for that time.
// - Every line for MATLAB starts with a fixed word and a comma (D, IP, OK, ERR).
//   MATLAB reads only those and skips the rest (the table of section 9 and the
//   Wi-Fi messages), so the Serial Monitor stays readable for people too.

// --- State of the cable ----------------------------------------------------------
char    cmdLine[12];               // the command arriving now, for example "A120"
uint8_t cmdLen     = 0;            // how many of its characters have arrived
bool    cmdTooLong = false;        // more characters came than any command has

unsigned long lastDataMs = 0;      // when the last D line was sent
unsigned long lastIpMs   = 0;      // when the last IP line was sent
bool          ipSent     = false;  // sent since the hat joined the hotspot?

// --- Commands from MATLAB ----------------------------------------------------------
// "120" gives 120. Anything that is not 1 to 3 digits gives -1.
int wholeNumber(const char* s) {
  int len = strlen(s);
  if (len < 1 || len > 3) return -1;
  for (int k = 0; k < len; k++) if (!isdigit((unsigned char)s[k])) return -1;
  return atoi(s);
}

// Do one command and answer it with one line: OK,<command> or ERR,<reason>.
// The reasons have no commas, so MATLAB can split every line at its commas.
void runCommand(const char* cmd, bool tooLong) {
  lastHeardMs[FROM_USB] = millis();     // MATLAB is still there (this keeps its pause alive)
  const char* rest = cmd + 1;           // "T3" gives "3", "A120" gives "120"
  int n = wholeNumber(rest);
  const char* problem = NULL;           // stays NULL when the command is good

  if (tooLong) {
    problem = "command too long";
  } else if (cmd[0] == 'T' && strcmp(rest, "A") == 0) {
    startReplay();                      // TA: M1 to M8 in order, like the start-up pulse
  } else if (cmd[0] == 'T') {
    if (n >= 1 && n <= SENSOR_COUNT) startTest(n - 1);   // T3 buzzes M3 for 0.5 s
    else problem = "motor must be T1 to T8 or TA";
  } else if (cmd[0] == 'A') {
    if (n >= ALERT_MIN_CM && n <= ALERT_MAX_CM) alertCm = n;
    else problem = "alert must be A30 to A200";
  } else if (cmd[0] == 'P' && (strcmp(rest, "1") == 0 || strcmp(rest, "0") == 0)) {
    paused = (rest[0] == '1');
    if (paused) pausedBy = FROM_USB;    // it lasts while MATLAB keeps sending (it repeats P1)
  } else if (cmd[0] == 'P') {
    problem = "pause must be P1 or P0";
  } else {
    problem = "unknown command: use T1 to T8 or TA or A30 to A200 or P1 or P0";
  }

  if (problem) {
    Serial.print("ERR,");
    if (!tooLong) { Serial.print(cmd); Serial.print(": "); }   // "ERR,T9: motor must be ..."
    Serial.println(problem);
  } else {
    updateMotors();                     // the change takes effect before we answer
    Serial.print("OK,");
    Serial.println(cmd);                // "OK,T3"
  }
}

// Take the characters that have already arrived (32 at most per turn, a few
// microseconds) and run a command when its line ends. It never waits.
void readCommands() {
  for (uint8_t k = 0; k < 32 && Serial.available() > 0; k++) {
    char c = (char)Serial.read();
    if (c == '\r' || c == '\n') {
      // MATLAB's writeline() ends a line with "\r\n" (CR/LF). The first one ends
      // the command; the second one ends an empty line, which is skipped.
      if (cmdLen > 0 || cmdTooLong) {
        cmdLine[cmdLen] = '\0';
        runCommand(cmdLine, cmdTooLong);
      }
      cmdLen = 0;
      cmdTooLong = false;
    } else if (c == ' ' || c == '\t') {
      // spaces do not count: "A 120" is "A120"
    } else if (cmdLen < sizeof cmdLine - 1) {
      cmdLine[cmdLen++] = (char)toupper((unsigned char)c);   // "t3" typed in the Serial Monitor works too
    } else {
      cmdTooLong = true;                // keep reading to the end of the line, then answer ERR
    }
  }
}

// --- The D line: the readings, 5 times a second ---------------------------------
// D,<8 distances, -1 = nothing within 2 m>,<8 strengths in %>,<alert cm>,<paused 0/1>
// for example  D,85,-1,42,-1,-1,-1,-1,-1,65,0,30,0,0,0,0,0,100,0
void sendDataLine(unsigned long now) {
  if (now - lastDataMs < DATA_EVERY_MS) return;
  lastDataMs = now;
  char line[96];                        // the longest D line is 71 characters
  int n = snprintf(line, sizeof line, "D");
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) n += snprintf(line + n, sizeof line - n, ",%d", distanceCm[i]);
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) n += snprintf(line + n, sizeof line - n, ",%d", strengthPct[i]);
  snprintf(line + n, sizeof line - n, ",%d,%d", alertCm, paused ? 1 : 0);
  Serial.println(line);                 // println ends it with "\r\n", MATLAB's "CR/LF" terminator
}

// --- The IP line: the address for the web page ----------------------------------
void sendIpLine(unsigned long now) {
#if USE_WIFI
  if (netState != NET_ONLINE) {         // not joined yet, or the hotspot was lost: no address
    ipSent = false;
    return;
  }
  if (ipSent && now - lastIpMs < IP_EVERY_MS) return;
  ipSent = true;                        // the first one goes out as soon as the hat has its address
  lastIpMs = now;
  Serial.print("IP,");
  Serial.println(ipText);               // "IP,172.20.10.2"
#else
  (void)now;                            // no Wi-Fi in this version, so no address to send
#endif
}

// --- One step of the cable (called on every turn of loop()) ----------------------
void usbStep() {
  unsigned long now = millis();
  readCommands();                       // a command from MATLAB, if one has arrived
  sendDataLine(now);                    // the readings, every 200 ms
  sendIpLine(now);                      // the address, every 5 s (Wi-Fi only)
}


// =============================================================================
// 12. SETUP AND LOOP
// =============================================================================
void setup() {
  Serial.begin(SERIAL_BAUD);
  Serial.println();
  Serial.println("Smart Hat (smart_hat_8way) starting.");

  // Sensor pins: Trig is an output (we send the pulse), Echo an input (we time it).
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) {
    pinMode(TRIG_PIN[i], OUTPUT);
    digitalWrite(TRIG_PIN[i], LOW);
    pinMode(ECHO_PIN[i], INPUT);
    distanceCm[i] = -1;
    sentDuty[i] = 0xFFFF;               // "unknown", so the first setMotor() always sends
  }

  // PCA9685: start it, set the PWM frequency, then use fast I2C (400 kHz).
  // At 400 kHz one motor update takes about 0.15 ms instead of 0.6 ms.
  pwm.begin();
  pwm.setOscillatorFrequency(27000000); // the PCA9685's own clock, 27 MHz on these boards
  pwm.setPWMFreq(PWM_FREQ_HZ);
  Wire.setClock(400000);
  for (uint8_t i = 0; i < SENSOR_COUNT; i++) setMotor(i, 0);

#if USE_WIFI
  setupWifi();                          // only sends the join request; joining goes on meanwhile
#endif

  startupPulse();                       // M1 to M8, once
  Serial.println("Hat ready: each sensor now drives its motor.");

  sweepStartMs = millis();
  lastTriggerMs = millis();
  lastHeardMs[FROM_USB] = millis();
  lastHeardMs[FROM_WEB] = millis();
}

void loop() {
  hatStep();      // read the next sensor when its turn has come, update the motors
  usbStep();      // MATLAB on the cable: one command in, the D line out (never waits)
#if USE_WIFI
  netStep();      // one small piece of network work; never waits for the web page
  matrixStep();   // scroll the IP address
#endif
  printStep();    // the table on the Serial Monitor, 4 times a second
}

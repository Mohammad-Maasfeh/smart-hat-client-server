# Checks the shield's netlist against the hat's wiring (build sheet v4.2 + smart_hat_8way pins).
#   kicad-cli sch export netlist --format kicadsexpr -o shield.net smart_hat_shield.kicad_sch
#   python check_netlist.py shield.net
# Prints every check; exits with code 1 if any connection is missing or wrong.
import re
import sys


def parse(text):
    """Tiny S-expression reader: returns nested lists of strings."""
    tokens = re.findall(r'\(|\)|"(?:\\.|[^"\\])*"|[^\s()]+', text)
    stack = [[]]
    for t in tokens:
        if t == '(':
            stack.append([])
        elif t == ')':
            done = stack.pop()
            stack[-1].append(done)
        else:
            stack[-1].append(t[1:-1].replace('\\\\', '\\') if t.startswith('"') else t)
    return stack[0][0]


def find(node, key):
    return [c for c in node if isinstance(c, list) and c and c[0] == key]


tree = parse(open(sys.argv[1], encoding='utf8').read())
pin_net = {}  # (ref, pin) -> net name
for net in find(find(tree, 'nets')[0], 'net'):
    name = find(net, 'name')[0][1].lstrip('/')  # local labels carry the sheet path '/'
    for node in find(net, 'node'):
        pin_net[(find(node, 'ref')[0][1], find(node, 'pin')[0][1])] = name

expect = []  # (ref, pin, net, why)
# UNO R4 header pins (J4: SCL SDA AREF GND D13 D12 D11 D10 D9 D8; J5: D7..D0; J6: power; J7: A0..A5)
uno = {('J4', '1'): 'SCL', ('J4', '2'): 'SDA', ('J4', '4'): 'GND', ('J4', '5'): 'D13', ('J4', '6'): 'D12',
       ('J4', '7'): 'D11', ('J4', '8'): 'D10', ('J4', '9'): 'D9', ('J4', '10'): 'D8',
       ('J5', '1'): 'D7', ('J5', '2'): 'D6', ('J5', '3'): 'D5', ('J5', '4'): 'D4', ('J5', '5'): 'D3', ('J5', '6'): 'D2',
       ('J6', '5'): '5V_UNO', ('J6', '6'): 'GND', ('J6', '7'): 'GND',
       ('J7', '1'): 'A0', ('J7', '2'): 'A1', ('J7', '3'): 'A2', ('J7', '4'): 'A3'}
for (r, p), n in uno.items():
    expect.append((r, p, n, 'UNO header pin'))
# sensors: wiring sheet step 6 (Trig, Echo) -> 470 ohm -> JST pin 2 / 3
sensors = [('D2', 'D3'), ('D4', 'D5'), ('D6', 'D7'), ('D8', 'D9'), ('D10', 'D11'), ('D13', 'D12'), ('A0', 'A1'), ('A2', 'A3')]
for i, (trig, echo) in enumerate(sensors, start=1):
    s = 'S%d' % i
    expect += [('R1%d' % i, '1', trig, s + ' Trig from UNO ' + trig), ('R1%d' % i, '2', s + '_TRIG', s + ' Trig to connector'),
               ('R2%d' % i, '1', echo, s + ' Echo to UNO ' + echo), ('R2%d' % i, '2', s + '_ECHO', s + ' Echo from connector'),
               ('J1%d' % i, '1', '5V_RAIL', s + ' VCC on the 5 V rail'), ('J1%d' % i, '2', s + '_TRIG', s + ' pin 2 Trig'),
               ('J1%d' % i, '3', s + '_ECHO', s + ' pin 3 Echo'), ('J1%d' % i, '4', 'GND', s + ' GND')]
# motors: PCA CHn -> ULN IN(n+1) -> ULN OUT(n+1) (pin 18-n) -> motor black; motor red -> 5 V rail
for i in range(8):
    m = 'M%d' % (i + 1)
    sock, spin = ('J33', str(i + 1)) if i < 4 else ('J34', str(i - 3))
    expect += [(sock, spin, 'PWM%d' % i, 'PCA CH%d socket' % i), ('U1', str(i + 1), 'PWM%d' % i, 'ULN IN%d <- CH%d' % (i + 1, i)),
               ('U1', str(18 - i), m + '_NEG', 'ULN OUT%d (pin %d) -> %s black' % (i + 1, 18 - i, m)),
               ('J2%d' % (i + 1), '2', m + '_NEG', m + ' black (-)'), ('J2%d' % (i + 1), '1', '5V_RAIL', m + ' red (+)')]
expect += [('U1', '9', 'GND', 'ULN pin 9 GND'), ('U1', '10', '5V_RAIL', 'ULN pin 10 COM to 5 V rail')]
# PCA9685 module control header (both ends): 2 VCC, 3 SDA, 4 SCL, 5 OE->GND, 6 GND
for j in ('J31', 'J32'):
    expect += [(j, '2', '5V_UNO', 'PCA VCC (logic) from the UNO 5V pin'), (j, '3', 'SDA', 'PCA SDA'), (j, '4', 'SCL', 'PCA SCL'),
               (j, '5', 'GND', 'PCA OE to GND, as today'), (j, '6', 'GND', 'PCA GND')]
# power path
expect += [('J1', 'A9', 'VIN_RAW', 'USB-C VBUS'), ('J2', '1', 'VIN_RAW', 'terminal +'), ('J2', '2', 'GND', 'terminal -'),
           ('F1', '1', 'VIN_RAW', 'fuse in'), ('F1', '2', 'VIN_F', 'fuse out'), ('Q1', '3', 'VIN_F', 'Q1 drain'),
           ('Q1', '2', 'VIN_P', 'Q1 source'), ('Q2', '2', 'VIN_P', 'Q2 source'), ('Q2', '3', '5V_RAIL', 'Q2 drain = 5 V rail'),
           ('SW1', '2', 'SW_CTRL', 'switch common'), ('SW1', '1', 'GND', 'switch ON side'), ('J3', '1', 'SW_CTRL', 'shell switch'),
           ('J3', '2', 'GND', 'shell switch'), ('R1', '1', 'CC1', 'CC1 5.1k'), ('R2', '1', 'CC2', 'CC2 5.1k')]
for c in ('C2', 'C3', 'C4', 'C6'):
    expect += [(c, '1', '5V_RAIL', c + ' on the rail'), (c, '2', 'GND', c + ' to GND')]

bad = 0
for ref, pin, net, why in expect:
    got = pin_net.get((ref, pin))
    ok = got == net
    bad += not ok
    if not ok:
        print('FAIL %-4s pin %-3s expected %-8s got %-10s (%s)' % (ref, pin, net, got, why))
# the motor rail must never touch the UNO 5 V
if any(n == '5V_RAIL' for (r, p), n in pin_net.items() if (r, p) == ('J6', '5')):
    print('FAIL UNO 5V is on the motor rail'); bad += 1
print('%d checks, %d failed' % (len(expect), bad))
sys.exit(1 if bad else 0)

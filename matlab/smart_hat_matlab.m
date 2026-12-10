%% SMART HAT - THE MATLAB PROGRAM  (smart_hat_matlab.m)
% =========================================================================
% WHAT THIS PROGRAM DOES
%   It shows the hat's 8 sensors live in one window and sends the hat its
%   commands. The window has:
%     - a radar of the 8 sensors, seen from above (S1 at the forehead,
%       then S2 to S8 going clockwise), in the web page's colours:
%         grey-white = nothing inside the alert distance
%         amber      = something inside the alert distance (its motor buzzes)
%         red        = danger: half the alert distance or closer
%     - a gauge for the closest obstacle
%     - the hat's IP address, to type into the web page
%     - a table with each sensor's distance and how hard its motor buzzes
%     - a slider that changes the alert distance on the hat
%     - buttons that buzz the motors and pause the vibration
%
% TWO WAYS TO REACH THE HAT (CONNECTION, in section 1)
%   "usb"  (the default) the USB cable.
%          The hat is the CLIENT: it sends one line of readings over the USB
%          cable 5 times a second. MATLAB is the SERVER: it shows them and
%          sends commands back with writeline(). No Support Package, no timer
%          and no loop: configureCallback() makes MATLAB run onLine() each
%          time a line arrives.
%   "wifi" MATLAB is a CLIENT of the hat's web server, like the web page:
%          it asks the hat about 5 times a second. Write HAT_IP first.
%
% THE LINES ON THE USB CABLE (the same text the Serial Monitor shows)
%   hat -> MATLAB   D,<8 distances in cm, -1 = nothing>,<8 strengths in %>,<alert cm>,<paused 0/1>
%                   IP,172.20.10.2        every 5 s, once the hat is on Wi-Fi
%                   OK,T3  or  ERR,<why>  the answer to each command
%   MATLAB -> hat   T1 ... T8   buzz that motor for 0.5 s    TA  M1 to M8 in order
%                   A30 ... A200  the alert distance in cm   P1 / P0  pause on / off
%   Every other line (the Serial Monitor's table) is skipped.
%
% THE HAT'S 4 WEB ADDRESSES (CONNECTION = "wifi"; each answers with JSON)
%   /data                 everything the hat knows right now
%   /test?m=3             buzz motor M3 for half a second (m=all: M1 to M8)
%   /settings?alert=100   set the alert distance (30 to 200 cm)
%   /pause?on=1           stop all motors (on=0 starts them again)
% =========================================================================

% A second Run first closes the window of the first one. Its own close
% function (closeWindow, section 8) also frees the USB port.
old = findall(groot, 'Type', 'figure', 'Tag', 'SmartHat');
if ~isempty(old), close(old); end
clear;   % start with an empty workspace, so values from an older run cannot mix in


%% 1. SETTINGS YOU CAN CHANGE
CONNECTION   = "usb";          % "usb": the USB cable (no IP needed)   "wifi": the phone hotspot
PORT         = "";             % "" finds the hat's port by itself; or write it, like "COM5" or "/dev/cu.usbmodem1101"
BAUD         = 115200;         % the cable's speed: the same number as SERIAL_BAUD in the sketch
KEEP_PAUSE_S = 4;              % (USB) while MATLAB's pause is on, send P1 again every 4 s:
                               %       the hat ends a pause by itself after 10 s of silence
HAT_IP = '172.20.10.2';        % (Wi-Fi) the hat's address: this window shows it on a USB run
ASK_EVERY_S    = 0.2;          % (Wi-Fi) ask every 0.2 s, so 5 times a second, like the web page
TIMEOUT_S      = 1.5;          % (Wi-Fi) wait at most 1.5 s for one answer (a normal one takes about 0.03 s)
RETRY_S        = 1;            % (Wi-Fi) after a missed answer, wait 1 s before asking again
FAILS_FOR_HELP = 3;            % (Wi-Fi) after 3 missed answers in a row, print what to check


%% 2. THE HAT'S OWN NUMBERS (the same as in smart_hat_8way.ino)
P.SENSOR_COUNT = 8;      % 8 sensors and 8 motors, one pair every 45 degrees round the head
P.MAX_RANGE_CM = 200;    % a sensor sees up to 200 cm (2 m)
P.FULL_CM      = 20;     % at 20 cm or closer a motor buzzes at full strength
P.ALERT_MIN_CM = 30;     % the hat accepts alert distances from 30 cm ...
P.ALERT_MAX_CM = 200;    % ... up to 200 cm
P.names = {'Front', 'Front right', 'Right', 'Back right', ...
           'Back', 'Back left', 'Left', 'Front left'};   % S1 to S8, clockwise seen from above


%% 3. COLOURS AND SIZES FOR THE DRAWING
% A colour is [red green blue], each from 0 to 1. They are the web page's colours.
P.col.ground = [0.067 0.067 0.067];   % background #111111, almost black
P.col.panel  = [0.110 0.110 0.110];   % table background #1c1c1c, a little lighter
P.col.ink    = [0.949 0.949 0.949];   % text #f2f2f2, almost white
P.col.clear  = [0.875 0.902 0.918];   % #dfe6ea grey-white: nothing inside the alert distance
P.col.near   = [0.949 0.702 0.239];   % #f2b33d amber: inside the alert distance
P.col.danger = [1.000 0.353 0.278];   % #ff5a47 red: danger
P.col.fault  = [0.561 0.561 0.561];   % #8f8f8f grey: the sensor does not answer
P.col.accent = [0.627 0.525 0.447];   % #a08672 bronze: the alert ring and the hat's edge
P.HEAD_R   = 25;    % the hat is drawn as a circle of radius 25 in the middle of the radar
P.HALF_DEG = 18;    % each sensor's beam is drawn 36 degrees wide: 18 to each side of its direction


%% 4. HOW TO CONNECT (the steps are printed in the Command Window)
CONNECTION = lower(string(CONNECTION));
if CONNECTION == "usb"
    steps = ["How to connect: USB cable, MATLAB"
             "1. Plug the hat's USB-C cable into this laptop."
             "2. Close the Arduino IDE Serial Monitor (only one program can use the port)."
             "3. Press Run in MATLAB (done). This program finds the port by itself."
             "4. Live readings appear, with the hat's IP for the web page."];
elseif CONNECTION == "wifi"
    steps = ["How to connect: Wi-Fi, MATLAB asks the hat's web server"
             "1. iPhone: Settings > Personal Hotspot > turn on ""Allow Others to Join"" and ""Maximize Compatibility""."
             "2. Turn the hat on. M1 to M8 buzz once: the hat is ready."
             "3. Join this laptop to the same hotspot."
             "4. Write the hat's IP (like 172.20.10.x) in HAT_IP: a USB run of this program or the Serial Monitor (115200) shows it."
             "5. Press Run."];
else
    error('CONNECTION must be "usb" or "wifi", not "%s".', CONNECTION);
end
fprintf('\n%s\n', steps(1));
fprintf('  %s\n', steps(2:end));     % one line for each step
fprintf('\n');


%% 5. OPEN THE WINDOW (the same window for USB and Wi-Fi)
% Position is [left bottom width height] in pixels: a 1000 x 680 window, 40 px from the screen's corner.
fig = uifigure('Name', 'Smart Hat - MATLAB', 'Position', [40 40 1000 680], ...
    'Color', P.col.ground, 'Tag', 'SmartHat');
% how MATLAB reaches the hat: filled in by section 6 (USB) or 7 (Wi-Fi); the buttons read it from here
fig.UserData = struct('usb', CONNECTION == "usb", 's', [], 'base', "", 'opts', []);
fig.CloseRequestFcn = @(src, event) closeWindow(src);   % closing the window also closes the USB port
ui.fig = fig;
ui.col = P.col;                           % the colours, for the functions of section 8

layout = uigridlayout(fig, [1 2]);        % 1 row, 2 columns: the radar left, the controls right
layout.ColumnWidth = {'1x', 340};         % the radar takes what is left, the controls get 340 px
layout.BackgroundColor = P.col.ground;

% --- 5a. Left column: the radar, and under it the gauge and the hat's IP
left = uigridlayout(layout, [2 1], 'Padding', [0 0 0 0], 'BackgroundColor', P.col.ground);
left.RowHeight = {'1x', 170};             % the radar takes what is left, the strip under it 170 px

ax = uiaxes(left);
ax.Color = P.col.ground;                  % the plot's background
ax.XColor = 'none';                       % no axis lines or numbers: only the drawing
ax.YColor = 'none';
ax.Toolbar.Visible = 'off';               % no zoom or pan buttons over the radar
disableDefaultInteractivity(ax);          % and no zooming with the mouse
hold(ax, 'on');                           % keep every shape we add
axis(ax, 'equal');                        % circles stay round
R = P.HEAD_R + P.MAX_RANGE_CM + 45;       % the radar's edge: the hat, 2 m of range, 45 left for the labels
ax.XLim = [-R R];
ax.YLim = [-R R];
title(ax, 'Connecting ...', 'Color', P.col.ink, 'FontSize', 14, 'Interpreter', 'none');
ui.ax = ax;

t = linspace(0, 2*pi, 181);               % 181 points round a circle: one every 2 degrees
for cm = 50:50:200                        % range rings at 50, 100, 150 and 200 cm
    r = P.HEAD_R + cm;
    plot(ax, r * sin(t), r * cos(t), 'Color', [0.24 0.24 0.24]);   % dark grey ring
    % its label sits at 202.5 degrees (back left, between S5 and S6), where no beam label goes
    text(ax, r * sind(202.5), r * cosd(202.5), sprintf('%d cm', cm), ...
        'Color', P.col.fault, 'FontSize', 9, 'HorizontalAlignment', 'center');
end
ui.alertRing = plot(ax, NaN, NaN, '--', 'Color', P.col.accent, 'LineWidth', 1.5);   % drawn with each reading

ui.wedge = gobjects(1, P.SENSOR_COUNT);   % one coloured beam per sensor
ui.label = gobjects(1, P.SENSOR_COUNT);   % one label per sensor, like "S1" over "85 cm"
for i = 1:P.SENSOR_COUNT
    ui.wedge(i) = patch(ax, NaN, NaN, P.col.clear, 'EdgeColor', 'none', 'FaceAlpha', 0.15);
    ui.label(i) = text(ax, 0, 0, '', 'Color', P.col.ink, 'FontSize', 10, 'HorizontalAlignment', 'center');
end
% the hat in the middle: dark grey with a bronze edge, "FRONT" towards S1
fill(ax, P.HEAD_R * sin(t), P.HEAD_R * cos(t), [0.21 0.22 0.24], 'EdgeColor', P.col.accent, 'LineWidth', 1.5);
text(ax, 0, 8, 'FRONT', 'Color', P.col.ink, 'FontSize', 8, 'HorizontalAlignment', 'center');

strip = uigridlayout(left, [1 2], 'Padding', [0 0 0 0], 'BackgroundColor', P.col.ground);
strip.ColumnWidth = {210, '1x'};          % the gauge 210 px wide, the IP box the rest

% the gauge: the closest obstacle, 0 to 200 cm, coloured like the radar
gaugeBox = uigridlayout(strip, [2 1], 'Padding', [0 0 0 0], 'RowSpacing', 2, 'BackgroundColor', P.col.ground);
gaugeBox.RowHeight = {20, '1x'};
ui.closest = uilabel(gaugeBox, 'Text', 'Closest obstacle', 'FontColor', P.col.ink, ...
    'HorizontalAlignment', 'center');
ui.gauge = uigauge(gaugeBox, 'circular', 'Limits', [0 P.MAX_RANGE_CM], 'Value', P.MAX_RANGE_CM, ...
    'MajorTicks', 0:50:200, 'MinorTicks', [], 'BackgroundColor', P.col.panel, 'FontColor', P.col.ink);

% the hat's IP address, for the web page
ipBox = uigridlayout(strip, [4 1], 'RowSpacing', 2, 'BackgroundColor', P.col.panel);
ipBox.RowHeight = {20, 36, 22, '1x'};
uilabel(ipBox, 'Text', 'The hat''s IP address', 'FontColor', P.col.fault);
ui.ip = uilabel(ipBox, 'Text', 'not known yet', 'FontSize', 24, 'FontWeight', 'bold', 'FontColor', P.col.ink);
uilabel(ipBox, 'Text', 'Use this IP in the web page', 'FontColor', P.col.near);
ui.ipHow = uilabel(ipBox, 'Text', ' ', 'FontColor', P.col.fault, 'VerticalAlignment', 'top');

% --- 5b. Right column: the controls, one under the other
side = uigridlayout(layout, [11 1], 'BackgroundColor', P.col.ground);   % 11 rows, 1 column
% row heights in pixels; '1x' gives the table all the height that is left
side.RowHeight = {30, 22, 22, 24, 50, 32, 32, 32, 22, '1x', 22};

ui.status = uilabel(side, 'Text', 'Connecting ...', 'FontSize', 16, 'FontWeight', 'bold', 'FontColor', P.col.ink);
ui.info   = uilabel(side, 'Text', ' ', 'FontColor', P.col.fault);    % how MATLAB reaches the hat
ui.answer = uilabel(side, 'Text', ' ', 'FontColor', P.col.fault);    % the hat's answer to the last command

ui.alertText = uilabel(side, 'Text', 'Alert distance: 100 cm', 'FontColor', P.col.ink);
ui.slider = uislider(side, 'Limits', [P.ALERT_MIN_CM P.ALERT_MAX_CM], 'Value', 100, ...
    'MajorTicks', [30 50 100 150 200], 'MinorTicks', [], 'FontColor', P.col.ink);

% a motor to pick (M1 to M8) and a button that buzzes it, side by side
row = uigridlayout(side, [1 2], 'Padding', [0 0 0 0], 'BackgroundColor', P.col.ground);   % no inner margin
ui.motor = uidropdown(row, 'Items', {'M1','M2','M3','M4','M5','M6','M7','M8'}, 'ItemsData', 1:8);
ui.buzzOne = uibutton(row, 'Text', 'Buzz this motor');
ui.buzzAll = uibutton(side, 'Text', 'Buzz M1 to M8 in order');
% a "state" button stays pressed: pressed = paused (P1), pressed again = vibration back on (P0)
ui.pause = uibutton(side, 'state', 'Text', 'Pause vibration');

uilabel(side, 'Text', 'The sensors, newest reading:', 'FontColor', P.col.fault);
ui.table = uitable(side, 'ColumnName', {'Sensor', 'Distance', 'Motor'}, 'RowName', {}, ...
    'ColumnWidth', {120, 130, 60}, 'BackgroundColor', P.col.panel, 'ForegroundColor', P.col.ink);
uilabel(side, 'Text', 'Close this window to stop.', 'FontColor', P.col.fault);

% --- 5c. What the controls do (each one sends one command: see tellHat in section 8)
% while the slider moves: show the value (rounded to 5 cm, as the web page does); when it is let go: send it
ui.slider.ValueChangingFcn = @(src, event) alertMoving(src, event, ui);
ui.slider.ValueChangedFcn  = @(src, event) alertSet(src, ui);
ui.buzzOne.ButtonPushedFcn = @(src, event) tellHat(ui, "T" + ui.motor.Value);   % T3 buzzes M3
ui.buzzAll.ButtonPushedFcn = @(src, event) tellHat(ui, "TA");
ui.pause.ValueChangedFcn   = @(src, event) pauseSet(ui, src.Value);


%% 6. USB CABLE: FIND THE PORT, THEN LISTEN
if CONNECTION == "usb"
    s = [];                                  % the serial port, once it is open
    if PORT == ""
        free  = serialportlist("available");    % the ports no program is using now
        every = serialportlist("all");          % every port, the busy ones too
        if isscalar(free)
            PORT = free;                        % exactly one: that is the hat
        elseif isempty(free) && ~isempty(every)
            msg = ["No free port. In use now: " + join(every, ", ")
                   "Close the Arduino IDE Serial Monitor first, then press Run again."
                   "Or set PORT at the top of the file (Arduino IDE > Tools > Port shows it)."];
            showProblem(ui, P, msg);
        elseif isempty(free)
            msg = ["No port found. Is the hat's USB-C cable plugged in?"
                   "Set PORT at the top of the file (Arduino IDE > Tools > Port shows it)."];
            showProblem(ui, P, msg);
        else
            msg = ["Several ports found: " + join(free, ", ")
                   "Set PORT at the top of the file (Arduino IDE > Tools > Port shows it)."];
            showProblem(ui, P, msg);
        end
    end
    if PORT ~= ""
        try
            s = serialport(PORT, BAUD);         % open the port at the sketch's speed
        catch err
            msg = ["Could not open " + PORT + "."
                   "Close the Arduino IDE Serial Monitor first, then press Run again."];
            showProblem(ui, P, msg);
            fprintf('(MATLAB said: %s)\n', err.message);
        end
    end
    if ~isempty(s)
        ui.info.Text = "USB " + PORT + " at " + BAUD + " baud";
        ui.ipHow.Text = 'The hat sends it once it is on the hotspot.';
        fprintf('Opened %s. Waiting 2 s for the hat ...\n', PORT);
        pause(2);                               % give the board 2 s (it may restart when the port opens)
        if ~isvalid(fig)                        % the window was closed during those 2 s:
            delete(s);                          % free the port, and stop here
            return;
        end
        flush(s);                               % throw away anything that came before we listened
        % what onLine() remembers between two lines: the IP, and MATLAB's own pause
        s.UserData = struct('ip', "", 'ipTic', [], 'ipOld', false, ...
                            'wantPause', false, 'pauseTic', tic, 'lines', 0);
        configureTerminator(s, "CR/LF");        % a line ends with "\r\n", as Serial.println sends it
        % each line is read as soon as it arrives: MATLAB runs onLine() by itself (no timer, no loop)
        configureCallback(s, "terminator", @(src, event) onLine(src, ui, P, KEEP_PAUSE_S));
        s.ErrorOccurredFcn = @(src, event) cableLost(ui, P, event);   % the cable came out
        link = fig.UserData;
        link.s = s;                             % the buttons send through this port from now on
        fig.UserData = link;
        fprintf('Listening to the hat on %s. Close the window to stop.\n', PORT);
    end
    % No loop here: the program ends, the window stays, and onLine() runs for every line.
end


%% 7. WI-FI: ASK THE HAT 5 TIMES A SECOND (until the window is closed)
if CONNECTION == "wifi"
    base = "http://" + string(HAT_IP);     % every address starts with this, for example "http://172.20.10.2"
    opts = weboptions('Timeout', TIMEOUT_S, 'ContentType', 'json');   % JSON answers become MATLAB structs
    link = fig.UserData;
    link.base = base;                      % the buttons send to this address
    link.opts = opts;
    fig.UserData = link;
    ui.ip.Text = string(HAT_IP);
    ui.ipHow.Text = 'From HAT_IP in this file.';
    fprintf('Asking the hat at %s ...\n', base);

    fails = 0;                                % missed answers in a row
    while isvalid(fig)                        % closing the window deletes it, and ends the loop
        watch = tic;                          % a stopwatch: how long does the hat take to answer?
        try
            j = webread(base + "/data", opts);   % ask: GET /data, the same question the web page asks
        catch err
            fails = fails + 1;
            if ~isvalid(fig), break; end         % the window was closed while we waited
            ui.status.Text = sprintf('No answer (%d in a row)', fails);
            ui.status.FontColor = P.col.danger;
            if fails == FAILS_FOR_HELP
                fprintf('No answer from %s after %d tries (%s).\n', base, fails, err.message);
                fprintf(['Not connecting? Check: the same hotspot on the hat and this laptop; 2.4 GHz\n' ...
                         '(Maximize Compatibility); HAT_IP typed exactly; the hat turned on.\n']);
            end
            pause(RETRY_S);                      % wait 1 s, then ask again
            continue;
        end
        ms = toc(watch) * 1000;                  % seconds to milliseconds
        fails = 0;
        if ~isvalid(fig), break; end
        r = fromJson(j, P);
        r.live = sprintf('Live: answered in %d ms', round(ms));
        ui.info.Text = sprintf('Hat on for %d s. One round of 8 sensors: %d ms', j.uptime_s, j.loop_ms);
        drawHat(r, ui, P);
        pause(ASK_EVERY_S);                      % wait 0.2 s (this also lets the buttons and the slider work)
    end
    fprintf('Window closed: the program stopped.\n');
end


%% 8. THE PROGRAM'S OWN FUNCTIONS (MATLAB runs these when the code above calls them)

function onLine(src, ui, P, keepPauseS)
% MATLAB runs this each time the hat ends a line with "\r\n", as soon as it arrives, with no timer.
% It reads that one line (readline), splits it at its commas (split, str2double), and shows it.
    if ~isvalid(ui.fig)                     % the window is gone: stop listening
        configureCallback(src, "off");
        return;
    end
    try
        line = strtrim(readline(src));      % one line, without its "\r\n"
    catch
        return;                             % half a line (the hat restarting): skip it
    end
    if isempty(line) || ismissing(line) || line == "", return; end
    parts = split(line, ",");               % "D,85,-1,..." gives ["D"; "85"; "-1"; ...]
    st = src.UserData;

    switch parts(1)
        case "D"   % the readings: D, 8 distances, 8 strengths, the alert distance, paused
            v = str2double(parts(2:end));
            if numel(v) ~= 2 * P.SENSOR_COUNT + 2 || any(isnan(v)), return; end   % a broken line
            r.dist     = v(1:8)';               % 8 distances in cm ...
            r.dist(r.dist < 0) = NaN;           % ... -1 means nothing within 2 m
            r.ok       = ones(1, P.SENSOR_COUNT);   % (the D line has no "sensor answers" flag)
            r.strength = v(9:16)';              % how hard each motor buzzes, 0 to 100 %
            r.alert    = v(17);                 % the alert distance in cm
            r.paused   = v(18) == 1;
            st.lines   = st.lines + 1;
            r.live     = sprintf('Live over USB: reading %d', st.lines);
            drawHat(r, ui, P);

            % MATLAB's own pause: the hat ends a pause after 10 s without a command, so send P1 again
            if r.paused && st.wantPause && toc(st.pauseTic) > keepPauseS
                writeline(src, "P1");
                st.pauseTic = tic;
            elseif ~r.paused && st.wantPause && secondsSince(ui.pause.UserData) > 1.5
                st.wantPause = false;           % the web page (or the hat) ended it: follow the hat
            end
            % no IP line for 12 s (it comes every 5 s): the hat may have lost the hotspot
            if st.ip ~= "" && ~st.ipOld && toc(st.ipTic) > 12
                st.ipOld = true;
                ui.ip.FontColor = P.col.fault;
                ui.ipHow.Text = 'No IP line for 12 s: the hat may be off the hotspot.';
            end

        case "IP"  % the hat's address on the hotspot, every 5 s
            if numel(parts) < 2, return; end
            if parts(2) ~= st.ip || st.ipOld
                ui.ip.Text = parts(2);
                ui.ip.FontColor = P.col.ink;
                ui.ipHow.Text = 'Sent by the hat over USB.';
                fprintf('The hat is on Wi-Fi. Its IP: %s (use this IP in the web page)\n', parts(2));
            end
            st.ip = parts(2);
            st.ipTic = tic;
            st.ipOld = false;

        case "OK"  % the hat did the command
            ui.answer.Text = "Hat: " + line;
            ui.answer.FontColor = P.col.fault;

        case "ERR" % the hat did not understand the command
            ui.answer.Text = "Hat: " + line;
            ui.answer.FontColor = P.col.danger;
            fprintf('%s\n', line);

        otherwise
            % the Serial Monitor's table and the messages for people: not for MATLAB
    end
    src.UserData = st;
end

function drawHat(r, ui, P)
% Draw one reading: the 8 beams and their labels, the alert ring, the gauge, the table and the status lines.
% r comes from a D line (USB) or from the JSON of /data (Wi-Fi): r.dist, r.ok, r.strength, r.alert, r.paused, r.live
    dist   = r.dist;
    dist(r.ok == 0) = NaN;                              % a sensor that does not answer sees nothing
    alert  = r.alert;                                   % the alert distance in cm
    danger = max(P.FULL_CM, round(alert / 2));          % danger: half the alert distance, 20 cm at least

    t = linspace(0, 2*pi, 181);                         % 181 points round the alert ring
    set(ui.alertRing, 'XData', (P.HEAD_R + alert) * sin(t), 'YData', (P.HEAD_R + alert) * cos(t));

    rows = cell(P.SENSOR_COUNT, 3);                     % the table: 8 rows, 3 columns
    for i = 1:P.SENSOR_COUNT
        a = (i - 1) * 45;                               % sensor i points (i-1) x 45 degrees clockwise from the front
        if r.ok(i) == 0
            colour = P.col.fault;  reach = P.MAX_RANGE_CM; words = 'no answer'; strong = false;
        elseif isnan(dist(i))
            colour = P.col.clear;  reach = P.MAX_RANGE_CM; words = 'nothing within 2 m'; strong = false;
        elseif dist(i) > alert
            colour = P.col.clear;  reach = dist(i); words = sprintf('%d cm', round(dist(i))); strong = false;
        elseif dist(i) <= danger
            colour = P.col.danger; reach = dist(i); words = sprintf('%d cm', round(dist(i))); strong = true;
        else
            colour = P.col.near;   reach = dist(i); words = sprintf('%d cm', round(dist(i))); strong = true;
        end
        % the beam: from the hat's edge out to the distance, HALF_DEG to each side; 13 points along each curve
        deg = linspace(a - P.HALF_DEG, a + P.HALF_DEG, 13);
        x = [P.HEAD_R * sind(deg), fliplr((P.HEAD_R + reach) * sind(deg))];
        y = [P.HEAD_R * cosd(deg), fliplr((P.HEAD_R + reach) * cosd(deg))];
        set(ui.wedge(i), 'XData', x, 'YData', y, 'FaceColor', colour, 'FaceAlpha', 0.15 + 0.5 * strong);
        % the label, 18 past the beam's end: "S1" over the distance
        set(ui.label(i), 'Position', [(P.HEAD_R + reach + 18) * sind(a), (P.HEAD_R + reach + 18) * cosd(a), 0], ...
            'String', {sprintf('S%d', i), words});
        rows(i, :) = {sprintf('S%d %s', i, P.names{i}), words, sprintf('%d %%', round(r.strength(i)))};
    end
    ui.table.Data = rows;

    % the gauge: the closest obstacle (min skips the NaN of "nothing"), in the radar's colours
    [closest, k] = min(dist);
    if isnan(closest)
        ui.gauge.Value = P.MAX_RANGE_CM;
        ui.closest.Text = 'Closest: nothing within 2 m';
    else
        ui.gauge.Value = min(closest, P.MAX_RANGE_CM);
        ui.closest.Text = sprintf('Closest: %d cm (S%d)', round(closest), k);
    end
    if ~isequal(ui.gauge.UserData, alert)              % the colours change only with the alert distance
        ui.gauge.UserData = alert;
        if alert < P.MAX_RANGE_CM
            ui.gauge.ScaleColors = [P.col.danger; P.col.near; P.col.clear];
            ui.gauge.ScaleColorLimits = [0 danger; danger alert; alert P.MAX_RANGE_CM];
        else
            ui.gauge.ScaleColors = [P.col.danger; P.col.near];
            ui.gauge.ScaleColorLimits = [0 danger; danger alert];
        end
    end

    % the status line and the controls follow the hat (another client may have changed them)
    if r.paused
        ui.status.Text = 'Live: vibration PAUSED';
        ui.status.FontColor = P.col.near;
    else
        ui.status.Text = r.live;
        ui.status.FontColor = P.col.ink;
    end
    if secondsSince(ui.pause.UserData) > 1.5            % unless it was pressed in the last 1.5 s
        ui.pause.Value = r.paused;
    end
    title(ui.ax, sprintf('Alert at %d cm, danger at %d cm', alert, danger), 'Color', P.col.ink, 'Interpreter', 'none');
    % the slider shows the hat's alert distance, unless it was moved in the last 1.5 s
    if secondsSince(ui.slider.UserData) > 1.5
        ui.slider.Value = alert;
        ui.alertText.Text = sprintf('Alert distance: %d cm', alert);
    end
end

function r = fromJson(j, P)
% The JSON of /data (Wi-Fi) in the same form as a D line, so drawHat() can draw both.
    r.dist     = asNumbers(j.dist_cm, P.SENSOR_COUNT);    % 8 distances in cm (NaN = nothing within 2 m)
    r.ok       = asNumbers(j.sensor_ok, P.SENSOR_COUNT);  % 1 = the sensor answers, 0 = it does not
    r.strength = asNumbers(j.strength, P.SENSOR_COUNT);   % how hard each motor buzzes, 0 to 100 %
    r.alert    = double(j.alert_cm);
    r.paused   = logical(j.paused);
end

function tellHat(ui, cmd)
% Send one command to the hat, for example "T3".
% USB:   one line with writeline(); it adds "\r\n", the end of a line for the hat.
% Wi-Fi: the same command as a web address, for example /test?m=3.
    link = ui.fig.UserData;
    if link.usb
        if isempty(link.s) || ~isvalid(link.s)
            ui.answer.Text = "Not connected: " + cmd + " was not sent.";
            ui.answer.FontColor = ui.col.danger;
            return;
        end
        try
            writeline(link.s, cmd);
            ui.answer.Text = "Sent " + cmd + " ...";        % onLine() shows the hat's OK or ERR
            ui.answer.FontColor = ui.col.fault;
        catch err
            ui.answer.Text = "Could not send " + cmd + ".";
            ui.answer.FontColor = ui.col.danger;
            fprintf('Could not send %s: %s\n', cmd, err.message);
        end
    else
        kind = extractBefore(cmd, 2);                     % "T", "A" or "P"
        rest = extractAfter(cmd, 1);                      % "3", "A", "120", "1" ...
        switch kind
            case "T"
                if rest == "A", rest = "all"; end
                path = "/test?m=" + rest;
            case "A"
                path = "/settings?alert=" + rest;
            otherwise
                path = "/pause?on=" + rest;
        end
        try
            webread(link.base + path, link.opts);
            ui.answer.Text = "Hat: OK," + cmd;
            ui.answer.FontColor = ui.col.fault;
        catch err
            ui.answer.Text = "No answer to " + path;
            ui.answer.FontColor = ui.col.danger;
            fprintf('The hat did not answer %s: %s\n', path, err.message);
        end
    end
end

function pauseSet(ui, on)
% The pause button: P1 pauses all vibration, P0 starts it again.
    ui.pause.UserData = tic;                 % the next reading may still show the old state: wait 1.5 s
    link = ui.fig.UserData;
    if link.usb && ~isempty(link.s) && isvalid(link.s)
        st = link.s.UserData;
        st.wantPause = on;                   % onLine() repeats P1 every few seconds while this is on
        st.pauseTic = tic;
        link.s.UserData = st;
    end
    tellHat(ui, "P" + double(on));
end

function alertMoving(src, event, ui)
% While the slider moves: show the value it will send, rounded to 5 cm.
    src.UserData = tic;                      % remember when it moved (drawHat waits 1.5 s)
    ui.alertText.Text = sprintf('Alert distance: %d cm', round(event.Value / 5) * 5);
end

function alertSet(src, ui)
% When the slider is let go: round to 5 cm, keep it between 30 and 200, and send it (A30 to A200).
    v = min(max(round(src.Value / 5) * 5, 30), 200);
    src.Value = v;
    src.UserData = tic;
    ui.alertText.Text = sprintf('Alert distance: %d cm', v);
    tellHat(ui, "A" + v);
end

function showProblem(ui, P, lines)
% Show why there is no connection: over the radar, and in the Command Window.
    ui.status.Text = 'Not connected';
    ui.status.FontColor = P.col.danger;
    title(ui.ax, cellstr(lines), 'Color', P.col.danger, 'FontSize', 12, 'Interpreter', 'none');
    fprintf('%s\n', lines);
end

function cableLost(ui, P, event)
% The serial port stopped working (usually: the cable came out).
    if ~isvalid(ui.fig), return; end
    why = "";
    try
        why = string(event.Message);                   % MATLAB's own words, when it gives them
    catch
    end
    msg = ["The USB connection stopped. " + why
           "Plug the cable in, then press Run again."];
    showProblem(ui, P, msg);
end

function closeWindow(fig)
% Closing the window: end MATLAB's pause at once, stop listening, close the port (delete(s)),
% then close the window itself.
    link = fig.UserData;
    if isstruct(link) && link.usb && ~isempty(link.s) && isvalid(link.s)
        try
            configureCallback(link.s, "off");          % no more onLine() calls
            if link.s.UserData.wantPause
                writeline(link.s, "P0");               % vibration back now, not after 10 s
            end
        catch
            % the cable may be gone already: nothing to tell the hat
        end
        delete(link.s);                                % frees the port for the Serial Monitor
        fprintf('Window closed: the USB port is free again.\n');
    end
    delete(fig);
end

function c = ui.col.danger
% The red of "danger" (the same as P.col.danger), for the functions that have no P.
    c = [1.000 0.353 0.278];
end

function t = secondsSince(started)
% Seconds since tic gave `started`; a very long time if it never started.
    if isempty(started)
        t = Inf;
    else
        t = toc(started);
    end
end

function v = asNumbers(x, n)
% A JSON list arrives as a column of numbers, with NaN where the hat wrote null. Some MATLAB versions give a
% cell array instead (with [] for null): this turns both into one row of n numbers.
    if iscell(x)
        v = nan(1, numel(x));
        for k = 1:numel(x)
            if ~isempty(x{k}), v(k) = double(x{k}); end
        end
    else
        v = double(x(:)');
    end
    if numel(v) < n, v(end+1:n) = NaN; end              % a short or empty list: the rest are "nothing"
end

%% SMART HAT - THE MATLAB PROGRAM  (smart_hat_matlab.m)
% =========================================================================
% WHAT THIS PROGRAM DOES
%   The hat (an Arduino UNO R4 WiFi running smart_hat_8way.ino) is a small
%   web server. This MATLAB program is a CLIENT, like the web page: it asks
%   the hat for its readings about 5 times a second and shows them in a
%   window:
%     - a radar of the 8 sensors, seen from above (S1 at the forehead,
%       then S2 to S8 going clockwise), in the web page's colours:
%         grey-white = nothing inside the alert distance
%         amber      = something inside the alert distance (its motor buzzes)
%         red        = danger: half the alert distance or closer
%     - a table with each sensor's distance and how hard its motor buzzes
%     - a slider that changes the alert distance on the hat
%     - buttons that buzz the motors and pause the vibration
%   MATLAB does not change the hat's program: it only uses the hat's 4 web
%   addresses (its "API"), the same ones the web page uses.
%
% HOW TO RUN IT
%   1. Upload smart_hat_8way to the hat, with your hotspot's name and
%      password in arduino_secrets.h.
%   2. Turn on the phone hotspot (it must be 2.4 GHz) and join it from this
%      laptop.
%   3. Read the hat's IP on the Serial Monitor (115200 baud) or on the
%      hat's LED matrix, and write it in HAT_IP below.
%   4. Press Run. Close the window to stop.
%
% THE HAT'S 4 ADDRESSES (each one answers with JSON text)
%   /data                 everything the hat knows right now
%   /test?m=3             buzz motor M3 for half a second (m=all: M1 to M8)
%   /settings?alert=100   set the alert distance (30 to 200 cm)
%   /pause?on=1           stop all motors (on=0 starts them again)
%
% One answer looks like this (null = the sensor sees nothing within 2 m):
%   {"dist_cm":[85,null,42,...], "sensor_ok":[1,1,1,...], "motor":[1,0,1,...],
%    "strength":[65,0,30,...], "alert_cm":100, "paused":0, "uptime_s":42,
%    "loop_ms":162}
% =========================================================================

clear;   % start with an empty workspace, so values from an older run cannot mix in


%% 1. SETTINGS YOU CAN CHANGE
HAT_IP         = '192.168.43.17';  % the hat's address, as the Serial Monitor prints it
ASK_EVERY_S    = 0.2;              % ask every 0.2 s, so 5 times a second, like the web page
TIMEOUT_S      = 1.5;              % wait at most 1.5 s for one answer (a normal one takes about 0.03 s)
RETRY_S        = 1;                % after a missed answer, wait 1 s before asking again
FAILS_FOR_HELP = 3;                % after 3 missed answers in a row, print what to check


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


%% 4. FIRST CONTACT: IS THE HAT THERE?
base = "http://" + string(HAT_IP);    % every address starts with this, for example "http://192.168.43.17"
opts = weboptions('Timeout', TIMEOUT_S, 'ContentType', 'json');   % JSON answers become MATLAB structs
fprintf('Asking the hat at %s ...\n', base);
try
    first = webread(base + "/data", opts);   % GET /data, the same question the web page asks
    fprintf('The hat answered. It has been on for %d s.\n', first.uptime_s);
catch err
    fprintf('No answer yet (%s).\nThe window opens anyway and keeps asking every %g s.\n', err.message, RETRY_S);
end


%% 5. OPEN THE WINDOW
% Position is [left bottom width height] in pixels: a 960 x 600 window, 80 px from the screen's corner.
fig = uifigure('Name', 'Smart Hat - MATLAB', 'Position', [80 80 960 600], 'Color', P.col.ground);
layout = uigridlayout(fig, [1 2]);        % 1 row, 2 columns: the radar left, the controls right
layout.ColumnWidth = {'1x', 340};         % the radar takes what is left, the controls get 340 px
layout.BackgroundColor = P.col.ground;

% --- 5a. The radar (left column)
ax = uiaxes(layout);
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
title(ax, 'Connecting ...', 'Color', P.col.ink, 'FontSize', 14);

t = linspace(0, 2*pi, 181);               % 181 points round a circle: one every 2 degrees
for cm = 50:50:200                        % range rings at 50, 100, 150 and 200 cm
    r = P.HEAD_R + cm;
    plot(ax, r * sin(t), r * cos(t), 'Color', [0.24 0.24 0.24]);   % dark grey ring
    % its label sits at 202.5 degrees (back left, between S5 and S6), where no beam label goes
    text(ax, r * sind(202.5), r * cosd(202.5), sprintf('%d cm', cm), ...
        'Color', P.col.fault, 'FontSize', 9, 'HorizontalAlignment', 'center');
end
ui.alertRing = plot(ax, NaN, NaN, '--', 'Color', P.col.accent, 'LineWidth', 1.5);   % drawn with each answer

ui.wedge = gobjects(1, P.SENSOR_COUNT);   % one coloured beam per sensor
ui.label = gobjects(1, P.SENSOR_COUNT);   % one label per sensor, like "S1" over "85 cm"
for i = 1:P.SENSOR_COUNT
    ui.wedge(i) = patch(ax, NaN, NaN, P.col.clear, 'EdgeColor', 'none', 'FaceAlpha', 0.15);
    ui.label(i) = text(ax, 0, 0, '', 'Color', P.col.ink, 'FontSize', 10, 'HorizontalAlignment', 'center');
end
% the hat in the middle: dark grey with a bronze edge, "FRONT" towards S1
fill(ax, P.HEAD_R * sin(t), P.HEAD_R * cos(t), [0.21 0.22 0.24], 'EdgeColor', P.col.accent, 'LineWidth', 1.5);
text(ax, 0, 8, 'FRONT', 'Color', P.col.ink, 'FontSize', 8, 'HorizontalAlignment', 'center');

% --- 5b. The controls (right column), one under the other
side = uigridlayout(layout, [9 1]);       % 9 rows, 1 column
% row heights in pixels; '1x' gives the table all the height that is left
side.RowHeight = {30, 22, 24, 50, 32, 32, 32, '1x', 22};
side.BackgroundColor = P.col.ground;

ui.status = uilabel(side, 'Text', 'Connecting ...', 'FontSize', 16, 'FontWeight', 'bold', 'FontColor', P.col.ink);
ui.info = uilabel(side, 'Text', ' ', 'FontColor', P.col.fault);

ui.alertText = uilabel(side, 'Text', 'Alert distance: 100 cm', 'FontColor', P.col.ink);
ui.slider = uislider(side, 'Limits', [P.ALERT_MIN_CM P.ALERT_MAX_CM], 'Value', 100, ...
    'MajorTicks', [30 50 100 150 200], 'MinorTicks', [], 'FontColor', P.col.ink);
% while the slider moves: show the value (rounded to 5 cm, as the web page does); when it is let go: send it
ui.slider.ValueChangingFcn = @(src, event) alertMoving(src, event, ui.alertText);
ui.slider.ValueChangedFcn  = @(src, event) alertSet(src, base, opts, ui.alertText);

% a motor to pick (M1 to M8) and a button that buzzes it, side by side
row = uigridlayout(side, [1 2], 'Padding', [0 0 0 0], 'BackgroundColor', P.col.ground);   % no inner margin
ui.motor = uidropdown(row, 'Items', {'M1','M2','M3','M4','M5','M6','M7','M8'}, 'ItemsData', 1:8);
uibutton(row, 'Text', 'Buzz this motor', ...
    'ButtonPushedFcn', @(src, event) askHat(base, "/test?m=" + ui.motor.Value, opts));

uibutton(side, 'Text', 'Buzz M1 to M8 in order', ...
    'ButtonPushedFcn', @(src, event) askHat(base, "/test?m=all", opts));
% a "state" button stays pressed: pressed = paused (sends on=1), pressed again = vibration back on (on=0)
ui.pause = uibutton(side, 'state', 'Text', 'Pause vibration', ...
    'ValueChangedFcn', @(src, event) askHat(base, "/pause?on=" + double(src.Value), opts));
uilabel(side, 'Text', 'The sensors, newest answer:', 'FontColor', P.col.fault);

ui.table = uitable(side, 'ColumnName', {'Sensor', 'Distance', 'Motor'}, 'RowName', {}, ...
    'ColumnWidth', {120, 130, 60}, 'BackgroundColor', P.col.panel, 'ForegroundColor', P.col.ink);
uilabel(side, 'Text', 'Close this window to stop.', 'FontColor', P.col.fault);


%% 6. THE LOOP: ASK, DRAW, WAIT, AND AGAIN (until the window is closed)
fails = 0;                                % missed answers in a row
while isvalid(fig)                        % closing the window deletes it, and ends the loop
    watch = tic;                          % a stopwatch: how long does the hat take to answer?
    try
        s = webread(base + "/data", opts);   % ask: GET /data
    catch err
        fails = fails + 1;
        if ~isvalid(fig), break; end         % the window was closed while we waited
        ui.status.Text = sprintf('No answer (%d in a row)', fails);
        ui.status.FontColor = P.col.danger;
        if fails == FAILS_FOR_HELP
            fprintf('No answer from %s after %d tries (%s).\n', base, fails, err.message);
            fprintf(['Check that: this laptop is on the same hotspot as the hat; HAT_IP is the\n' ...
                     'address on the Serial Monitor; the hotspot is 2.4 GHz; the hat is on.\n']);
        end
        pause(RETRY_S);                      % wait 1 s, then ask again
        continue;
    end
    ms = toc(watch) * 1000;                  % seconds to milliseconds
    fails = 0;
    if ~isvalid(fig), break; end
    drawHat(s, ms, ui, P);
    pause(ASK_EVERY_S);                      % wait 0.2 s (this also lets the buttons and the slider work)
end
fprintf('Window closed: the program stopped.\n');


%% 7. THE PROGRAM'S OWN FUNCTIONS (MATLAB runs these when the code above calls them)

function drawHat(s, ms, ui, P)
% Draw one answer from the hat: the 8 beams and their labels, the alert ring, the table and the status lines.
    dist     = asNumbers(s.dist_cm, P.SENSOR_COUNT);    % 8 distances in cm (NaN = nothing within 2 m)
    ok       = asNumbers(s.sensor_ok, P.SENSOR_COUNT);  % 1 = the sensor answers, 0 = it does not
    strength = asNumbers(s.strength, P.SENSOR_COUNT);   % how hard each motor buzzes, 0 to 100 %
    alert    = s.alert_cm;                              % the alert distance in cm
    danger   = max(P.FULL_CM, round(alert / 2));        % danger: half the alert distance, 20 cm at least

    t = linspace(0, 2*pi, 181);                         % 181 points round the alert ring
    set(ui.alertRing, 'XData', (P.HEAD_R + alert) * sin(t), 'YData', (P.HEAD_R + alert) * cos(t));

    rows = cell(P.SENSOR_COUNT, 3);                     % the table: 8 rows, 3 columns
    for i = 1:P.SENSOR_COUNT
        a = (i - 1) * 45;                               % sensor i points (i-1) x 45 degrees clockwise from the front
        if ok(i) == 0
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
        rows(i, :) = {sprintf('S%d %s', i, P.names{i}), words, sprintf('%d %%', round(strength(i)))};
    end
    ui.table.Data = rows;

    % the status lines and the controls follow the hat (another client may have changed them)
    if s.paused
        ui.status.Text = 'Live: vibration PAUSED';
        ui.status.FontColor = P.col.near;
    else
        ui.status.Text = sprintf('Live: answered in %d ms', round(ms));
        ui.status.FontColor = P.col.ink;
    end
    ui.info.Text = sprintf('Hat on for %d s. One round of 8 sensors: %d ms', s.uptime_s, s.loop_ms);
    ui.pause.Value = logical(s.paused);
    title(ui.alertRing.Parent, sprintf('Alert at %d cm, danger at %d cm', alert, danger), 'Color', P.col.ink);
    % the slider shows the hat's alert distance, unless it was moved in the last 1.5 s
    if isempty(ui.slider.UserData) || toc(ui.slider.UserData) > 1.5
        ui.slider.Value = alert;
        ui.alertText.Text = sprintf('Alert distance: %d cm', alert);
    end
end

function alertMoving(src, event, alertText)
% While the slider moves: show the value it will send, rounded to 5 cm.
    src.UserData = tic;                                 % remember when it moved (drawHat waits 1.5 s)
    alertText.Text = sprintf('Alert distance: %d cm', round(event.Value / 5) * 5);
end

function alertSet(src, base, opts, alertText)
% When the slider is let go: round to 5 cm, keep it between 30 and 200, and send it to the hat.
    v = min(max(round(src.Value / 5) * 5, 30), 200);
    src.Value = v;
    src.UserData = tic;
    alertText.Text = sprintf('Alert distance: %d cm', v);
    askHat(base, "/settings?alert=" + v, opts);
end

function answer = askHat(base, path, opts)
% Send one address to the hat (for example "/test?m=3") and return its answer.
% If the hat does not answer, print why and return [] (the window keeps running).
    try
        answer = webread(base + path, opts);
    catch err
        answer = [];
        fprintf('The hat did not answer %s: %s\n', path, err.message);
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

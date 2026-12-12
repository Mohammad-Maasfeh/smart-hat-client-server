# Smart Hat shield (PCB concept)

> **Design concept: not yet manufactured or tested.**

A shield for our Arduino UNO R4 WiFi. It would take the place of the Perma-Proto board and the loose wires: the
ULN2803A, the PCA9685 module, the bulk capacitors, the plug for the on/off switch on the hat shell, the 5 V and
GND rails, and 8 sensor plugs and 8 motor plugs round the edge in hat order. The R4 keeps running
`arduino/smart_hat_8way` with the same pins. The Raspberry Pi 5 stays beside the board, on a USB cable to the R4.

## What this PCB does

- Replaces our hand-soldered Perma-Proto board and loose wires with one printed board that plugs onto the Arduino UNO R4 WiFi.
- Each sensor (S1 to S8) and each motor (M1 to M8) plugs into its own labelled, keyed socket: no soldering, no wrong order.
- Nothing comes loose when the hat moves on someone's head.
- Smaller and neater inside the hat.
- A broken sensor or motor is swapped in seconds by unplugging it.
- Anyone can build an identical hat from the same file.
- Next to a Raspberry Pi 5 that runs our computer vision, the hat no longer needs a laptop.

![The shield in 3D, seen from the front left](exports/smart_hat_shield_3d_iso.png)

How it works, the power budget, the parts list with prices and what to check: **[design/DESIGN_NOTE.md](design/DESIGN_NOTE.md)**.

## What is in this folder

| Path | What |
|---|---|
| `kicad/` | The KiCad 10 project: `smart_hat_shield.kicad_pro`, `.kicad_sch`, `.kicad_pcb` |
| `exports/smart_hat_shield_schematic.pdf` | The schematic |
| `exports/smart_hat_shield_gerbers.zip` | Gerbers + drill files, ready for a board maker |
| `exports/smart_hat_shield_bom.csv` | Bill of materials with manufacturer part numbers |
| `exports/smart_hat_shield_ibom.html` | Interactive BOM: click a part in the list to see it on the board (open it in a browser) |
| `exports/smart_hat_shield.glb` | 3D model of the board with its parts (any glTF viewer) |
| `exports/smart_hat_shield_3d_*.png` | 3D pictures: top, bottom, three-quarter view |
| `exports/smart_hat_shield_kicad.zip` | The KiCad project and the Gerbers in one download |
| `exports/smart_hat_shield_fit_check_1to1.pdf` | A 1:1 print of the outline, the UNO R4 headers, the mounting holes and the PCA9685 sockets, with the two real boards' outlines: print it at 100 % and lay our R4 and PCA9685 module on it |
| `exports/erc_report.json`, `drc_report.json` | The last electrical and design rule check reports |
| `exports/web/` | Light copies for the web page: a gzip 3D model, the same model as a script (for the page opened from the disk) and its picture |
| `design/DESIGN_NOTE.md` | The design note |
| `scripts/` | Everything that builds the project from scratch (below) |

## Status

| Check | Result |
|---|---|
| ERC (schematic) | 0 errors, 0 warnings |
| Netlist check (`scripts/check_netlist.py`, 159 checks against the pin table) | 159 passed |
| DRC (board) | 0 errors, 0 warnings, 0 unconnected, 0 differences from the schematic |
| Board | 100 × 84 mm, 2 layers, 68 footprints |
| Estimated cost | about $24 per hat in new parts (see the design note) |

## Open it

Install [KiCad 10](https://www.kicad.org/download/) (KiCad 9 cannot open files saved by 10), then open
`kicad/smart_hat_shield.kicad_pro`. The schematic and board open from there.

To order boards, upload `exports/smart_hat_shield_gerbers.zip` to a board maker (2 layers, 1.6 mm). Read
"Check before ordering" in the design note first.

## Rebuild it

The whole project is made by scripts, so a change goes into the scripts and the build runs again:

```bash
bash scripts/build_all.sh            # schematic, checks, board, routing, DRC, exports (about 5 minutes)
bash scripts/build_all.sh sch        # only the schematic and its checks
bash scripts/build_all.sh board      # everything but the schematic
bash scripts/build_all.sh exports    # only the exports, from the saved files
```

| Script | Does |
|---|---|
| `build_schematic.py` | lists the KiCAD-MCP-Server calls that draw the schematic (every part, net label, MPN) |
| `build_board.py` | lists the calls that make the board: outline, placement, rules, net classes, labels, pre-routed tracks, ground pours |
| `mcp_call.mjs` | a small MCP client: starts KiCAD-MCP-Server and runs a list of its tools in order |
| `finish_board.py` | KiCad Python: thermal reliefs, removes duplicate track segments and stitching vias that join only loose copper |
| `check_netlist.py` | checks the netlist against the pin table of `smart_hat_8way` |
| `set_title_block.py` | writes the schematic's title block |
| `web_assets.py` | makes the light 3D model and its picture for the web page |
| `fit_check.py` | KiCad Python: the board stripped to its outline, UNO headers, holes and PCA9685 sockets, plus the R4 and module outlines, for the 1:1 print |
| `build_all.sh` | runs all of the above, then ERC, DRC and the exports, and stops on any error |

Needs: KiCad 10 (kicad-cli and its Python), Node.js 18+, Python 3.11+ with numpy and Pillow, Java 25
with [Freerouting](https://github.com/freerouting/freerouting) 2.6, [KiCAD-MCP-Server](https://github.com/mixelpixx/KiCAD-MCP-Server)
(stable branch, built with npm) and [InteractiveHtmlBom](https://github.com/openscopeproject/InteractiveHtmlBom)
2.12. The paths are read from environment variables, with defaults under `~/tools` (see the top of
`mcp_call.mjs` and `build_all.sh`).

Keep InteractiveHtmlBom in its own folder (`IBOM_DIR`) and do **not** `pip install` it into KiCad's Python:
imported there, it registers itself as a KiCad toolbar plugin, and outside the KiCad window that opens a
blocking "wxWidgets Debug Alert" (`assert "PgmOrNull()" failed in register_action()`).

## Tools and why

| Tool | Why |
|---|---|
| KiCad 10.0.8 | the schematic and PCB editor; `kicad-cli` runs ERC, DRC and every export without the window |
| KiCAD-MCP-Server 2.10.0 | drives KiCad from scripts: symbols, wiring, footprints, outline, rules, pours, autorouting, exports |
| Freerouting 2.6.0 | the autorouter the MCP server calls |
| KiCad's Python (`pcbnew`) | what the MCP server has no tool for (below) |
| InteractiveHtmlBom 2.12.0 | the interactive BOM page |
| Python + numpy, Pillow | netlist check, the web page's light 3D model and its picture |

### KiCAD-MCP-Server on KiCad 10

The server was written for KiCad 9. With KiCad 10.0.8 these needed a way round:

| Problem | What the scripts do instead |
|---|---|
| Board tools answer "No board is loaded" in a new session | every call list starts with `open_project` |
| Footprints moved to the bottom side come out mirrored | bottom-side headers are placed at 270°, not 90° |
| `set_design_rules` does not change the Default net class | `create_netclass "Default"` sets it |
| `add_copper_pour` has no "thermal reliefs on through-hole pads only" mode | `finish_board.py` sets it with `pcbnew` |
| `refill_zones` is marked as prone to crash | `kicad-cli pcb drc --refill-zones --save-board` refills |
| `autoroute` could not find Java | `mcp_call.mjs` puts `JAVA_HOME/bin` first on the server's PATH |
| Freerouting narrows wide tracks to fit between pins | power and motor nets are routed first, in their own pass, and motor M4 is drawn by hand with `route_trace` |
| A net left out of an `autoroute` pass reaches Freerouting only as thin keepouts, which a route can still cross | the hand-drawn M4 track is locked and routed with the power and motor nets, so Freerouting sees it as fixed copper |
| `add_gnd_stitching_vias` can join two loose pieces of pour, which DRC then reports | `finish_board.py` removes every ground via that is not on the main ground |
| `search_symbols` timed out; there is no title-block tool | symbols are named directly; `set_title_block.py` writes the title block |

## Licences

The 3D part models in the GLB and the pictures come from KiCad's libraries (CC-BY-SA 4.0 with an exception for
designs that use them). The interactive BOM page contains InteractiveHtmlBom's viewer (MIT licence).

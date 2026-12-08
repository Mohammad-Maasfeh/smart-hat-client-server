# Last touches on the routed board, with KiCad's own Python (KiCAD-MCP-Server has no tool for these).
#   "<KiCad>/bin/python.exe" finish_board.py <board.kicad_pcb>            after routing
#   "<KiCad>/bin/python.exe" finish_board.py <board.kicad_pcb> --vias     after add_gnd_stitching_vias
#
# After routing:
#  - the hand-routed M4 track is locked, so Freerouting sees it as fixed copper; the session import can then
#    add a second copy of it on top of the first: exact duplicate segments are removed.
#  - GND pours: thermal reliefs only on through-hole pads (easier hand soldering), SMD pads joined solid.
#  - thermal spokes 0.5 mm wide; a pad counts as connected with 1 spoke when tracks block the others
#    (every such pad also has a track to GND).
# After the stitching vias:
#  - fill the pours, then remove any GND via that is not joined to the main ground (it only links pour
#    pieces that reach nothing else), or whose hole is closer than 0.5 mm to a pad hole; fill again
#    and list any GND pad that is still not on the main ground (the DRC then fails too).
import math
import sys

import pcbnew

path = sys.argv[1]
board = pcbnew.LoadBoard(path)
mm = pcbnew.ToMM


def fill():
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    board.BuildConnectivity()


if "--vias" not in sys.argv:
    seen, dup = set(), []
    for t in board.GetTracks():
        if t.GetClass() != "PCB_TRACK":
            continue
        a, c = (t.GetStart().x, t.GetStart().y), (t.GetEnd().x, t.GetEnd().y)
        key = (t.GetNetname(), t.GetLayer(), t.GetWidth(), min(a, c), max(a, c))
        if key in seen:
            dup.append(t)
        seen.add(key)
    for t in dup:
        board.Remove(t)
    print("duplicate track segments removed:", len(dup))
    for zone in board.Zones():
        if zone.GetNetname().endswith("GND"):
            zone.SetPadConnection(pcbnew.ZONE_CONNECTION_THT_THERMAL)
            zone.SetThermalReliefSpokeWidth(pcbnew.FromMM(0.5))
            zone.SetThermalReliefGap(pcbnew.FromMM(0.4))
            layers = ", ".join(board.GetLayerName(l) for l in zone.GetLayerSet().Seq())
            print("zone", layers, zone.GetNetname(), "-> thermal reliefs on through-hole pads only")
    board.GetDesignSettings().m_MinResolvedSpokes = 1
else:
    gnd_pads = [p for p in board.GetPads() if p.GetNetname().endswith("GND")]

    def main_ground():
        """ids of the copper joined to the most GND pads (pads, tracks, vias and pour pieces together)"""
        fill()
        conn, best = board.GetConnectivity(), set()
        for p in gnd_pads:
            group = {x.m_Uuid.AsString() for x in conn.GetConnectedItems(p)} | {p.m_Uuid.AsString()}
            if len(group) > len(best):
                best = group
        return best

    main = main_ground()
    vias = [t for t in board.GetTracks() if t.GetClass() == "PCB_VIA" and t.GetNetname().endswith("GND")]
    holes = [(p.GetPosition(), p.GetDrillSize().x / 2) for p in board.GetPads() if p.GetDrillSize().x > 0]
    removed = 0
    for v in vias:
        # a via that is not on the main ground only joins pour pieces that reach nothing else
        floating = v.m_Uuid.AsString() not in main
        r = v.GetDrill() / 2
        crowded = any(math.hypot(v.GetPosition().x - c.x, v.GetPosition().y - c.y) - r - hr < pcbnew.FromMM(0.5)
                      for c, hr in holes)
        if floating or crowded:
            board.Remove(v)
            removed += 1
    main = main_ground()
    print("GND vias: removed %d (joined only unconnected pour pieces, or hole closer than 0.5 mm to a pad hole), kept %d"
          % (removed, len(vias) - removed))
    lost = [p.GetParentFootprint().GetReference() + "." + p.GetNumber() for p in gnd_pads if p.m_Uuid.AsString() not in main]
    print("GND pads not on the main ground:", ", ".join(lost) or "none")
board.Save(path)
print("saved", path)

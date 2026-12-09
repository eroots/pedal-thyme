# Pedal Thyme user guide

Pedal Thyme has three sections, chosen with the buttons at the top right: the **Playground**, the
**Pedal Builder** and the **Pedalboard**. This guide is also built into the app: press **Help** at the
top right.

The header bar holds settings shared by all three:

| Setting | What it does |
|---|---|
| **Resistors / Caps** | The E-series (E6 … E96) that value stepping and "snap" use. |
| **R tol / C tol** | Component tolerances, used for the tolerance band on response plots. |
| **Range** | The frequency range of the plots. |

Anywhere a value is typed, engineering notation works: `4.7k`, `4k7`, `22n`, `2n2`, `1u`, `1M`,
`1e-9`.

- [Playground](#playground)
- [Pedal Builder](#pedal-builder)
  - [Drawing a schematic](#drawing-a-schematic)
  - [Parts and their properties](#parts-and-their-properties)
  - [Circuit blocks](#circuit-blocks)
  - [Tracing a schematic from a picture or PDF](#tracing-a-schematic-from-a-picture-or-pdf)
  - [Files, tabs and the schematics folder](#files-tabs-and-the-schematics-folder)
  - [Response](#response)
  - [Sound](#sound)
  - [Veroboard](#veroboard)
  - [Checks](#checks)
  - [LTspice](#ltspice)
- [Pedalboard](#pedalboard)
- [Tips and troubleshooting](#tips-and-troubleshooting)
- [Known limits](#known-limits)

---

## Playground

A catalogue of the building blocks of pedal and amp tone circuits:
- RC filters and band-passes;
- Treble and bass shelves, including the Tube Screamer's gain shelf;
- Mid scoops (Big Muff-style blend, bridged-T), gyrator EQ bands and a one-knob tilt EQ;
- Tone stacks (FMV and James);
- Sallen-Key and multiple-feedback active filters.

Pick one from the list on the left.

- **Components:** Change any value. ‹ › or ↑ ↓ step through standard values, and **Snap to
  E-series** rounds every part. Presets load typical values (a TS808 at minimum and maximum drive,
  a Fender or Marshall tone stack, …).
- **Characteristics:** The corner frequencies, gains, Q and so on, worked out for an ideal source
  and load. Click a part in the schematic to edit it.
- **Source & load:** Model what drives the circuit (a pickup and cable, a buffer, a previous stage)
  and what it drives (a pedal or amp input). The plot then shows the real-world response, with the
  ideal one dashed for comparison.
- **Frequency response:** The magnitude, optionally phase and a tolerance band. **Sweep** overlays
  curves for several settings of one pot or part.
- **Design from targets:** Enter the response you want (a corner frequency, a gain …), pick an
  anchor part, and **Find component values** searches every standard value of the anchor and snaps
  the rest. There's no target design for tone stacks: their controls interact too much.
- **Compare & save:** Pin the current curve as an overlay, and save designs to come back to (or
  export and import them as JSON).
- **Open in Builder** copies the circuit into the Pedal Builder as ordinary, editable parts.

---

## Pedal Builder

The Builder is a schematic editor and simulator. Start from **New ▾**, which offers an empty pedal
or a template:
- Tube Screamer-style overdrive;
- RAT-style distortion;
- LPB-1-style booster;
- MOSFET booster;
- Zendrive-style overdrive;
- Big Muff π-style fuzz;
- Fuzz Face-style fuzz.

Every pedal needs an **input jack**, an **output jack** and a **ground**. Op-amps take their supply
from the **Supply rail** parts in the drawing.

### Drawing a schematic

| Action | How |
|---|---|
| Place a part | Click it in the palette on the left (or press its key), then click on the canvas. Right-click or Ctrl+R rotates it while placing. |
| Draw a wire | **Wire** (W). Click to start, click to bend, click a pin or wire to finish. Esc cancels. |
| Select | **Select** (V). Click, or drag on empty space to box-select. Ctrl+A selects everything. |
| Move | Drag a selection. In **Stretch** mode (S) wires follow the parts; in **Move** mode (M) parts detach from their wires. Holding Alt while dragging switches to the other mode for that drag. The arrow keys nudge the selection. |
| Copy | Ctrl+C (or **Copy**), then click a part, wire or note: a copy follows the cursor; click to drop it. With a selection, the whole selection is copied. Ctrl+V pastes and Ctrl+D duplicates. |
| Rotate / mirror | Ctrl+R / Ctrl+E. |
| Delete | Del deletes the selection. With nothing selected it enters delete mode, where each click deletes what's under it. |
| Undo / redo | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z). |
| Text note | **Text** (T), then click where the note goes and type it in Properties (Enter for a new line). Select a note and drag the handle on its edge to make it wider or narrower: the text wraps to fit. |
| Probe | **Probe** (X), then click a wire or pin: that net gets its own curve on the Response plot. |
| Pan and zoom | Mouse wheel zooms. Space+drag or middle-drag pans. F fits the drawing to the view. |
| DC bias | **DC bias** (B) labels every net with its DC voltage. |

Part keys: R resistor, C capacitor, L inductor, D diode, P potentiometer, O op-amp, Q NPN
transistor, J N-channel JFET, G ground, X probe.

Wires connect where they end on a pin or another wire; a junction dot shows each connection.
Wires that just cross don't connect, and are drawn with a small hop to show it. A
part dropped onto a wire cuts it, so the part is wired in series. Net labels with the same name are
connected, so a **Net label** called `VREF` (or `9V`) joins everything that carries it.

Drag the bar under the canvas to make the schematic taller or shorter.

### Parts and their properties

Click a part to edit it in the **Properties** panel on the right. Double-click focuses its value.

- **Resistors, capacitors, inductors:** Value, with ‹ › stepping through the E-series.
  Tick **Polarised** for an electrolytic: the symbol gets a curved − plate and a + by pin 1, it
  exports to LTspice as `polcap` (and imports back), and the veroboard layout stands it up with +
  where you drew it (warning you if the DC voltages say it's in backwards).
- **Potentiometers and variable resistors:**
  - Total value, taper (A log, B linear, C reverse log, W S-curve: steep at both ends and flat around the middle), rotation and a Reverse option;
  - Each one gets a knob in the **Front panel**, unless you tick **Trimpot**: an internal trimmer
    has no knob, so you set it with **Rotation** in Properties (the parts list calls it a trimpot);
  - **Knob name** (e.g. "Drive") labels it on the Front panel, in the Sweep menu and on the
    schematic ("VR1 Drive"); switches have one too;
  - **Ganged with** joins two pots (or rheostats) into one dual-gang pot: they share a knob and
    turn together.
- **Switches:** SPST, SPDT and on-off-on. Click the switch in the Front panel to change it.
  - **Linked with** makes switches of the same kind the poles of one switch: two SPDTs make a
    DPDT, two SPSTs a DPST, three a 3PDT and so on. They share one toggle and switch together.
    Draw each pole where it sits in the circuit.
- **Diodes and LEDs:** 1N4148, 1N914, 1S1588, BAT41 and 1N5819 (Schottky), 1N4007 (rectifier),
  1N34A (germanium) and a red LED. Properties shows each one's forward voltage at 0.1, 1 and 10 mA
  (clipping stages mostly run at 0.1–1 mA).
  - **Zeners:** 1N5221B (2.4 V), 1N5222B (2.5 V), 1N5231B (5.1 V) and 1N5242B (12 V), drawn with a
    zener bar. They break down in reverse at their rated voltage at 20 mA, fitted to the datasheet's
    knee figures, and Properties shows that reverse voltage at 0.1 mA, 1 mA and 20 mA too.
    Low-voltage zeners have very soft knees: a 2.4 V one passes 0.1 mA at about 1.1 V. So two back
    to back in an op-amp's feedback clip well below "2.4 V plus a diode drop", and softly.
    Their capacitance is a rough guess (marked ≈).
- **Transistors:**
  - NPN and PNP BJTs: silicon 2N3904, 2N5088, 2N5089, BC109, BC549C, 2N3906, and the 2N4401 and
    2N4403 (600 mA, often supply pass transistors; approximate); germanium PNPs
    AC128, OC71, NKT275, GT308B (ГТ308Б), MP16B (МП16Б), MP40A (МП40А) and 1T313V (1Т313В).
    The germanium models (marked ≈) start from the middle of each type's gain band and its typical
    leakage. Real ones vary a lot, so builders measure and pick them: set each one's measured
    values in Properties.
    - **Gain (hFE)** is as measured at about 4.5 V across the transistor. Properties shows the
      type's normal range.
    - **Leakage** is Iceo in µA: collector to emitter with the base open, as transistor testers
      show it. It adds to the bias current, so it moves the operating point (in a Fuzz Face,
      Q2's collector voltage). Properties shows the range builders commonly measure for the type.
    - Leave either one empty for the type's typical value. Changing the type clears both. The
      parts list gives the values to pick for. LTspice export keeps the gain, and notes the
      current source to add for the leakage;
  - JFETs (J201, 2N5457, MPF102, 2N5460);
  - MOSFETs (2N7000, BS170, BS250).

  With DC bias on, the Properties panel shows each transistor's operating point.
- **Op-amps:**
  - Ideal, TL072, JRC4558, NE5532, OPA2134, LM741, LM358 or LM308. Each real model has its own
    gain, bandwidth, slew rate and output swing.
  - **Input bias** overrides the model's typical input bias current, for a particular or unknown
    chip. Through a large feedback resistance it puts a small DC offset across clipping diodes,
    making the clipping slightly asymmetric.
  - **All pins** draws the chip as its 8-pin package, numbered as on the datasheet:
    - Use it when you want to wire the supply pins yourself, or show both halves of a dual
      op-amp as one part. The op-amp then clips at whatever voltages reach its supply pins (after
      a filter resistor, a charge pump and so on), instead of at the circuit's supply rails.
    - A dual chip (TL072, 4558, NE5532, OPA2134, LM358) shows op-amps A and B. If nothing is
      connected to one of them, it's left out.
    - Single op-amps (LM741, LM308) show their offset-null or compensation pins, which can be left
      unconnected.
    - Switching between the triangle and the package keeps the wiring: the inputs and output stay
      connected (re-routed if need be), new pins start unconnected, and wires on pins that go away
      are removed. If there's no room to do that, the app says so and leaves the op-amp as it was.
    - Wires stay on the matching pins when you switch views. When you change the model of a
      package, each wire keeps its pin number, as when you put a different chip in the same socket.
  - **LM386:** The small power amp, always shown as its 8-pin package.
    - Its inputs are referenced to ground, and its output sits at half the supply on pin 6.
    - Its gain is 20 with pins 1 and 8 open, and up to 200 with a capacitor (e.g. 10 µF) between
      them; a resistor in series with the capacitor sets a gain in between.
    - LTspice export leaves it out (LTspice has no LM386 model) and adds a note saying so.
- **Unity buffer:** An ideal buffer, handy for isolating stages.
- **Charge pump (LT1054, LTC1044, ICL7660S):** Makes a supply from the voltage on its V+ pin.
  The LTC1044 and ICL7660S are the 7660 type (rated to 9 V and 12 V; check yours is in range, as
  the simulation won't stop you).
  - **Inverter** gives the same voltage below ground (−9 V from 9 V), for op-amps on ±9 V: draw
    them with **All pins** and wire their V− pin to it.
  - **Doubler** gives about twice it, less two diode drops (16.8 V from 9 V), for headroom.
  - It sags by its output resistance (LT1054: 10 Ω; LTC1044: 100 Ω; ICL7660S: 60 Ω; twice that as
    a doubler) times the current drawn, and draws that current (twice it as a doubler) plus its
    own (LT1054: 2.5 mA; the 7660 types: under 0.1 mA) from V+. The switching itself isn't
    simulated.
  - On the veroboard an inverter is laid out as its 8-pin chip with its 10 µF pump capacitor;
    a doubler is wired off the board (e.g. a ready-made charge-pump module). LTspice export
    writes it as an ideal controlled source.
  - **All pins** draws the 8-pin chip, to wire it and its capacitors yourself:
    - It charges its pump capacitor (pins 2 + and 4) to V+ − GND (pins 8 and 3), then puts it
      across GND − OUT (pins 3 and 5). As an inverter, OUT sits as far below GND as V+ is above
      it. With GND on the input and OUT grounded, V+ becomes the doubled output (add a diode from
      the input to V+ so it starts).
    - It sags by about 9.6 Ω plus 1 / (25 kHz × the pump capacitor) times the current drawn
      (4 Ω more with 10 µF). A capacitor from OSC (7) to ground slows it: 150 pF halves the
      frequency and doubles that second part.
    - FB (1) pulled to GND shuts it down. A divider on FB (regulation) isn't simulated: it runs
      unregulated. REF (6) gives 2.5 V.
    - The 7660 types (LTC1044, ICL7660S) have BOOST (1) and LV (6) there instead. They switch at
      5 kHz (LTC1044) or 10 kHz (ICL7660S), and BOOST tied to V+ speeds that up (about 7 and 3.5
      times), which lowers the sag. They sag by their switches' resistance (about 45 Ω) plus
      2 / (frequency × the pump capacitor): with 10 µF, about 85 Ω (LTC1044) or 66 Ω (ICL7660S),
      less boosted. LV can be left open at normal pedal voltages (the ICL7660S must have it open
      above 3.5 V).
    - Their datasheets' other doubler, a pair of diodes and a capacitor driven from CAP+ (2), isn't
      simulated: CAP+ only averages to between V+ and GND here. Draw that rail with a second charge
      pump in Doubler mode instead.
    - The switching ripple isn't simulated. Add an output capacitor, as the datasheet does.
    - On the veroboard it's laid out pin for pin. LTspice export flags its nets, so you can
      place LTspice's own LT1054 or LTC1044 on them (LTspice has no ICL7660S: the LTC1044 fits its
      pins).
- **Transformer (TY-141P):** Triad's 10k CT : 10k CT, 1 : 1 audio transformer. Primary 1–3,
  secondary 4–6, centre taps 2 and 5 (leave them open if unused); 1 and 4 are in phase.
  - It's modelled with its winding resistances (820 Ω and 1070 Ω, from the datasheet) and about
    10 H of primary inductance (a builder's measurement: the datasheet doesn't give one), which
    sets its bass roll-off.
  - On the veroboard it's wired to pads (its pins are 0.187" apart). LTspice export leaves it out
    and adds a note saying so.
- **Supply rail:** A DC voltage (9 V by default; use −9 V parts for a bipolar supply).
- **Sweepable** (on pots, switches and parts): offers that part in the Sweep menus of the Response
  and Sound panels.

Models marked ≈ are approximate.

### Circuit blocks

**Blocks ▾** drops a ready-made stage into the schematic you're working on:
- Basic power supply: a 9 V supply and VREF as an ideal 4.5 V supply (no divider). If the circuit
  doesn't use one of them, Checks says its pin isn't connected: delete that one;
- Bias supply (VREF): 9 V into a 10k/10k divider with 47 µF, making the 4.5 V VREF the other
  blocks use;
- Op-amp input buffer (Klon-style), JFET buffer and BJT buffer;
- Tube Screamer clipping stage, and Tube Screamer tone and volume;
- Hard clipping to ground (RAT style).

Choose one and it follows the cursor; click to drop it (Esc cancels). Its references are renumbered
so they don't clash with the parts already there. Then wire up its **in** and **out** ends (the Checks
panel lists them until they're connected). If your circuit has no VREF yet, add the Basic power
supply or the Bias supply block too.

**Your own blocks.** Select part of a schematic (parts, wires and any notes, such as "in" and "out"
labels to show where it connects), then choose **Blocks ▾ → Save selection as block…** and give it a
name. It's listed under **Your blocks** in every pedal from then on, and drops in the same way.
- Your blocks are kept in this browser, like amp captures. Saving a block with a name you already use
  replaces it (the app asks first).
- **⤓** saves a block as a `.pfl-block.json` file, to back it up or share it; **×** removes it.
- **Import…** adds a block from a `.pfl-block.json` file. It also takes a saved pedal (`.pfl.json`),
  which becomes one block.
- To change a block, **Open** its `.pfl-block.json` (it opens like a pedal), edit it, select everything
  (Ctrl+A) and save it again under the same name.

### Tracing a schematic from a picture or PDF

**Trace ▾ → Load image or PDF…** puts a picture under the canvas to draw over:
- Choose the page of a PDF, and set the opacity;
- **Move / scale** lets you drag the picture and scroll to scale it, so its parts line up with the
  grid;
- **Rotate 90°** turns it.

The picture is saved with the schematic.

### Files, tabs and the schematics folder

- **Save** (Ctrl+S) and **Save as…** write the pedal to a `.pfl.json` file. **Open** opens one, or
  imports an LTspice `.asc`.
- **Tabs:** Each open schematic has its own tab, with its own undo history, settings, trace picture
  and rendered sound. Tabs are remembered between sessions.
- **Folder ▾** (Chrome and Edge) connects a folder of schematics. Open files from its list, and
  Save writes straight back into the folder. Pedalboards can also pick pedals from it.
- **Export ▾:**
  - LTspice schematic (`.asc`) and SPICE netlist (`.cir`);
  - Parts list (`.csv`);
  - Schematic image (`.svg` or `.png`).

Saved files are the reliable copy of your work. The browser's storage is a convenience and can be
cleared by the browser. If you close or reload the page while a tab or the pedalboard has unsaved
changes, the browser asks first.

### Response

The frequency response of the pedal (the **Output** curve), plus a curve for every probe.

- **Front panel:** Turn the knobs and flip the switches, and the plot follows. The knobs are set
  out in rows as on a pedal (up to three in a row, four as two by two, five as three over two…),
  with the switches in a row of their own underneath.
- **Tolerance:** The spread from the R and C tolerances set in the header.
- **Phase:** Adds a phase plot.
- **Fix scale:** Keeps the dB range fixed while you change values. Without it the scale follows the curves, leaving room at the top for where a turn of any knob but the volume would take them.
- **Sweep:** Overlays curves for several settings of a Sweepable part, with **Steps** setting how
  many.
  - **and** adds a second sweep and draws every combination. For example, 5 Drive settings × 3
    Tone settings gives 15 curves: colour shows the first sweep's setting, line style (solid,
    dashed, dotted …) the second's.
- **Compare with:** Overlays the output of a schematic open in another tab.
- **Source / Load:** Model the guitar pickup and cable, and the amp or next pedal. The readout
  gives the input and output impedance.
- **Signal chains:** Setting **Source** to **Output of ‹another tab›** feeds this pedal from that
  one. Everything (response, bias, sound) then runs through both, including how one loads the
  other.

The response is a small-signal analysis: diodes and transistors are linearised at their DC
operating point, so it shows the tone of a pedal but not its clipping. Use the Sound panel for
that.

### Sound

A full time-domain simulation of the pedal, clipping included.

- **Signal:** A sine, a fading sine (rings out like a plucked string, so you can watch the clipping
  ease off), a plucked note, a strummed chord, or an audio file (a DI guitar recording works best).
- **Level:** The guitar's peak voltage. Single coils give about 0.1–0.3 V, humbuckers 0.3–1 V.
- **Length:** In seconds, or in cycles for a steady sine (a few cycles render fast and show the
  clipping just as well).
- **Sweep:** Renders several versions and overlays them. Sweep the input level, or a Sweepable part.
- **Quality:** Oversampling. Higher is cleaner (less aliasing from clipping) but slower.
- **Amp:** Plays the result through a Neural Amp Modeler capture.
  - Choose **Load a NAM capture (.nam)…** to add one; the app keeps it for next time.
  - **Into amp** sets how hard the pedal hits the amp.
  - Full-rig captures include the cabinet; an amp-only capture will sound harsh without a cabinet
    simulation.
- Press **Render**. You get:
  - The **Waveform**, with a window and position;
  - The **Spectrum**, with THD, the 2nd and 3rd harmonics, and the gain;
  - **▶ Pedal** and **▶ Bypass** to compare (with **Match loudness** on, to compare tone rather
    than level);
  - **Download WAV**.

If an op-amp's output reaches its supply rails, the readout warns you: that clipping comes from the
op-amp, not the diodes.

### Veroboard

**Generate layout** lays the schematic out on stripboard, with the strips running left to right, the
input end of the circuit on the left and the output end on the right. It tries several arrangements at
once, aiming for 23 × 23 holes or less (a 125B enclosure). Some arrangements aim for the fewest holes,
some for fewer, longer strips, and some for the fewest links.

- **Choose a layout:** Up to three verified layouts are offered, best all round first. Each is tagged
  with what it does best (**smallest**, **fewest strips**, **fewest links**). Click one to show it.
- **Layouts stay with the schematic:** Verified layouts and your choice are saved in the `.pfl.json`
  when you save, and in the browser with the open tabs, so they come back as they were. They aren't
  searched for again.
- **Try more** searches again, carrying on from where the last search stopped, and offers the best of
  old and new. The layout you chose stays among the choices and stays on show until you click another.
- **If the schematic changes:** Layouts are checked against the schematic on loading and after every
  edit. Moving parts around the drawing or changing a value keeps them, and a new value shows on the
  board. If the connections or parts no longer match, the layouts are hidden and a message says why.
  Undo the change to get them back, or press **Generate layout** to replace them.

- **Stand resistors and diodes upright:** Their leads may then use neighbouring holes, as in most
  hand-drawn layouts: much smaller boards. A diode stands on its anode; the bar on its loop marks the
  cathode. Flat and upright layouts are kept as two separate sets, each with its own choice: the
  checkbox switches between them, and **Generate layout** or **Try more** works on the set on show.
- **Search:** **Quick** takes a few seconds. **Thorough** tries several times as many arrangements,
  each searched for longer, so it takes longer and usually finds smaller boards.

- **On the board:** Resistors, small caps and diodes lie flat, with at least one hole between their
  leads. Capacitors keep their leads close where they can, with a gap of one or two holes, as box and
  disc caps can't stretch. Electrolytics and LEDs stand up and may use neighbouring holes. Transistors
  go down a column. Op-amps go in 8-pin chips, two to a dual package. Links may run under a chip
  (flat under it or its socket), so the cuts under a chip may be staggered rather than in one line.
- **Off the board:** Pots, switches, jacks and power get a pad at the end of a strip, labelled
  (e.g. **Drive 1**, **Tone 1 & 2**, **Ground, Volume 1**). Pads at the input end of the circuit
  (the input jack, usually the gain pot) go on the left, those at the output end (such as the volume
  pot) on the right. Ground and 9V are on the bottom and top strips. Connections between off-board
  parts alone (such as **Volume 2 → Output**) are listed separately.
- **The drawing:** Parts are labelled with their values in black on white. Film caps are red boxes,
  caps under 1 nF orange ceramic discs, and electrolytics blue cans with a pale stripe on the − side.
- **Verified:** The layout is checked from scratch: what the copper, cuts and links connect is
  compared with the schematic, net by net. A green ✓ means every connection is made and no two nets
  touch. The op-amps' supply pins (implied in the schematic) are included. A layout that doesn't
  verify says what's wrong; don't build it.
- **Check the pinouts:** Each transistor's pins are labelled on the board (E/B/C, S/G/D), and the list
  gives each pinout as read with the flat face toward you. Check them against your parts' datasheets:
  pinouts vary between makers. Chips are numbered from pin 1 at the notch.
- **Electrolytics:** Only caps ticked **Polarised** in the schematic are laid out as electrolytics,
  with the + lead where you drew it. Caps of 1 µF or more stand up either way; unticked ones are drawn
  as non-polarised boxes with no + lead, and a note lists any over 1 µF in case they're electrolytics
  you haven't ticked yet.
- **Cuts and links view** (on by default) draws the strips, cuts and links alone beside the layout,
  for preparing the board. Holes are named by row letter and column number, as seen from the
  component side; turned over to cut, the columns run the other way.
- **Download SVG** saves the chosen layout at true size (holes 0.1" apart when printed at 100%), with
  the cuts and links view beside it when that's shown. **Download PNG** saves a picture of the same.

A schematic with an ideal unity buffer can't be laid out: replace it with a real buffer stage. An
ideal supply other than the main one (such as a 4.5 V VREF supply) gets a pad, with a warning that the
pedal must make that voltage itself.

### Checks

The **Checks** panel lists problems with the drawing:
- Unconnected pins;
- Floating nets, or nets with no DC path to ground;
- A missing input or output jack;
- Shorted supplies;
- An op-amp whose bias holds its output against a supply rail (for example VREF set to the full
  supply instead of half). It passes almost no signal: the frequency plots don't show this, but the
  Sound render comes out nearly silent.

The toolbar shows a summary. Fix the errors before trusting the simulation.

### LTspice

- **Import:** Open an LTspice `.asc` file.
  - For third-party symbols such as pots, select their `.asy` files at the same time.
  - The layout is kept and the connectivity is checked against LTspice's own rules.
  - An import report lists anything that was substituted (models, sources, unsupported parts).
  - **Double-check the result.** Our symbols are a different size from LTspice's, so parts shift a
    little and wires are stretched or rerouted to meet them; the drawing can come out a bit mangled
    (a wire doubling back, a part turned the other way). Compare it with the original, tidy it up,
    and check the values and models in the report.
- **Export:** Export ▾ → LTspice schematic writes an `.asc` with the same layout, nets, models and
  op-amp macromodels, ready to simulate.

---

## Pedalboard

Chain pedals together: Guitar → pedals → Amp.

- **Adding pedals:** Use the menu, from the tabs open in the Builder or from your schematics
  folder.
- **Arranging them:** Drag a pedal (or use ‹ ›) to reorder it. Each pedal shows its knobs; turning
  them edits that pedal.
- **Footswitches:** Pedals that are off are left out of the chain, like true bypass.
- **Guitar and Amp:** Set what drives the board and what it drives.
- **Stack mode:** The guitar goes through every pedal that's on. The plot shows the board's output,
  and dashed curves show the signal after each pedal.
- **Compare mode:** Each pedal that's on is plotted on its own (guitar → that pedal → amp).
  - **Sweep** on a pedal's card plots it at several settings of one of its knobs or switches (or
    anything marked Sweepable), fading from the first setting to the last, around its curve as
    set. Each pedal can sweep a knob of its own; **Steps** sets how many settings.
- **Fix scale:** Keeps the dB range fixed while you turn knobs or switch pedals. Without it the scale follows the curves, leaving room at the top for where a turn of any knob but the volume would take them.
- **Sound:** The same panel as the Builder's, for the whole board.
- **Badges:** A pedal with problems is flagged on its card. The readout explains the problem: an
  error, a warning, or "no signal" when nothing gets from its input jack to its output jack.
- **Saving:** **Save** writes a `.pfl-board.json`. It records each pedal's file, order, on/off
  state and sweep, plus a copy of each schematic in case the file can't be found.

Pedals load each other just as they do in real life: a pedal with a low input impedance changes
the sound of the one before it. If a pedal changes the sound even with all its controls flat, that
loading is usually why. Real pedals often have an input buffer that schematics leave out; adding a
**Unity buffer** at its input shows the difference.

---

## Tips and troubleshooting

- **The response is flat or −∞ dB:** Look at the Checks panel. Usually the input or output jack
  isn't connected, a wire ends short of a pin, or an op-amp has no supply.
- **The plot looks right but the Sound is silent or sputters:** Look at the Checks panel for an
  op-amp stuck at a supply rail, and check the bias voltages (VREF is usually half the supply).
- **The plot doesn't show clipping:** That's expected, because the response is small-signal.
  Render the Sound instead.
- **A knob doesn't seem to do much:** Sweep it in the Sound panel and look at the harmonics. A
  stage that already clips hard changes little in level when its gain goes up; its tone and
  compression change instead. Try a lower input level.
- **DC voltages look wrong:** Turn on DC bias (B) and compare against the original schematic's
  voltages. Check supply rails, net-label names and transistor orientation (mirror flips a
  transistor).
- **The sound renders slowly:** Use cycles instead of seconds for sines, a lower Quality, or a
  shorter clip.
- **Saving a copy elsewhere:** Save as… always lets you choose a new file.
- **Found a bug?** Report it on the project's GitHub Issues page. Include the version (bottom of the
  page), your browser, and the pedal's `.pfl.json` if it's about a particular circuit.

## Known limits

- The app is designed for a computer with a mouse and keyboard, not phones or tablets.
- Part models are simplified. Diodes marked ≈ in the Model list use approximate values, and the
  LM386's bandwidth doesn't fall as its gain is turned up.
- The supply is ideal (no battery sag), and noise and hum aren't simulated.
- LTspice import can rearrange the drawing a little (our symbols are a different size), so check
  imported schematics against the original. LTspice export leaves out the LM386, which LTspice has
  no model for.
- Only 48 kHz amp captures load.
- Tabs, your blocks and amp captures are kept by this browser on this computer. Save pedals and
  export blocks to files to keep them safe.

# Neighbourhood Drive

Type an address, press **Explore Neighbourhood**, and drive a 3D virtual version of the real streets around it.
A virtual driving simulator only — it never controls a real vehicle.

## Run it

It is a static site (no build step). Serve the folder and open it:

```bash
python3 tests/serve.py 8890 .
```

Then open http://localhost:8890. Three.js 0.170 and React 18 load from public CDNs (jsDelivr / esm.sh), so an internet
connection is required (the map data is online anyway).

## Where the world comes from

| Thing | Source | Real or generated |
|---|---|---|
| Address search | Photon (Komoot), fallback Nominatim | — |
| Roads, one-ways, lanes/width tags, junctions, bridges | OpenStreetMap via Overpass API | real |
| Building outlines, tagged heights/floors/colours/roof shapes | OpenStreetMap | real |
| Parks, water, car parks, paths, land use, fences/walls/hedges | OpenStreetMap | real |
| Traffic signals, stop/give-way signs, speed limits, crossings, mapped trees, street lamps, hydrants | OpenStreetMap | real |
| Ground height | Terrain Tiles on AWS (Terrarium, SRTM/USGS…) | real (smoothed) |
| Ground and roof colours, tree positions | Esri World Imagery aerial photo (toggle) | real photo; trees placed where it shows canopies |
| Window/door/garage styles, colours, untagged heights and roofs | simulator | generated |
| Sidewalks where untagged, street & yard trees, extra lamps, driveways, parked cars, traffic, pedestrians | simulator | generated |
| Houses where the map has streets but no building outlines (toggle) | simulator | generated |

When the Overpass servers are too slow (over ~16 s), the app switches to **OpenFreeMap vector tiles**
(OpenMapTiles schema, built from OpenStreetMap). Streets, names and buildings stay real; signals, lanes, lamps and
individual trees are not in that source, so the screen says so. In game, **Pause → Map data → Show real vs
generated** (or key **V**) colours real data blue and generated scenery orange.

The address is only sent to the search service. It is never put in a link, and is stored only if the user turns on
"Remember recent locations on this device" (localStorage).

## Vehicles

Compact hatchback, family sedan, urban SUV, pickup, classic muscle car, sports coupe, delivery van, city bus,
motorbike, helicopter (lands on roofs) and speedboat (launches on the nearest open water — it says so if there is none).

## Controls

- Keyboard: W/S or ↑/↓ drive and brake (hold brake at a stop to reverse), A/D or ←/→ steer, Space handbrake,
  C camera, M map, R reset car, L headlights, H horn, V data view, Esc pause. Gamepads work too.
- Helicopter: W/S forward/back, A/D turn, Space or E climb, Shift or Q descend (phone: joystick + UP/DOWN).
- Phone (landscape): drag the wheel on the left, GAS/BRAKE on the right, handbrake, D/R and horn above them,
  camera/map/pause at the top. Portrait shows a "rotate your phone" prompt and pauses.

## Code map

- `src/geo/` — projection, geocoding, Overpass (hedged requests across mirrors), vector-tile fallback, elevation.
- `src/world/` — road graph + junction geometry (`roads.js`), road meshes, terrain + land-cover splat, buildings
  (facade shader), trees/water, street furniture, tile streaming (`world.js`).
- `src/vehicle/` — car models, rigid-body physics (raycast suspension, slip tyres, gearbox), synthesized audio.
- `src/sim/` — traffic AI (lanes, signals, stop/give-way, IDM following) and pedestrians.
- `src/game/` — renderer/loop/cameras, input, minimap; `src/ui/` — React screens (htm templates).

## Tests (headless Chrome bots)

```bash
python3 tests/opcache.py 8891 &      # optional: caches Overpass answers for repeat runs (test-only, ?op=)
python3 tests/drive1.py              # accelerate, brake, reverse, steer, cameras, fps
python3 tests/mobile1.py             # phone landscape layout, multi-touch, rotate prompt
python3 tests/world1.py              # UK left-hand traffic, map teleport, streaming, search, errors
python3 tests/tiles1.py              # vector-tile fallback source
python3 tests/vehicles1.py           # every vehicle: drive, fly, land, boat or no-water message
python3 tests/boat1.py               # speedboat on Sydney Harbour
python3 tests/live1.py               # smoke test of the published site
python3 tests/look.py                # screenshots: street, aerial, junction, night, rain, golden hour, cockpit
```

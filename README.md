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
| Shop, café, office and clinic signs (names and position in the building) | OpenStreetMap business nodes/tags (fetched in the background; OpenFreeMap POIs in backup mode) | real names; sign style and exact spot generated |
| Window/door/garage styles, colours, untagged heights and roofs | simulator | generated |
| Sidewalks where untagged, street & yard trees, extra lamps, driveways, parked cars, traffic, pedestrians | simulator | generated |
| Houses where the map has streets but no building outlines (toggle) | simulator | generated |
| Photorealistic 3D buildings, trees and ground (optional, needs your key) | Google Photorealistic 3D Tiles, directly or via Cesium ion | real 3D mesh made from aerial photos |

When the Overpass servers are too slow (over ~16 s), the app switches to **OpenFreeMap vector tiles**
(OpenMapTiles schema, built from OpenStreetMap). Streets, names and buildings stay real; signals, lanes, lamps and
individual trees are not in that source, so the screen says so. In game, **Pause → Map data → Show real vs
generated** (or key **V**) colours real data blue and generated scenery orange.

The address is only sent to the search service. It is never put in a link, and is stored only if the user turns on
"Remember recent locations on this device" (localStorage).

## Photorealistic 3D (Google Earth look)

Start screen → **Graphics & world → Photorealistic 3D**. Pick **Cesium ion (free)** or **Google key** and paste your own
token/key (the guide in the app shows how to get one). The key is kept only in this browser's localStorage and is sent
only to Cesium / Google. The city is then Google's photogrammetry mesh (rendered with
[3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS)); the car still drives on the OpenStreetMap road
graph and terrain underneath, and the mesh is fitted to that ground under the car every 0.3 s. If the key is refused the
app says why and shows the normal map. It can be switched on or off in **Pause → Graphics**. Up close the mesh looks soft
(like Google Earth); from above it matches the satellite view — try the **Drone** camera or the helicopter, which lands
on the real roofs and trees of the mesh. Google bakes real parked cars and people into the mesh as lumps, so a
see-through cut between the camera and your vehicle keeps it visible (the road surface is never cut), and
**Clean streets** (on by default) clears everything 0.35–4.5 m above the carriageway using a top-down road map
(`src/world/roadmask.js`) and shows tidy 3D parked cars instead. Our own ground and roads fill any holes in the
photo mesh through a stencil test, so they never fight Google's surface.

Up close Google's mesh is a photogrammetry surface (soft walls, melted cars). **Sharp buildings near you** (on by
default) draws the game's own crisp world (roads, buildings, signs, trees at the real tree positions, street
furniture) within 60–95 m of the car and Google's real city beyond, with a dithered 16 m edge; as the camera rises
(drone, helicopter) the radius shrinks to nothing, because Google's mesh looks best from above. Textures use 16× anisotropic
filtering and get a mild colour/contrast lift.

### Shared access for every visitor

`site-config.js` can hold one Cesium ion token (`ionToken`) that all visitors share, so photorealistic 3D is on
by default with nothing to paste. It is public in the page source, so use a token made for this site only:
scope `assets:read`, asset "Google Photorealistic 3D Tiles", Allowed URLs `https://szeszeming2-lgtm.github.io`.
It spends the token owner's free monthly allowance; visitors can still paste their own token, which wins.

## Buildings

Facade styles (shader in `src/world/buildings.js`): siding, brick, render, glass office, industrial, shopfront,
garage, and brick ground floor with siding above (common for small suburban shops/offices and some houses).
Right-angled L/T/U footprints get overlapping hip roofs on their maximal rectangles (`rectCover`); roofs take their
colour from the aerial photo (blurred, tree-tops removed) with shingle rows on top. Businesses from OpenStreetMap
become signs on the street-facing wall above the ground floor, lit at night (`src/world/signs.js`).

## Earth view

Press **G** or the globe button while driving: the camera flies up to space. Drag to move, scroll/pinch to zoom
(it tilts towards the horizon as you get close), search any place, or click/tap anywhere — the card shows the
place name and **Drive here** builds that neighbourhood. **Back to my car** flies home. It uses Google's
photorealistic globe when that mode is on, otherwise a free satellite globe (Esri World Imagery draped on a
generated globe with 3d-tiles-renderer's `GeneratedSurfacePlugin` + `XYZTilesOverlay`). Code: `src/game/earthview.js`.

## Vehicles

Compact hatchback, family sedan, urban SUV, pickup, classic muscle car, sports coupe, delivery van, city bus,
motorbike, helicopter (lands on roofs) and speedboat (launches on the nearest open water — it says so if there is none).

## Controls

- Keyboard: W/S or ↑/↓ drive and brake (hold brake at a stop to reverse), A/D or ←/→ steer, Space handbrake,
  C camera (chase / far / drone / driver / bonnet), G Earth view, M map, R reset car, L headlights, H horn, V data view, Esc pause. Gamepads work too.
- Helicopter: W/S forward/back, A/D turn, Space or E climb, Shift or Q descend (phone: joystick + UP/DOWN).
- Phone (landscape): drag the wheel on the left, GAS/BRAKE on the right, handbrake, D/R and horn above them,
  camera/map/pause at the top. Portrait shows a "rotate your phone" prompt and pauses.

## Code map

- `src/geo/` — projection, geocoding, Overpass (hedged requests across mirrors), vector-tile fallback, elevation.
- `src/world/` — road graph + junction geometry (`roads.js`), road meshes, terrain + land-cover splat, buildings
  (facade shader), trees/water, street furniture, tile streaming (`world.js`), Google 3D Tiles (`photoreal.js`).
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
python3 tests/photo1.py              # photorealistic 3D pipeline with a public 3D Tiles sample (no key)
python3 tests/photo2.py              # photorealistic 3D settings, key kept local, refused key falls back
python3 tests/photo3.py              # shared site token: on by default, clear fallback, off without one
python3 tests/signs1.py              # shop signs with real names (Notting Hill), brick+siding style
python3 tests/look_photo.py          # drone-angle golden-hour screenshot of a brick+siding building
python3 tests/earth1.py              # Earth view: globe, drag, zoom, search, pick, fly home, drive somewhere new
python3 tests/look.py                # screenshots: street, aerial, junction, night, rain, golden hour, cockpit
```

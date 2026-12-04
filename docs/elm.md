# Elm-first clone: feasibility and exploration plan

An Elm-first version of GPXsimplyMagic is feasible, and the project's immutable route algorithms and Elm-style application state provide a useful design reference. However, "pure Elm" needs qualification: application logic and much of the interface can be Elm, while browser APIs, MapLibre, and possibly advanced rendering or data loading will need JavaScript at the edges.

## Rendering and interface options

- **`elm-3d-scene`** is the most practical first renderer to evaluate. It is a higher-level Elm renderer over WebGL and provides lighting, shadows, and physically based materials. Its current limitations include custom shaders and model loading, which may constrain reproducing the Ride view's streamed LOD, shader detail, and dense instanced foliage.
- **`elm-explorations/webgl`** offers more control, including custom GLSL shaders, but is lower-level and would require implementing more of the mesh, material, and rendering machinery.
- **`elm-ui`** can express most application layout and styling in Elm. It does not eliminate browser CSS, and embedded renderers such as MapLibre still provide their own DOM and styling.

## Map and browser boundary

`elm-mapbox` is a hybrid Elm/JavaScript library built around Mapbox GL JS; it is not a drop-in Elm binding for this application's MapLibre view. Compatibility and map-service choices would need evaluation. A more direct experiment would keep MapLibre and add a small JavaScript adapter that exchanges route and camera messages with Elm through ports.

GPX and route calculations are good candidates for Elm modules. File selection, drag-and-drop, WebGL or MapLibre events, and binary elevation formats such as GeoTIFF and COPC are likely interop boundaries. A few clear ports are preferable to wrapping every JavaScript call.

## Scope and risks

This would be a substantial parallel implementation, not a renderer swap. The application includes route correction, repeated-pass lane handling, LiDAR fallbacks, synchronized cameras and profile, terrain streaming, and Ride playback. Reimplementing these in Elm is possible, but each algorithm should be checked against the existing GPX fixtures and TypeScript tests. The current Elm-style state architecture is a useful reference, but does not make the TypeScript implementation directly reusable in Elm.

## Recommended first experiment

Build a parallel vertical slice before deciding how much of the application to port:

1. Create an Elm application shell using `elm-ui`.
2. Load a local GPX and represent route and profile state in Elm, using a small JavaScript boundary where browser file APIs require it.
3. Render a basic route with `elm-3d-scene` and assess appearance, browser support, and performance against a representative route.
4. Prototype MapLibre camera and route synchronization through a JavaScript adapter and Elm ports.
5. Evaluate terrain and Ride requirements before choosing what remains in JavaScript and what is worth reimplementing.

This isolates the largest uncertainty—whether Elm's available 3D rendering can meet the desired visual quality and performance—without risking the working application. Keep the existing app available as a behavioral reference and compare any ported route algorithms against its fixtures.

## References

- [Elm WebGL](https://package.elm-lang.org/packages/elm-explorations/webgl/latest)
- [elm-3d-scene](https://package.elm-lang.org/packages/ianmackenzie/elm-3d-scene/latest)
- [elm-ui](https://package.elm-lang.org/packages/mdgriffith/elm-ui/latest)
- [elm-mapbox](https://github.com/gampleman/elm-mapbox)
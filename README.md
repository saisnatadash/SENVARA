# SENVARA live demo

An interactive, browser-based version of the SENVARA prototype. It runs the same logic as the Python simulator, entirely in the browser.

**Simulation only.** Sensor data and the radio link are simulated. See the assumptions in the Python prototype.

## What it shows
- One simulated 30-minute factory, live, with a timeline of gas, presence, real danger and alerts.
- Two alert systems on the same factory: separate sensors with a first-come-first-served link, and SENVARA (fusion gate plus priority link with retries).
- Sliders for network congestion and machine clutter.
- A button that runs 3,000 factories in your browser.

## Run it locally
Open `index.html` in any modern browser. No installation.

## Publish with GitHub Pages
1. Create a repository (for example `senvara-demo`) and upload `index.html`, `sim.js` and this README.
2. In the repository, go to Settings → Pages.
3. Under "Build and deployment", set Source to "Deploy from a branch", branch `main`, folder `/ (root)`, then Save.
4. After about a minute, the site is live at `https://<your-username>.github.io/senvara-demo/`.

## Files
- `index.html`: the page and layout.
- `sim.js`: the simulation logic (a port of the Python prototype).

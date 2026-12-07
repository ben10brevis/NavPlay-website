# NavPlay Web

A responsive, installable browser-based media library with a premium dark glass interface. Connect compatible addons, browse their catalogs, search, save titles, inspect metadata and play direct browser-compatible streams.

**Live site:** after GitHub Pages deployment, `https://ben10brevis.github.io/NavPlay-website/`

## Features

- Responsive desktop, tablet and mobile interface
- Addon manager with manifest validation, enable/disable and removal
- Stremio-compatible HTTP addon requests: manifest, catalog, metadata and streams
- Catalog discovery and search through addons that advertise the standard search extra
- Title details and local watchlist
- HTML5 playback, HLS via hls.js and MPEG-DASH via dash.js
- Subtitle tracks when returned by an addon and supported by the browser
- Local browser storage and installable PWA shell
- GitHub Actions deployment to GitHub Pages

## Deploy

1. Open **Settings → Pages** in this repository.
2. Set **Build and deployment → Source** to **GitHub Actions**.
3. Push to `main` or run **Actions → Deploy NavPlay to GitHub Pages**.
4. When the workflow succeeds, open the Pages URL shown in the deployment summary.

No build step or server is required. The project is served as static files.

## Addons

Open **Addons → Add addon** and paste a compatible manifest URL. The addon must be reachable from the browser and return appropriate CORS headers. If NavPlay is served over HTTPS, addon URLs should also use HTTPS.

Addon data and watchlist entries are stored in this browser's local storage. Requests go directly from the browser to the addon provider; NavPlay does not proxy streams.

## Browser playback limits

This is a web client, not a port of the native Android/iOS runtime. Browser playback depends on browser codec support, CORS, provider headers, and DRM restrictions. MPV, torrent/P2P engines, native Nuvio scraper plugins, QuickJS native modules, and platform-specific integrations are not available in a static web page. A stream that requires those engines will not play here.

## Project relationship and licensing

NavPlay is an independent browser implementation inspired by the media-library and addon concepts of [Nuvio Mobile](https://github.com/NuvioMedia/NuvioMobile). The upstream project is GPL-3.0. See [NOTICE.md](NOTICE.md) for acknowledgements and scope, and [LICENSE](LICENSE) for this repository's license notice.

NavPlay is not affiliated with or endorsed by NuvioMedia or Stremio. Only use media sources and content you are authorized to access.

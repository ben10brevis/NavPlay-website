# Notices and acknowledgements

## Nuvio Mobile

NavPlay is an independent browser-based implementation inspired by the media-library, discovery and addon concepts demonstrated by [Nuvio Mobile](https://github.com/NuvioMedia/NuvioMobile), maintained by NuvioMedia.

The upstream Nuvio Mobile project is licensed under GNU GPL-3.0. This repository does not include or redistribute its Kotlin application, native libraries, MPV integration, or platform-specific plugin runtime. The browser client implements compatible public addon request patterns independently.

NavPlay is not affiliated with, endorsed by, or sponsored by NuvioMedia or Stremio. Names and marks belong to their respective owners.

## Addon protocol

Addon requests follow the publicly documented Stremio addon manifest and HTTP resource conventions. Addons are third-party services; NavPlay does not host, inspect, endorse, or guarantee their content or availability.

## Third-party browser libraries

- [hls.js](https://github.com/video-dev/hls.js) — HLS playback support, loaded from jsDelivr.
- [dash.js](https://github.com/Dash-Industry-Forum/dash.js) — MPEG-DASH playback support, loaded from jsDelivr.

These projects retain their own licenses and trademarks.

## User responsibility

Only install addons and access media that you are authorized to use. Addon requests are made directly from your browser to the addon provider. Providers may receive your IP address and request metadata. Browser CORS rules, codecs, DRM, and provider restrictions can prevent playback.

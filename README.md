<img src="custom_components/panelcomfort/brand/icon.png" alt="" width="64" height="64" align="right">

# PanelComfort

Dims a rooted LG webOS TV in the evening and brightens it in the morning.

[![Add to Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=vibribbonee&repository=panelcomfort-webos&category=integration)

![PanelComfort on the TV: quick settings, the backlight now and today's curve](docs/tv-app.jpg)

## Features

- **Fades the backlight** on a schedule, with the sun, or with a room-light sensor.
- **Eye Comfort** (warmer colours) in the evening, on its own timing.
- **Movie Mode**: one brightness while you watch, then back to the schedule.
- **Ambient LEDs**: dims HyperHDR along with the TV.
- **Home Assistant**: settings and status as entities (optional).

It runs as a service on the TV, so it keeps working with the app closed. When the sun times or the light sensor are missing, it falls back to the clock.

## Install

1. In **Homebrew Channel → Settings → Add repository**, add the [catalog](https://raw.githubusercontent.com/vibribbonee/webos-homebrew-catalog/main/repo.json) and install **PanelComfort**. Or get the IPK from [Releases](https://github.com/vibribbonee/panelcomfort-webos/releases/latest).
2. Open PanelComfort and press OK on **Set up**. It installs the service and finds your location.

Up and Down pick a setting, Left and Right change it. Changes save on their own.

![The Schedule page: when dimming and brightening start, and how long the fade takes](docs/schedule.jpg)

### With Home Assistant

1. On the TV, turn on **Connections → Home Assistant**.
2. Install the integration with the button above and restart Home Assistant. Accept the discovered TV, or add **PanelComfort** with the TV's address and port `8765`.

The first Home Assistant that connects is the only one that can control the TV. **Forget Home Assistant** on the TV lets another one pair.

## Security

- Never forward the TV's ports to the internet.
- The optional browser dashboard has no login: turn it on only on a home network you trust.
- Webhook links are secrets.
- **Set up** guesses your location from your internet address (ipapi.co). With a VPN it can be off; type coordinates in the browser dashboard instead.

[Settings and troubleshooting](docs/settings.md) · [Release notes](https://github.com/vibribbonee/panelcomfort-webos/releases/latest)

Tested on LG UP78 (43UP78006LB), webOS 6.3.2-425.

## Contributing

Pull requests are welcome. Describe the change and how you tested it.

[MIT license](LICENSE). OpenAI Codex assisted with development, testing, and documentation.

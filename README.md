<img src="custom_components/panelcomfort/brand/icon.png" alt="" width="64" height="64" align="right">

# PanelComfort

Automatically dim a rooted LG webOS TV in the evening and brighten it during the day.

[![Add to Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=vibribbonee&repository=panelcomfort-webos&category=integration)

## Features

- **Automatic backlight.** Fade the panel on a clock schedule, follow the sun, or use a room-light sensor.
- **Separate Eye Comfort controls.** Set its own hours, use a lux threshold, or switch it on or off.
- **Movie Mode.** Use a temporary brightness target and return to the schedule when you’re done.
- **HyperHDR and Home Assistant.** Adjust ambient LEDs with the TV and expose settings and status in Home Assistant.

![PanelComfort’s preview of the daily backlight curve and evening fade](docs/brightness-curve.jpg)

## Install

1. On the TV, open **Homebrew Channel → Settings → Add repository** and enter the [Homebrew catalog URL](https://raw.githubusercontent.com/vibribbonee/webos-homebrew-catalog/main/repo.json). Install **PanelComfort**, or download the [IPK from Releases](https://github.com/vibribbonee/panelcomfort-webos/releases/latest).
2. Open PanelComfort and press OK on **Set up**. That installs the service and finds your location. Changes save on their own.
3. For Home Assistant control, turn on **Connections → Home Assistant** on the TV and install the integration with the button above. Restart Home Assistant and accept discovery, or add **PanelComfort** with the TV’s address and port `8765`.

On new installs, fine-tuning settings such as solar coordinates, schedule offsets, and lux bounds start hidden. Enable them on the device page when you need them.

Tested on LG UP78 (43UP78006LB), webOS 6.3.2-425.

## Use it

Use the arrows on the remote: Up and Down pick a setting, Left and Right change it, Back returns to the menu.

- **Quick settings** has Movie Mode and the main on/off switches.
- **Ambient LEDs → Test connection** finds HyperHDR and its instances. A HyperHDR server elsewhere on the network, its token and the webhook address are set in the browser dashboard.
- The app restarts a stopped service and updates an old one on its own. **TV service** shows its state.

The Home Assistant API pairs on first use: the first Home Assistant that connects gets a secret token, and only it can control the TV from then on (**Forget Home Assistant** in the TV app pairs a different one). The optional browser dashboard has no login, so enable it only on a trusted home network. Open it by the TV's IP address or a local name (such as `lgtv.local`); the TV refuses other names, so web pages can't reach it through tricks with their own domain.

Never forward the TV's ports to the internet. Webhook links are secrets: anyone on your network with one can control the TV. **Schedule → Location** guesses your location from your internet address (ipapi.co), so it can be off with a VPN; you can type coordinates in the browser dashboard instead. HDR-only picture changes are caught where the firmware reports them; the regular schedule corrects the rest.

[Settings and troubleshooting](docs/settings.md) · [Release notes](https://github.com/vibribbonee/panelcomfort-webos/releases/latest)

## Contributing

Pull requests are welcome. Describe the change and how you tested it.

[MIT license](LICENSE). OpenAI Codex assisted with development, testing, and documentation.

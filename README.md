# Torpedo Riptide

**Torpedo Riptide v1** — an original hand-drawn ship battle browser game.

Sail with weighty momentum, fire cannon broadsides and torpedoes, collect loot, grow your ship, and climb the chart against crafty AI bots. Purely client-side; no accounts, analytics, or servers.

## Play

After GitHub Pages is enabled (Settings → Pages → Source: **GitHub Actions**), the game is at:

https://erdtheturd.github.io/torpedo-riptide/

## Develop

```bash
npm install
npm run dev
npm run build
```

## Controls

- **WASD / arrows** — sail
- **Q / E** or **left / right click** — port / starboard broadside
- **Space / F** — torpedo
- Optional mouse steer (ship heads toward cursor)
- Touch: virtual stick + PORT / STARBOARD / TORPEDO
- **/** (or the **/** button on touch): local command bar. `/god-mode` toggles God mode (also `/god-mode on` / `off`). Commands stay on your device; there is no chat. While God mode is on, the **Auto Drive** button (or `/autodrive`, `/autodrive on`, `/autodrive off`) lets the ship hunt and sink enemies on its own, around islands, until you switch it off. It honors `/friendly`.

## License

Code and original art for this project are provided for the Torpedo Riptide repository. Fonts: Fondamento and IM Fell English (SIL Open Font License), self-hosted.

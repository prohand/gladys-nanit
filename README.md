# Nanit

Nanit baby monitors in Gladys: nursery temperature, humidity and light level, motion and sound detection, night light and camera power, through the Nanit cloud.

_Babyphones Nanit dans Gladys : température, humidité, mouvements, sons et veilleuse de la chambre._

An external integration for [Gladys Assistant](https://gladysassistant.com), built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) (`^0.16.1`), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

> Status: in development. Follow the progress in the [issues](https://github.com/prohand/gladys-nanit/issues).

## Install

From Gladys: **Integrations** → external integrations store → **Nanit** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

Edit in the browser: https://github.dev/prohand/gladys-nanit · Open in a codespace: https://codespaces.new/prohand/gladys-nanit

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-nanit:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)

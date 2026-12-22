# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

### Fixed

- An error of Gladys while the connection status is reported (restart, too many
  requests) no longer stops the integration.

## [1.1.0] - 2026-12-02

### Added

- First version of the Nanit integration, created from the Gladys JavaScript template.
- Sign-in to the Nanit cloud with the account e-mail, password and the verification code
  Nanit sends (SMS or e-mail); the session is stored and renewed on its own.
- One device per Nanit camera: nursery temperature, humidity and light level, motion and
  sound detection, night light (on/off, brightness) and camera power (sleep mode).
- Scene triggers: motion detected, sound detected, camera online or offline.
- Scene actions: night light, camera on/off, read the sensors.
- "Nanit nursery" dashboard widget, with night light and camera power buttons.
- Documentation in English, French, German and Spanish.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version, 0.16.1.

### Removed

- The template's example devices, weather driver and their tests.

[Unreleased]: https://github.com/prohand/gladys-nanit/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-nanit/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-nanit/releases/tag/v1.1.0

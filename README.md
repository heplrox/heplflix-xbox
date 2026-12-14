# Heplflix for Xbox

Heplflix for Xbox is a controller-first UWP client for Xbox consoles. It opens the Heplflix interface at `https://watch.heplflix.net` and uses native Xbox playback when supported.

## Install on an Xbox

The Xbox must be in Developer Mode. Download the latest release bundle and certificate, trust the certificate through Xbox Device Portal, then install the `.appxbundle` together with the dependency packages included in the release archive.

This app is distributed for sideloading and is not an Xbox Store package.

## Build

Requirements:

- Visual Studio 2022 Build Tools with the Universal Windows Platform build tools
- Windows 11 SDK 10.0.26100
- x64 Release configuration
- A package-signing certificate whose subject matches the manifest publisher

Build `JellyfinUwp.sln` with the `Release|x64` configuration. Xbox no longer supports x86 UWP packages.

## Upstream and license

This project is based on the official [Jellyfin for Xbox](https://github.com/jellyfin/jellyfin-xbox) client and retains its GPL-2.0 license. Jellyfin and its contributors are credited for the original Xbox client, playback engines, controller integration, localization, and ongoing upstream work.

(function (appName, appVersion, deviceName, supportsHdr10, supportsDolbyVision, supports4k, forceHevcSupport) {
    'use strict';

    // Jellyfin Web places its own logo in #reactRoot before the application
    // mounts. The Xbox package already has a branded native splash, so remove
    // the redundant web splash before it can paint.
    const splashBlockerStyle = document.createElement('style');
    splashBlockerStyle.id = 'heplflix-hide-jellyfin-splash';
    splashBlockerStyle.textContent = '.splashLogo { display: none !important; visibility: hidden !important; opacity: 0 !important; background-image: none !important; }';
    (document.head || document.documentElement).appendChild(splashBlockerStyle);

    const removeJellyfinSplash = () => {
        const splashLogos = document.querySelectorAll('.splashLogo');
        for (const splashLogo of splashLogos) {
            splashLogo.remove();
        }
    };
    const splashObserver = new MutationObserver(removeJellyfinSplash);
    splashObserver.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', removeJellyfinSplash, { once: true });
    window.setTimeout(() => splashObserver.disconnect(), 15000);

    console.log('Windows UWP adapter');

    const xbox = deviceName.toLowerCase().indexOf('xbox') !== -1;
    const mobile = deviceName.toLowerCase().indexOf('mobile') !== -1;

    console.debug('NativeShell capability flags', {
        deviceName,
        supportsHdr10,
        supportsDolbyVision,
        supports4k,
        forceHevcSupport
    });

    function detectHevcSupport() {
        const videoElement = document.createElement('video');
        if (!videoElement || !videoElement.canPlayType) {
            return false;
        }

        return [
            'video/mp4; codecs="hvc1.1.L120"',
            'video/mp4; codecs="hev1.1.L120"',
            'video/mp4; codecs="hvc1.1.0.L120"',
            'video/mp4; codecs="hev1.1.0.L120"'
        ].some(codec => videoElement.canPlayType(codec).replace(/no/, ''));
    }

    function postMessage(type, args = {}) {
        console.debug(`AppHost.${type}`, args);
        const payload = {
            'type': type,
            'args': args
        };

        window.chrome.webview.postMessage(JSON.stringify(payload));
    }

    const AppInfo = {
        deviceName: deviceName,
        appName: appName,
        appVersion: appVersion
    };

    // List of supported features
    const SupportedFeatures = [
        'displaylanguage',
        'displaymode',
        'exit',
        'exitmenu',
        'externallinkdisplay',
        'externallinks',
        'htmlaudioautoplay',
        'htmlvideoautoplay',
        'multiserver',
        'otherapppromotions',
        'screensaver',
        'subtitleappearancesettings',
        'subtitleburnsettings',
        'targetblank'
    ];

    if (xbox || mobile) {
        SupportedFeatures.push('physicalvolumecontrol');
    }

    SupportedFeatures.push('clientsettings');

    console.debug('SupportedFeatures', SupportedFeatures);

    window.NativeShell = {
        AppHost: {
            init: function () {
                console.debug('AppHost.init', AppInfo);
                return Promise.resolve(AppInfo);
            },

            appName: function () {
                console.debug('AppHost.appName', AppInfo.appName);
                return AppInfo.appName;
            },

            appVersion: function () {
                console.debug('AppHost.appVersion', AppInfo.appVersion);
                return AppInfo.appVersion;
            },

            deviceName: function () {
                console.debug('AppHost.deviceName', AppInfo.deviceName);
                return AppInfo.deviceName;
            },

            exit: function () {
                postMessage('exit');
            },

            getDefaultLayout: function () {
                let layout;
                if (xbox) {
                    layout = 'tv';
                } else if (mobile) {
                    layout = 'mobile';
                } else {
                    layout = 'desktop';
                }
                console.debug('AppHost.getDefaultLayout', layout);
                return layout;
            },

            getDeviceProfile: function (profileBuilder) {
                console.debug('AppHost.getDeviceProfile');
                const options = {};
                if (forceHevcSupport === true || detectHevcSupport()) {
                    options.supportsHevc = true;
                }
                if (supportsHdr10 != null) {
                    options.supportsHdr10 = supportsHdr10;
                }
                if (supportsDolbyVision != null) {
                    options.supportsDolbyVision = supportsDolbyVision;
                }
                if (xbox) {
                    // MSE cannot decode AC3 in HLS fMP4 despite WebView2 reporting support.
                    options.disableHlsVideoAudioCodecs = ['ac3', 'eac3'];
                    if (supports4k === true) {
                        options.maxVideoWidth = 3840;
                    }
                }
                console.debug('AppHost.getDeviceProfile.options', options);
                return profileBuilder(options);
            },

            supports: function (command) {
                const isSupported = command && SupportedFeatures.indexOf(command.toLowerCase()) !== -1;
                console.debug('AppHost.supports', {
                    command: command,
                    isSupported: isSupported
                });
                return isSupported;
            }
        },

        enableFullscreen: function (videoInfo) {
        },

        disableFullscreen: function () {
            postMessage('disableFullscreen');
        },

        getPlugins: function () {
            console.debug('getPlugins');
            postMessage('loaded');
            return UWP_NATIVE_PLAYER_ENABLED ? ["UwpXboxHdmiSetupPlugin", "UwpNativeVideoPlayer"] : ["UwpXboxHdmiSetupPlugin"];
        },

        selectServer: function () {
            postMessage('selectServer');
        },

        openClientSettings: function () {
            postMessage('openClientSettings');
        }
    };
})(APP_NAME, APP_VERSION, DEVICE_NAME, SUPPORTS_HDR, SUPPORTS_DOVI, SUPPORTS_4K, FORCE_HEVC_SUPPORT);


/**
 * Plugin build to toggle attached HDMI monitors
 * Follows: https://github.com/jellyfin/jellyfin-web/blob/master/src/types/plugin.ts
 */
class UwpXboxHdmiSetupPlugin {
    constructor(pluginOptions) {
        this.name = "UwpXboxHdmiSetupPlugin";
        this.id = "UwpXboxHdmiSetupPlugin";
        this.type = "preplayintercept";
        this.priority = 0;
        this.PluginOptions = pluginOptions;
    }

    async intercept(options) {
        const item = options.item;
        if (!item) {
            return;
        }
        const mediaSourceId = options.mediaSourceId || item.MediaSourceId;
        let mediaStreams = null;
        let mediaSource = null;

        if (item.MediaSources == null || item.MediaSources.length === 0) {
            const apiClient = this.PluginOptions.ServerConnections.getApiClient(item.ServerId);
            const isLiveTv = ["TvChannel", "LiveTvChannel"].includes(item.Type);
            if (!isLiveTv) {
                const fullItem = await apiClient.getItem(apiClient.getCurrentUserId(), item.Id);
                if (fullItem?.MediaSources?.length > 0) {
                    mediaSource = fullItem.MediaSources.find(e => e.Id === mediaSourceId) || fullItem.MediaSources[0];
                    mediaStreams = mediaSource?.MediaStreams || null;
                }
                else {
                    mediaSource = fullItem;
                    mediaStreams = fullItem?.MediaStreams || null;
                }
            }
        }
        else {
            mediaSource = item.MediaSources.find(e => e.Id === mediaSourceId) || item.MediaSources[0];
            mediaStreams = mediaSource?.MediaStreams || null;
        }

        if (mediaStreams == null || mediaStreams.length == 0) {
            return;
        }

        const stream = mediaStreams.find(s => s.Type === 'Video');

        if (stream == null) {
            return;
        }

        const payload = {
            'type': "enableFullscreen",
            'args': {
                'videoWidth': stream.Width,
                'videoHeight': stream.Height,
                'videoFrameRate': (stream.AverageFrameRate || stream.RealFrameRate),
                'videoRangeType': stream.VideoRangeType
            }
        };

        console.debug('UwpXboxHdmiSetupPlugin.enableFullscreen', payload.args);
        window.chrome.webview.postMessage(JSON.stringify(payload));
        await new Promise(resolve => setTimeout(resolve, 3000)); // wait 3 sec before continuing with playback to setup display
    }
}

window["UwpXboxHdmiSetupPlugin"] = async () => UwpXboxHdmiSetupPlugin;

/**
 * Makes the jellyfin-web page transparent while a native video surface is rendered behind the WebView2,
 * so only the web OSD is drawn on top of the native video. Driven by 'host.nativeSurfaceChanged'
 * messages that are posted by the UWP host (JellyfinWebViewModel).
 */
const UwpNativeSurfaceTransparency = (() => {
    const styleElementId = 'uwp-native-surface-transparency';
    const transparentSelectors = [
        'html',
        'body',
        '.skinBody',
        '.backgroundContainer',
        '.backdropContainer',
        '.videoOsdPage',
        '#videoOsdPage'
    ];

    function enableTransparentPageBackground() {
        let styleElement = document.getElementById(styleElementId);
        if (!styleElement) {
            styleElement = document.createElement('style');
            styleElement.id = styleElementId;
            document.head.appendChild(styleElement);
        }

        styleElement.textContent = transparentSelectors.join(',')
            + '{background:transparent !important;background-color:transparent !important;}';
    }

    function disableTransparentPageBackground() {
        const styleElement = document.getElementById(styleElementId);
        if (styleElement) {
            styleElement.remove();
        }
    }

    function onHostMessage(event) {
        let message = event.data;
        if (typeof message === 'string') {
            try {
                message = JSON.parse(message);
            } catch {
                return;
            }
        }

        if (!message || message.type !== 'host.nativeSurfaceChanged') {
            return;
        }

        if (message.args && message.args.visible) {
            enableTransparentPageBackground();
        } else {
            disableTransparentPageBackground();
        }
    }

    if (window.chrome && window.chrome.webview) {
        window.chrome.webview.addEventListener('message', onHostMessage);
    }

    return { enableTransparentPageBackground, disableTransparentPageBackground };
})();

const UWP_NATIVE_PLAYER_ENABLED = 'PLAYER_MODE' !== 'Web';

// Identity of the player as it is shown in the jellyfin-web playback info and logs.
// The configured mode is injected by the host (Native = Windows MediaPlayer, Vlc = LibVLC).
const uwpConfiguredPlayerMode = 'PLAYER_MODE';
const uwpPlayerIdentity = uwpConfiguredPlayerMode === 'Vlc'
    ? { id: 'uwpvlcvideoplayer', name: 'VLC Player (UWP)' }
    : { id: 'uwpmediaplayervideoplayer', name: 'Windows Media Player (UWP)' };

/**
 * Media player plugin that delegates playback to the native UWP host (MediaPlayer or VLC).
 * Follows the contract of src/plugins/htmlVideoPlayer/plugin.js.
 */
class UwpNativeVideoPlayer {
    constructor(pluginOptions) {
        this.name = uwpPlayerIdentity.name;
        this.id = uwpPlayerIdentity.id;
        this.type = 'mediaplayer';
        this.mediaType = 'Video';
        this.priority = -1;
        this.isLocalPlayer = true;
        this.PluginOptions = pluginOptions;
        this._events = pluginOptions.events;
        this._src = null;
        this._blockedItems = new Set();
        this._positionMs = 0;
        this._durationMs = 0;
        this._paused = false;
        this._volume = 100;
        this._muted = false;
        this._playResolve = null;
        this._playReject = null;
        this._subtitles = [];
        this._onHostMessage = (e) => this._handleHostMessage(e.data);
        window.chrome.webview.addEventListener('message', this._onHostMessage);
    }

    _post(type, args = {}) {
        window.chrome.webview.postMessage(JSON.stringify({ type: 'player.' + type, args: args }));
    }

    _trigger(name, args) {
        this._events.trigger(this, name, args || []);
    }

    _handleHostMessage(message) {
        if (typeof message === 'string') {
            try { message = JSON.parse(message); } catch { return; }
        }
        if (!message || message.type !== 'player.event' || !this._src) {
            return;
        }
        const a = message.args;
        this._positionMs = a.positionMs;
        if (a.durationMs > 0) {
            this._durationMs = a.durationMs;
        }
        switch (a.name) {
            case 'opened':
                console.log('[' + uwpPlayerIdentity.name + '] opened duration=' + a.durationMs);
                this._volume = a.volume;
                this._muted = a.muted;
                if (this._playResolve) {
                    this._playResolve();
                    this._playResolve = null;
                    this._playReject = null;
                    const appRouter = this.PluginOptions.appRouter;
                    if (this._openOsd && appRouter && appRouter.showVideoOsd) {
                        this._openOsd = false;
                        // wait until playbackmanager has registered this player as the current player
                        setTimeout(() => {
                            Promise.resolve(appRouter.showVideoOsd()).catch(err => console.error('showVideoOsd failed', err));
                        }, 100);
                    }
                }
                this._paused = false;
                this._trigger('unpause');
                break;
            case 'timeupdate':
                this._trigger('timeupdate');
                break;
            case 'pause':
                if (!this._paused) {
                    this._paused = true;
                    this._trigger('pause');
                }
                break;
            case 'unpause':
                if (this._paused) {
                    this._paused = false;
                    this._trigger('unpause');
                }
                break;
            case 'volumechange':
                this._volume = a.volume;
                this._muted = a.muted;
                this._trigger('volumechange');
                break;
            case 'ended':
                console.log('[' + uwpPlayerIdentity.name + '] ended');
                this._finish();
                break;
            case 'error':
                console.error('Native player error, falling back to web player', a.message);
                this._fallbackToWeb();
                break;
        }
    }

    _fallbackToWeb() {
        const playbackManager = this.PluginOptions.playbackManager;
        const opts = this._lastPlayOptions;
        const item = opts && opts.item;
        console.warn('[' + uwpPlayerIdentity.name + '] fallback requested. item=' + (item && item.Id) + ' hasPlaybackManager=' + !!playbackManager + ' src=' + this._src);
        if (!item || !playbackManager || !this._src) {
            this._trigger('error', [{ type: 'mediadecodeerror' }]);
            return;
        }
        const startTicks = this._positionMs > 0 ? this._positionMs * 10000 : (opts.playerStartPositionTicks || 0);
        this._blockedItems.add(item.Id);
        console.warn('[' + uwpPlayerIdentity.name + '] blocked item ' + item.Id + ', restarting with web player at ticks=' + startTicks);
        this._src = null;
        this._post('destroy');
        if (this._playResolve) {
            this._playResolve();
            this._playResolve = null;
            this._playReject = null;
        }
        const ms = opts.mediaSource || {};
        setTimeout(() => {
            Promise.resolve(playbackManager.play({
                ids: [item.Id],
                serverId: item.ServerId,
                startPositionTicks: startTicks,
                mediaSourceId: ms.Id,
                audioStreamIndex: ms.DefaultAudioStreamIndex,
                subtitleStreamIndex: ms.DefaultSubtitleStreamIndex
            })).catch(err => console.error('Web fallback failed', err));
        }, 200);
    }

    _isBlocked(item) {
        const blocked = !!item && this._blockedItems.has(item.Id);
        if (blocked) {
            console.log('[' + uwpPlayerIdentity.name + '] item ' + item.Id + ' is blocked, declining playback');
        }
        return blocked;
    }

    _finish() {
        const src = this._src;
        this._src = null;
        this._post('stop');
        this._trigger('stopped', [{ src: src }]);
    }

    currentSrc() { return this._src; }

    canPlayMediaType(mediaType) { return (mediaType || '').toLowerCase() === 'video'; }

    canPlayItem(item) { return !this._isBlocked(item); }

    canPlayUrl() { return true; }

    getDeviceProfile() {
        const caps = NATIVE_CODEC_SUPPORT;
        const enabled = (group, list) => list.filter((c) => (caps[group] || {})[c] === true);
        const hasCaps = Object.keys(caps.video || {}).length > 0;
        const videoCodecs = hasCaps ? enabled('video', ['h264', 'hevc', 'mpeg2video', 'vc1', 'vp8', 'vp9']) : ['h264'];
        const audioCodecs = hasCaps ? enabled('audio', ['aac', 'ac3', 'eac3', 'mp3', 'flac', 'opus', 'vorbis', 'dts']) : ['aac', 'mp3'];
        const containers = 'mp4,m4v,mkv,mov,ts,webm,avi';
        return Promise.resolve({
            Name: uwpPlayerIdentity.name,
            MaxStreamingBitrate: 120000000,
            MaxStaticBitrate: 400000000,
            MusicStreamingTranscodingBitrate: 384000,
            DirectPlayProfiles: [
                { Type: 'Video', Container: containers, VideoCodec: videoCodecs.join(','), AudioCodec: audioCodecs.join(',') },
                { Type: 'Audio', AudioCodec: audioCodecs.join(',') }
            ],
            TranscodingProfiles: [{
                Container: 'ts', Type: 'Video', AudioCodec: audioCodecs.filter((c) => ['aac', 'mp3', 'ac3', 'eac3'].includes(c)).join(',') || 'aac',
                VideoCodec: videoCodecs.filter((c) => ['h264', 'hevc'].includes(c)).join(',') || 'h264', Context: 'Streaming', Protocol: 'hls',
                MaxAudioChannels: '6', MinSegments: '1', BreakOnNonKeyFrames: true
            }],
            ContainerProfiles: [],
            CodecProfiles: [],
            SubtitleProfiles: [
                { Format: 'srt', Method: 'External' },
                { Format: 'vtt', Method: 'External' },
                { Format: 'ass', Method: 'External' },
                { Format: 'ssa', Method: 'External' },
                { Format: 'srt', Method: 'Embed' },
                { Format: 'ass', Method: 'Embed' },
                { Format: 'ssa', Method: 'Embed' },
                { Format: 'subrip', Method: 'Embed' },
                { Format: 'pgssub', Method: 'Embed' },
                { Format: 'dvdsub', Method: 'Embed' }
            ]
        });
    }

    getSupportedFeatures() { return ['SetAspectRatio']; }

    supports() { return false; }

    play(options) {
        console.log('[' + uwpPlayerIdentity.name + '] play item=' + (options.item && options.item.Id) + ' url=' + options.url + ' startTicks=' + (options.playerStartPositionTicks || 0));
        this._lastPlayOptions = options;
        this._src = options.url;
        this._positionMs = 0;
        this._durationMs = 0;
        this._paused = false;

        const streams = (options.mediaSource && options.mediaSource.MediaStreams) || [];
        const apiClient = options.item && this.PluginOptions.ServerConnections.getApiClient(options.item.ServerId);
        const audioStreams = streams.filter(s => s.Type === 'Audio').map(s => s.Index);
        const subtitles = streams.filter(s => s.Type === 'Subtitle').map(s => {
            const external = s.DeliveryMethod === 'External' && s.DeliveryUrl;
            return { index: s.Index, url: external ? (apiClient ? apiClient.getUrl(s.DeliveryUrl) : s.DeliveryUrl) : '' };
        });
        this._subtitles = subtitles;

        const ticks = options.playerStartPositionTicks || 0;
        this._openOsd = !!options.fullscreen;
        return new Promise((resolve, reject) => {
            this._playResolve = resolve;
            this._playReject = reject;
            this._post('play', {
                url: options.url,
                startPositionMs: ticks / 10000,
                audioStreamIndex: options.mediaSource && options.mediaSource.DefaultAudioStreamIndex != null ? options.mediaSource.DefaultAudioStreamIndex : -1,
                subtitleStreamIndex: options.mediaSource && options.mediaSource.DefaultSubtitleStreamIndex != null ? options.mediaSource.DefaultSubtitleStreamIndex : -1,
                audioStreams: audioStreams,
                subtitles: subtitles
            });
        });
    }

    stop(destroyPlayer) {
        const src = this._src;
        this._src = null;
        this._post(destroyPlayer ? 'destroy' : 'stop');
        if (src) {
            this._trigger('stopped', [{ src: src }]);
        }
        return Promise.resolve();
    }

    destroy() {
        this._post('destroy');
    }

    pause() { this._post('pause'); }

    unpause() { this._post('unpause'); }

    paused() { return this._paused; }

    currentTime(val) {
        if (val != null) {
            this._positionMs = val;
            this._post('seek', { positionMs: val });
            return;
        }
        return this._positionMs;
    }

    duration() { return this._durationMs > 0 ? this._durationMs : null; }

    seekable() { return this._durationMs > 0; }

    getBufferedRanges() { return []; }

    volume(val) {
        if (val != null) {
            this._volume = val;
            this._post('volume', { volume: val, muted: this._muted });
            return;
        }
        return this._volume;
    }

    getVolume() { return this._volume; }

    setVolume(val) { this.volume(val); }

    volumeUp() { this.volume(Math.min(100, this._volume + 2)); }

    volumeDown() { this.volume(Math.max(0, this._volume - 2)); }

    isMuted() { return this._muted; }

    setMute(mute) {
        this._muted = !!mute;
        this._post('volume', { volume: this._volume, muted: this._muted });
    }

    setAudioStreamIndex(index) { this._post('audioTrack', { index: index }); }

    setSubtitleStreamIndex(index) { this._post('subtitleTrack', { index: index }); }

    canSetAudioStreamIndex() { return true; }

    setSubtitleOffset() { }

    getSubtitleOffset() { return 0; }

    getStats() { return Promise.resolve({ categories: [] }); }

    setAspectRatio() { }

    getAspectRatio() { return 'auto'; }

    getSupportedAspectRatios() { return []; }

    resetSubtitleOffset() { }

    enableShowingSubtitleOffset() { }

    disableShowingSubtitleOffset() { }

    isShowingSubtitleOffsetEnabled() { return false; }
}

window["UwpNativeVideoPlayer"] = async () => UwpNativeVideoPlayer;

if (!window.consoleXboxOverride)
{
    window.consoleXboxOverride = true;
    const logOverride = function(logLevel) {
        let oldLogLevel = console[logLevel];
        console[logLevel] = function () {
            oldLogLevel.apply(console, arguments);
            let argsArray = Array.from(arguments);
            window.chrome.webview.postMessage(JSON.stringify({ type: "log", args: { level: logLevel, messages: argsArray } }));
        }
    }
    // debug is intentionally commented out as it can overwhelm the interopt layer. Uncomment for troubleshooting if needed.
    //logOverride("debug");
    logOverride("error");
    logOverride("log");
    logOverride("warn");
    logOverride("info");
}

(() => {
  if (window.__uwpStorageHookInstalled) return;
  window.__uwpStorageHookInstalled = true;

  const post = (key, value) => {
    window.chrome.webview.postMessage(JSON.stringify({
      type: "updateAccessToken",
      args: { accessToken: value ?? "" }
    }));
  };

  const origSetItem = Storage.prototype.setItem;
  const origRemoveItem = Storage.prototype.removeItem;
  const origClear = Storage.prototype.clear;

  Storage.prototype.setItem = function (key, value) {
    origSetItem.apply(this, arguments);
    if (key === "access_token") post(key, value);
    if (key === "jellyfin_credentials") {
      try { post(key, JSON.parse(value)?.Servers?.[0]?.AccessToken ?? ""); } catch { post(key, ""); }
    }
  };

  Storage.prototype.removeItem = function (key) {
    origRemoveItem.apply(this, arguments);
    if (key === "access_token" || key === "jellyfin_credentials") post(key, "");
  };

  Storage.prototype.clear = function () {
    origClear.apply(this, arguments);
    post("access_token", "");
  };
})();

/*
 * Heplflix ten-foot home shell
 *
 * Jellyfin Web remains responsible for authentication, browsing, details and
 * playback.  On the home route we replace its generic Xbox header with the
 * same navigation model and visual hierarchy used by the Heplflix Android TV
 * client.  Keeping this at the shell boundary also means server upgrades do
 * not fork the playback implementation.
 */
if (false) (() => {
    if (window.__heplflixTvShellInstalled) return;
    window.__heplflixTvShellInstalled = true;

    const purple = '#a855f7';
    const style = document.createElement('style');
    style.id = 'heplflix-tv-shell-style';
    style.textContent = `
        :root {
            --heplflix-purple: ${purple};
            --heplflix-bg: #111113;
            --heplflix-panel: #19191c;
            --heplflix-control: #29292c;
            --heplflix-focus: #3a234b;
            --heplflix-muted: #b8b4bc;
            --heplflix-sidebar: 370px;
            --heplflix-topbar: 122px;
        }

        #heplflixTvChrome { display: none; }
        body.heplflix-home { background: var(--heplflix-bg) !important; }
        body.heplflix-home #heplflixTvChrome { display: block; }
        body.heplflix-home .skinHeader,
        body.heplflix-home .mainDrawer { display: none !important; }

        .heplflix-tv-topbar {
            position: fixed;
            z-index: 100001;
            top: 0;
            left: 0;
            right: 0;
            height: var(--heplflix-topbar);
            display: flex;
            align-items: center;
            gap: 16px;
            padding: 0 48px;
            box-sizing: border-box;
            color: white;
            background: rgba(10, 10, 12, .97);
        }
        .heplflix-tv-logo {
            width: 250px;
            height: 76px;
            object-fit: contain;
            object-position: left center;
            flex: 0 0 250px;
        }
        .heplflix-tv-logo-text {
            width: 250px;
            color: var(--heplflix-purple);
            font-size: 34px;
            font-weight: 800;
            letter-spacing: 1px;
        }
        .heplflix-tv-search {
            width: 780px;
            max-width: calc(100vw - 720px);
            min-width: 360px;
            height: 80px;
            display: flex;
            align-items: center;
            gap: 22px;
            padding: 0 34px;
            border: 4px solid transparent;
            border-radius: 40px;
            box-sizing: border-box;
            color: var(--heplflix-muted);
            background: var(--heplflix-control);
            font: inherit;
            font-size: 29px;
            text-align: left;
        }
        .heplflix-tv-search-icon { font-size: 38px; line-height: 1; }
        .heplflix-tv-spacer { flex: 1; }
        .heplflix-tv-icon-button {
            width: 88px;
            height: 88px;
            border: 4px solid transparent;
            border-radius: 26px;
            color: white;
            background: #29163d;
            font-size: 36px;
            display: grid;
            place-items: center;
        }
        .heplflix-tv-clock {
            width: 112px;
            color: white;
            font-size: 30px;
            text-align: right;
        }

        .heplflix-tv-sidebar {
            position: fixed;
            z-index: 100000;
            left: 0;
            top: var(--heplflix-topbar);
            bottom: 0;
            width: var(--heplflix-sidebar);
            padding: 34px 24px;
            box-sizing: border-box;
            overflow: hidden;
            color: var(--heplflix-muted);
            background: rgba(20, 20, 23, .96);
        }
        .heplflix-tv-nav {
            display: flex;
            flex-direction: column;
            gap: 7px;
        }
        .heplflix-tv-nav a,
        .heplflix-tv-nav button {
            width: 100%;
            min-height: 72px;
            display: flex;
            align-items: center;
            gap: 24px;
            padding: 0 24px;
            border: 4px solid transparent;
            border-left-width: 7px;
            border-radius: 10px;
            box-sizing: border-box;
            color: var(--heplflix-muted);
            background: transparent;
            text-decoration: none;
            font: inherit;
            font-size: 27px;
            text-align: left;
        }
        .heplflix-tv-nav .heplflix-active {
            color: var(--heplflix-purple);
            background: rgba(29, 29, 32, .82);
            border-left-color: var(--heplflix-purple);
        }
        .heplflix-tv-nav-icon {
            width: 38px;
            flex: 0 0 38px;
            text-align: center;
            font-size: 31px;
        }

        .heplflix-tv-search:focus,
        .heplflix-tv-icon-button:focus,
        .heplflix-tv-nav a:focus,
        .heplflix-tv-nav button:focus {
            outline: none !important;
            color: white !important;
            background: var(--heplflix-focus) !important;
            border-color: var(--heplflix-purple) !important;
            transform: scale(1.035);
        }

        body.heplflix-home .homePage {
            width: auto !important;
            max-width: none !important;
            min-height: 100vh;
            margin: 0 !important;
            padding: calc(var(--heplflix-topbar) + 10px) 0 80px var(--heplflix-sidebar) !important;
            box-sizing: border-box;
            background: var(--heplflix-bg) !important;
        }
        body.heplflix-home .homePage .sections,
        body.heplflix-home .homePage .homeSectionsContainer {
            padding: 0 0 0 108px !important;
        }
        body.heplflix-home .homePage .verticalSection {
            margin: 0 0 42px !important;
        }
        body.heplflix-home .homePage .sectionTitle,
        body.heplflix-home .homePage .sectionTitleTextButton {
            color: white !important;
            font-size: 36px !important;
            font-weight: 700 !important;
            letter-spacing: 0 !important;
            text-transform: none !important;
        }
        body.heplflix-home .homePage .itemsContainer {
            gap: 16px !important;
            scroll-padding-left: 8px;
        }
        body.heplflix-home .homePage .card {
            border-radius: 14px !important;
        }
        body.heplflix-home .homePage .card:focus,
        body.heplflix-home .homePage .card[data-isfocused='true'] {
            outline: 7px solid var(--heplflix-purple) !important;
            outline-offset: -2px;
            transform: scale(1.025);
        }
        body.heplflix-home .homePage .cardImageContainer,
        body.heplflix-home .homePage .cardContent {
            border-radius: 14px !important;
        }
        body.heplflix-home .homePage .cardText {
            color: white !important;
            font-size: 25px !important;
        }
        body.heplflix-home .homePage .cardText-secondary {
            color: var(--heplflix-muted) !important;
            font-size: 22px !important;
        }
        body.heplflix-home .heplflix-library-row { display: none !important; }
        body.heplflix-home .heplflix-continue-row .card {
            width: 166px !important;
            min-width: 166px !important;
        }
        body.heplflix-home .heplflix-continue-row .cardImageContainer {
            aspect-ratio: 2 / 3 !important;
            height: auto !important;
        }

        @media (max-width: 1500px) {
            :root { --heplflix-sidebar: 300px; }
            .heplflix-tv-logo, .heplflix-tv-logo-text { width: 210px; flex-basis: 210px; }
            .heplflix-tv-search { width: 620px; }
            body.heplflix-home .homePage .sections,
            body.heplflix-home .homePage .homeSectionsContainer { padding-left: 72px !important; }
        }
    `;

    const chrome = document.createElement('div');
    chrome.id = 'heplflixTvChrome';
    chrome.innerHTML = `
        <header class="heplflix-tv-topbar">
            <div id="heplflixTvLogoFallback" class="heplflix-tv-logo-text">HEPLFLIX</div>
            <button id="heplflixTvSearch" class="heplflix-tv-search" type="button">
                <span class="heplflix-tv-search-icon">⌕</span><span>Search Heplflix</span>
            </button>
            <div class="heplflix-tv-spacer"></div>
            <button id="heplflixTvSettings" class="heplflix-tv-icon-button" type="button" aria-label="Settings">⚙</button>
            <button id="heplflixTvAccount" class="heplflix-tv-icon-button" type="button" aria-label="Account">●</button>
            <div id="heplflixTvClock" class="heplflix-tv-clock"></div>
        </header>
        <aside class="heplflix-tv-sidebar"><nav id="heplflixTvNav" class="heplflix-tv-nav"></nav></aside>
    `;

    const normalize = value => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const visible = element => element && getComputedStyle(element).display !== 'none' && !element.classList.contains('hide');
    const clickFirst = selectors => {
        for (const selector of selectors) {
            const item = [...document.querySelectorAll(selector)].find(visible);
            if (item) { item.click(); return true; }
        }
        return false;
    };
    const clickByText = label => {
        const wanted = normalize(label);
        const candidates = document.querySelectorAll('.mainDrawer a, .mainDrawer button, a[data-id], button[data-id]');
        const item = [...candidates].find(candidate => normalize(candidate.textContent) === wanted);
        if (item) { item.click(); return true; }
        return false;
    };

    const icons = {
        home: '⌂', anime: '▣', hmtv: '▦', movies: '▦', playlists: '▰',
        'tv shows': '▣', 'live tv': '▤', more: '•••'
    };
    const preferred = ['Home', 'Anime', 'HMTV', 'Movies', 'Playlists', 'TV Shows', 'Live TV'];

    function buildNavigation() {
        const nav = document.getElementById('heplflixTvNav');
        if (!nav) return;
        const sourceLabels = [...document.querySelectorAll('.mainDrawer a, .mainDrawer button')]
            .map(item => item.textContent.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        const labels = [...preferred.filter(label => sourceLabels.some(source => normalize(source) === normalize(label))), 'More'];
        if (labels.length === 1) labels.unshift(...preferred);
        const signature = labels.join('|');
        if (nav.dataset.signature === signature) return;
        nav.dataset.signature = signature;
        nav.replaceChildren(...labels.map((label, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = index === 0 ? 'heplflix-active' : '';
            button.innerHTML = `<span class="heplflix-tv-nav-icon">${icons[normalize(label)] || '•'}</span><span>${label}</span>`;
            button.addEventListener('click', () => {
                if (label === 'More') clickFirst(['.mainDrawerButton', '.headerButtonLeft']);
                else clickByText(label);
            });
            return button;
        }));
    }

    function classifySections(home) {
        const sections = [...home.querySelectorAll('.verticalSection')];
        for (const section of sections) {
            const title = normalize(section.querySelector('.sectionTitle, .sectionTitleTextButton, h2')?.textContent);
            section.classList.toggle('heplflix-library-row', title === 'my media' || title === 'libraries');
            section.classList.toggle('heplflix-continue-row', title.includes('continue watching'));
        }
        const continueSection = sections.find(section => section.classList.contains('heplflix-continue-row'));
        const librarySection = sections.find(section => section.classList.contains('heplflix-library-row'));
        if (continueSection && librarySection && librarySection.parentElement === continueSection.parentElement) {
            continueSection.parentElement.insertBefore(continueSection, librarySection);
        }
    }

    function adoptLogo() {
        if (document.querySelector('.heplflix-tv-logo')) return;
        const source = document.querySelector('.skinHeader img, .headerLogo img, img.headerLogo');
        if (!source?.src) return;
        const image = document.createElement('img');
        image.className = 'heplflix-tv-logo';
        image.src = source.src;
        image.alt = 'Heplflix';
        document.getElementById('heplflixTvLogoFallback')?.replaceWith(image);
    }

    function update() {
        const homes = [...document.querySelectorAll('.homePage')];
        const home = homes.find(visible);
        document.body.classList.toggle('heplflix-home', Boolean(home));
        if (!home) return;
        adoptLogo();
        buildNavigation();
        classifySections(home);
    }

    function updateClock() {
        const clock = document.getElementById('heplflixTvClock');
        if (clock) clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }

    function start() {
        if (!document.head || !document.body) { requestAnimationFrame(start); return; }
        document.head.appendChild(style);
        document.body.appendChild(chrome);
        document.getElementById('heplflixTvSearch').addEventListener('click', () => clickFirst(['.headerSearchButton', '.btnSearch', '[data-action="search"]']));
        document.getElementById('heplflixTvSettings').addEventListener('click', () => clickFirst(['.headerSettingsButton', '.btnSettings', '[data-action="settings"]']) || clickByText('Settings'));
        document.getElementById('heplflixTvAccount').addEventListener('click', () => clickFirst(['.headerUserButton', '.headerButtonUser', '.btnUserViewHeader']));
        new MutationObserver(() => requestAnimationFrame(update)).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
        window.addEventListener('hashchange', update);
        updateClock();
        setInterval(updateClock, 30000);
        update();
    }

    start();
})();

/*
 * Heplflix Xbox home skin
 *
 * This revision deliberately keeps Jellyfin Web's own focusable controls and
 * controller navigation.  It only changes their presentation.  The earlier
 * prototype inserted a second focus tree, which made Xbox controller focus
 * ambiguous and could leave the home screen unusable.
 */
(() => {
    if (window.__heplflixXboxSkinInstalled) return;
    window.__heplflixXboxSkinInstalled = true;

    const style = document.createElement('style');
    style.id = 'heplflix-xbox-skin';
    style.textContent = `
        :root {
            --heplflix-purple: #a855f7;
            --heplflix-bg: #111113;
            --heplflix-panel: #19191c;
            --heplflix-control: #29292c;
            --heplflix-focus: #3a234b;
            --heplflix-muted: #b8b4bc;
            --heplflix-sidebar: 300px;
            --heplflix-topbar: 118px;
        }

        body.heplflix-xbox-home {
            background: var(--heplflix-bg) !important;
        }
        body.heplflix-xbox-home .skinHeader {
            position: fixed !important;
            z-index: 1001 !important;
            top: 0 !important;
            right: 0 !important;
            left: 0 !important;
            min-height: var(--heplflix-topbar) !important;
            padding: 0 42px !important;
            box-sizing: border-box !important;
            background: rgba(10, 10, 12, .97) !important;
            box-shadow: none !important;
        }
        body.heplflix-xbox-home .headerTop {
            min-height: var(--heplflix-topbar) !important;
            align-items: center !important;
        }
        body.heplflix-xbox-home .page.heplflix-browse-page {
            box-sizing: border-box !important;
            width: auto !important;
            max-width: none !important;
            margin: 0 !important;
            padding: calc(var(--heplflix-topbar) + 20px) 48px 70px calc(var(--heplflix-sidebar) + 24px) !important;
            scroll-padding-top: calc(var(--heplflix-topbar) + 18px);
        }
        body.heplflix-xbox-home.heplflix-xbox-library .page.heplflix-browse-page {
            padding-top: calc(var(--heplflix-topbar) + 82px) !important;
        }
        body.heplflix-xbox-home .skinHeader .headerTabs { padding-left: var(--heplflix-sidebar) !important; }
        body.heplflix-xbox-home :is(.skinHeader, .mainDrawer, .page) :is(button, a, [role="button"]):is(:focus-visible, [data-isfocused="true"]) {
            outline: 4px solid #c084fc !important;
            outline-offset: -4px !important;
        }
        body.heplflix-xbox-home .headerTabs,
        body.heplflix-xbox-home .emby-tabs-slider {
            display: none !important;
        }
        body.heplflix-xbox-home .headerLogo,
        body.heplflix-xbox-home .headerLogo img,
        body.heplflix-xbox-home .pageTitleWithLogo {
            max-width: 250px !important;
            max-height: 76px !important;
            object-fit: contain !important;
        }
        body.heplflix-xbox-home .headerButton {
            margin: 0 7px !important;
            border: 4px solid transparent !important;
            border-radius: 24px !important;
            background: #29163d !important;
        }
        body.heplflix-xbox-home .headerButton:focus,
        body.heplflix-xbox-home .headerButton[data-isfocused='true'] {
            color: white !important;
            border-color: var(--heplflix-purple) !important;
            background: var(--heplflix-focus) !important;
            transform: scale(1.06);
        }
        body.heplflix-xbox-home .headerSearchButton:focus,
        body.heplflix-xbox-home .headerSearchButton[data-isfocused='true'] {
            transform: none !important;
        }
        body.heplflix-xbox-home .headerButton[data-heplflix-settings='true'] {
            position: relative !important;
            color: transparent !important;
            background-color: #29163d !important;
        }
        body.heplflix-xbox-home .headerButton[data-heplflix-settings='true'] > *:not(.heplflix-settings-icon) {
            visibility: hidden !important;
        }
        body.heplflix-xbox-home .heplflix-settings-icon {
            position: absolute !important;
            top: 50% !important;
            left: 50% !important;
            width: 42px !important;
            height: 42px !important;
            margin: -21px 0 0 -21px !important;
            display: block !important;
            visibility: visible !important;
            pointer-events: none !important;
        }
        body.heplflix-xbox-home .heplflix-settings-icon img {
            display: block !important;
            width: 42px !important;
            height: 42px !important;
            visibility: visible !important;
            opacity: 1 !important;
        }
        body.heplflix-xbox-home .headerButton[data-heplflix-settings='true']::after {
            content: none !important;
        }
        body.heplflix-xbox-home .headerSearchButton {
            order: -1 !important;
            width: min(780px, 48vw) !important;
            height: 80px !important;
            margin-right: auto !important;
            padding: 0 32px !important;
            border-radius: 40px !important;
            color: var(--heplflix-muted) !important;
            background: var(--heplflix-control) !important;
            text-align: left !important;
        }
        body.heplflix-xbox-home .headerSearchButton::after {
            content: 'Search Heplflix';
            margin-left: 20px;
            font-size: 28px;
            vertical-align: middle;
        }

        body.heplflix-xbox-home .mainDrawer {
            display: block !important;
            visibility: visible !important;
            position: fixed !important;
            z-index: 1000 !important;
            top: var(--heplflix-topbar) !important;
            bottom: 0 !important;
            left: 0 !important;
            width: var(--heplflix-sidebar) !important;
            max-width: var(--heplflix-sidebar) !important;
            padding: 34px 20px !important;
            box-sizing: border-box !important;
            transform: none !important;
            opacity: 1 !important;
            pointer-events: auto !important;
            overflow-y: auto !important;
            color: var(--heplflix-muted) !important;
            background: rgba(20, 20, 23, .98) !important;
            box-shadow: none !important;
        }
        body.heplflix-xbox-home .mainDrawer-scrollContainer {
            padding: 0 !important;
        }
        body.heplflix-xbox-home .navMenuOption {
            min-height: 68px !important;
            margin: 5px 0 !important;
            padding: 0 22px !important;
            border: 4px solid transparent !important;
            border-left-width: 7px !important;
            border-radius: 10px !important;
            color: var(--heplflix-muted) !important;
            font-size: 25px !important;
        }
        body.heplflix-xbox-home .navMenuOption-selected {
            color: var(--heplflix-purple) !important;
            border-left-color: var(--heplflix-purple) !important;
            background: rgba(29, 29, 32, .9) !important;
        }
        body.heplflix-xbox-home .navMenuOption:focus,
        body.heplflix-xbox-home .navMenuOption[data-isfocused='true'] {
            color: white !important;
            border-color: var(--heplflix-purple) !important;
            background: var(--heplflix-focus) !important;
            transform: scale(1.025);
        }
        body.heplflix-xbox-home .drawer-dim,
        body.heplflix-xbox-home .mainDrawer-dim {
            display: none !important;
        }

        body.heplflix-xbox-home .homePage {
            width: auto !important;
            max-width: none !important;
            min-height: 100vh !important;
            margin: 0 !important;
            padding: calc(var(--heplflix-topbar) + 18px) 0 80px var(--heplflix-sidebar) !important;
            box-sizing: border-box !important;
            background: var(--heplflix-bg) !important;
        }
        body.heplflix-xbox-home .homePage .sections,
        body.heplflix-xbox-home .homePage .homeSectionsContainer {
            padding-left: 78px !important;
        }
        body.heplflix-xbox-home .homePage .verticalSection {
            margin: 0 0 40px !important;
        }
        body.heplflix-xbox-home .homePage .sectionTitle,
        body.heplflix-xbox-home .homePage .sectionTitleTextButton {
            color: white !important;
            font-size: 34px !important;
            font-weight: 700 !important;
            letter-spacing: 0 !important;
            text-transform: none !important;
        }
        body.heplflix-xbox-home .homePage .itemsContainer {
            gap: 15px !important;
            scroll-padding-left: 8px !important;
        }
        body.heplflix-xbox-home .homePage .card {
            border-radius: 13px !important;
        }
        body.heplflix-xbox-home .homePage .card:focus,
        body.heplflix-xbox-home .homePage .card[data-isfocused='true'] {
            outline: none !important;
            transform: scale(1.025) !important;
            transform-origin: center top !important;
        }
        body.heplflix-xbox-home .homePage .card:focus .cardImageContainer,
        body.heplflix-xbox-home .homePage .card[data-isfocused='true'] .cardImageContainer {
            outline: 7px solid var(--heplflix-purple) !important;
            outline-offset: -2px !important;
            box-shadow: none !important;
        }
        body.heplflix-xbox-home .homePage .card:focus .cardBox,
        body.heplflix-xbox-home .homePage .card[data-isfocused='true'] .cardBox {
            outline: none !important;
            box-shadow: none !important;
        }
        body.heplflix-xbox-home .homePage .cardImageContainer,
        body.heplflix-xbox-home .homePage .cardContent {
            border-radius: 13px !important;
        }
        body.heplflix-xbox-home .homePage .cardText {
            color: white !important;
            font-size: 24px !important;
        }
        body.heplflix-xbox-home .homePage .cardText-secondary {
            color: var(--heplflix-muted) !important;
            font-size: 21px !important;
        }
        body.heplflix-xbox-home .heplflix-library-row {
            display: none !important;
        }
        body.heplflix-xbox-home .heplflix-continue-row .card {
            width: clamp(320px, 21vw, 390px) !important;
            min-width: clamp(320px, 21vw, 390px) !important;
        }
        body.heplflix-xbox-home .heplflix-continue-row .cardImageContainer {
            aspect-ratio: 16 / 9 !important;
            height: auto !important;
        }

        body.heplflix-xbox-library .headerTabs,
        body.heplflix-xbox-library .emby-tabs-slider {
            display: flex !important;
            gap: 16px !important;
            padding: 8px 48px 14px !important;
            overflow-x: auto !important;
            background: var(--heplflix-bg) !important;
        }
        body.heplflix-xbox-library .emby-tab-button {
            min-height: 56px !important;
            padding: 0 26px !important;
            border: 4px solid transparent !important;
            border-radius: 30px !important;
            background: #1c1b20 !important;
            color: #ded9e3 !important;
            font-size: 23px !important;
            font-weight: 650 !important;
            text-transform: none !important;
        }
        body.heplflix-xbox-library .emby-tab-button-active {
            color: #fff !important;
            background: linear-gradient(135deg, #7130a8, #a855f7) !important;
        }
        body.heplflix-xbox-library .emby-tab-button:focus,
        body.heplflix-xbox-library .emby-tab-button[data-isfocused='true'] {
            border-color: var(--heplflix-purple) !important;
            color: #fff !important;
            background: var(--heplflix-focus) !important;
        }
        body.heplflix-xbox-home .libraryPage {
            box-sizing: border-box !important;
            width: auto !important;
            max-width: none !important;
            min-height: 100vh !important;
            margin: 0 !important;
            padding: calc(var(--heplflix-topbar) + 20px) 48px 80px calc(var(--heplflix-sidebar) + 68px) !important;
            background: var(--heplflix-bg) !important;
        }
        body.heplflix-xbox-home .libraryPage .sectionTitle,
        body.heplflix-xbox-home .libraryPage .pageTitle {
            color: #fff !important;
            font-size: 36px !important;
            font-weight: 700 !important;
            text-transform: none !important;
        }
        body.heplflix-xbox-home .libraryPage .itemsContainer.vertical-wrap {
            display: grid !important;
            grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)) !important;
            align-items: start !important;
            gap: 36px 24px !important;
            padding: 18px 0 50px !important;
        }
        body.heplflix-xbox-home .libraryPage .itemsContainer.vertical-wrap > .card {
            width: 100% !important;
            max-width: 245px !important;
            margin: 0 !important;
            border-radius: 13px !important;
        }
        body.heplflix-xbox-home .libraryPage .cardImageContainer,
        body.heplflix-xbox-home .libraryPage .cardContent { border-radius: 13px !important; }
        body.heplflix-xbox-home .libraryPage .card:focus,
        body.heplflix-xbox-home .libraryPage .card[data-isfocused='true'] {
            outline: none !important;
            transform: scale(1.035) !important;
        }
        body.heplflix-xbox-home .libraryPage .card:focus .cardImageContainer,
        body.heplflix-xbox-home .libraryPage .card[data-isfocused='true'] .cardImageContainer {
            outline: 7px solid var(--heplflix-purple) !important;
            outline-offset: -2px !important;
        }
        body.heplflix-xbox-home .libraryPage :is(.listPaging, .alphaPicker) {
            background: #19161e;
            border: 1px solid #3b2c49;
            border-radius: 8px;
            color: #f4f1f6;
        }

        body.heplflix-xbox-home .libraryPage :is(.listPaging, .alphaPicker, .emby-tabs-slider) :is(button, a):focus {
            outline: 2px solid var(--heplflix-purple);
            outline-offset: -2px;
            background-color: #352044;
        }

        body.heplflix-xbox-home .libraryPage .cardText { color: #fff !important; font-size: 23px !important; }
        body.heplflix-xbox-home .libraryPage .cardText-secondary { color: var(--heplflix-muted) !important; font-size: 20px !important; }

        @media (max-width: 1500px) {
            :root { --heplflix-sidebar: 270px; }
            body.heplflix-xbox-home .homePage .sections,
            body.heplflix-xbox-home .homePage .homeSectionsContainer { padding-left: 58px !important; }
            body.heplflix-xbox-home .headerSearchButton { width: min(620px, 43vw) !important; }
        }
    `;

    const normalize = value => (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const visible = element => {
        if (!element) return false;
        const computed = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return computed.display !== 'none' && computed.visibility !== 'hidden' && !element.classList.contains('hide') && rect.width > 0 && rect.height > 0;
    };
    let updatePending = false;
    let lastDirectionalFocus = null;

    const rectCenter = element => {
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };

    function focusElement(element) {
        if (!element) return false;
        lastDirectionalFocus = element;
        try {
            element.focus({ preventScroll: true });
        } catch (_) {
            element.focus();
        }
        try {
            element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } catch (_) { }
        return document.activeElement === element || element.contains(document.activeElement);
    }

    function directionalControl(element) {
        if (!element?.closest) return null;
        return element.closest('.card, .navMenuOption, .skinHeader .headerButton, .emby-tab-button, .heplflix-browse-page button');
    }

    function currentDirectionalControl(event) {
        const eventControl = directionalControl(event.target);
        if (eventControl && visible(eventControl)) return eventControl;

        const browserControl = directionalControl(document.activeElement);
        if (browserControl && visible(browserControl)) return browserControl;

        if (lastDirectionalFocus && visible(lastDirectionalFocus)) return lastDirectionalFocus;

        const marked = [...document.querySelectorAll('[data-isfocused="true"]')]
            .map(directionalControl)
            .filter((element, index, elements) => element && visible(element) && elements.indexOf(element) === index);
        return marked.length === 1 ? marked[0] : null;
    }

    function visibleCards(home) {
        return [...home.querySelectorAll('.card')].filter(card => visible(card) && !card.closest('.heplflix-library-row'));
    }

    function cardRows(home) {
        const rows = [];
        for (const card of visibleCards(home)) {
            const container = card.closest('.itemsContainer') || card.parentElement;
            const grid = container.classList.contains('vertical-wrap');
            const top = card.getBoundingClientRect().top;
            let row = rows.find(entry => entry.container === container && (!grid || Math.abs(entry.top - top) < 25));
            if (!row) {
                row = { container, top, cards: [] };
                rows.push(row);
            }
            row.cards.push(card);
        }
        for (const row of rows) {
            row.cards.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
        }
        return rows.sort((a, b) => a.cards[0].getBoundingClientRect().top - b.cards[0].getBoundingClientRect().top);
    }

    function headerControls() {
        const controls = [...document.querySelectorAll('.skinHeader .headerButton')].filter(visible);
        return [...new Set(controls)].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    }

    function sidebarOptions() {
        return [...document.querySelectorAll('.mainDrawer .navMenuOption')].filter(visible);
    }

    function firstCardNearestY(home, y) {
        const candidates = cardRows(home).map(row => row.cards[0]).filter(Boolean);
        return candidates.sort((a, b) => Math.abs(rectCenter(a).y - y) - Math.abs(rectCenter(b).y - y))[0];
    }

    function nearestCardByX(cards, x) {
        return [...cards].sort((a, b) => Math.abs(rectCenter(a).x - x) - Math.abs(rectCenter(b).x - x))[0];
    }

    function installDirectionalFocusRouting() {
        window.addEventListener('keydown', event => {
            if (!document.body.classList.contains('heplflix-xbox-home')) return;

            const keyCodes = {
                8: 'Back',
                27: 'Back',
                37: 'ArrowLeft',
                38: 'ArrowUp',
                39: 'ArrowRight',
                40: 'ArrowDown',
                166: 'Back',
                196: 'Back',
                198: 'SearchShortcut',
                203: 'ArrowUp',
                204: 'ArrowDown',
                205: 'ArrowLeft',
                206: 'ArrowRight',
                211: 'ArrowUp',
                212: 'ArrowDown',
                213: 'ArrowRight',
                214: 'ArrowLeft',
                461: 'Back'
            };
            const rawKeys = [event.key, event.code].filter(Boolean);
            const rawKey = rawKeys.find(value => value !== 'Unidentified') || rawKeys[0] || '';
            const keyCode = event.keyCode || event.which;
            let key = keyCodes[keyCode] || rawKey;
            if (rawKeys.some(value => /escape|backspace|browserback|goback|gamepadb/i.test(value))) {
                key = 'Back';
            } else if (rawKeys.some(value => /gamepady/i.test(value))) {
                key = 'SearchShortcut';
            } else if (rawKeys.some(value => /(?:arrow|dpad|navigation|thumbstick).*left/i.test(value))) {
                key = 'ArrowLeft';
            } else if (rawKeys.some(value => /(?:arrow|dpad|navigation|thumbstick).*right/i.test(value))) {
                key = 'ArrowRight';
            } else if (rawKeys.some(value => /(?:arrow|dpad|navigation|thumbstick).*up/i.test(value))) {
                key = 'ArrowUp';
            } else if (rawKeys.some(value => /(?:arrow|dpad|navigation|thumbstick).*down/i.test(value))) {
                key = 'ArrowDown';
            }
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Back', 'SearchShortcut'].includes(key)) return;

            const home = [...document.querySelectorAll('.homePage, .heplflix-browse-page')].find(visible);
            if (!home) return;
            if (event.target?.closest?.('input, textarea, select, [contenteditable="true"], .dialog')) return;

            const active = currentDirectionalControl(event);
            const card = active?.closest?.('.card');
            const navOption = active?.closest?.('.navMenuOption');
            const headers = headerControls();
            const headerIndex = headers.findIndex(control => control === active || control.contains(active));
            let target = null;

            if (key === 'SearchShortcut') {
                target = headers[0];
            }

            if (key === 'Back' && (card || headerIndex !== -1)) {
                const options = sidebarOptions();
                const selected = options.find(option => option.classList.contains('navMenuOption-selected'));
                const y = card ? rectCenter(card).y : rectCenter(active).y;
                target = selected || options.sort((a, b) => Math.abs(rectCenter(a).y - y) - Math.abs(rectCenter(b).y - y))[0];
            }

            if (!target && card) {
                if (key === 'ArrowLeft') {
                    const row = cardRows(home).find(entry => entry.cards.includes(card));
                    if (row?.cards[0] === card) {
                        const options = sidebarOptions();
                        const selected = options.find(option => option.classList.contains('navMenuOption-selected'));
                        const y = rectCenter(card).y;
                        target = selected || options.sort((a, b) => Math.abs(rectCenter(a).y - y) - Math.abs(rectCenter(b).y - y))[0];
                    }
                } else if (key === 'ArrowUp') {
                    const rows = cardRows(home);
                    const rowIndex = rows.findIndex(entry => entry.cards.includes(card));
                    target = rowIndex > 0
                        ? nearestCardByX(rows[rowIndex - 1].cards, rectCenter(card).x)
                        : headers[0];
                }
            } else if (!target && navOption) {
                const options = sidebarOptions();
                const optionIndex = options.indexOf(navOption);
                const isHome = optionIndex === 0 || normalize(navOption.textContent) === 'home';
                if (key === 'ArrowRight' && isHome) {
                    target = headers[0];
                } else if (key === 'ArrowRight') {
                    target = firstCardNearestY(home, rectCenter(navOption).y);
                } else if (key === 'ArrowUp' && isHome) {
                    target = headers[0];
                }
            } else if (!target && headerIndex !== -1) {
                if (key === 'ArrowRight' && headerIndex < headers.length - 1) {
                    target = headers[headerIndex + 1];
                } else if (key === 'ArrowLeft' && headerIndex > 0) {
                    target = headers[headerIndex - 1];
                } else if (key === 'ArrowLeft' && headerIndex === 0) {
                    target = sidebarOptions()[0];
                } else if (key === 'ArrowDown') {
                    const rows = cardRows(home);
                    target = rows[0]?.cards[0] || null;
                }
            }

            if (!target) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            focusElement(target);
        }, true);
    }

    function markSettingsButton() {
        const buttons = headerControls();
        const labeledSettings = buttons.find(button => {
            const label = normalize(`${button.className} ${button.getAttribute('aria-label')} ${button.getAttribute('title')} ${button.textContent}`);
            return label.includes('setting');
        });
        const settingsButton = labeledSettings || (buttons.length >= 3 ? buttons[buttons.length - 1] : null);
        for (const button of buttons) {
            const label = normalize(`${button.className} ${button.getAttribute('aria-label')} ${button.getAttribute('title')} ${button.textContent}`);
            if (button === settingsButton || label.includes('setting')) {
                button.setAttribute('data-heplflix-settings', 'true');
                if (!button.querySelector('.heplflix-settings-icon')) {
                    const icon = document.createElement('span');
                    icon.className = 'heplflix-settings-icon';
                    icon.setAttribute('aria-hidden', 'true');
                    icon.innerHTML = '<img alt="" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAN4SURBVHhe7Zo9aBRBFMdTprQSG8FGULAICCJIIKCFwUIthAMLbRQrEVSwvMJKxEpQGz+qiIWxMTapFBFBVIwiBEQUQSWIHymMRf5P3jEPLm83e29mZ+Y+2B9Ms8fMvf9v9m5nd3ZsrKEhG0Q0RURtQ5vSfUcCF85CW/cdCRoBjYBGwGgIIKJxAI98C00lgIiOA3hFRBv0Z9HpCu9dbAoBHF46JZdQEl4wFRxbQHd4IZmEivBCz6JjCigLL0SXYAgvVBYeS0BVeCGaBI/wQqF4N0bLFdUTAAsu5KaSsXqGF2pLCAgvdCQQ0RYAt/SHPrjvn3DjmcMLtSWEBgDwDMBffTwUAE/0MQtO4LjO5UWohH4TJbwwbBKihheGRUKS8MKgS0gaXhhUCVnCC4MmIWt4YXV19Z0upB8A+JY9PBFti3mdj0DeB6kAZnUF/YRXfLrGZPDSUhcQwofFT/T86Ut6v7CoPwoCwG5daxJC1uTCyso/unLxOk1s3kvbN06uaWdPtmnp+w/dxYfCjZgZj02Ltrtb84Zn+sCeo4Xg3W1yx8HOWRECgCVda0Vb+5/hDiaDZ37fziOFwGVt19bpumeChbVnS2oB7fOXC0Gr2onWOT1EbPIJ4Nkv+833al8+f9VDxSSfAP7t63CWNj/3WA8Vk3wC7t5+UAhnaVcv3dRDxSSfAP5X1+Es7f7MnB4qJvkE/Pm1XAhnabEWSOuQTwBz7PDpQsCqxpfMxOQVwMtenytB6GLIg4IAn5XgRz2ahYez8yYJd27c011NAFjWtVa08LtHIrqgv9wKnwmt6VOF0NzqLIMZfkija00CPwvQX+7L6xdvO5dHvtTxjNcJLgDYr2tNhnWbKxcAeNmY76kQER3SRfQTAGd0jckB8EYX0g949nVtyanzUCQR4Q9DfBnA8EJ6CQMcXkgnYQjCC/ElDFF4IZ6EIQwv1JcQGh7Ab32sDm6dH0K4BPeOkPeNj2xUuhejvPt3A+CnLHJCNmS5f9nLVmbci07mEGW7tLxqBHDNOou85whghgXqsXwkuPCdF6xqYZVQFr4bdxtqofK0tUiIFl7oJaFXeCaWAKZKQvTwwnoSLOGZmAKYMgnJwgtagjU8E1sA0y0heXhBJPiEZ1IIYFhCtvACX1p8wjOpBDA8KfrYwJFSwFDQCGgENAKsmy/hmxYNfvwHtzmeux+h2MYAAAAASUVORK5CYII=" />';
                    button.appendChild(icon);
                }
            } else {
                button.removeAttribute('data-heplflix-settings');
                button.querySelector('.heplflix-settings-icon')?.remove();
            }
        }
    }

    function updateHomeSkin() {
        updatePending = false;
        const home = [...document.querySelectorAll('.homePage')].find(visible);
        const library = [...document.querySelectorAll('.libraryPage')].find(visible);
        const page = [...document.querySelectorAll('.page')].find(visible);
        const playback = [...document.querySelectorAll('.videoPlayerContainer, .videoOsdPage')].some(visible);
        const browsing = Boolean(document.querySelector('.mainDrawer .navMenuOption') && page &&
            !page.matches('.loginPage, .startupPage, #loginPage, #selectServerPage') && !playback);
        page?.classList.toggle('heplflix-browse-page', browsing && !home);
        const active = browsing || (Boolean(home || library) && !playback);
        if (document.body.classList.contains('heplflix-xbox-home') !== active) {
            document.body.classList.toggle('heplflix-xbox-home', active);
        }
        document.body.classList.toggle('heplflix-xbox-library', Boolean(library));
        markSettingsButton();

        if (!home) return;

        for (const section of home.querySelectorAll('.verticalSection')) {
            const title = normalize(section.querySelector('.sectionTitle, .sectionTitleTextButton, h2')?.textContent);
            const library = title === 'my media' || title === 'libraries';
            const continueWatching = title.includes('continue watching');
            if (section.classList.contains('heplflix-library-row') !== library) {
                section.classList.toggle('heplflix-library-row', library);
            }
            if (section.classList.contains('heplflix-continue-row') !== continueWatching) {
                section.classList.toggle('heplflix-continue-row', continueWatching);
            }
        }
    }

    function scheduleUpdate() {
        if (updatePending) return;
        updatePending = true;
        requestAnimationFrame(updateHomeSkin);
    }

    function start() {
        if (!document.head || !document.body) {
            requestAnimationFrame(start);
            return;
        }
        document.head.appendChild(style);
        document.addEventListener('focusin', event => {
            const control = directionalControl(event.target);
            if (control && visible(control)) lastDirectionalFocus = control;
        }, true);
        installDirectionalFocusRouting();
        new MutationObserver(scheduleUpdate).observe(document.body, { childList: true, subtree: true });
        new MutationObserver(mutations => {
            for (const mutation of mutations) {
                if (mutation.target.getAttribute?.('data-isfocused') !== 'true') continue;
                const control = directionalControl(mutation.target);
                if (control && visible(control)) lastDirectionalFocus = control;
            }
        }).observe(document.body, { attributes: true, attributeFilter: ['data-isfocused'], subtree: true });
        window.addEventListener('hashchange', scheduleUpdate);
        scheduleUpdate();
    }

    start();
})();

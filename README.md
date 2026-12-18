# dsh-discord-web-url

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that posts the token-bearing Web GUI URL to a Discord webhook when `dsh web` starts.

[日本語](README.ja.md)

## Why this exists

`dsh web` mints a fresh launch token on every start and prints `dsh web: http://127.0.0.1:3080/?token=...` to its own terminal. When you reach the GUI from a phone over Tailscale or another proxy, that line is out of reach. This plugin sends the same URL to Discord so you can open it from anywhere.

## Install

Requires DSH `0.3.0-rc.2` or a compatible `0.3.x` release.

```powershell
dsh plugin --profile web add dsh-discord-web-url
```

Restart `dsh web` after installing.

Leave WebApp’s `printUrl` enabled (the default) if the browser will not open automatically. DSH does not announce a startup URL when both terminal output and browser handoff are disabled, so the plugin will not post.

## Configure

Open **Plugins → dsh-discord-web-url** and save:

| Field | Stored in | Meaning |
| --- | --- | --- |
| Discord webhook URL | credential store, under `webhookRef` | where to post; write-only, never shown again |
| Web GUI URL | this plugin's profile row (`url`) | URL to post before the token is appended; blank posts the advertised URL |

For Tailscale Serve, set the Web GUI URL to the served root, such as `https://host.tailnet.ts.net:3080/`.

Both values are read when the post happens, so a change applies from the next start without editing any file. The webhook never enters a settings file. `webhookRef` (default `DSH_DISCORD_WEBHOOK_URL`) names the credential; when no credential store is mounted, the plugin falls back to the environment variable of the same name.

## Security

Anyone holding the posted URL can sign in to the GUI as owner. Post only to a channel you alone can read, and treat the webhook URL as a secret. The message wraps the URL in `<...>` so Discord does not fetch it for a link preview.

## How it works

- The host half reads the Token Provider’s login URL from `webserver/entry-url` when WebApp announces startup. Without that entry, it skips the post
- If a Web GUI URL is configured, the plugin applies the launch token to that URL instead
- The post happens once per process; reloading the patch layer does not repost
- A failed post is logged as a warning and never fails startup
- The browser half registers this bundle's page in the `plugins.bundle.config` slot. The URL is a staged settings field, and the webhook is a write-only secret field written through `remote.credentials`, as the built-in web-search page does for its API key

## License

MIT

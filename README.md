# dsh-discord-web-url

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that posts the token-bearing Web GUI URL to a Discord webhook when `dsh web` starts.

[日本語](README.ja.md)

## Why this exists

`dsh web` mints a fresh launch token on every start and prints `dsh web: http://127.0.0.1:3080/?token=...` to its own terminal. When you reach the GUI from a phone over Tailscale or another proxy, that line is out of reach. This plugin sends the same URL to Discord so you can open it from anywhere.

## Install

```powershell
dsh plugin --profile web add dsh-discord-web-url
```

Restart `dsh web` after installing.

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

- The host half injects `connection` and waits for the Loader to settle, the same point at which `web-app` prints its URL line, so a process that fails to compose never leaks its token
- `connection.authenticatedUrl()` appends the launch token to the configured or advertised URL
- The post happens once per process; reloading the patch layer does not repost
- A failed post is logged as a warning and never fails startup
- The browser half registers this bundle's page in the `plugins.bundle.config` slot. The URL is a staged settings field, and the webhook is a write-only secret field written through `remote.credentials`, as the built-in web-search page does for its API key

## License

MIT

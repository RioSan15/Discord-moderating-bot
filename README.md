# Discord Moderation Bot

## Setup

1. Install Node.js 18 or newer, then run `npm install`.
2. Set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` in `.env`. Optionally set `DISCORD_GUILD_ID` to register commands in one test server.
3. In the Discord Developer Portal, enable the **Message Content Intent** for the bot. Automatic message protections need it to inspect messages.
4. Invite the bot with the `bot` and `applications.commands` scopes. Grant it Kick Members, Ban Members, Moderate Members, Manage Messages, Manage Channels, and View/Send Messages permissions. Its role must be above members it moderates.
5. Run `npm start`.

## Commands

- Moderation: `/warn`, `/warnings`, `/clearwarnings`, `/kick`, `/ban`, `/unban`, `/timeout`, `/untimeout`, `/purge`
- Channel tools: `/lock`, `/unlock`, `/slowmode`
- Logging: `/modlog set`, `/modlog disable`
- Automatic protection: `/protection status`, `/protection set`, `/filter add`, `/filter remove`, `/filter list`
- Status: `/ping`

Protections are off by default. Server managers can enable spam, link, invite, mass-mention, and blocked-phrase detection individually with `/protection set`. Configure the blocked phrases with `/filter`. Detections delete the message and time out members for 10 minutes after three violations within 10 minutes. Set a log channel with `/modlog set` to record moderation actions and protection detections.

Warning history and per-server settings are stored in the ignored `data/moderation.json` file.

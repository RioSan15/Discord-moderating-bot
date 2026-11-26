# Discord Moderation Bot

## Setup

1. Install Node.js 22.12 or newer, then run `npm install`.
2. Set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` in `.env`. Optionally set `DISCORD_GUILD_ID` to register commands in one test server.
3. In the Discord Developer Portal, enable the **Message Content Intent** for the bot. Automatic message protections need it to inspect messages.
4. Set `QURAN_GUILD_ID`, `QURAN_VOICE_CHANNEL_ID`, and `QURAN_STREAM_URL` in `.env` for radio playback.
5. Invite the bot with the `bot` and `applications.commands` scopes. Grant it Kick Members, Ban Members, Moderate Members, Manage Messages, Manage Channels, Connect, Speak, and View/Send Messages permissions. Its role must be above members it moderates.
6. Run `npm start`.

If npm blocks the ffmpeg binary setup script, approve and install it with `npm install-scripts approve ffmpeg-static`.

## Commands

- Moderation: `/warn`, `/warnings`, `/clearwarnings`, `/kick`, `/ban`, `/unban`, `/timeout`, `/untimeout`, `/purge`
- Channel tools: `/lock`, `/unlock`, `/slowmode`
- Logging: `/modlog set`, `/modlog disable`
- Automatic protection: `/protection status`, `/protection set`, `/filter add`, `/filter remove`, `/filter list`
- Quran radio: `/quran start`, `/quran stop`, `/quran status`
- Status: `/ping`

Protections are off by default. Server managers can enable spam, link, invite, mass-mention, and blocked-phrase detection individually with `/protection set`. Configure the blocked phrases with `/filter`. Detections delete the message and time out members for 10 minutes after three violations within 10 minutes. Set a log channel with `/modlog set` to record moderation actions and protection detections.

Warning history and per-server settings are stored in the ignored `data/moderation.json` file.

Quran radio connects manually to the configured voice channel and streams the Quran FM Cairo 98.2 feed. Use `/quran start` and `/quran stop`; it does not reconnect automatically after the bot restarts. The bot must stay running and have Connect/Speak permissions for playback.

## Keep the bot online on a Linux VPS

The VPS must remain powered on and have a working internet connection. PM2 restarts the bot if Node exits and starts it again after a reboot.

1. Install Node.js 22.12 or newer on the VPS and clone this repository.
2. In the repository directory, run `npm ci`. If npm asks to approve package scripts, `ffmpeg-static` is already allow-listed in `package.json`.
3. Create `.env` on the VPS with the bot token, application ID, server/channel IDs, and radio URL. Keep `.env` private; it is ignored by Git.
4. Install PM2 globally: `npm install -g pm2`.
5. From the repository directory, run `pm2 start ecosystem.config.cjs` and `pm2 save`.
6. Run `pm2 startup`, then execute the systemd command PM2 prints. This enables startup after a VPS reboot.
7. Check the process with `pm2 status`; inspect logs with `pm2 logs discord-moderating-bot`.

Only run one bot process with this token at a time. Once the VPS instance is online, stop the copy running in your development workspace. After a PM2 restart, use `/quran start` again to resume radio playback.

// Requires Node.js 18+ and discord.js v14.
require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const ffmpegPath = require('ffmpeg-static');
if (ffmpegPath) process.env.FFMPEG_PATH = ffmpegPath;

const {
	AudioPlayerStatus,
	createAudioPlayer,
	createAudioResource,
	entersState,
	joinVoiceChannel,
	StreamType,
	VoiceConnectionStatus,
} = require('@discordjs/voice');
const {
	ChannelType,
	Client,
	GatewayIntentBits,
	PermissionFlagsBits,
	REST,
	Routes,
	SlashCommandBuilder,
} = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;
const quranGuildId = process.env.QURAN_GUILD_ID;
const quranVoiceChannelId = process.env.QURAN_VOICE_CHANNEL_ID;
const quranStreamUrl = process.env.QURAN_STREAM_URL;
const dataDirectory = path.join(__dirname, 'data');
const dataPath = path.join(dataDirectory, 'moderation.json');
const violationHistory = new Map();
const spamHistory = new Map();
const quranSessions = new Map();
const quranStarting = new Set();
const violationWindowMs = 10 * 60 * 1000;
const timeoutDurationMs = 10 * 60 * 1000;

if (!token || !clientId) {
	console.error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID environment variables.');
	process.exit(1);
}

function loadData() {
	fs.mkdirSync(dataDirectory, { recursive: true });
	if (!fs.existsSync(dataPath)) return { guilds: {} };

	try {
		const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
		if (!parsed || typeof parsed.guilds !== 'object' || Array.isArray(parsed.guilds)) {
			throw new Error('Expected a guilds object in moderation.json.');
		}
		return parsed;
	} catch (error) {
		console.error(`Could not load moderation data at ${dataPath}:`, error);
		process.exit(1);
	}
}

const data = loadData();

function saveData() {
	try {
		const temporaryPath = `${dataPath}.tmp`;
		fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2));
		fs.renameSync(temporaryPath, dataPath);
	} catch (error) {
		console.error(`Could not save moderation data at ${dataPath}:`, error);
		throw error;
	}
}

function guildData(guildIdValue) {
	data.guilds[guildIdValue] ??= {
		filters: { spam: false, links: false, invites: false, mentions: false, words: false },
		blockedWords: [],
		warnings: [],
		logChannelId: null,
	};
	return data.guilds[guildIdValue];
}

const commands = [
	new SlashCommandBuilder().setName('ping').setDescription('Check whether the bot is online.'),
	new SlashCommandBuilder()
		.setName('warn')
		.setDescription('Record a warning for a member.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to warn').setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for the warning').setRequired(true).setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('warnings')
		.setDescription('View a member’s recent warnings.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to check').setRequired(true)),
	new SlashCommandBuilder()
		.setName('clearwarnings')
		.setDescription('Clear all warnings for a member.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
		.addUserOption(option => option.setName('member').setDescription('Member whose warnings to clear').setRequired(true)),
	new SlashCommandBuilder()
		.setName('kick')
		.setDescription('Kick a member from this server.')
		.setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to kick').setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for the kick').setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('ban')
		.setDescription('Ban a member from this server.')
		.setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to ban').setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for the ban').setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('unban')
		.setDescription('Unban a user by their Discord ID.')
		.setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
		.addStringOption(option => option.setName('user_id').setDescription('Discord user ID').setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for the unban').setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('timeout')
		.setDescription('Temporarily prevent a member from interacting.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to time out').setRequired(true))
		.addIntegerOption(option => option.setName('minutes').setDescription('Duration (1–40320 minutes)').setMinValue(1).setMaxValue(40320).setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for the timeout').setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('untimeout')
		.setDescription('Remove a member’s timeout.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
		.addUserOption(option => option.setName('member').setDescription('Member to untimeout').setRequired(true))
		.addStringOption(option => option.setName('reason').setDescription('Reason for removing the timeout').setMaxLength(500)),
	new SlashCommandBuilder()
		.setName('purge')
		.setDescription('Delete recent messages in this channel.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
		.addIntegerOption(option => option.setName('amount').setDescription('Number of messages (1–100)').setMinValue(1).setMaxValue(100).setRequired(true)),
	new SlashCommandBuilder()
		.setName('lock')
		.setDescription('Prevent @everyone from sending messages in this channel.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
	new SlashCommandBuilder()
		.setName('unlock')
		.setDescription('Allow @everyone to send messages in this channel.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
	new SlashCommandBuilder()
		.setName('slowmode')
		.setDescription('Set this channel’s slowmode.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
		.addIntegerOption(option => option.setName('seconds').setDescription('Delay between messages (0–21600 seconds)').setMinValue(0).setMaxValue(21600).setRequired(true)),
	new SlashCommandBuilder()
		.setName('modlog')
		.setDescription('Configure the moderation log channel.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand(subcommand => subcommand
			.setName('set')
			.setDescription('Set the moderation log channel.')
			.addChannelOption(option => option.setName('channel').setDescription('Text channel for logs').addChannelTypes(ChannelType.GuildText).setRequired(true)))
		.addSubcommand(subcommand => subcommand.setName('disable').setDescription('Disable moderation logs.')),
	new SlashCommandBuilder()
		.setName('protection')
		.setDescription('Enable or disable automatic protections.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand(subcommand => subcommand
			.setName('set')
			.setDescription('Change one automatic protection.')
			.addStringOption(option => option
				.setName('filter')
				.setDescription('Protection to configure')
				.setRequired(true)
				.addChoices(
					{ name: 'Spam', value: 'spam' },
					{ name: 'Links', value: 'links' },
					{ name: 'Discord invites', value: 'invites' },
					{ name: 'Mass mentions', value: 'mentions' },
					{ name: 'Blocked phrases', value: 'words' },
				))
			.addBooleanOption(option => option.setName('enabled').setDescription('Whether this protection is active').setRequired(true)))
		.addSubcommand(subcommand => subcommand.setName('status').setDescription('Show protection settings.')),
	new SlashCommandBuilder()
		.setName('filter')
		.setDescription('Manage custom blocked words.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand(subcommand => subcommand
			.setName('add')
			.setDescription('Add a word or phrase to the filter.')
			.addStringOption(option => option.setName('phrase').setDescription('Phrase to block').setRequired(true).setMaxLength(100)))
		.addSubcommand(subcommand => subcommand
			.setName('remove')
			.setDescription('Remove a word or phrase from the filter.')
			.addStringOption(option => option.setName('phrase').setDescription('Phrase to remove').setRequired(true).setMaxLength(100)))
		.addSubcommand(subcommand => subcommand.setName('list').setDescription('List blocked words and phrases.')),
	new SlashCommandBuilder()
		.setName('quran')
		.setDescription('Control the Quran FM radio in the configured voice channel.')
		.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
		.addSubcommand(subcommand => subcommand.setName('start').setDescription('Start the live Quran radio stream.'))
		.addSubcommand(subcommand => subcommand.setName('stop').setDescription('Stop the Quran radio stream.'))
		.addSubcommand(subcommand => subcommand.setName('status').setDescription('Check the Quran radio status.')),
].map(command => command.toJSON());

const client = new Client({
	intents: [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.GuildVoiceStates,
		GatewayIntentBits.MessageContent,
	],
});

function defaultReason(interaction) {
	return interaction.options.getString('reason') || `Action by ${interaction.user.tag}`;
}

async function sendModLog(guild, description) {
	const settings = guildData(guild.id);
	if (!settings.logChannelId) return;

	try {
		const channel = await guild.channels.fetch(settings.logChannelId);
		if (!channel?.isTextBased()) {
			console.error(`Configured moderation log channel ${settings.logChannelId} is not text-based.`);
			return;
		}
		await channel.send({ content: description });
	} catch (error) {
		console.error(`Could not send moderation log for guild ${guild.id}:`, error);
	}
}

function stopQuranRadio(guildIdValue) {
	const session = quranSessions.get(guildIdValue);
	if (!session) return false;

	quranSessions.delete(guildIdValue);
	session.abortController.abort();
	session.player.stop(true);
	session.audioStream.destroy();
	session.connection.destroy();
	return true;
}

async function startQuranRadio(guild) {
	if (!quranGuildId || !quranVoiceChannelId || !quranStreamUrl) {
		throw new Error('Set QURAN_GUILD_ID, QURAN_VOICE_CHANNEL_ID, and QURAN_STREAM_URL in .env.');
	}
	if (guild.id !== quranGuildId) {
		throw new Error('Quran radio is configured for a different server.');
	}
	if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
		throw new Error('The ffmpeg-static binary is missing. Reinstall dependencies and approve its install script.');
	}

	const streamUrl = new URL(quranStreamUrl);
	if (!['http:', 'https:'].includes(streamUrl.protocol)) {
		throw new Error('QURAN_STREAM_URL must use HTTP or HTTPS.');
	}

	const voiceChannel = await guild.channels.fetch(quranVoiceChannelId);
	if (!voiceChannel || voiceChannel.type !== ChannelType.GuildVoice) {
		throw new Error('QURAN_VOICE_CHANNEL_ID must be a voice channel in the configured server.');
	}

	const abortController = new AbortController();
	let audioStream;
	let connection;
	try {
		const response = await fetch(streamUrl, { signal: abortController.signal, redirect: 'follow' });
		if (!response.ok || !response.body) {
			throw new Error(`Radio stream returned HTTP ${response.status}.`);
		}

		audioStream = Readable.fromWeb(response.body);
		connection = joinVoiceChannel({
			channelId: voiceChannel.id,
			guildId: guild.id,
			adapterCreator: guild.voiceAdapterCreator,
			selfDeaf: true,
		});
		await entersState(connection, VoiceConnectionStatus.Ready, 20_000);

		const player = createAudioPlayer();
		const session = { abortController, audioStream, connection, player };
		quranSessions.set(guild.id, session);
		connection.subscribe(player);
		player.on('error', error => {
			console.error(`Quran radio player failed in guild ${guild.id}:`, error);
			if (quranSessions.get(guild.id) === session) stopQuranRadio(guild.id);
		});
		connection.on('error', error => {
			console.error(`Quran radio voice connection failed in guild ${guild.id}:`, error);
			if (quranSessions.get(guild.id) === session) stopQuranRadio(guild.id);
		});
		player.on('stateChange', (_oldState, newState) => {
			if (newState.status === AudioPlayerStatus.Idle && quranSessions.get(guild.id) === session) {
				console.error(`Quran radio stream ended in guild ${guild.id}. Run /quran start to reconnect.`);
				stopQuranRadio(guild.id);
			}
		});
		player.play(createAudioResource(audioStream, { inputType: StreamType.Arbitrary }));
		return voiceChannel;
	} catch (error) {
		if (quranSessions.has(guild.id)) {
			stopQuranRadio(guild.id);
		} else {
			abortController.abort();
			audioStream?.destroy();
			connection?.destroy();
		}
		throw error;
	}
}

async function recordViolation(message, reason) {
	const now = Date.now();
	const key = `${message.guild.id}:${message.author.id}`;
	const recent = (violationHistory.get(key) || []).filter(timestamp => now - timestamp < violationWindowMs);
	recent.push(now);
	violationHistory.set(key, recent);

	if (recent.length >= 3) {
		const member = await message.guild.members.fetch(message.author.id);
		if (member.moderatable) {
			await member.timeout(timeoutDurationMs, `Repeated automatic protection violations: ${reason}`);
			violationHistory.delete(key);
			await sendModLog(message.guild, `Auto-timeout: ${message.author.tag} (${message.author.id}) for repeated violations (${reason}).`);
		}
	}
}

client.on('messageCreate', async message => {
	if (!message.inGuild() || message.author.bot) return;

	try {
		const settings = guildData(message.guild.id);
		let violation = null;
		const content = message.content.toLowerCase();

		if (settings.filters.invites && /(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)/i.test(content)) {
			violation = 'Discord invite link';
		} else if (settings.filters.links && /https?:\/\/\S+/i.test(content)) {
			violation = 'link';
		} else if (settings.filters.mentions && (message.mentions.users.size + message.mentions.roles.size >= 5 || message.mentions.everyone)) {
			violation = 'mass mention';
		} else if (settings.filters.words && settings.blockedWords.some(phrase => content.includes(phrase.toLowerCase()))) {
			violation = 'blocked phrase';
		} else if (settings.filters.spam) {
			const key = `${message.guild.id}:${message.author.id}`;
			const now = Date.now();
			const recent = (spamHistory.get(key) || []).filter(timestamp => now - timestamp < 8000);
			recent.push(now);
			spamHistory.set(key, recent);
			if (recent.length >= 5) violation = 'spam';
		}

		if (!violation) return;
		await message.delete();
		await recordViolation(message, violation);
		await sendModLog(message.guild, `Automatic protection: deleted a message from ${message.author.tag} (${message.author.id}) for ${violation}.`);
	} catch (error) {
		console.error(`Automatic protection failed in guild ${message.guild.id}:`, error);
	}
});

client.on('interactionCreate', async interaction => {
	if (!interaction.isChatInputCommand()) return;

	try {
		if (interaction.commandName === 'ping') {
			await interaction.reply({ content: `Pong! Latency: ${client.ws.ping}ms`, ephemeral: true });
			return;
		}
		if (!interaction.inGuild()) {
			await interaction.reply({ content: 'This command can only be used in a server.', ephemeral: true });
			return;
		}

		const settings = guildData(interaction.guildId);
		const moderator = interaction.user.tag;
		const memberUser = interaction.options.getUser('member');
		const reason = defaultReason(interaction);

		switch (interaction.commandName) {
			case 'quran': {
				const subcommand = interaction.options.getSubcommand();
				if (interaction.guildId !== quranGuildId) {
					await interaction.reply({ content: 'Quran radio is configured for a different server.', ephemeral: true });
					break;
				}
				if (subcommand === 'status') {
					const playing = quranSessions.get(interaction.guildId)?.player.state.status === AudioPlayerStatus.Playing;
					await interaction.reply({ content: `Quran radio is ${playing ? 'playing' : 'stopped'}.`, ephemeral: true });
					break;
				}
				if (subcommand === 'stop') {
					const stopped = stopQuranRadio(interaction.guildId);
					await interaction.reply({ content: stopped ? 'Quran radio stopped.' : 'Quran radio was not playing.', ephemeral: true });
					break;
				}
				if (quranSessions.has(interaction.guildId) || quranStarting.has(interaction.guildId)) {
					await interaction.reply({ content: 'Quran radio is already starting or playing.', ephemeral: true });
					break;
				}

				quranStarting.add(interaction.guildId);
				try {
					await interaction.deferReply({ ephemeral: true });
					const channel = await startQuranRadio(interaction.guild);
					await interaction.editReply(`Quran FM radio started in <#${channel.id}>.`);
				} finally {
					quranStarting.delete(interaction.guildId);
				}
				break;
			}
			case 'warn': {
				const warnReason = interaction.options.getString('reason', true);
				const warning = {
					id: `${Date.now()}`,
					userId: memberUser.id,
					moderatorId: interaction.user.id,
					reason: warnReason,
					createdAt: new Date().toISOString(),
				};
				settings.warnings.push(warning);
				saveData();
				await interaction.reply({ content: `Warned ${memberUser.tag}. Reason: ${warnReason}`, ephemeral: true });
				await sendModLog(interaction.guild, `Warning: ${memberUser.tag} (${memberUser.id}) warned by ${moderator}. Reason: ${warnReason}`);
				break;
			}
			case 'warnings': {
				const warnings = settings.warnings.filter(item => item.userId === memberUser.id).slice(-10);
				const text = warnings.length
					? warnings.map(item => `• ${item.createdAt.slice(0, 10)} — ${item.reason} (by <@${item.moderatorId}>)`).join('\n')
					: 'No warnings found.';
				await interaction.reply({ content: `Recent warnings for ${memberUser.tag}:\n${text}`.slice(0, 1900), ephemeral: true });
				break;
			}
			case 'clearwarnings': {
				const before = settings.warnings.length;
				settings.warnings = settings.warnings.filter(item => item.userId !== memberUser.id);
				saveData();
				const cleared = before - settings.warnings.length;
				await interaction.reply({ content: `Cleared ${cleared} warning(s) for ${memberUser.tag}.`, ephemeral: true });
				await sendModLog(interaction.guild, `Warnings cleared: ${moderator} cleared ${cleared} warning(s) for ${memberUser.tag} (${memberUser.id}).`);
				break;
			}
			case 'kick': {
				await (await interaction.guild.members.fetch(memberUser.id)).kick(reason);
				await interaction.reply({ content: `Kicked ${memberUser.tag}. Reason: ${reason}`, ephemeral: true });
				await sendModLog(interaction.guild, `Kick: ${memberUser.tag} (${memberUser.id}) by ${moderator}. Reason: ${reason}`);
				break;
			}
			case 'ban': {
				await interaction.guild.members.ban(memberUser.id, { reason });
				await interaction.reply({ content: `Banned ${memberUser.tag}. Reason: ${reason}`, ephemeral: true });
				await sendModLog(interaction.guild, `Ban: ${memberUser.tag} (${memberUser.id}) by ${moderator}. Reason: ${reason}`);
				break;
			}
			case 'unban': {
				const userId = interaction.options.getString('user_id', true);
				await interaction.guild.members.unban(userId, reason);
				await interaction.reply({ content: `Unbanned ${userId}.`, ephemeral: true });
				await sendModLog(interaction.guild, `Unban: ${userId} by ${moderator}. Reason: ${reason}`);
				break;
			}
			case 'timeout': {
				const minutes = interaction.options.getInteger('minutes', true);
				await (await interaction.guild.members.fetch(memberUser.id)).timeout(minutes * 60_000, reason);
				await interaction.reply({ content: `Timed out ${memberUser.tag} for ${minutes} minute(s). Reason: ${reason}`, ephemeral: true });
				await sendModLog(interaction.guild, `Timeout: ${memberUser.tag} (${memberUser.id}) for ${minutes} minute(s) by ${moderator}. Reason: ${reason}`);
				break;
			}
			case 'untimeout': {
				await (await interaction.guild.members.fetch(memberUser.id)).timeout(null, reason);
				await interaction.reply({ content: `Removed timeout for ${memberUser.tag}.`, ephemeral: true });
				await sendModLog(interaction.guild, `Timeout removed: ${memberUser.tag} (${memberUser.id}) by ${moderator}. Reason: ${reason}`);
				break;
			}
			case 'purge': {
				const amount = interaction.options.getInteger('amount', true);
				if (!interaction.channel?.bulkDelete) throw new Error('This command requires a text channel.');
				const deleted = await interaction.channel.bulkDelete(amount, true);
				await interaction.reply({ content: `Deleted ${deleted.size} recent message(s).`, ephemeral: true });
				await sendModLog(interaction.guild, `Purge: ${moderator} deleted ${deleted.size} message(s) in <#${interaction.channelId}>.`);
				break;
			}
			case 'lock':
			case 'unlock': {
				const channel = interaction.channel;
				if (!channel?.permissionOverwrites) throw new Error('This command requires a channel with permission overwrites.');
				const locked = interaction.commandName === 'lock';
				await channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: locked ? false : null });
				await interaction.reply({ content: `${locked ? 'Locked' : 'Unlocked'} <#${channel.id}>.`, ephemeral: true });
				await sendModLog(interaction.guild, `${locked ? 'Channel locked' : 'Channel unlocked'}: ${moderator} updated <#${channel.id}>.`);
				break;
			}
			case 'slowmode': {
				const seconds = interaction.options.getInteger('seconds', true);
				if (!interaction.channel?.setRateLimitPerUser) throw new Error('This command requires a text channel.');
				await interaction.channel.setRateLimitPerUser(seconds, `Changed by ${moderator}`);
				await interaction.reply({ content: `Set slowmode to ${seconds} second(s).`, ephemeral: true });
				await sendModLog(interaction.guild, `Slowmode: ${moderator} set <#${interaction.channelId}> to ${seconds} second(s).`);
				break;
			}
			case 'modlog': {
				if (interaction.options.getSubcommand() === 'set') {
					const channel = interaction.options.getChannel('channel', true);
					settings.logChannelId = channel.id;
					saveData();
					await interaction.reply({ content: `Moderation logs will be sent to <#${channel.id}>.`, ephemeral: true });
				} else {
					settings.logChannelId = null;
					saveData();
					await interaction.reply({ content: 'Moderation logging disabled.', ephemeral: true });
				}
				break;
			}
			case 'protection': {
				if (interaction.options.getSubcommand() === 'set') {
					const filter = interaction.options.getString('filter', true);
					const enabled = interaction.options.getBoolean('enabled', true);
					settings.filters[filter] = enabled;
					saveData();
					await interaction.reply({ content: `${filter} protection ${enabled ? 'enabled' : 'disabled'}.`, ephemeral: true });
				} else {
					const status = Object.entries(settings.filters).map(([name, enabled]) => `${name}: ${enabled ? 'on' : 'off'}`).join('\n');
					await interaction.reply({ content: `Automatic protections (disabled by default):\n${status}\nBlocked phrases: ${settings.blockedWords.length}`, ephemeral: true });
				}
				break;
			}
			case 'filter': {
				const subcommand = interaction.options.getSubcommand();
				if (subcommand === 'list') {
					await interaction.reply({ content: `Blocked phrases: ${settings.blockedWords.length ? settings.blockedWords.join(', ') : 'none'}`.slice(0, 1900), ephemeral: true });
					break;
				}

				const phrase = interaction.options.getString('phrase', true).trim();
				if (!phrase) throw new Error('Phrase cannot be empty.');
				const existingIndex = settings.blockedWords.findIndex(item => item.toLowerCase() === phrase.toLowerCase());
				if (subcommand === 'add') {
					if (existingIndex < 0) settings.blockedWords.push(phrase);
					saveData();
					await interaction.reply({ content: existingIndex < 0 ? `Added “${phrase}” to the blocked phrase list.` : 'That phrase is already blocked.', ephemeral: true });
				} else {
					if (existingIndex >= 0) settings.blockedWords.splice(existingIndex, 1);
					saveData();
					await interaction.reply({ content: existingIndex >= 0 ? `Removed “${phrase}” from the blocked phrase list.` : 'That phrase was not in the list.', ephemeral: true });
				}
				break;
			}
			default:
				break;
		}
	} catch (error) {
		console.error(`Command ${interaction.commandName} failed:`, error);
		const response = { content: 'The command failed. Check bot permissions, role position, and channel access, then try again.', ephemeral: true };
		try {
			if (interaction.deferred) await interaction.editReply(response);
			else if (interaction.replied) await interaction.followUp(response);
			else await interaction.reply(response);
		} catch (replyError) {
			console.error(`Could not report failure for command ${interaction.commandName}:`, replyError);
		}
	}
});

client.once('ready', async readyClient => {
	console.log(`Online as ${readyClient.user.tag}`);
	try {
		const rest = new REST({ version: '10' }).setToken(token);
		const route = guildId
			? Routes.applicationGuildCommands(clientId, guildId)
			: Routes.applicationCommands(clientId);
		await rest.put(route, { body: commands });
		console.log(`Registered ${commands.length} slash commands${guildId ? ` in guild ${guildId}` : ' globally'}.`);
	} catch (error) {
		console.error('Could not register slash commands:', error);
	}
});

client.login(token).catch(error => {
	console.error('Could not log in. Check DISCORD_TOKEN:', error);
	process.exit(1);
});

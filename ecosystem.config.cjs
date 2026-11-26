module.exports = {
	apps: [{
		name: 'discord-moderating-bot',
		script: 'index.js',
		cwd: __dirname,
		instances: 1,
		exec_mode: 'fork',
		autorestart: true,
		restart_delay: 5000,
		watch: false,
		time: true,
	}],
};

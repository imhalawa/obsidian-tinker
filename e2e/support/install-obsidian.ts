import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CURL_RETRY = [
	'--retry',
	'5',
	'--retry-delay',
	'10',
	'--retry-all-errors',
	'--max-time',
	'300',
	'--proto',
	'=https',
	'--proto-redir',
	'=https',
];

const SNAP_INFO_URL =
	'https://api.snapcraft.io/v2/snaps/info/obsidian?fields=download,version,revision,channel,architecture';

interface SnapInfo {
	'channel-map': {
		channel: { name: string; architecture: string };
		download: { 'sha3-384': string; url: string };
		version: string;
	}[];
}

/** Returns the directory that holds the downloaded Obsidian build. */
export function cacheDirectory(): string {
	return process.env['TINKER_E2E_CACHE'] ?? join(process.cwd(), '.e2e-cache');
}

/** Returns the path of the Obsidian binary, downloading and unpacking it on first use. */
export function ensureObsidian(): string {
	const override = process.env['TINKER_E2E_OBSIDIAN'];
	if (override) return override;
	if (process.platform === 'win32')
		return join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Obsidian', 'Obsidian.exe');
	if (process.platform === 'darwin') return '/Applications/Obsidian.app/Contents/MacOS/Obsidian';
	const cache = cacheDirectory();
	const binary = join(cache, 'app', 'app', 'obsidian');
	if (existsSync(binary)) return binary;
	mkdirSync(cache, { recursive: true });
	const info = JSON.parse(
		execFileSync(
			'curl',
			['-sSf', ...CURL_RETRY, '-H', 'Snap-Device-Series: 16', SNAP_INFO_URL],
			{
				encoding: 'utf8',
			},
		),
	) as SnapInfo;
	const download = info['channel-map'].find(
		(entry) => entry.channel.name === 'stable' && entry.channel.architecture === 'amd64',
	)?.download;
	if (!download) throw new Error('The Snap store returned no Obsidian build.');
	const snap = join(cache, 'obsidian.snap');
	execFileSync('curl', ['-sSfL', ...CURL_RETRY, '-o', snap, download.url]);
	const hash = createHash('sha3-384').update(readFileSync(snap)).digest('hex');
	if (hash !== download['sha3-384'])
		throw new Error('The Obsidian download failed its checksum.');
	execFileSync('unsquashfs', ['-q', '-d', join(cache, 'app'), snap]);
	return binary;
}

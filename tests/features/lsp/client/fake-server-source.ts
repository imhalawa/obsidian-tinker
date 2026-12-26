// Source of a minimal language server, run with `node -e`. Speaks Content-Length framing on stdio.
export const fakeServerSource = String.raw`
let buffer = Buffer.alloc(0);

function send(message) {
	const body = Buffer.from(JSON.stringify(message), 'utf8');
	process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n');
	process.stdout.write(body);
}

const waitingForClient = new Map();

function handle(message) {
	if (message.method === undefined) {
		const resume = waitingForClient.get(message.id);
		waitingForClient.delete(message.id);
		resume?.(message);
		return;
	}
	switch (message.method) {
		case 'initialize':
			send({
				jsonrpc: '2.0',
				id: message.id,
				result: { capabilities: {}, echoed: message.params },
			});
			break;
		case 'echo':
			send({ jsonrpc: '2.0', id: message.id, result: message.params });
			break;
		case 'never-answers':
			break;
		case 'ask-client':
			waitingForClient.set('server-1', (reply) =>
				send({ jsonrpc: '2.0', id: message.id, result: reply }),
			);
			send({
				jsonrpc: '2.0',
				id: 'server-1',
				method: message.params.method,
				params: message.params.params,
			});
			break;
		case 'textDocument/didOpen':
			send({
				jsonrpc: '2.0',
				method: 'textDocument/publishDiagnostics',
				params: {
					uri: message.params.textDocument.uri,
					diagnostics: [{ message: 'oops' }],
				},
			});
			break;
		case 'shutdown':
			send({ jsonrpc: '2.0', id: message.id, result: null });
			break;
		case 'exit':
			process.exit(0);
			break;
		case 'die':
			process.exit(3);
			break;
		default:
			if (message.id !== undefined) {
				send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'no' } });
			}
	}
}

process.stdin.on('data', (chunk) => {
	buffer = Buffer.concat([buffer, chunk]);
	for (;;) {
		const headerEnd = buffer.indexOf('\r\n\r\n');
		if (headerEnd < 0) return;
		const length = Number(buffer.subarray(0, headerEnd).toString().split(':')[1]);
		if (buffer.length < headerEnd + 4 + length) return;
		const body = buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8');
		buffer = buffer.subarray(headerEnd + 4 + length);
		handle(JSON.parse(body));
	}
});
`;

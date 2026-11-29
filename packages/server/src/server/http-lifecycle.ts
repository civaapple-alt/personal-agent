import type { Server } from "node:http";

/** Stop accepting HTTP requests, terminate open connections, and resolve when the server closes. */
export function closeHttpServer(server: Server): Promise<void> {
	const closed = new Promise<void>((resolveClose) => server.close(() => resolveClose()));
	server.closeAllConnections();
	return closed;
}

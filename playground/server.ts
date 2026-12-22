import { fakeBackend } from "./fake-backend.ts";

type Handler = (req: Request) => Promise<Response>;
const sessions = new Map<string, Handler>();
const minimal = fakeBackend(true);
Bun.serve({
	port: 4173,
	hostname: "localhost",
	idleTimeout: 120,
	fetch(req) {
		const { pathname } = new URL(req.url);
		if (pathname.startsWith("/api/full/")) {
			const id = req.headers.get("x-playground-session") ?? "default";
			if (pathname === "/api/full/session" && req.method === "DELETE") {
				sessions.delete(id);
				return new Response(null, { status: 204 });
			}
			let handle = sessions.get(id);
			if (!handle) {
				handle = fakeBackend();
				sessions.set(id, handle);
			}
			return handle(req);
		}
		if (pathname.startsWith("/api/minimal/")) return minimal(req);
		const asset = /^\/[\w.-]+\.(?:js|css|html|map|woff2)$/.test(pathname) ? pathname : "/index.html";
		return new Response(Bun.file(`.playground${asset}`));
	},
});

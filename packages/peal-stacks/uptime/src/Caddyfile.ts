import type { UptimeSettings } from "./Settings.ts";

/** Where Caddy reaches each Gatus, by its alias on the stack's network. */
export const upstreams = { monitor: "monitor:8080", status: "status:8080" } as const;

/** Where the status page's mark and fonts are in Caddy's image. */
export const brandRoot = "/srv/peal-brand";

const escapeRegex = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Caddy, the monitor's one public entry, on port 443 alone: a Let's
 * Encrypt certificate for each name through the TLS-ALPN challenge, so
 * port 80 stays closed. On the monitor's name it takes the heartbeats and
 * answers 404 to anything else; on the status page's name it serves the
 * status page's Gatus, read-only, as the Ansible role's `Caddyfile.j2`,
 * `routes.caddy.j2` and `status.caddy.j2` did.
 */
export const caddyfile = (settings: UptimeSettings): string => {
  const readers = settings.environments
    .filter((environment) => environment.public)
    .map((environment) => escapeRegex(environment.hostnames.site));
  return `# The uptime monitor's Caddy (peal-stacks-uptime, src/Caddyfile.ts).
{
	auto_https disable_redirects
	# No HTTP/3: only TCP port 443 is open.
	servers {
		protocols h1 h2
	}
}

(certificate) {
	tls {
		issuer acme {
			disable_http_challenge
		}
	}
}

${settings.hostname} {
	import certificate
	header -Server

	# An environment's heartbeat, which Gatus takes only with that environment's
	# token (POST /api/v1/endpoints/<group>_<name>/external).
	@heartbeat {
		method POST
		path_regexp ^/api/v1/endpoints/[a-z0-9-]+_[a-z0-9-]+/external$
	}
	handle @heartbeat {
		request_body {
			max_size 64KB
		}
		reverse_proxy ${upstreams.monitor}
	}

	handle {
		respond 404
	}
}

${settings.statusHostname} {
	import certificate
	header -Server

	# The public sites' footer colours its status icon from the checks'
	# last results: those sites, and no other origin, may read them.
	@status_read {
		path /api/v1/endpoints/statuses
		header_regexp origin Origin ^https://(${readers.join("|")})$
	}
	header @status_read {
		Access-Control-Allow-Origin {re.origin.0}
		Vary Origin
	}

	# Peal's mark and fonts, which the page's stylesheet names; the icons
	# browsers ask for at fixed paths are Peal's too, not Gatus's.
	@brand {
		method GET HEAD
		path /peal/* /apple-touch-icon.png /favicon.ico /favicon-16x16.png /favicon-32x32.png
	}
	handle @brand {
		rewrite /apple-touch-icon.png /peal/apple-touch-icon.png
		rewrite /favicon-16x16.png /peal/apple-touch-icon.png
		rewrite /favicon-32x32.png /peal/apple-touch-icon.png
		rewrite /favicon.ico /peal/mark.svg
		uri strip_prefix /peal
		root * ${brandRoot}
		header Cache-Control "public, max-age=86400"
		file_server
	}

	# Peal is light only: Gatus picks its dark theme from the visitor's
	# system unless its theme cookie says light, which every answer sets.
	@read method GET HEAD
	handle @read {
		header Set-Cookie "theme=light; Path=/; Max-Age=31536000; SameSite=Strict; Secure"
		reverse_proxy ${upstreams.status}
	}

	handle {
		header Allow "GET, HEAD"
		respond 405
	}
}
`;
};

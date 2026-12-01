import { originUrl } from "./Edge.ts";

/** The operators' door's ports on the server's loopback: `ssh -L 13000:127.0.0.1:13000 …`. */
export const doorPorts = { api: 13000, grafana: 13001, mail: 13002 } as const;

/**
 * The header the server reads a client's address from behind the edge
 * (`AUTH_IP_HEADERS` on a tunnelled stage): the tunnel sets it, and the
 * operators' door sets it too, replacing whatever a client sent, so sign-in's
 * rate limits count a person through the door as through the tunnel.
 */
export const clientAddressHeader = "cf-connecting-ip";

/**
 * The door's Caddyfile (the App stack's `Door.ts` builds it into the
 * door's image). The Api answers as at its public name: the host, the
 * scheme and a browser's origin are the public address's, so sign-in's
 * origin checks and its cookies behave as through the tunnel, and the
 * client's address is in the edge's header.
 */
export const doorCaddyfile = (publicUrl: string): string => {
  const { host, origin } = new URL(publicUrl);
  return `{
	auto_https off
	admin off
}

:${doorPorts.api} {
	reverse_proxy ${originUrl("api")} {
		header_up Host ${host}
		header_up Origin ${origin}
		header_up X-Forwarded-Proto https
		header_up Cf-Connecting-Ip {remote_host}
	}
}

:${doorPorts.grafana} {
	reverse_proxy ${originUrl("grafana")}
}

:${doorPorts.mail} {
	reverse_proxy mailpit:8025
}
`;
};

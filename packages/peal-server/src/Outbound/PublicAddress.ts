import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as IpNetwork from "effect/net/IpNetwork";
import * as NetAddress from "effect/net/NetAddress";

// Special-purpose ranges that are not public unicast, beyond what
// NetAddress classifies itself (loopback, link-local, RFC 1918, multicast,
// unspecified, broadcast), from the IANA special-purpose address
// registries. Ported from the old server's outbound guard.
const reserved: ReadonlyArray<IpNetwork.IpNetwork> = [
  // "This network", shared address space (CGNAT), IETF protocol
  // assignments, documentation, the 6to4 relay, benchmarking, reserved.
  "0.0.0.0/8",
  "100.64.0.0/10",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "240.0.0.0/4",
  // NAT64 and translated addresses, which carry an IPv4 address inside;
  // discard-only; Teredo, benchmarking, ORCHID and documentation; 6to4;
  // site-local.
  "64:ff9b::/96",
  "64:ff9b:1::/48",
  "100::/64",
  "2001::/32",
  "2001:2::/48",
  "2001:10::/28",
  "2001:20::/28",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
  "fec0::/10",
].map((network) => IpNetwork.fromStringUnsafe(network));

// Every public IPv6 address is global unicast, which IANA allocates from
// this block only. Outside it are the forms that carry an IPv4 address
// (IPv4-compatible, translated) and ranges not meant for the internet.
const globalUnicast = IpNetwork.fromStringUnsafe("2000::/3");

/**
 * Whether an address is one anyone on the internet could reach. An IPv4
 * address inside IPv6 (`::ffff:a.b.c.d`) is judged as the IPv4 address it
 * carries.
 */
export const isPublicAddress = (address: NetAddress.IpAddress): boolean => {
  if (NetAddress.isIpv6Address(address)) {
    const mapped = NetAddress.fromIpv4Mapped(address);
    if (Option.isSome(mapped)) return isPublicAddress(mapped.value);
    if (!IpNetwork.contains(globalUnicast, address)) return false;
  } else if (NetAddress.isPrivate(address)) {
    return false;
  }
  return (
    NetAddress.isUnicast(address) &&
    !NetAddress.isLoopback(address) &&
    !NetAddress.isLinkLocal(address) &&
    !reserved.some((network) => IpNetwork.contains(network, address))
  );
};

/** The address a URL's host writes literally (an IPv6 one comes in brackets), if it is one. */
export const literalOf = (hostname: string): Option.Option<NetAddress.IpAddress> =>
  Result.getSuccess(NetAddress.ipFromString(hostname.replaceAll(/^\[|\]$/gu, "")));

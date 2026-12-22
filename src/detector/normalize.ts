/**
 * URL parsing and normalization for the detector.
 * Registrable-domain boundaries come from the Public Suffix List (via tldts),
 * so "shop.example.co.uk" resolves to "example.co.uk".
 */

import { parse } from "tldts";
import { toUnicodeHostname } from "./punycode";

export interface ParsedTarget {
  /** ASCII hostname as the browser sees it (punycode for IDNs). */
  hostname: string;
  /** Same hostname with xn-- labels decoded to Unicode. */
  unicodeHostname: string;
  /** eTLD+1, e.g. "evil.xyz" for "steamcommunity.com.evil.xyz". */
  registrableDomain: string;
  /** The registrable domain's name part in Unicode, e.g. "evil". */
  label: string;
  /** Everything left of the registrable domain, in Unicode. */
  subdomain: string;
  publicSuffix: string;
  /** Hosted under a shared domain such as github.io or duckdns.org. */
  onSharedHost: boolean;
  isIp: boolean;
  /** Lowercased path + query, for keyword checks. */
  path: string;
  /** Decoded "user:password" part before "@", lowercased; empty when absent. */
  userinfo: string;
}

/**
 * Splits a URL or bare hostname into the parts the detector scores.
 * Returns null for anything that isn't an http(s) URL with a host.
 */
export function parseTarget(input: string): ParsedTarget | null {
  const raw = input.trim();
  if (!raw) return null;

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `http://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const hostname = url.hostname.toLowerCase().replace(/\.+$/, ""); // drop trailing dots
  if (!hostname) return null;

  const path = (url.pathname + url.search).toLowerCase();
  const userinfo = userinfoOf(url);
  // Private suffixes make each site on a shared host its own domain:
  // "free-robux.duckdns.org" belongs to its creator, not to duckdns.org.
  const parts = parse(hostname, { allowPrivateDomains: true });

  if (parts.isIp) {
    return {
      hostname, unicodeHostname: hostname, registrableDomain: hostname, label: hostname,
      subdomain: "", publicSuffix: "", onSharedHost: false, isIp: true, path, userinfo,
    };
  }

  const registrableDomain = parts.domain ?? hostname;
  return {
    hostname,
    unicodeHostname: toUnicodeHostname(hostname),
    registrableDomain,
    label: toUnicodeHostname(parts.domainWithoutSuffix ?? registrableDomain),
    subdomain: toUnicodeHostname(parts.subdomain ?? ""),
    publicSuffix: parts.publicSuffix ?? "",
    onSharedHost: parts.isPrivate === true,
    isIp: false,
    path,
    userinfo,
  };
}

/** Decoded "user:password" before "@", lowercased. */
function userinfoOf(url: URL): string {
  const raw = [url.username, url.password].filter(Boolean).join(":");
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/** True when `hostname` is `domain` or a subdomain of it. */
export function isSameOrSubdomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

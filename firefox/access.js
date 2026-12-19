// Keep an exact scheme/host/port for approvals. A block also covers subdomains.
// Normalise IDNs with Firefox's own URL parser. Never display a path as an origin.
const accessRules = (() => {
  function origin(raw) {
    try {
      const url = new URL(raw);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.origin;
    } catch {}
    return null;
  }
  function parseEntry(raw, block) {
    const value = String(raw).trim();
    if (!value || /[\\\s@?#]/.test(value)) return null;
    try {
      const address = value.includes('://') ? value : 'https://' + value;
      const u = new URL(address);
      if (!origin(address) || u.pathname !== '/' || !u.hostname) return null;
      if (block && u.port) return null;
      const host = u.hostname.replace(/\.$/, '');
      if (!host || host.length > 253) return null;
      if (!host.startsWith('[') && !host.split('.').every(part =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return null;
      return block ? host : u.origin;
    } catch { return null; }
  }
  function denied(site, blocked) {
    const host = new URL(site).hostname.replace(/\.$/, '');
    return blocked.some(domain => host === domain || host.endsWith('.' + domain));
  }
  function read(stored) {
    const list = key => Array.isArray(stored[key]) ? stored[key] : [];
    const blocked = [...new Set(list('deniedDomains').filter(v => typeof v === 'string'))].sort();
    const allowed = [...new Set(list('codexApprovedSites').filter(v =>
      typeof v === 'string' && origin(v) === v && !denied(v, blocked)))].sort();
    return {blocked, allowed, allowAll:stored.codexAllowAll === true};
  }
  const keys = ['codexApprovedSites','deniedDomains','codexAllowAll'];
  return {origin, parseEntry, denied, read, keys};
})();

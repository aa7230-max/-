/** 짧은 무작위 id (예: g_3f9a1c2b7d04) */
export function newId(prefix) {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return `${prefix}_${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

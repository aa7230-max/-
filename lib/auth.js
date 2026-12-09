/**
 * 잠금 — 첫 배포부터 잠겨 있다.
 *  - PIN 이 없으면 아무것도 볼 수 없고, PIN 을 처음 정할 때는 SETUP_KEY(워커 Secret)를 알아야 한다.
 *    → 주소만 아는 사람이 먼저 PIN 을 정해 주인을 잠그는 일이 없다.
 *  - PIN 은 PBKDF2 로 저장, 세션은 HMAC 서명 쿠키(HttpOnly·Secure·SameSite=Strict).
 *  - 5번 틀리면 그 주소(IP)는 15분 동안 시도 불가.
 */
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const PIN_RE = /^\d{6,12}$/;
export const COOKIE = 'co_s';
export const SESSION_MS = 12 * 60 * 60 * 1000;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const ITER = 100000;

export function safeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function pbkdf2(pin, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
}

export async function hashPin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${b64(salt)}.${b64(await pbkdf2(pin, salt))}`;
}

export async function verifyPin(pin, stored) {
  if (!stored || !stored.includes('.')) return false;
  const [salt, hash] = stored.split('.');
  return safeEqual(b64(await pbkdf2(String(pin), unb64(salt))), hash);
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, enc.encode(data))).replace(/=+$/, '');
}

export function randomSecret() {
  return b64(crypto.getRandomValues(new Uint8Array(32)));
}

export async function makeSession(secret, now = Date.now()) {
  const body = `${now + SESSION_MS}.${b64(crypto.getRandomValues(new Uint8Array(9)))}`;
  return `${body}.${await hmac(secret, body)}`;
}

export async function checkSession(secret, token, now = Date.now()) {
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const body = `${parts[0]}.${parts[1]}`;
  if (!(Number(parts[0]) > now)) return false;
  return safeEqual(await hmac(secret, body), parts[2]);
}

export function readCookie(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export function sessionCookie(token, maxAgeMs = SESSION_MS) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

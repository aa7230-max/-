/**
 * 스케치 저장 — settings 키에 JSON으로 저장한다 (스키마 변경 없음).
 *
 * - 스케치 본문: settings 키 `sketch:<id>` (normalizeStrokes로 검증된 획만 저장)
 * - 목록: settings 키 `sketches` (최근 30개, { id, title, updatedAt })
 * 순수 함수 + 저장소 래퍼만 둔다.
 */
import { normalizeStrokes, SKETCH_MAX_STROKES } from '../public/sketch.js';
import { newId } from './ids.js';

export const SKETCH_INDEX_KEY = 'sketches';
export const sketchKey = (id) => `sketch:${id}`;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function newSketchId() {
  return newId('sk');
}

export async function listSketches(store) {
  try {
    const list = JSON.parse((await store.getSetting(SKETCH_INDEX_KEY)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

async function saveIndex(store, list) {
  await store.setSetting(SKETCH_INDEX_KEY, JSON.stringify(list.slice(-30)));
}

/**
 * 스케치 저장. id가 없으면 새로 만든다. 획이 비어 있으면 저장하지 않는다.
 * @returns {{ id: string, title: string, strokes: number, updatedAt: number }}
 */
export async function saveSketch(store, { id, title, strokes }) {
  const clean = normalizeStrokes(strokes);
  if (!clean.length) throw new Error('그릴 내용이 없어 저장할 수 없어요');
  if (clean.length > SKETCH_MAX_STROKES) throw new Error('획이 너무 많아요');
  const sid = String(id || '').trim() || newSketchId();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid)) throw new Error('스케치 id가 올바르지 않습니다');
  const now = Date.now();
  const name = clip(title, 80) || '제목 없는 스케치';
  await store.setSetting(sketchKey(sid), JSON.stringify({ id: sid, title: name, strokes: clean, updatedAt: now }));
  const list = (await listSketches(store)).filter((s) => s && s.id !== sid);
  list.push({ id: sid, title: name, updatedAt: now });
  await saveIndex(store, list);
  return { id: sid, title: name, strokes: clean.length, updatedAt: now };
}

export async function loadSketch(store, id) {
  try {
    const raw = await store.getSetting(sketchKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { ...parsed, strokes: normalizeStrokes(parsed.strokes) };
  } catch { return null; }
}

export async function deleteSketch(store, id) {
  await store.deleteSetting(sketchKey(id));
  const list = (await listSketches(store)).filter((s) => s && s.id !== id);
  await saveIndex(store, list);
  return { ok: true };
}

// @ts-check
// skin.json의 randomActions(쉬는 동안 가끔 한 번 재생하는 동작): 읽을 때의 정리와, 다음에 재생할 것 고르기.

const MAX_ACTIONS = 32;
const DEFAULT_WEIGHT = 1;
const DEFAULT_COOLDOWN_SEC = 60;

/** @typedef {{ anim: string, weight: number, cooldownSec: number }} RandomAction */

/**
 * 쓸 수 있는 항목만 남기고 빠진 값은 기본값으로 채운다. 잘못된 항목은 버릴 뿐 스킨을 거부하지 않는다.
 * @param {unknown} list @param {Record<string, unknown>} animations
 * @returns {RandomAction[]}
 */
export function resolveRandomActions(list, animations) {
  if (!Array.isArray(list)) return [];
  /** @type {RandomAction[]} */
  const out = [];
  for (const item of list.slice(0, MAX_ACTIONS)) {
    const anim = item?.anim;
    if (typeof anim !== 'string' || !Object.hasOwn(animations, anim)) continue;
    const weight = item.weight ?? DEFAULT_WEIGHT;
    const cooldownSec = item.cooldownSec ?? DEFAULT_COOLDOWN_SEC;
    if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(cooldownSec) || cooldownSec < 0) continue;
    out.push({ anim, weight, cooldownSec });
  }
  return out;
}

/**
 * 쿨다운이 끝난 동작 가운데 하나를 가중치에 따라 고른다. 고를 것이 없거나 이번에는 하지 않기로 했으면 null.
 * 후보가 없으면 난수를 쓰지 않는다.
 * @param {RandomAction[]} actions
 * @param {{ now: number, lastPlayed: Map<string, number>, chance: number, random?: () => number }} opts
 * @returns {string | null}
 */
export function pickRandomAction(actions, { now, lastPlayed, chance, random = Math.random }) {
  const ready = actions.filter((a) => now - (lastPlayed.get(a.anim) ?? -Infinity) >= a.cooldownSec * 1000);
  if (!ready.length || random() >= chance) return null;
  let r = random() * ready.reduce((sum, a) => sum + a.weight, 0);
  for (const a of ready) {
    r -= a.weight;
    if (r < 0) return a.anim;
  }
  return ready[ready.length - 1].anim;
}

export const SIM_PROFILES = [
  'warrior-fury', 'warrior-fury-2h', 'warrior-arms', 'warrior-protection',
  'paladin-retribution', 'paladin-protection',
  'hunter-weave', 'hunter-melee', 'hunter-ranged',
  'rogue', 'rogue-assassination', 'rogue-subtlety',
  'priest-shadow', 'shaman-elemental', 'shaman-enhancement',
  'mage-fire', 'mage-frost', 'warlock',
  'druid-balance', 'druid-feral-cat', 'druid-feral-bear',
] as const;

const MAP: Record<string, Record<string, string | null>> = {
  warrior: { fury: 'warrior-fury', arms: 'warrior-arms', protection: 'warrior-protection' },
  paladin: { retribution: 'paladin-retribution', protection: 'paladin-protection', holy: null },
  hunter: { marksmanship: 'hunter-ranged', 'beast mastery': 'hunter-ranged', survival: 'hunter-ranged' },
  rogue: { combat: 'rogue', assassination: 'rogue-assassination', subtlety: 'rogue-subtlety' },
  priest: { shadow: 'priest-shadow', holy: null, discipline: null },
  shaman: { elemental: 'shaman-elemental', enhancement: 'shaman-enhancement', restoration: null },
  mage: { fire: 'mage-fire', frost: 'mage-frost', arcane: 'mage-fire' },
  warlock: { destruction: 'warlock', affliction: 'warlock', demonology: 'warlock' },
  druid: { balance: 'druid-balance', feral: 'druid-feral-cat', 'feral cat': 'druid-feral-cat', guardian: 'druid-feral-bear', 'feral bear': 'druid-feral-bear', restoration: null },
};

/** Best-guess Lyporp sim page for a TMB class/spec. Officers can override it on the Roster screen. */
export function guessSimProfile(cls: string, spec: string | null): string | null {
  if (!spec) return null;
  return MAP[cls.trim().toLowerCase()]?.[spec.trim().toLowerCase()] ?? null;
}

// Order matters: Edge, LINE and Samsung Internet also say Chrome or Safari, and Android also says Linux.
const BROWSERS = [
  [/Edg/, 'Edge'], [/\bLine\//, 'LINE'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari'],
];
const SYSTEMS = [
  [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux'],
];
const find = (list, text) => list.find(([pattern]) => pattern.test(text))?.[1];

/** "v2.79.0, Chrome บน Android, จอ 390 × 844" for a browser error row; parts that are missing are left out. */
export function deviceLabel({ appVersion, userAgent, viewport }) {
  const browser = find(BROWSERS, userAgent ?? '');
  const system = find(SYSTEMS, userAgent ?? '');
  return [
    appVersion ? `v${appVersion}` : null,
    [browser, system].filter(Boolean).join(' บน ') || null,
    viewport ? `จอ ${viewport.replace('x', ' × ')}` : null,
  ].filter(Boolean).join(', ');
}

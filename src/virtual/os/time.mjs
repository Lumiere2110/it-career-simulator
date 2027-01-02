// 仮想の時計。1970年からの秒数（UTC）だけを扱い、ホストの時計は読まない。
const DAY = 86_400;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const two = n => String(n).padStart(2, '0');

export function fromCivil(y, m, d, h = 0, min = 0, s = 0) {
  const shifted = m <= 2 ? y - 1 : y;
  const era = Math.floor(shifted / 400);
  const year = shifted - era * 400;
  const day = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return (era * 146_097 + year * 365 + Math.floor(year / 4) - Math.floor(year / 100) + day - 719_468) * DAY + h * 3600 + min * 60 + s;
}

export function toCivil(seconds) {
  const days = Math.floor(seconds / DAY);
  const rest = seconds - days * DAY;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const month = mp + (mp < 10 ? 3 : -9);
  return {
    year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day: doy - Math.floor((153 * mp + 2) / 5) + 1,
    hour: Math.floor(rest / 3600), minute: Math.floor(rest / 60) % 60, second: rest % 60, weekday: ((days % 7) + 11) % 7,
  };
}

// '2027-01-04 09:00:00'、'2027-01-04 09:00'、'2027-01-04'、'2027-01-04T09:00:00Z'
export function parseTime(text) {
  const found = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?Z?)?$/.exec(text);
  return found ? fromCivil(...found.slice(1).map(part => Number(part ?? 0))) : null;
}

export function formatTime(seconds, format) {
  const t = toCivil(seconds);
  const parts = {
    Y: t.year, m: two(t.month), d: two(t.day), e: String(t.day).padStart(2), H: two(t.hour), M: two(t.minute), S: two(t.second),
    F: `${t.year}-${two(t.month)}-${two(t.day)}`, T: `${two(t.hour)}:${two(t.minute)}:${two(t.second)}`, R: `${two(t.hour)}:${two(t.minute)}`,
    y: two(t.year % 100), b: MONTHS[t.month - 1], a: WEEK[t.weekday], u: t.weekday || 7, w: t.weekday, s: seconds, Z: 'UTC', z: '+0000', N: '000000000', '%': '%', n: '\n',
    j: String(Math.floor((seconds - fromCivil(t.year, 1, 1)) / DAY) + 1).padStart(3, '0'),
  };
  return format.replace(/%(.)/g, (all, c) => parts[c] ?? all);
}
export const stampOf = seconds => formatTime(seconds, '%b %e %H:%M');

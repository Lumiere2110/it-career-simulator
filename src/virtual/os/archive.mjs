// 仮想の書庫と圧縮。実物の形式ではなく、仮想環境の中だけで通じる文字の形式で持つ。
const TAR = 'virtual-tar 1\n';
const GZIP = 'virtual-gzip 1\n';

export const packTar = entries => TAR + JSON.stringify(entries);
export function unpackTar(text) {
  if (!text.startsWith(TAR)) return null;
  try {
    const entries = JSON.parse(text.slice(TAR.length));
    const fine = Array.isArray(entries) && entries.every(item => item && typeof item.path === 'string' && ['file', 'directory', 'symlink'].includes(item.type)
      && Number.isInteger(item.mode) && (item.type !== 'file' || typeof item.text === 'string') && (item.type !== 'symlink' || typeof item.target === 'string'));
    return fine ? entries : null;
  } catch { return null; }
}
export const gzip = text => GZIP + text;
export const gunzip = text => text.startsWith(GZIP) ? text.slice(GZIP.length) : null;

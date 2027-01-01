// ネットワークの拡張点。ターミナルは NetworkProvider だけを知っている。
//
// NetworkProvider:
//   id          保存データと照合する文字列
//   commands    { コマンド名: 1行の説明 }
//   create(definition)            シナリオの network から初期状態（JSON で表せる値）を作る
//   validate(state, definition)   復元した状態が正しければ true
//   execute({ name, args, state, definition })
//     → { code, subject?, data?, stdout?, exitCode?, state?, observations? }
//   引数の state を書き換えず、変化があれば新しい state を返す。
//
// 下の既定実装は共通インターフェース v1 の resolve と tcp-check。
// Antigravity のシミュレーターは同じ形で createRuntime の network に渡す。

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function isIPv4(text) {
  const parts = text.split('.');
  return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

// 数字だけで終わる名前は、書き間違えた IPv4 とみなして拒否する。
export function normalizeHost(text) {
  const host = text.toLowerCase();
  const labels = host.split('.');
  return host.length <= 253 && labels.every(label => LABEL.test(label)) && !/^\d+$/.test(labels.at(-1))
    ? host : null;
}

const invalid = { code: 'INVALID_ARGUMENT' };
const lookup = (definition, host) => Object.hasOwn(definition.hosts, host) ? definition.hosts[host] : null;

function resolve(args, definition) {
  const host = args.length === 1 ? normalizeHost(args[0]) : null;
  if (host === null) return invalid;
  const address = lookup(definition, host);
  const outcome = address ? 'resolved' : 'unknown_host';
  return {
    code: 'OK', data: { host, outcome, address },
    stdout: address ? `${host} ${address}\n` : `${host}: unknown host\n`, exitCode: address ? 0 : 1,
    observations: [{ kind: 'resolve', target: host, port: null, outcome }],
  };
}

function tcpCheck(args, definition) {
  if (args.length !== 2 || !/^[1-9]\d{0,4}$/.test(args[1]) || Number(args[1]) > 65535) return invalid;
  const port = Number(args[1]);
  const literal = isIPv4(args[0]);
  const host = literal ? args[0] : normalizeHost(args[0]);
  if (host === null) return invalid;
  const address = literal ? host : lookup(definition, host);
  const outcome = address === null ? 'unknown_host'
    : !definition.reachable.includes(address) ? 'unreachable'
      : definition.services.some(item => item.address === address && item.port === port) ? 'open' : 'refused';
  return {
    code: 'OK', data: { outcome, address, port },
    stdout: `${address ?? host} ${port} ${outcome}\n`, exitCode: outcome === 'open' ? 0 : 1,
    observations: [{ kind: 'tcp-check', target: address ?? host, port, outcome }],
  };
}

export const basicNetwork = {
  id: 'basic-v1',
  commands: {
    resolve: 'resolve <host>  仮想の名簿から名前を引く（教材用コマンド）',
    'tcp-check': 'tcp-check <host|ipv4> <port>  仮想サービスへの接続を確かめる（教材用コマンド）',
  },
  create: () => ({}),
  validate: state => Object.keys(state).length === 0,
  execute: ({ name, args, definition }) => {
    const network = { hosts: {}, reachable: [], services: [], ...definition };
    return name === 'resolve' ? resolve(args, network) : tcpCheck(args, network);
  },
};

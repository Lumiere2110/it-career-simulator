import { basicNetwork } from '../virtual/network.mjs';

const maxObservations = 128;
const invalidCharacter = /[^A-Za-z0-9_./ -]/;
const sameObservation = (a, b) => a.kind === b.kind && a.target === b.target &&
  a.port === b.port && a.outcome === b.outcome;

export function networkCommand(line, definition, observations) {
  if (typeof line !== 'string' || line.length > 256 || invalidCharacter.test(line)) {
    return { code: 'INVALID_INPUT' };
  }
  const [name, ...args] = line.trim().split(/ +/);
  if (!Object.hasOwn(basicNetwork.commands, name)) return null;
  if (!definition) return { code: 'UNSUPPORTED_COMMAND' };
  const result = basicNetwork.execute({ name, args, definition });
  if (result.code !== 'OK') return { code: result.code };
  const observation = result.observations[0];
  if (observations.some(item => sameObservation(item, observation))) {
    return { code: 'OK', data: result.data, observations };
  }
  if (observations.length >= maxObservations) return { code: 'LIMIT_EXCEEDED' };
  return { code: 'OK', data: result.data, observations: [...observations, observation] };
}

export function validNetworkObservations(observations, definition) {
  if (!definition || !Array.isArray(observations) || observations.length > maxObservations) return false;
  return observations.every((item, index) => {
    if (!item || Object.keys(item).length !== 4 || typeof item.target !== 'string' ||
      typeof item.kind !== 'string' || !Object.hasOwn(basicNetwork.commands, item.kind)) return false;
    const args = item.kind === 'resolve' ? [item.target] : [item.target, String(item.port)];
    if (!args.every(arg => arg.length > 0 && !invalidCharacter.test(arg) && !arg.includes(' '))) return false;
    const result = basicNetwork.execute({ name: item.kind, args, definition });
    return result.code === 'OK' && sameObservation(item, result.observations[0]) &&
      !observations.slice(0, index).some(previous => sameObservation(item, previous));
  });
}

export function assessNetwork(requirements, observations) {
  const cases = requirements.map(({ id, ...required }) => ({
    id, passed: observations.some(actual => sameObservation(actual, required)),
  }));
  return { passed: cases.length > 0 && cases.every(item => item.passed), code: 'EVALUATED', cases, hiddenFailures: 0 };
}

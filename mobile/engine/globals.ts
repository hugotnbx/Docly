// Names that Node offers everywhere. The build adds this file to every module that uses them.
import { Buffer } from 'buffer';
const process = { platform: 'android', env: {} as Record<string, string>, argv: [] as string[], versions: {}, nextTick: (f: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => f(...a)) };

// setTimeout waits at least 4 ms when it is used in a row; messages do not, and still let other messages in.
const { port1, port2 } = new MessageChannel();
const waiting: (() => void)[] = [];
port1.onmessage = () => waiting.shift()?.();
const setImmediate = (f: (...a: unknown[]) => void, ...a: unknown[]): void => { waiting.push(() => f(...a)); port2.postMessage(0); };
export { Buffer, process, setImmediate };

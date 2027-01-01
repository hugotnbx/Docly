/**
 * A tiny neural network in the ONNX format, written byte by byte: it calls everything bright the subject.
 * It takes the place of the real AI model, so that the tests need no download and know exactly what to expect.
 */
const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(Math.floor(n / 128))]);
const number = (field: number, n: number) => [...varint(field * 8), ...varint(n)];
const bytes = (field: number, data: ArrayLike<number>) => [...varint(field * 8 + 2), ...varint(data.length), ...Array.from(data)];
const text = (field: number, s: string) => bytes(field, Buffer.from(s));
const node = (type: string, inputs: string[], output: string, attributes: number[][] = []) => bytes(1, [...inputs.flatMap((i) => text(1, i)), ...text(2, output), ...text(4, type), ...attributes.flatMap((a) => bytes(5, a))]);
const value = (field: number, name: string, dims: number[]) => bytes(field, [...text(1, name), ...bytes(2, bytes(1, [...number(1, 1), ...bytes(2, dims.flatMap((d) => bytes(1, number(1, d))))]))]);

/** `padding`: extra bytes in a comment, for a file that takes a moment to arrive. */
export function standInModel(padding = 0, side = 1024): Buffer {
  const half = new Uint8Array(new Float32Array([0.5]).buffer);
  const graph = [
    // Docly gives the colours from -0.5 to 0.5: the strongest of the three, plus a half.
    ...node('ReduceMax', ['input_image'], 'strongest', [[...text(1, 'axes'), ...number(8, 1), ...number(20, 7)], [...text(1, 'keepdims'), ...number(3, 1), ...number(20, 2)]]),
    ...node('Add', ['strongest', 'half'], 'output_image'),
    ...text(2, 'stand-in'), ...bytes(5, [...number(2, 1), ...text(8, 'half'), ...bytes(9, half)]),
    ...value(11, 'input_image', [1, 3, side, side]), ...value(12, 'output_image', [1, 1, side, side]),
  ];
  return Buffer.from([...number(1, 8), ...bytes(7, graph), ...bytes(8, number(2, 13)), ...bytes(6, new Uint8Array(padding).fill(32))]);
}
